import { googleJson, jsonRequest } from '../google/auth.js';
import { title, validateModel } from './model.js';

const DRIVE_FILES = 'https://www.googleapis.com/drive/v3/files';
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const FOLDER_NAME = 'גאנט למדריכה';

export const api = (url, options = {}) => googleJson(url, options, 'שגיאת Google');
export { jsonRequest };

/**
 * identity = { owner, accountId }. New files are owned by the Google account so they survive
 * recreating the journal; files owned by the journal id stay valid.
 */
export const ownerValue = identity => identity.accountId || identity.owner;
export const isOwnedBy = (file, identity) => Boolean(file.appProperties?.yomanOwner) && [identity.owner, identity.accountId].includes(file.appProperties.yomanOwner);

export const driveFile = id => api(`${DRIVE_FILES}/${encodeURIComponent(id)}?fields=id,name,appProperties,parents`);

export async function loadAccountId() {
    try {
        const about = await api('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)');
        return about.user?.permissionId ? `acct:${about.user.permissionId}` : null;
    } catch { return null; }
}

// Duplicates (e.g. two devices creating the same week) resolve to the most recently modified copy.
export async function findFile(week, identity) {
    const query = `name='${title(week)}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
    const result = await api(`${DRIVE_FILES}?q=${encodeURIComponent(query)}&fields=files(id,name,modifiedTime,appProperties,parents)&orderBy=modifiedTime%20desc&pageSize=100`);
    return (result.files || []).find(file => isOwnedBy(file, identity)) || null;
}

export async function readModel(file, week) {
    const result = await api(`${SHEETS_API}/${file.id}/values/${encodeURIComponent("'_portal_data'!A:A")}`);
    const values = (result.values || []).map(row => row[0]);
    if (values[0] !== 'yoman-gantt-v1' || values[1] !== week) throw new Error('קובץ השבוע אינו בפורמט של הפורטל.');
    return validateModel({ version: 1, week, activities: JSON.parse(values[2]), events: values.slice(3).filter(Boolean).map(value => JSON.parse(value)) }, week);
}

export async function folder(identity) {
    const query = `name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const result = await api(`${DRIVE_FILES}?q=${encodeURIComponent(query)}&fields=files(id,appProperties)&pageSize=100`);
    const existing = (result.files || []).find(file => isOwnedBy(file, identity));
    return existing || api(`${DRIVE_FILES}?fields=id`, jsonRequest('POST', { name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder', appProperties: { yomanOwner: ownerValue(identity) } }));
}

export const createSpreadsheet = body => api(SHEETS_API, jsonRequest('POST', body));
export const batchUpdate = (fileId, requests) => api(`${SHEETS_API}/${fileId}:batchUpdate`, jsonRequest('POST', { requests }));
export const updateFile = (fileId, query, body) => api(`${DRIVE_FILES}/${fileId}?${query}fields=id,name,appProperties,parents`, jsonRequest('PATCH', body));
