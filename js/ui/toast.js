import { $ } from './dom.js';

let hideTimer = null;

// The optional action renders a button (e.g. "undo") inside the toast; it fires at most once.
export function showToast(message, isError = false, { actionLabel, onAction, duration = 3200 } = {}) {
    const toast = $('toast');
    const text = $('toast-text');
    const action = $('toast-action');
    text.textContent = message;
    // Re-setting the live region text makes screen readers announce every toast, even repeated ones.
    $('live-region').textContent = '';
    requestAnimationFrame(() => { $('live-region').textContent = message; });
    toast.classList.toggle('is-error', isError);
    toast.hidden = false;
    action.hidden = !actionLabel;
    action.onclick = null;
    if (actionLabel) {
        action.textContent = actionLabel;
        action.onclick = () => {
            action.onclick = null;
            hideToast();
            onAction?.();
        };
    }
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideToast, duration);
}

export function hideToast() {
    clearTimeout(hideTimer);
    $('toast').hidden = true;
    $('toast-action').onclick = null;
}
