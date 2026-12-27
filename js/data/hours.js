import { HOURS_HEADERS, HOURS_SHEET } from '../config.js';
import { ensureSheet, locateRows, writeChanges } from '../google/sheets.js';
import { hoursTarget, hoursToRow } from './schema.js';
import { notifyStoreChange, shiftRowsAfterDelete, store } from './store.js';

export const hoursFor = key => store.hours.find(item => item.key === key) || null;

// Saves the hours of a month (YYYY-MM) or of one day (YYYY-MM-DD). A row is kept even when empty,
// because empty hours override the default ones.
export async function saveHours(key, { entryTime, exitTime }) {
    const existing = hoursFor(key);
    await ensureSheet(HOURS_SHEET, HOURS_HEADERS);
    const next = { key, entryTime, exitTime };
    if (existing) {
        const [rowNumber] = await locateRows([hoursTarget(existing)]);
        await writeChanges({ updates: [{ sheet: HOURS_SHEET, rowNumber, values: hoursToRow(next) }] });
        Object.assign(existing, next, { rowNumber });
    } else {
        const [rowNumber] = await writeChanges({ appends: [{ sheet: HOURS_SHEET, values: hoursToRow(next) }] });
        store.hours.push({ ...next, rowNumber: rowNumber ?? 0 });
    }
    notifyStoreChange();
}

export async function clearHours(key) {
    const existing = hoursFor(key);
    if (!existing) return;
    const [rowNumber] = await locateRows([hoursTarget(existing)]);
    await writeChanges({ deletes: [{ sheet: HOURS_SHEET, rowNumber }] });
    store.hours = store.hours.filter(item => item !== existing);
    shiftRowsAfterDelete(store.hours, [rowNumber]);
    notifyStoreChange();
}
