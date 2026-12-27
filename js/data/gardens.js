import { ATTENDANCE_SHEET, GARDEN_ATTENDANCE_COLUMN, GARDEN_ATTENDANCE_OFF, GARDEN_HEADERS, SYSTEM_SHEETS } from '../config.js';
import { batchGetValues, hasSheet, newSheetId, quoteSheet, registerSheet, removeSheetFromCache, renameSheetInCache, requestAddSheet, requestDeleteSheet, requestRenameSheet, writeChanges } from '../google/sheets.js';
import { normalizeCell } from './schema.js';
import { notifyStoreChange, shiftRowsAfterDelete, store } from './store.js';

export function validateGardenName(name, current = null) {
    const trimmed = name.trim();
    if (!trimmed) return 'יש להזין שם לגן.';
    if (trimmed.length > 100) return 'שם הגן יכול להכיל עד 100 תווים.';
    if (/[\\/?*[\]:]/.test(trimmed)) return 'שם הגן אינו יכול להכיל את התווים: \\ / ? * [ ] :';
    if (SYSTEM_SHEETS.includes(trimmed)) return 'השם הזה שמור למערכת.';
    const lower = trimmed.toLowerCase();
    if (store.gardens.some(garden => garden !== current && garden.name.toLowerCase() === lower)) return 'הגן כבר קיים.';
    // Google refuses two sheets with the same title, including sheets that are not gardens.
    if (trimmed !== current?.name && hasSheet(trimmed)) return 'כבר קיים גיליון בשם הזה בקובץ.';
    return null;
}

export async function addGarden(name) {
    const sheetId = newSheetId();
    await writeChanges({ before: requestAddSheet(name, sheetId, GARDEN_HEADERS) });
    registerSheet(name, sheetId, 1);
    store.gardens.push({ id: sheetId, name, inAttendance: true });
    notifyStoreChange();
}

export async function setGardenInAttendance(garden, inAttendance) {
    await writeChanges({ updates: [{ sheet: garden.name, rowNumber: 1, column: GARDEN_ATTENDANCE_COLUMN, values: [inAttendance ? '' : GARDEN_ATTENDANCE_OFF] }] });
    garden.inAttendance = inAttendance;
    notifyStoreChange();
}

// Attendance rows of a garden: rows linked to its reports, plus unlinked rows carrying its name.
async function readAttendanceRowsOf(garden) {
    if (!hasSheet(ATTENDANCE_SHEET)) return [];
    const [rows] = await batchGetValues([`${quoteSheet(ATTENDANCE_SHEET)}!A:G`]);
    const ids = new Set(store.entries.filter(entry => entry.gardenId === garden.id).map(entry => entry.id));
    return rows
        .map((row, index) => ({ row, rowNumber: index + 1 }))
        .filter(({ row, rowNumber }) => rowNumber > 1 && (ids.has(normalizeCell(row[6])) || (!normalizeCell(row[6]) && normalizeCell(row[3]) === garden.name)))
        .map(({ rowNumber }) => rowNumber);
}

// The attendance report shows garden names, so a rename also updates the garden column there.
export async function renameGarden(garden, newName) {
    const rows = await readAttendanceRowsOf(garden);
    await writeChanges({
        before: [requestRenameSheet(garden.name, newName)],
        updates: rows.map(rowNumber => ({ sheet: ATTENDANCE_SHEET, rowNumber, column: 3, values: [newName] }))
    });
    renameSheetInCache(garden.name, newName);
    store.attendance.forEach(item => { if (item.garden === garden.name) item.garden = newName; });
    garden.name = newName;
    notifyStoreChange();
}

// Deleting a garden also removes its attendance rows, so the attendance report has no orphans.
export async function deleteGarden(garden) {
    const rows = await readAttendanceRowsOf(garden);
    await writeChanges({
        before: [requestDeleteSheet(garden.name)],
        deletes: rows.map(rowNumber => ({ sheet: ATTENDANCE_SHEET, rowNumber }))
    });
    removeSheetFromCache(garden.name);
    const removedIds = new Set(store.entries.filter(entry => entry.gardenId === garden.id).map(entry => entry.id));
    store.gardens = store.gardens.filter(item => item !== garden);
    store.entries = store.entries.filter(entry => entry.gardenId !== garden.id);
    store.attendance = store.attendance.filter(item => !removedIds.has(item.sourceKey) && !(!item.sourceKey && item.garden === garden.name));
    shiftRowsAfterDelete(store.attendance, rows);
    notifyStoreChange();
}
