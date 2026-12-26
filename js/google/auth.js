import { CLIENT_ID, GOOGLE_SCOPES, STORAGE_KEYS } from '../config.js';

if (localStorage.getItem(STORAGE_KEYS.tokenClientId) !== CLIENT_ID) {
    localStorage.removeItem(STORAGE_KEYS.token);
    localStorage.removeItem(STORAGE_KEYS.tokenExpiry);
    localStorage.setItem(STORAGE_KEYS.tokenClientId, CLIENT_ID);
}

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
let redirectError = null;
const expiredListeners = new Set();

const OAUTH_STATE_KEY = 'yoman_oauth_state';

export const getAccessToken = () => accessToken;

// Tokens saved before expiry tracking existed have no expiry; they are tried once and dropped on 401.
export function hasValidToken() {
    return Boolean(accessToken) && (!tokenExpiry || Date.now() < tokenExpiry - 60_000);
}

// A home-screen web app on iPhone cannot open the Google popup, so it signs in by full-page redirect.
export const usesRedirectLogin = () => navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;

// Returns and clears the message of a failed redirect sign-in, if the page was opened by one.
export function takeRedirectError() {
    const message = redirectError;
    redirectError = null;
    return message;
}

function redirectToGoogle() {
    const state = typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(OAUTH_STATE_KEY, state);
    const params = new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: location.origin + location.pathname.replace(/index\.html$/, ''),
        response_type: 'token',
        scope: GOOGLE_SCOPES,
        include_granted_scopes: 'true',
        state
    });
    location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
    // The page is about to be replaced, so this sign-in never settles here.
    return new Promise(() => {});
}

function storeToken(token, expiresIn) {
    accessToken = token;
    tokenExpiry = Date.now() + Number(expiresIn || 3600) * 1000;
    localStorage.setItem(STORAGE_KEYS.token, accessToken);
    localStorage.setItem(STORAGE_KEYS.tokenExpiry, String(tokenExpiry));
}

// Picks up the token Google puts in the URL fragment when it sends the user back after a redirect sign-in.
function consumeRedirectResult() {
    if (!/[#&](access_token|error)=/.test(location.hash)) return;
    const params = new URLSearchParams(location.hash.slice(1));
    const expected = localStorage.getItem(OAUTH_STATE_KEY);
    // Fragments that did not come from our own sign-in request are ignored.
    if (!expected || params.get('state') !== expected) return;
    localStorage.removeItem(OAUTH_STATE_KEY);
    history.replaceState(null, '', location.pathname + location.search);
    if (params.get('error')) {
        redirectError = params.get('error') === 'access_denied' ? 'ההתחברות בוטלה.' : `שגיאת התחברות: ${params.get('error')}`;
        return;
    }
    storeToken(params.get('access_token'), params.get('expires_in'));
}
consumeRedirectResult();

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
            storeToken(response.access_token, response.expires_in);
            handlers?.resolve(accessToken);
        },
        // Without this, a blocked or closed popup would leave the request hanging forever.
        error_callback: error => {
            const handlers = pending;
            pending = null;
            // Some browsers refuse the popup; the redirect sign-in still works there.
            if (error?.type === 'popup_failed_to_open') { redirectToGoogle(); return; }
            handlers?.reject(new Error(error?.type === 'popup_closed' ? 'חלון ההתחברות נסגר.' : 'לא ניתן לפתוח את חלון ההתחברות של Google.'));
        }
    });
    return tokenClient;
}

// Must run from a user gesture (click), otherwise the browser blocks the Google popup.
export function requestToken() {
    if (usesRedirectLogin()) return redirectToGoogle();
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

export const getGoogleUserInfo = () => googleJson('https://www.googleapis.com/oauth2/v3/userinfo');

export const jsonRequest = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
