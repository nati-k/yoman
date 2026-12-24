import { $ } from './dom.js';

// Native <dialog> gives Escape-to-close, focus trapping and correct stacking above other modals.
export function openDialog({ title, text, confirmLabel = 'אישור', danger = false, inputValue = null }) {
    return new Promise(resolve => {
        const dialog = $('dialog');
        const input = $('dialog-input');
        const confirmBtn = $('dialog-confirm');
        const cancelBtn = $('dialog-cancel');
        const form = $('dialog-form');
        const hasInput = inputValue !== null;

        $('dialog-title').textContent = title;
        $('dialog-text').textContent = text || '';
        $('dialog-text').hidden = !text;
        input.hidden = !hasInput;
        input.value = inputValue ?? '';
        confirmBtn.textContent = confirmLabel;
        confirmBtn.className = danger ? 'btn-danger' : 'btn';

        let result = null;
        const onSubmit = event => {
            event.preventDefault();
            result = hasInput ? input.value.trim() : true;
            dialog.close();
        };
        const onCancel = () => dialog.close();
        const onBackdrop = event => { if (event.target === dialog) dialog.close(); };
        const onClose = () => {
            form.removeEventListener('submit', onSubmit);
            cancelBtn.removeEventListener('click', onCancel);
            dialog.removeEventListener('click', onBackdrop);
            resolve(result);
        };
        form.addEventListener('submit', onSubmit);
        cancelBtn.addEventListener('click', onCancel);
        dialog.addEventListener('click', onBackdrop);
        dialog.addEventListener('close', onClose, { once: true });
        dialog.showModal();
        (hasInput ? input : confirmBtn).focus();
    });
}
