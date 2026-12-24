import { AuthExpiredError, clearToken, hasValidToken, onAuthExpired, requestToken } from './google/auth.js';
import { setSpreadsheetId } from './google/sheets.js';
import { onStoreChange, openJournal, resetStore, store } from './data/repository.js';
import { initActions, registerActions } from './ui/actions.js';
import { isBusy } from './ui/busy.js';
import { openDialog } from './ui/dialog.js';
import { $ } from './ui/dom.js';
import { hydrateIcons } from './ui/icons.js';
import { initMenus } from './ui/menu.js';
import { showToast } from './ui/toast.js';
import { initCalendar } from './views/calendar.js';
import { initCapture, renderCapture } from './views/capture.js';
import { initGardensSheet, renderGardensSheet } from './views/gardens-sheet.js';
import { getCurrentView, initNavigation, onViewShown, setView } from './views/navigation.js';
import { commitPendingDeletion, initReports, renderReports, resetReports } from './views/reports.js';
import * as gantt from './gantt/index.js';

function showScreen(name) {
    ['auth', 'loading', 'app'].forEach(screen => { $(`${screen}-screen`).hidden = screen !== name; });
}

async function loadApp() {
    showScreen('loading');
    try {
        const opened = await openJournal({
            confirmCreate: () => openDialog({
                title: 'לא נמצא קובץ נתונים',
                text: "לא נמצא בדרייב קובץ בשם 'יומן ליווי גנים'. האם ליצור קובץ חדש עם 6 גנים לדוגמה?",
                confirmLabel: 'צור קובץ'
            })
        });
        if (!opened) { await logout(); return; }
        $('reconnect-banner').hidden = true;
        showScreen('app');
    } catch (error) {
        console.error(error);
        showScreen('auth');
        if (error instanceof AuthExpiredError) return;
        if (error.message?.includes('Failed to fetch')) showToast('שגיאת תקשורת. ייתכן שחוסמי פרסומות חוסמים את הגישה ל-Google', true);
        else showToast(`שגיאה מול Google: ${error.message}`, true);
    }
}

async function login() {
    try {
        await requestToken();
    } catch (error) {
        showToast(`שגיאת התחברות: ${error.message}`, true);
        return;
    }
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
    if (!store.gardens.length) await loadApp();
    else showToast('החיבור חודש. אפשר לנסות שוב את הפעולה.');
}

async function logout() {
    if (gantt.isSaving() || isBusy()) {
        showToast('השמירה בדרייב עדיין מתבצעת. נסה להתנתק בסיום השמירה.', true);
        return;
    }
    await commitPendingDeletion();
    gantt.reset();
    resetReports();
    resetStore();
    clearToken();
    setSpreadsheetId(null);
    $('reconnect-banner').hidden = true;
    setView('capture');
    showScreen('auth');
}

function renderAll() {
    renderCapture();
    if (getCurrentView() === 'reports') renderReports();
    renderGardensSheet();
}

function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register('sw.js').catch(error => console.warn('Service worker registration failed', error));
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
    initNavigation();
    initCapture();
    initCalendar();
    initReports();
    initGardensSheet();
    gantt.setup();

    onStoreChange(renderAll);
    onViewShown('reports', renderReports);
    onViewShown('gantt', gantt.open);
    // An expired session keeps the user on the current screen; they reconnect with one click.
    onAuthExpired(() => {
        if (!$('app-screen').hidden) $('reconnect-banner').hidden = false;
    });
    registerActions({ login, logout, reconnect });

    if (hasValidToken()) loadApp();
    else showScreen('auth');
    registerServiceWorker();
}

boot();
