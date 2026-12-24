import { ATTENDANCE_HEADERS, ATTENDANCE_SHEET } from '../config.js';
import { ensureSheet, locateRows, writeChanges } from '../google/sheets.js';
import { nowTime } from '../utils/dates.js';
import { attendanceTarget, attendanceToRow, createId, entryTarget, entryToRow } from './schema.js';
import { attendanceOf, gardenName, notifyStoreChange, shiftRowsAfterDelete, store } from './store.js';

const entriesInSheet = gardenId => store.entries.filter(entry => entry.gardenId === gardenId);

function attendanceRowFor(entry, existing) {
    return {
        date: entry.date, entryTime: existing?.entryTime || '', exitTime: existing?.exitTime || '',
        garden: gardenName(entry.gardenId), extras: entry.activity || '', reported: entry.reported, sourceKey: entry.id
    };
}

export async function createEntry({ gardenId, date, text, activity }) {
    await ensureSheet(ATTENDANCE_SHEET, ATTENDANCE_HEADERS);
    const entry = { id: createId('entry'), gardenId, date, text, timestamp: nowTime(), reported: false, activity, rowNumber: 0, legacy: false };
    const attendance = { ...attendanceRowFor(entry, null), rowNumber: 0, legacy: false };
    const [entryRow, attendanceRow] = await writeChanges({
        appends: [
            { sheet: gardenName(gardenId), values: entryToRow(entry) },
            { sheet: ATTENDANCE_SHEET, values: attendanceToRow(attendance) }
        ]
    });
    entry.rowNumber = entryRow ?? 0;
    attendance.rowNumber = attendanceRow ?? 0;
    store.entries.push(entry);
    store.attendance.push(attendance);
    notifyStoreChange();
    return entry;
}

/**
 * Saves new content for one report, moving it to another garden sheet if needed. The report row and
 * its attendance row change in one atomic request, so a failure never leaves a half-moved report.
 */
export async function updateEntry(entry, { gardenId, date, text, activity }) {
    await ensureSheet(ATTENDANCE_SHEET, ATTENDANCE_HEADERS);
    const fromSheet = gardenName(entry.gardenId);
    const attendance = attendanceOf(entry);
    const [entryRow, attendanceRow] = await locateRows([entryTarget(entry, fromSheet), ...(attendance ? [attendanceTarget(attendance)] : [])]);
    const next = { ...entry, gardenId, date, text, activity };
    const nextAttendance = attendanceRowFor(next, attendance);
    const moved = gardenId !== entry.gardenId;
    const toSheet = gardenName(gardenId);

    const changes = { updates: [], appends: [], deletes: [] };
    if (moved) {
        changes.appends.push({ sheet: toSheet, values: entryToRow(next) });
        changes.deletes.push({ sheet: fromSheet, rowNumber: entryRow });
    } else {
        changes.updates.push({ sheet: fromSheet, rowNumber: entryRow, values: entryToRow(next) });
    }
    if (attendance) changes.updates.push({ sheet: ATTENDANCE_SHEET, rowNumber: attendanceRow, values: attendanceToRow(nextAttendance) });
    else changes.appends.push({ sheet: ATTENDANCE_SHEET, values: attendanceToRow(nextAttendance) });
    const appended = await writeChanges(changes);

    if (moved) {
        shiftRowsAfterDelete(entriesInSheet(entry.gardenId).filter(item => item !== entry), [entryRow]);
        Object.assign(entry, { gardenId, rowNumber: appended[0] ?? 0 });
    } else {
        entry.rowNumber = entryRow;
    }
    Object.assign(entry, { date, text, activity, legacy: false });
    if (attendance) Object.assign(attendance, nextAttendance, { rowNumber: attendanceRow, legacy: false });
    else store.attendance.push({ ...nextAttendance, rowNumber: appended.at(-1) ?? 0, legacy: false });
    notifyStoreChange();
}

// Marks many reports at once with two requests in total (one read to confirm rows, one write).
export async function setEntriesReported(entries, reported) {
    if (!entries.length) return;
    await ensureSheet(ATTENDANCE_SHEET, ATTENDANCE_HEADERS);
    const pairs = entries.map(entry => ({ entry, attendance: attendanceOf(entry) }));
    const targets = pairs.flatMap(({ entry, attendance }) => [entryTarget(entry, gardenName(entry.gardenId)), ...(attendance ? [attendanceTarget(attendance)] : [])]);
    const rows = await locateRows(targets);
    const changes = { updates: [], appends: [] };
    const newAttendance = [];
    let cursor = 0;
    pairs.forEach(pair => {
        pair.entryRow = rows[cursor++];
        if (pair.attendance) pair.attendanceRow = rows[cursor++];
        const next = { ...pair.entry, reported };
        changes.updates.push({ sheet: gardenName(pair.entry.gardenId), rowNumber: pair.entryRow, values: entryToRow(next) });
        const attendanceRow = attendanceRowFor(next, pair.attendance);
        if (pair.attendance) changes.updates.push({ sheet: ATTENDANCE_SHEET, rowNumber: pair.attendanceRow, values: attendanceToRow(attendanceRow) });
        else {
            changes.appends.push({ sheet: ATTENDANCE_SHEET, values: attendanceToRow(attendanceRow) });
            newAttendance.push(attendanceRow);
        }
    });
    const appended = await writeChanges(changes);
    pairs.forEach(pair => {
        Object.assign(pair.entry, { reported, rowNumber: pair.entryRow, legacy: false });
        if (pair.attendance) Object.assign(pair.attendance, { reported, rowNumber: pair.attendanceRow, legacy: false, sourceKey: pair.entry.id });
    });
    newAttendance.forEach((item, index) => store.attendance.push({ ...item, rowNumber: appended[index] ?? 0, legacy: false }));
    notifyStoreChange();
}

export async function deleteEntry(entry) {
    const sheet = gardenName(entry.gardenId);
    const attendance = attendanceOf(entry);
    const [entryRow, attendanceRow] = await locateRows([entryTarget(entry, sheet), ...(attendance ? [attendanceTarget(attendance)] : [])]);
    await writeChanges({
        deletes: [{ sheet, rowNumber: entryRow }, ...(attendance ? [{ sheet: ATTENDANCE_SHEET, rowNumber: attendanceRow }] : [])]
    });
    store.entries = store.entries.filter(item => item !== entry);
    shiftRowsAfterDelete(entriesInSheet(entry.gardenId), [entryRow]);
    if (attendance) {
        store.attendance = store.attendance.filter(item => item !== attendance);
        shiftRowsAfterDelete(store.attendance, [attendanceRow]);
    }
    notifyStoreChange();
}
