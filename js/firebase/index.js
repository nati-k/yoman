import { closeAccount, openAccount } from './account.js';
import { connect, disconnect, isEnabled } from './client.js';
import { startTracking, stopTracking, track } from './usage.js';

export { isEnabled } from './client.js';
export { track, tracked } from './usage.js';
export { cachedAccount, getAccount, onAccountChange, saveAccount, DETAIL_FIELDS, DETAIL_LIMITS } from './account.js';

const RESUME_AFTER_MS = 30 * 60 * 1000;
let starting = null;
let hiddenAt = 0;

// Connects the signed-in user to the management backend. Failures are only logged: the journal must
// behave exactly the same with or without it.
export function startManagement(profile) {
    if (!isEnabled()) return Promise.resolve();
    const run = (async () => {
        try {
            const session = await connect(profile.email);
            // A logout while connecting must not leave this user tracked.
            if (!session || starting !== run) return;
            startTracking(session);
            await openAccount(session, profile);
        } catch (error) {
            console.warn('Management backend unavailable', error);
        }
    })();
    starting = run;
    return run;
}

// The logout record is queued before signing out; signing out waits briefly so it can reach the server.
export function stopManagement() {
    if (!isEnabled()) return;
    const recorded = track('logout');
    const pending = starting;
    starting = null;
    stopTracking();
    closeAccount();
    Promise.race([Promise.all([recorded, pending]), new Promise(resolve => setTimeout(resolve, 1500))])
        .then(() => disconnect())
        .catch(error => console.warn('Could not sign out of the management backend', error));
}

export function initManagement() {
    if (!isEnabled()) return;
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
        if (hiddenAt && Date.now() - hiddenAt >= RESUME_AFTER_MS) track('app_resume', { awayMinutes: Math.round((Date.now() - hiddenAt) / 60000) });
        hiddenAt = 0;
    });
}
