import { ATTENDANCE_SHEET, ABSENCES_SHEET, HOURS_SHEET } from '../config.js';

export const createId = prefix => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
export const normalizeCell = value => String(value ?? '').replace(/\r\n/g, '\n').trim();
const isYes = value => value === 'כן' || value === 'TRUE';
const yesNo = value => (value ? 'כן' : 'לא');

export const GARDEN_LAST_COLUMN = 'F';
export const ATTENDANCE_LAST_COLUMN = 'G';
export const ABSENCE_LAST_COLUMN = 'E';
export const HOURS_LAST_COLUMN = 'C';

// Garden sheet: תאריך | תוכן העדכון | שעת רישום | דווח | פעילות | מזהה
export const entryFromRow = (row, rowNumber, gardenId) => ({
    id: normalizeCell(row[5]), gardenId, date: row[0] || '', text: row[1] || '', timestamp: row[2] || '',
    reported: isYes(row[3]), activity: row[4] || '', rowNumber, legacy: false
});
export const entryToRow = entry => [entry.date, entry.text, entry.timestamp, yesNo(entry.reported), entry.activity || '', entry.id];

// Attendance sheet: יום | שעת כניסה | שעת יציאה | גן | נוספים - הערות | דווחה | מזהה מקור
export const attendanceFromRow = (row, rowNumber) => ({
    date: row[0] || '', entryTime: row[1] || '', exitTime: row[2] || '', garden: row[3] || '', extras: row[4] || '',
    reported: isYes(row[5]), sourceKey: normalizeCell(row[6]), rowNumber, legacy: false
});
export const attendanceToRow = item => [item.date, item.entryTime, item.exitTime, item.garden, item.extras, yesNo(item.reported), item.sourceKey];

// Absences sheet: מתאריך | עד תאריך | סוג | הערה | מזהה
export const absenceFromRow = (row, rowNumber) => ({
    from: row[0] || '', to: row[1] || '', type: row[2] || '', note: row[3] || '', id: normalizeCell(row[4]), rowNumber
});
export const absenceToRow = absence => [absence.from, absence.to, absence.type, absence.note, absence.id];

// Attendance hours sheet: תאריך | שעת כניסה | שעת יציאה
export const hoursFromRow = (row, rowNumber) => ({ key: normalizeCell(row[0]), entryTime: normalizeCell(row[1]), exitTime: normalizeCell(row[2]), rowNumber });
export const hoursToRow = hours => [hours.key, hours.entryTime, hours.exitTime];

// Items whose id is not yet written to the sheet ("legacy") are matched by their content instead.
export const entryMatcher = entry => row => (entry.legacy
    ? !normalizeCell(row[5]) && normalizeCell(row[0]) === normalizeCell(entry.date) && normalizeCell(row[1]) === normalizeCell(entry.text) && normalizeCell(row[2]) === normalizeCell(entry.timestamp)
    : normalizeCell(row[5]) === entry.id);

export const attendanceMatcher = item => row => (item.legacy
    ? !normalizeCell(row[6]) && normalizeCell(row[0]) === normalizeCell(item.date) && normalizeCell(row[3]) === normalizeCell(item.garden) && normalizeCell(row[4]) === normalizeCell(item.extras)
    : normalizeCell(row[6]) === item.sourceKey);

export const absenceMatcher = absence => row => normalizeCell(row[4]) === absence.id;

export const attendanceTarget = item => ({ sheet: ATTENDANCE_SHEET, lastColumn: ATTENDANCE_LAST_COLUMN, rowNumber: item.rowNumber, isMatch: attendanceMatcher(item) });
export const hoursTarget = hours => ({ sheet: HOURS_SHEET, lastColumn: HOURS_LAST_COLUMN, rowNumber: hours.rowNumber, isMatch: row => normalizeCell(row[0]) === hours.key });
export const absenceTarget = absence => ({ sheet: ABSENCES_SHEET, lastColumn: ABSENCE_LAST_COLUMN, rowNumber: absence.rowNumber, isMatch: absenceMatcher(absence) });
export const entryTarget = (entry, sheet) => ({ sheet, lastColumn: GARDEN_LAST_COLUMN, rowNumber: entry.rowNumber, isMatch: entryMatcher(entry) });
