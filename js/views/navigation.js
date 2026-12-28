import { track } from '../firebase/index.js';
import { STORAGE_KEYS } from '../config.js';

const viewHooks = {};
let currentView = 'capture';
const ATTENDANCE_NEW_BADGE_DURATION = 7 * 24 * 60 * 60 * 1000;

export const getCurrentView = () => currentView;

export function onViewShown(view, hook) {
    viewHooks[view] = hook;
}

export function setView(view) {
    currentView = view;
    document.querySelectorAll('.view').forEach(section => section.classList.toggle('is-active', section.id === `view-${view}`));
    document.querySelectorAll('.nav-btn').forEach(button => {
        const isActive = button.dataset.view === view;
        button.classList.toggle('is-active', isActive);
        if (isActive) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    });
    document.querySelector('main').scrollTo({ top: 0, behavior: 'auto' });
    viewHooks[view]?.();
}

export function initNavigation() {
    const now = Date.now();
    let firstSeen = Number(localStorage.getItem(STORAGE_KEYS.attendanceNewSince));
    if (!Number.isFinite(firstSeen) || firstSeen <= 0 || firstSeen > now) {
        firstSeen = now;
        localStorage.setItem(STORAGE_KEYS.attendanceNewSince, String(firstSeen));
    }
    document.querySelector('[data-attendance-new]').hidden = now - firstSeen >= ATTENDANCE_NEW_BADGE_DURATION;

    document.querySelectorAll('.nav-btn').forEach(button => button.addEventListener('click', () => {
        setView(button.dataset.view);
        track('view_open', { view: button.dataset.view });
    }));
}
