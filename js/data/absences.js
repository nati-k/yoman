import { ABSENCE_HEADERS, ABSENCES_SHEET } from '../config.js';
import { ensureSheet, locateRows, writeChanges } from '../google/sheets.js';
import { absenceTarget, absenceToRow, createId } from './schema.js';
import { notifyStoreChange, shiftRowsAfterDelete, store } from './store.js';

export async function saveAbsence(existing, { from, to, type, note }) {
    await ensureSheet(ABSENCES_SHEET, ABSENCE_HEADERS);
    if (existing) {
        const [rowNumber] = await locateRows([absenceTarget(existing)]);
        const next = { ...existing, from, to, type, note };
        await writeChanges({ updates: [{ sheet: ABSENCES_SHEET, rowNumber, values: absenceToRow(next) }] });
        Object.assign(existing, next, { rowNumber });
    } else {
        const absence = { id: createId('absence'), from, to, type, note, rowNumber: 0 };
        const [rowNumber] = await writeChanges({ appends: [{ sheet: ABSENCES_SHEET, values: absenceToRow(absence) }] });
        absence.rowNumber = rowNumber ?? 0;
        store.absences.push(absence);
    }
    notifyStoreChange();
}

export async function deleteAbsence(absence) {
    const [rowNumber] = await locateRows([absenceTarget(absence)]);
    await writeChanges({ deletes: [{ sheet: ABSENCES_SHEET, rowNumber }] });
    store.absences = store.absences.filter(item => item !== absence);
    shiftRowsAfterDelete(store.absences, [rowNumber]);
    notifyStoreChange();
}
