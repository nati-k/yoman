import { ABSENCES_SHEET, ABSENCE_HEADERS, ATTENDANCE_HEADERS, ATTENDANCE_SHEET, DEFAULT_GARDENS, GARDEN_ATTENDANCE_COLUMN, GARDEN_ATTENDANCE_OFF, GARDEN_HEADERS, HOURS_SHEET, SPREADSHEET_TITLE, SYSTEM_SHEETS } from '../config.js';
import { batchGetValues, createSpreadsheet, findSpreadsheetByTitle, getSpreadsheetId, loadSheetMeta, quoteSheet, setRowCount, setSpreadsheetId, sheetIdOf, writeChanges } from '../google/sheets.js';
import { absenceFromRow, attendanceFromRow, createId, entryFromRow, hoursFromRow } from './schema.js';
import { notifyStoreChange, store } from './store.js';

// A sheet counts as a garden if it is empty or starts with the garden header (or with a date, for
// sheets whose header row was removed). Any other sheet the user added to the file is ignored.
function looksLikeGardenSheet(rows) {
    const first = String(rows[0]?.[0] ?? '').trim();
    return !rows.length || first === GARDEN_HEADERS[0] || /^\d{4}-\d{2}-\d{2}$/.test(first);
}

/**
 * Finds, selects, or creates the journal spreadsheet and loads it into the store.
 * Returns false if the user declined to create a new journal.
 */
export async function openJournal({ confirmCreate, selectSpreadsheet }) {
    if (getSpreadsheetId()) {
        try {
            await loadJournal();
            return true;
        } catch (error) {
            if (error.status !== 403 && error.status !== 404) throw error;
            setSpreadsheetId(null);
        }
    }
    const foundId = await findSpreadsheetByTitle(SPREADSHEET_TITLE);
    if (foundId) {
        setSpreadsheetId(foundId);
        await loadJournal();
        return true;
    }
    const selected = await selectSpreadsheet();
    if (selected) {
        setSpreadsheetId(selected.id);
        try {
            await loadJournal();
            return true;
        } catch (error) {
            setSpreadsheetId(null);
            throw error;
        }
    }
    if (!await confirmCreate()) return false;
    await createSpreadsheet(SPREADSHEET_TITLE, [
        ...DEFAULT_GARDENS.map(title => ({ title, headers: GARDEN_HEADERS })),
        { title: ATTENDANCE_SHEET, headers: ATTENDANCE_HEADERS },
        { title: ABSENCES_SHEET, headers: ABSENCE_HEADERS }
    ]);
    await loadJournal();
    return true;
}

export async function loadJournal() {
    const titles = await loadSheetMeta();
    const candidates = titles.filter(title => !SYSTEM_SHEETS.includes(title));
    const hasAttendance = titles.includes(ATTENDANCE_SHEET);
    const hasAbsences = titles.includes(ABSENCES_SHEET);
    const hasHours = titles.includes(HOURS_SHEET);
    const ranges = [
        ...candidates.map(title => `${quoteSheet(title)}!A:G`),
        ...(hasAttendance ? [`${quoteSheet(ATTENDANCE_SHEET)}!A:G`] : []),
        ...(hasAbsences ? [`${quoteSheet(ABSENCES_SHEET)}!A:E`] : []),
        ...(hasHours ? [`${quoteSheet(HOURS_SHEET)}!A:C`] : [])
    ];
    const values = await batchGetValues(ranges);
    const attendanceRows = hasAttendance ? values[candidates.length] : [];
    const absenceRows = hasAbsences ? values[candidates.length + Number(hasAttendance)] : [];
    const hoursRows = hasHours ? values[candidates.length + Number(hasAttendance) + Number(hasAbsences)] : [];

    const gardens = [];
    const entries = [];
    const updates = [];
    candidates.forEach((title, index) => {
        const rows = values[index];
        if (!looksLikeGardenSheet(rows)) return;
        const gardenId = sheetIdOf(title);
        gardens.push({ id: gardenId, name: title, inAttendance: String(rows[0]?.[GARDEN_ATTENDANCE_COLUMN] ?? '').trim() !== GARDEN_ATTENDANCE_OFF });
        if (!rows.length) {
            updates.push({ sheet: title, rowNumber: 1, values: GARDEN_HEADERS });
            setRowCount(title, 1);
            return;
        }
        setRowCount(title, rows.length);
        if (rows[0][0] === GARDEN_HEADERS[0] && rows[0][5] !== GARDEN_HEADERS[5]) updates.push({ sheet: title, rowNumber: 1, column: 5, values: [GARDEN_HEADERS[5]] });
        rows.forEach((row, rowIndex) => {
            if (rowIndex === 0 || !row[0]) return;
            entries.push(entryFromRow(row, rowIndex + 1, gardenId));
        });
    });
    if (!gardens.length) throw new Error('לא נמצאו גנים בחוברת.');

    const attendance = attendanceRows
        .map((row, rowIndex) => ({ row, rowNumber: rowIndex + 1 }))
        .filter(item => item.rowNumber > 1 && item.row.some(Boolean))
        .map(item => attendanceFromRow(item.row, item.rowNumber));
    const absences = absenceRows
        .map((row, rowIndex) => ({ row, rowNumber: rowIndex + 1 }))
        .filter(item => item.rowNumber > 1 && item.row.some(Boolean))
        .map(item => absenceFromRow(item.row, item.rowNumber));
    const hours = hoursRows
        .map((row, rowIndex) => ({ row, rowNumber: rowIndex + 1 }))
        .filter(item => item.rowNumber > 1 && item.row[0])
        .map(item => hoursFromRow(item.row, item.rowNumber));
    if (hasAttendance) setRowCount(ATTENDANCE_SHEET, attendanceRows.length);
    if (hasAbsences) setRowCount(ABSENCES_SHEET, absenceRows.length);
    if (hasHours) setRowCount(HOURS_SHEET, hoursRows.length);

    updates.push(...assignMissingIds(gardens, entries, attendance));
    if (updates.length) {
        try {
            await writeChanges({ updates });
            entries.forEach(entry => { entry.legacy = false; });
            attendance.forEach(item => { item.legacy = false; });
        } catch (error) {
            // Items keep their legacy flag and are still matched by content, so the journal stays usable.
            console.warn('Could not save row ids', error);
        }
    }

    Object.assign(store, { gardens, entries, attendance, absences, hours });
    notifyStoreChange();
}

// Journals created before the id column existed: every report gets a permanent id, shared with the
// attendance row it was linked to (by date, garden and activity), and both are written back.
function assignMissingIds(gardens, entries, attendance) {
    const updates = [];
    const nameOf = new Map(gardens.map(garden => [garden.id, garden.name]));
    const seenIds = new Set();
    const missing = [];
    entries.forEach(entry => {
        if (entry.id && !seenIds.has(entry.id)) seenIds.add(entry.id);
        else missing.push(entry);
    });
    // Attendance rows already keyed to an existing report are never re-linked.
    const claimed = new Set(attendance.filter(item => item.sourceKey && seenIds.has(item.sourceKey)));
    missing.forEach(entry => {
        const garden = nameOf.get(entry.gardenId);
        const match = attendance.find(item => !claimed.has(item) && item.date === entry.date && item.garden === garden && item.extras === (entry.activity || ''));
        entry.id = match?.sourceKey && !seenIds.has(match.sourceKey) ? match.sourceKey : createId('entry');
        seenIds.add(entry.id);
        entry.legacy = true;
        updates.push({ sheet: garden, rowNumber: entry.rowNumber, column: 5, values: [entry.id] });
        if (!match) return;
        claimed.add(match);
        if (match.sourceKey !== entry.id) {
            match.sourceKey = entry.id;
            match.legacy = true;
            updates.push({ sheet: ATTENDANCE_SHEET, rowNumber: match.rowNumber, column: 6, values: [entry.id] });
        }
    });
    return updates;
}
