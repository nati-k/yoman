export const CLIENT_ID = '932856201818-iib66ik4b7eb7c8ajn3f97tfgb6e0q24.apps.googleusercontent.com';
export const GOOGLE_SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile';
export const PICKER_API_KEY = 'AIzaSyASu7KrtBLnFas-qFkNeVVEP1rPlzsNQbk';
export const PICKER_APP_ID = '932856201818';

export const SPREADSHEET_TITLE = 'יומן ליווי גנים';
export const DEFAULT_GARDENS = ['גן 1', 'גן 2', 'גן 3', 'גן 4', 'גן 5', 'גן 6'];

export const ATTENDANCE_SHEET = 'דוח נוכחות';
export const ABSENCES_SHEET = 'יומן היעדרויות';
export const HOURS_SHEET = 'שעות נוכחות';
export const SYSTEM_SHEETS = [ATTENDANCE_SHEET, ABSENCES_SHEET, HOURS_SHEET];

// Column layouts of the sheets. The id column links a garden row to its attendance row.
export const GARDEN_HEADERS = ['תאריך', 'תוכן העדכון', 'שעת רישום', 'דווח', 'פעילות', 'מזהה'];
// A garden left out of the monthly attendance report carries this mark in its sheet, right after the headers.
export const GARDEN_ATTENDANCE_COLUMN = GARDEN_HEADERS.length;
export const GARDEN_ATTENDANCE_OFF = 'לא בדוח נוכחות';
export const ATTENDANCE_HEADERS = ['יום', 'שעת כניסה', 'שעת יציאה', 'גן', 'נוספים - הערות', 'דווחה', 'מזהה מקור'];
export const ABSENCE_HEADERS = ['מתאריך', 'עד תאריך', 'סוג', 'הערה', 'מזהה'];
// The key is a month (YYYY-MM) for the month's default hours, or a day (YYYY-MM-DD) for one day's hours.
export const HOURS_HEADERS = ['תאריך', 'שעת כניסה', 'שעת יציאה'];

export const ACTIVITY_COLORS = {
    'מעטפת מקצועית': '#0f766e',
    'עבודה עם הורים וגמישות': '#2563eb',
    'מילוי טפסים': '#c2410c',
    'פיתוח תכנים': '#4d7c0f',
    'הכשרה ופיתוח צוותים': '#0e7490',
    'ממשקים וניהול': '#7c3aed'
};
export const ACTIVITIES = Object.keys(ACTIVITY_COLORS);
export const ABSENCE_COLOR = '#475569';

// Management backend (user table, usage log, admin portal). Journal data never goes here; it stays in
// Google Sheets. With an empty apiKey the app runs exactly as before, without Firebase.
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCKVZGOw0s81hVTtMd5L0UCjhnn11pvueI",
  authDomain: "field-activity-c17e6.firebaseapp.com",
  projectId: "field-activity-c17e6",
  storageBucket: "field-activity-c17e6.firebasestorage.app",
  messagingSenderId: "932856201818",
  appId: "1:932856201818:web:3c664e7600b959de344e63"
};

export const APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY = '';
export const FIREBASE_SDK_URL = 'https://www.gstatic.com/firebasejs/13.5.1';

export const STORAGE_KEYS = {
    token: 'yoman_access_token',
    tokenExpiry: 'yoman_token_expiry',
    tokenClientId: 'yoman_token_client_id',
    sheetId: 'yoman_sheet_id',
    draft: 'yoman_draft',
    lastGarden: 'yoman_last_garden',
    profile: 'yoman_profile',
    voice: 'yoman_voice',
    account: 'yoman_account',
    attendanceNewSince: 'yoman_attendance_new_since'
};

export const UNDO_DELAY_MS = 5000;
