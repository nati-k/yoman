import { showToast } from '../ui/toast.js';

export const state = {
    owner: null, accountId: null, model: null, file: null, dirty: false, busy: false, timer: null, saving: null,
    day: new Date().getDay() % 5, exportFile: null, exportPromise: null, exportVersion: 0, exportError: false
};

// The view registers its renderers here, so sync logic can redraw without importing the view.
export const hooks = { render: () => {}, renderButtons: () => {} };

export const identity = () => ({ owner: state.owner, accountId: state.accountId });
export const draftKey = week => `yoman_gantt:${state.owner}:${week}`;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function persist() {
    try { localStorage.setItem(draftKey(state.model.week), JSON.stringify({ model: state.model, fileId: state.file?.id || null })); }
    catch { showToast('אין מקום לשמירת טיוטה במכשיר. השאר את הדף פתוח עד לסיום השמירה.', true); }
}

export function status(message, error = false) {
    const label = document.getElementById('gantt-status');
    if (label) { label.textContent = message; label.classList.toggle('is-error', error); }
}

export function reportError(error) {
    status(error.message, true);
    showToast(error.message, true);
    hooks.renderButtons();
}
