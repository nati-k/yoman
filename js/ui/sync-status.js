import { $ } from './dom.js';

let state = 'ok';
let message = 'מסונכרן';
let savedAt = null;
let timer = null;

function savedLabel() {
    const minutes = Math.floor((Date.now() - savedAt) / 60000);
    if (minutes < 1) return 'נשמר עכשיו';
    if (minutes === 1) return 'נשמר לפני דקה';
    if (minutes < 60) return `נשמר לפני ${minutes} דקות`;
    return 'מסונכרן';
}

function paint() {
    const offline = navigator.onLine === false;
    const shown = offline ? 'אין חיבור. מה שנכתב נשמר במכשיר' : state === 'ok' && savedAt ? savedLabel() : message;
    $('sync-dot').className = `sync-dot${offline || state === 'error' ? ' is-error' : state === 'busy' ? ' is-busy' : ''}`;
    $('sync-status').textContent = shown;
}

export function setSyncState(next, text) {
    state = next;
    message = text;
    if (next === 'ok') savedAt = Date.now();
    paint();
}

// The "saved a minute ago" wording and the offline notice keep themselves current.
export function initSyncStatus() {
    window.addEventListener('online', paint);
    window.addEventListener('offline', paint);
    clearInterval(timer);
    timer = setInterval(paint, 30000);
    paint();
}
