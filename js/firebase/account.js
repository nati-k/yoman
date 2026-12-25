import { STORAGE_KEYS } from '../config.js';
import { platform } from './usage.js';

// The user's own record in the management user table. Admin-only fields (role, blocked) are read here
// but only the admin portal changes them.
export const DETAIL_FIELDS = ['displayName', 'phone', 'position', 'note'];
export const DETAIL_LIMITS = { displayName: 80, phone: 20, position: 60, note: 500 };

let session = null;
let unsubscribe = null;
let account = null;
const listeners = new Set();

const readCache = () => {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.account) || '{}'); } catch { return {}; }
};

// Cached per Google account, so a blocked user is stopped on the next launch before Firebase loads.
export function cachedAccount(email) {
    return email ? readCache()[email.toLowerCase()] || null : null;
}

function remember(email, value) {
    if (!email) return;
    localStorage.setItem(STORAGE_KEYS.account, JSON.stringify({ ...readCache(), [email.toLowerCase()]: value }));
}

function pick(data = {}) {
    const value = { role: data.role === 'admin' ? 'admin' : 'user', blocked: data.blocked === true, gender: data.gender || '' };
    DETAIL_FIELDS.forEach(field => { value[field] = typeof data[field] === 'string' ? data[field] : ''; });
    return value;
}

function publish(next) {
    account = next;
    remember(session?.email, account);
    listeners.forEach(listener => listener(account));
}

export const getAccount = () => account;
export const onAccountChange = listener => listeners.add(listener);

export async function openAccount(active, { name, gender }) {
    session = active;
    const { sdk, db, uid, email } = session;
    const ref = sdk.doc(db, 'users', uid);
    const visit = { googleName: name || '', lastSeenAt: sdk.serverTimestamp(), lastPlatform: platform(), sessionCount: sdk.increment(1) };
    const snapshot = await sdk.getDoc(ref);
    if (snapshot.exists()) {
        // The address form chosen on this device is shared once, so the account carries it everywhere.
        const update = !snapshot.data().gender && gender ? { ...visit, gender } : visit;
        sdk.updateDoc(ref, update).catch(error => console.warn('Could not update the user record', error));
    } else {
        sdk.setDoc(ref, { ...visit, email, createdAt: sdk.serverTimestamp(), sessionCount: 1, ...(gender ? { gender } : {}) })
            .catch(error => console.warn('Could not create the user record', error));
    }
    unsubscribe?.();
    unsubscribe = sdk.onSnapshot(ref, next => { if (next.exists()) publish(pick(next.data())); }, error => console.warn('User record listener failed', error));
}

// Changes appear at once; Firestore keeps the write queued while offline.
export function saveAccount(changes) {
    if (!session) return false;
    const { sdk, db, uid } = session;
    publish({ ...(account || pick()), ...changes });
    sdk.updateDoc(sdk.doc(db, 'users', uid), { ...changes, updatedAt: sdk.serverTimestamp() })
        .catch(error => console.warn('Could not save the user details', error));
    return true;
}

export function closeAccount() {
    unsubscribe?.();
    unsubscribe = null;
    session = null;
    account = null;
    listeners.forEach(listener => listener(null));
}
