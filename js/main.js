import { AuthExpiredError, clearToken, getAccessToken, hasValidToken, onAuthExpired, requestToken, takeRedirectError, usesRedirectLogin } from './google/auth.js';
import { pickSpreadsheet } from './google/picker.js';
import { setSpreadsheetId } from './google/sheets.js';
import { onStoreChange, openJournal, resetStore, store } from './data/repository.js';
import { initActions, registerActions } from './ui/actions.js';
import { isBusy } from './ui/busy.js';
import { openDialog } from './ui/dialog.js';
import { $ } from './ui/dom.js';
import { hydrateIcons } from './ui/icons.js';
import { initMenus } from './ui/menu.js';
import { cachedAccount, initManagement, onAccountChange, startManagement, stopManagement, track } from './firebase/index.js';
import { clearProfile, getProfile, initProfile, loadProfile } from './ui/profile.js';
import { getGender, hasChosenGender } from './ui/voice.js';
import { initSyncStatus } from './ui/sync-status.js';
import { initViewport } from './ui/viewport.js';
import { showToast } from './ui/toast.js';
import { initCalendar } from './views/calendar.js';
import { initCapture, renderCapture } from './views/capture.js';
import { initGardensSheet, renderGardensSheet } from './views/gardens-sheet.js';
import { getCurrentView, initNavigation, onViewShown, setView } from './views/navigation.js';
import { commitPendingDeletion, initReports, renderReports, resetReports } from './views/reports.js';
import * as gantt from './gantt/index.js';
import { initAttendance, renderAttendance } from './attendance/view.js';

// A user blocked by an admin sees only a "no access" screen. Remembered per account so it holds on the
// next launch even before the management backend answers.
let blocked = false;
const AUTO_RECONNECT_KEY = 'yoman_auto_reconnect_attempted';

function showScreen(name) {
    ['auth', 'loading', 'app', 'blocked'].forEach(screen => { $(`${screen}-screen`).hidden = screen !== name; });
}

function setBlocked(value) {
    if (value === blocked) return;
    blocked = value;
    if (blocked) {
        track('blocked_open');
        ['profile-sheet', 'gardens-sheet', 'att-day-sheet'].forEach(id => $(id)?.close());
        if (!$('app-screen').hidden) showScreen('blocked');
    } else if (!$('blocked-screen').hidden) {
        showScreen('app');
    }
}

async function loadApp() {
    $('loading-text').textContent = 'טוען את היומן...';
    showScreen('loading');
    blocked = cachedAccount(getProfile().email)?.blocked === true;
    try {
        const opened = await openJournal({
            selectSpreadsheet: async () => pickSpreadsheet('בחרי את קובץ היומן שלך'),
            confirmCreate: async () => {
                const create = await openDialog({
                    title: 'יצירת קובץ יומן',
                    text: 'לא נבחר קובץ יומן קיים. האם ליצור קובץ חדש עם 6 גנים לדוגמה?',
                    confirmLabel: 'צור קובץ'
                });
                if (create) track('journal_create');
                return create;
            }
        });
        if (!opened) { await logout(); return; }
        if (!hasValidToken()) throw new AuthExpiredError();
        sessionStorage.removeItem(AUTO_RECONNECT_KEY);
        $('reconnect-banner').hidden = true;
        showScreen(blocked ? 'blocked' : 'app');
        track(blocked ? 'blocked_open' : 'app_open', { view: getCurrentView() });
        loadProfile().then(() => startManagement({ ...getProfile(), gender: hasChosenGender() ? getGender() : '' }));
    } catch (error) {
        console.error(error);
        showScreen('auth');
        if (error instanceof AuthExpiredError) {
            if (usesRedirectLogin() && !sessionStorage.getItem(AUTO_RECONNECT_KEY)) {
                sessionStorage.setItem(AUTO_RECONNECT_KEY, '1');
                login();
            } else showToast(error.message, true);
            return;
        }
        if (error.message?.includes('Failed to fetch')) showToast('שגיאת תקשורת. ייתכן שחוסמי פרסומות חוסמים את הגישה ל-Google', true);
        else showToast(`שגיאה מול Google: ${error.message}`, true);
    }
}

async function login() {
    if (usesRedirectLogin()) { $('loading-text').textContent = 'מעביר ל-Google...'; showScreen('loading'); }
    try {
        await requestToken();
    } catch (error) {
        showScreen('auth');
        showToast(`שגיאת התחברות: ${error.message}`, true);
        return;
    }
    track('login');
    await loadApp();
}

async function reconnect() {
    try {
        await requestToken();
    } catch (error) {
        showToast(`שגיאת התחברות: ${error.message}`, true);
        return;
    }
    $('reconnect-banner').hidden = true;
    track('reconnect');
    if (!store.gardens.length) await loadApp();
    else showToast('החיבור חודש. אפשר לנסות שוב את הפעולה.');
}

async function logout() {
    $('profile-sheet').close();
    if (gantt.isSaving() || isBusy()) {
        showToast('השמירה בדרייב עדיין מתבצעת. נסה להתנתק בסיום השמירה.', true);
        return;
    }
    await commitPendingDeletion();
    stopManagement();
    blocked = false;
    clearProfile();
    gantt.reset();
    resetReports();
    resetStore();
    clearToken();
    sessionStorage.removeItem(AUTO_RECONNECT_KEY);
    setSpreadsheetId(null);
    $('reconnect-banner').hidden = true;
    setView('capture');
    showScreen('auth');
}

function renderAll() {
    renderCapture();
    if (getCurrentView() === 'reports') renderReports();
    if (getCurrentView() === 'attendance') renderAttendance();
    renderGardensSheet();
}

function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
        .then(registration => registration.update())
        .catch(error => console.warn('Service worker registration/update failed', error));
    navigator.serviceWorker.ready.then(registration => {
        const urls = [location.href.split('#')[0], ...performance.getEntriesByType('resource').map(entry => entry.name)]
            .filter(url => new URL(url).origin === location.origin);
        registration.active?.postMessage({ type: 'precache', urls });
    });
}

function boot() {
    hydrateIcons();
    initActions();
    initMenus();
    initViewport();
    initSyncStatus();
    initProfile();
    initNavigation();
    initCapture();
    initCalendar();
    initReports();
    initGardensSheet();
    initAttendance();
    gantt.setup();

    onStoreChange(renderAll);
    onViewShown('reports', renderReports);
    onViewShown('gantt', gantt.show);
    onViewShown('attendance', renderAttendance);
    // An expired session keeps the user on the current screen; they reconnect with one click.
    onAuthExpired(() => {
        if (!$('app-screen').hidden) $('reconnect-banner').hidden = false;
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && !$('app-screen').hidden && !hasValidToken()) {
            $('reconnect-banner').hidden = false;
        }
    });
    registerActions({ login, logout, reconnect });
    initManagement();
    onAccountChange(account => { if (account) setBlocked(account.blocked); });

    const redirectError = takeRedirectError();
    if (hasValidToken()) loadApp();
    else if (!redirectError && getAccessToken() && usesRedirectLogin() && !sessionStorage.getItem(AUTO_RECONNECT_KEY)) {
        sessionStorage.setItem(AUTO_RECONNECT_KEY, '1');
        login();
    } else showScreen('auth');
    if (redirectError) showToast(redirectError, true);
    registerServiceWorker();
}

boot();
