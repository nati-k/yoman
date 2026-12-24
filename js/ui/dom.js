export const $ = id => document.getElementById(id);

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' };

export function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, char => HTML_ESCAPES[char]);
}

export function setPressed(element, isActive) {
    element.classList.toggle('is-active', isActive);
    element.setAttribute('aria-pressed', String(isActive));
}

export function emptyState(iconSvg, title, text) {
    return `<div class="empty-state"><div class="empty-state-ico">${iconSvg}</div><div class="empty-state-title">${escapeHtml(title)}</div><div class="empty-state-text">${escapeHtml(text)}</div></div>`;
}
