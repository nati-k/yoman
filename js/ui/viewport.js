// Pins the app shell to the part of the screen the user can actually see. On iPhone the on-screen keyboard
// and the browser toolbars change that area without the page scrolling, and anything positioned against the
// page then jumps; sizing the shell from the visual viewport keeps the header, content and tab bar steady.
export function initViewport() {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    if (!viewport) return;
    let frame = 0;
    let resumeTimer = 0;
    const sync = () => {
        frame = 0;
        // Pinch-zoomed pages report a smaller viewport; the shell should not shrink with them.
        if (viewport.scale > 1.01) return;
        const standalone = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
        const editing = document.activeElement?.matches?.('textarea, input:not([type="checkbox"]):not([type="radio"]), [contenteditable="true"]');
        const useWindow = standalone && !editing && window.innerHeight > viewport.height;
        root.style.setProperty('--app-height', `${Math.round(useWindow ? window.innerHeight : viewport.height)}px`);
        root.style.setProperty('--app-top', `${Math.round(useWindow ? 0 : viewport.offsetTop)}px`);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(sync); };
    const resume = () => {
        schedule();
        clearTimeout(resumeTimer);
        resumeTimer = setTimeout(schedule, 300);
    };
    viewport.addEventListener('resize', () => { schedule(); revealSoon(); });
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('orientationchange', resume);
    window.addEventListener('pageshow', resume);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resume(); });
    sync();
}

const EDITABLE = 'textarea, input[type="text"], input[type="search"], input:not([type])';
let revealTimer = 0;

// iPhone can leave a focused field above the visible area or under the sticky save bar after the keyboard
// shrinks the shell. Once the size settles, scroll the field into the remaining visible area.
export function revealFocusedField() {
    const field = document.activeElement;
    const main = field?.closest?.('main');
    if (!main || !field.matches(EDITABLE)) return;
    const area = main.getBoundingClientRect();
    const saveBar = main.querySelector('.save-bar:not([hidden])');
    const bottom = Math.min(area.bottom, saveBar?.getBoundingClientRect().top ?? area.bottom) - 12;
    const box = field.getBoundingClientRect();
    if (box.top < area.top + 12 || box.bottom > bottom) {
        main.scrollTop += box.top - area.top - 12;
    }
}

function revealSoon() {
    clearTimeout(revealTimer);
    revealTimer = setTimeout(() => requestAnimationFrame(revealFocusedField), 250);
}

document.addEventListener('focusin', event => { if (event.target.matches?.(EDITABLE)) revealSoon(); });
