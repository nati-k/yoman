import { state } from './state.js';
import { open, reset } from './sync.js';
import { setupView } from './view.js';

export const show = () => open();
export { reset };
export const setup = setupView;
export const isSaving = () => Boolean(state.saving || state.busy);
