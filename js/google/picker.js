import { PICKER_API_KEY, PICKER_APP_ID } from '../config.js';
import { getAccessToken } from './auth.js';

let pickerApiPromise = null;

function loadPickerApi() {
    if (window.google?.picker) return Promise.resolve();
    if (pickerApiPromise) return pickerApiPromise;

    pickerApiPromise = new Promise((resolve, reject) => {
        let settled = false;
        let timeout;
        const finish = (error = null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            if (error) {
                pickerApiPromise = null;
                reject(error);
            } else if (window.google?.picker) {
                resolve();
            } else {
                pickerApiPromise = null;
                reject(new Error('שירות בחירת הקבצים של Google לא נטען.'));
            }
        };
        const loadModule = () => {
            if (!window.gapi?.load) {
                finish(new Error('שירות בחירת הקבצים של Google לא נטען.'));
                return;
            }
            window.gapi.load('picker', {
                callback: () => finish(),
                onerror: () => finish(new Error('שירות בחירת הקבצים של Google לא נטען.')),
                timeout: 10000,
                ontimeout: () => finish(new Error('טעינת שירות בחירת הקבצים של Google נמשכה זמן רב מדי.'))
            });
        };
        const script = document.createElement('script');
        script.src = 'https://apis.google.com/js/api.js';
        script.async = true;
        script.onerror = () => finish(new Error('לא ניתן לטעון את שירות בחירת הקבצים של Google.'));
        script.onload = loadModule;
        timeout = setTimeout(() => finish(new Error('טעינת שירות בחירת הקבצים של Google נמשכה זמן רב מדי.')), 15000);
        document.head.append(script);
    });

    return pickerApiPromise;
}

export async function pickSpreadsheet(title) {
    if (!PICKER_API_KEY) throw new Error('בחירת קובץ Google עדיין לא הוגדרה בפרויקט.');
    const token = getAccessToken();
    if (!token) throw new Error('יש להתחבר מחדש ל-Google לפני בחירת קובץ.');
    await loadPickerApi();

    return new Promise((resolve, reject) => {
        const picker = window.google.picker;
        const view = new picker.DocsView(picker.ViewId.SPREADSHEETS);
        view.setIncludeFolders(false);
        const instance = new picker.PickerBuilder()
            .setAppId(PICKER_APP_ID)
            .setDeveloperKey(PICKER_API_KEY)
            .setOAuthToken(token)
            .setOrigin(`${location.protocol}//${location.host}`)
            .setTitle(title)
            .addView(view)
            .setCallback(data => {
                if (data.action === picker.Action.CANCEL) {
                    resolve(null);
                    return;
                }
                if (data.action === picker.Action.LOADED) return;
                if (data.action !== picker.Action.PICKED) {
                    reject(new Error('Google לא הצליח לפתוח את בחירת הקבצים.'));
                    return;
                }
                const [file] = data[picker.Response.DOCUMENTS] || [];
                if (!file?.[picker.Document.ID]) {
                    reject(new Error('Google לא החזיר את הקובץ שנבחר.'));
                    return;
                }
                resolve({
                    id: file[picker.Document.ID],
                    name: file[picker.Document.NAME],
                    mimeType: file[picker.Document.MIME_TYPE]
                });
            })
            .build();
        instance.setVisible(true);
    });
}
