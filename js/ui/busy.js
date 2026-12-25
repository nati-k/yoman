import { AuthExpiredError } from '../google/auth.js';
import { setSyncState } from './sync-status.js';
import { showToast } from './toast.js';

let queue = Promise.resolve();
let pendingCount = 0;

const lockButtons = locked => document.querySelectorAll('[data-busy-lock]').forEach(button => { button.disabled = locked; });
export const isBusy = () => pendingCount > 0;

/**
 * Runs writes one after another (never in parallel), shows sync status, and reports failures.
 * Buttons marked data-busy-lock are disabled while anything is pending. Resolves true on success.
 */
export function runWrite(task, { busyLabel = 'שומר...', success, failure = 'השמירה נכשלה' } = {}) {
    pendingCount++;
    lockButtons(true);
    const run = queue.then(async () => {
        setSyncState('busy', busyLabel);
        try {
            await task();
            setSyncState('ok', 'מסונכרן');
            if (success) showToast(success);
            return true;
        } catch (error) {
            console.error(error);
            setSyncState('error', 'שגיאת סנכרון');
            // A failure stays on screen long enough to read, and the header keeps showing the error state.
            showToast(error instanceof AuthExpiredError ? error.message : `${failure}: ${error.message}`, true, { duration: 7000 });
            return false;
        } finally {
            pendingCount--;
            if (!pendingCount) lockButtons(false);
        }
    });
    queue = run.catch(() => {});
    return run;
}
