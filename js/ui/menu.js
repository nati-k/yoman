// Overflow menus: markup is <div class="card-menu"><button data-menu-toggle>…</button><div class="menu-pop">…</div></div>.
export function closeMenus(except = null) {
    document.querySelectorAll('.card-menu.is-open').forEach(menu => {
        if (menu === except) return;
        menu.classList.remove('is-open');
        menu.querySelector('[data-menu-toggle]')?.setAttribute('aria-expanded', 'false');
    });
}

export function initMenus() {
    document.addEventListener('click', event => {
        const toggle = event.target.closest('[data-menu-toggle]');
        if (!toggle) { closeMenus(); return; }
        const menu = toggle.closest('.card-menu');
        const willOpen = !menu.classList.contains('is-open');
        closeMenus(menu);
        menu.classList.toggle('is-open', willOpen);
        toggle.setAttribute('aria-expanded', String(willOpen));
        if (willOpen) menu.querySelector('.menu-pop button')?.focus();
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        const open = document.querySelector('.card-menu.is-open');
        if (!open) return;
        closeMenus();
        open.querySelector('[data-menu-toggle]')?.focus();
    });
}
