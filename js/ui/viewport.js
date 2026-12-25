// Pins the app shell to the part of the screen the user can actually see. On iPhone the on-screen keyboard
// and the browser toolbars change that area without the page scrolling, and anything positioned against the
// page then jumps; sizing the shell from the visual viewport keeps the header, content and tab bar steady.
export function initViewport() {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    if (!viewport) return;
    let frame = 0;
    const sync = () => {
        frame = 0;
        // Pinch-zoomed pages report a smaller viewport; the shell should not shrink with them.
        if (viewport.scale > 1.01) return;
        root.style.setProperty('--app-height', `${Math.round(viewport.height)}px`);
        root.style.setProperty('--app-top', `${Math.round(viewport.offsetTop)}px`);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(sync); };
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('orientationchange', schedule);
    sync();
}
