import { STORAGE_KEYS } from '../config.js';
import { googleJson, jsonRequest } from './auth.js';

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';

let spreadsheetId = localStorage.getItem(STORAGE_KEYS.sheetId);
// title -> { sheetId, rowCount }. rowCount (header included) estimates where appended rows land.
const sheetMeta = new Map();

export const getSpreadsheetId = () => spreadsheetId;

export function setSpreadsheetId(id) {
    spreadsheetId = id;
    sheetMeta.clear();
    if (id) localStorage.setItem(STORAGE_KEYS.sheetId, id);
    else localStorage.removeItem(STORAGE_KEYS.sheetId);
}

export const quoteSheet = title => `'${title.replace(/'/g, "''")}'`;
export const hasSheet = title => sheetMeta.has(title);
export const sheetTitles = () => [...sheetMeta.keys()];

export function sheetIdOf(title) {
    const meta = sheetMeta.get(title);
    if (!meta) throw new Error(`הגיליון "${title}" לא נמצא. טען מחדש את הדף ונסה שוב.`);
    return meta.sheetId;
}

export function titleOfSheetId(sheetId) {
    for (const [title, meta] of sheetMeta) if (meta.sheetId === sheetId) return title;
    return null;
}

export function setRowCount(title, rowCount) {
    const meta = sheetMeta.get(title);
    if (meta) meta.rowCount = rowCount;
}

export function renameSheetInCache(oldTitle, newTitle) {
    const meta = sheetMeta.get(oldTitle);
    sheetMeta.delete(oldTitle);
    if (meta) sheetMeta.set(newTitle, meta);
}

export function removeSheetFromCache(title) {
    sheetMeta.delete(title);
}

export async function findSpreadsheetByTitle(title) {
    const query = encodeURIComponent(`name='${title.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`);
    const data = await googleJson(`${DRIVE_API}?q=${query}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime%20desc&pageSize=10`, {}, 'שגיאה בגישה ל-Google Drive');
    return data.files?.[0]?.id || null;
}

const headerRow = headers => ({ values: headers.map(value => ({ userEnteredValue: { stringValue: String(value) } })) });

export async function createSpreadsheet(title, sheets) {
    const body = {
        properties: { title },
        sheets: sheets.map(sheet => ({
            properties: { title: sheet.title },
            data: [{ startRow: 0, startColumn: 0, rowData: [headerRow(sheet.headers)] }]
        }))
    };
    const created = await googleJson(SHEETS_API, jsonRequest('POST', body), 'שגיאה ביצירת הגיליון');
    setSpreadsheetId(created.spreadsheetId);
    created.sheets.forEach(sheet => sheetMeta.set(sheet.properties.title, { sheetId: sheet.properties.sheetId, rowCount: 1 }));
    return created.spreadsheetId;
}

export async function loadSheetMeta() {
    const data = await googleJson(`${SHEETS_API}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`, {}, 'שגיאה בטעינת מבנה הגיליון');
    sheetMeta.clear();
    data.sheets.forEach(sheet => sheetMeta.set(sheet.properties.title, { sheetId: sheet.properties.sheetId, rowCount: 0 }));
    return sheetTitles();
}

export async function batchGetValues(ranges) {
    if (!ranges.length) return [];
    const params = new URLSearchParams({ majorDimension: 'ROWS' });
    ranges.forEach(range => params.append('ranges', range));
    const data = await googleJson(`${SHEETS_API}/${spreadsheetId}/values:batchGet?${params}`, {}, 'שגיאה בקריאת הגיליון');
    return data.valueRanges.map(range => range.values || []);
}

// Row numbers kept in memory go stale when another device edits the sheet, so every target row is
// confirmed with one batched read; only rows that moved trigger a second read of their whole sheets.
export async function locateRows(targets) {
    const result = targets.map(() => null);
    const direct = targets.map((target, index) => ({ target, index })).filter(({ target }) => target.rowNumber > 1);
    if (direct.length && direct.length <= 20) {
        const rows = await batchGetValues(direct.map(({ target }) => `${quoteSheet(target.sheet)}!A${target.rowNumber}:${target.lastColumn}${target.rowNumber}`));
        direct.forEach(({ target, index }, position) => {
            const [row] = rows[position];
            if (row && target.isMatch(row)) result[index] = target.rowNumber;
        });
    }
    const missing = targets.map((target, index) => ({ target, index })).filter(({ index }) => result[index] === null);
    if (missing.length) {
        const sheets = [...new Map(missing.map(({ target }) => [target.sheet, target.lastColumn])).entries()];
        const contents = await batchGetValues(sheets.map(([sheet, lastColumn]) => `${quoteSheet(sheet)}!A:${lastColumn}`));
        const bySheet = new Map(sheets.map(([sheet], position) => [sheet, contents[position]]));
        sheets.forEach(([sheet]) => setRowCount(sheet, bySheet.get(sheet).length));
        missing.forEach(({ target, index }) => {
            const rows = bySheet.get(target.sheet);
            const found = rows.findIndex((row, position) => position > 0 && target.isMatch(row));
            if (found < 0) throw new Error('השורה לא נמצאה בגיליון. טען מחדש את הדף ונסה שוב.');
            result[index] = found + 1;
        });
    }
    return result;
}

const cells = values => ({ values: values.map(value => ({ userEnteredValue: { stringValue: String(value ?? '') } })) });

export const requestAddSheet = (title, sheetId, headers) => [
    { addSheet: { properties: { sheetId, title } } },
    { appendCells: { sheetId, rows: [headerRow(headers)], fields: 'userEnteredValue' } }
];
export const requestRenameSheet = (title, newTitle) => ({ updateSheetProperties: { properties: { sheetId: sheetIdOf(title), title: newTitle }, fields: 'title' } });
export const requestDeleteSheet = title => ({ deleteSheet: { sheetId: sheetIdOf(title) } });
export const newSheetId = () => Math.floor(Math.random() * 1_000_000_000) + 1_000;

/**
 * Applies all changes in one atomic spreadsheets.batchUpdate call.
 * Order is updates → appends → deletes (bottom-up), so row numbers given for updates and deletes
 * refer to the sheet as it was read. Returns the estimated row number of each append.
 */
export async function writeChanges({ before = [], updates = [], appends = [], deletes = [] }) {
    const requests = [...before];
    updates.forEach(({ sheet, rowNumber, column = 0, values }) => requests.push({
        updateCells: { start: { sheetId: sheetIdOf(sheet), rowIndex: rowNumber - 1, columnIndex: column }, rows: [cells(values)], fields: 'userEnteredValue' }
    }));
    appends.forEach(({ sheet, values }) => requests.push({ appendCells: { sheetId: sheetIdOf(sheet), rows: [cells(values)], fields: 'userEnteredValue' } }));
    const sortedDeletes = [...deletes].sort((first, second) => second.rowNumber - first.rowNumber);
    sortedDeletes.forEach(({ sheet, rowNumber }) => requests.push({
        deleteDimension: { range: { sheetId: sheetIdOf(sheet), dimension: 'ROWS', startIndex: rowNumber - 1, endIndex: rowNumber } }
    }));
    if (!requests.length) return [];
    await googleJson(`${SHEETS_API}/${spreadsheetId}:batchUpdate`, jsonRequest('POST', { requests }), 'שמירת השינויים בגיליון נכשלה');

    const appended = appends.map(({ sheet }) => {
        const meta = sheetMeta.get(sheet);
        if (!meta) return null;
        meta.rowCount = Math.max(meta.rowCount, 1) + 1;
        return meta.rowCount;
    });
    deletes.forEach(({ sheet }) => { const meta = sheetMeta.get(sheet); if (meta) meta.rowCount = Math.max(1, meta.rowCount - 1); });
    return appended.map((rowNumber, index) => {
        if (rowNumber === null) return null;
        const removedAbove = deletes.filter(item => item.sheet === appends[index].sheet).length;
        return rowNumber - removedAbove;
    });
}

export async function ensureSheet(title, headers) {
    if (hasSheet(title)) return;
    const sheetId = newSheetId();
    await googleJson(`${SHEETS_API}/${spreadsheetId}:batchUpdate`, jsonRequest('POST', { requests: requestAddSheet(title, sheetId, headers) }), `שגיאה ביצירת הגיליון "${title}"`);
    sheetMeta.set(title, { sheetId, rowCount: 1 });
}

export function registerSheet(title, sheetId, rowCount = 1) {
    sheetMeta.set(title, { sheetId, rowCount });
}
