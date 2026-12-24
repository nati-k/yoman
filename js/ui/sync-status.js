import { $ } from './dom.js';

export function setSyncState(state, message) {
    $('sync-dot').className = `sync-dot${state === 'busy' ? ' is-busy' : state === 'error' ? ' is-error' : ''}`;
    $('sync-status').textContent = message;
}
