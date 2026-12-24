const handlers = {};

// Buttons declare what they do with data-action="name"; one listener dispatches all clicks.
export function registerActions(map) {
    Object.assign(handlers, map);
}

export function initActions() {
    document.addEventListener('click', event => {
        const target = event.target.closest('[data-action]');
        if (!target || target.disabled) return;
        const handler = handlers[target.dataset.action];
        if (!handler) return;
        event.preventDefault();
        handler(target, event);
    });
}
