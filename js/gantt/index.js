import { state } from './state.js';
import { open, reset } from './sync.js';
import { scrollToFocus, setupView } from './view.js';

// Opening the tab loads the week first, so the view is only scrolled once the board has content.
export const show = () => open().then(() => requestAnimationFrame(scrollToFocus));
export { reset };
export const setup = setupView;
export const isSaving = () => Boolean(state.saving || state.busy);
