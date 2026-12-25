import { isEnabled } from './client.js';

// Every user action is recorded for management in the background. Recording never throws, never
// delays the action, and is a no-op when Firebase is not configured.
const MAX_QUEUED = 200;
const queue = [];
let session = null;
const sessionId = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');

export function platform() {
    const agent = navigator.userAgent;
    const device = /iPhone|iPad|iPod/.test(agent) ? 'ios' : /Android/.test(agent) ? 'android' : 'desktop';
    const standalone = navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
    return standalone ? `${device}-app` : device;
}

// Firestore rejects undefined values, so details go through JSON first.
const plain = details => JSON.parse(JSON.stringify(details ?? {}));

function write(record) {
    const { sdk, db, uid, email } = session;
    return sdk.addDoc(sdk.collection(db, 'usage'), {
        uid, email, action: record.action, details: record.details,
        at: sdk.serverTimestamp(), clientAt: record.clientAt, platform: platform(), sessionId
    }).catch(error => console.warn('Could not record usage', record.action, error));
}

export function track(action, details) {
    if (!isEnabled()) return Promise.resolve();
    let record;
    try { record = { action, details: plain(details), clientAt: new Date() }; } catch { return Promise.resolve(); }
    if (session) return write(record);
    if (queue.length < MAX_QUEUED) queue.push(record);
    return Promise.resolve();
}

// Wraps a write so it is recorded once it succeeds. describe runs first, while names are still current.
export function tracked(action, fn, describe = () => ({})) {
    return async (...args) => {
        let details = {};
        try { details = describe(...args); } catch (error) { console.warn('Could not describe action', action, error); }
        const result = await fn(...args);
        const resolved = typeof action === 'function' ? action(...args) : action;
        track(resolved, details);
        return result;
    };
}

export function startTracking(active) {
    session = active;
    queue.splice(0).forEach(write);
}

export function stopTracking() {
    session = null;
    queue.length = 0;
}
