import { track } from '../firebase/index.js';

const viewHooks = {};
let currentView = 'capture';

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
    document.querySelectorAll('.nav-btn').forEach(button => button.addEventListener('click', () => {
        setView(button.dataset.view);
        track('view_open', { view: button.dataset.view });
    }));
}
