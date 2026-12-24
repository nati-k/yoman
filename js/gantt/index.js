import { state } from './state.js';
import { open, reset } from './sync.js';
import { setupView } from './view.js';

export { open, reset };
export const setup = setupView;
export const isSaving = () => Boolean(state.saving || state.busy);
