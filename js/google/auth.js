import { CLIENT_ID, GOOGLE_SCOPES, STORAGE_KEYS } from '../config.js';

export class AuthExpiredError extends Error {
    constructor() {
        super('החיבור ל-Google פג. התחבר מחדש ונסה שוב.');
        this.name = 'AuthExpiredError';
    }
}

let accessToken = localStorage.getItem(STORAGE_KEYS.token);
let tokenExpiry = Number(localStorage.getItem(STORAGE_KEYS.tokenExpiry)) || 0;
let tokenClient = null;
let pending = null;
const expiredListeners = new Set();

export const getAccessToken = () => accessToken;

// Tokens saved before expiry tracking existed have no expiry; they are tried once and dropped on 401.
export function hasValidToken() {
    return Boolean(accessToken) && (!tokenExpiry || Date.now() < tokenExpiry - 60_000);
}

export function onAuthExpired(listener) {
    expiredListeners.add(listener);
}

export function clearToken() {
    accessToken = null;
    tokenExpiry = 0;
    localStorage.removeItem(STORAGE_KEYS.token);
    localStorage.removeItem(STORAGE_KEYS.tokenExpiry);
}

function expire() {
    clearToken();
    expiredListeners.forEach(listener => listener());
}

function ensureTokenClient() {
    if (tokenClient) return tokenClient;
    if (typeof google === 'undefined' || !google.accounts?.oauth2) {
        throw new Error('שירות ההתחברות של Google עדיין לא נטען. נסה שוב בעוד רגע.');
    }
    tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: GOOGLE_SCOPES,
        callback: response => {
            const handlers = pending;
            pending = null;
            if (response.error !== undefined) {
                handlers?.reject(new Error(response.error_description || response.error));
                return;
            }
            accessToken = response.access_token;
            tokenExpiry = Date.now() + Number(response.expires_in || 3600) * 1000;
            localStorage.setItem(STORAGE_KEYS.token, accessToken);
            localStorage.setItem(STORAGE_KEYS.tokenExpiry, String(tokenExpiry));
            handlers?.resolve(accessToken);
        },
        // Without this, a blocked or closed popup would leave the request hanging forever.
        error_callback: error => {
            const handlers = pending;
            pending = null;
            handlers?.reject(new Error(error?.type === 'popup_closed' ? 'חלון ההתחברות נסגר.' : 'לא ניתן לפתוח את חלון ההתחברות של Google.'));
        }
    });
    return tokenClient;
}

// Must run from a user gesture (click), otherwise the browser blocks the Google popup.
export function requestToken() {
    if (pending) return pending.promise;
    let client;
    try { client = ensureTokenClient(); } catch (error) { return Promise.reject(error); }
    let handlers;
    const promise = new Promise((resolve, reject) => { handlers = { resolve, reject }; });
    pending = { ...handlers, promise };
    try {
        client.requestAccessToken({ prompt: '' });
    } catch (error) {
        pending = null;
        handlers.reject(error);
    }
    return promise;
}

export async function googleFetch(url, options = {}) {
    if (!hasValidToken()) { expire(); throw new AuthExpiredError(); }
    const headers = new Headers(options.headers || {});
    headers.set('Authorization', `Bearer ${accessToken}`);
    const response = await fetch(url, { ...options, headers });
    if (response.status === 401) { expire(); throw new AuthExpiredError(); }
    return response;
}

export async function googleJson(url, options = {}, fallbackMessage = 'שגיאה בתקשורת עם Google') {
    const response = await googleFetch(url, options);
    const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.error?.message || `${fallbackMessage} (${response.status})`);
        error.status = response.status;
        throw error;
    }
    return data;
}

export const jsonRequest = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
