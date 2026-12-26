import { store } from '../data/repository.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showToast } from '../ui/toast.js';
import { DAYS, DAY_END, DAY_START, SLOTS_PER_DAY, SLOT_MINUTES, SLOT_PIXELS, iso, lanes, minutes, shift, shortDate, time } from './model.js';
import { hooks, isIOS, reportError, state } from './state.js';
import { copyPrevious, download, flush, loadWeek, mutate, open, selectExistingFile } from './sync.js';

const html = value => escapeHtml(value);
const gardenNames = () => store.gardens.map(garden => garden.name);
const FREE_TEXT = '__free_text__';

function renderButtons() {
    const blocked = state.busy || Boolean(state.saving) || !state.model;
    document.querySelectorAll('#view-gantt button, #view-gantt input').forEach(button => { button.disabled = blocked; });
    ['gantt-download', 'gantt-drive'].forEach(id => { document.getElementById(id).disabled = blocked || (!state.file && !state.dirty); });
    const downloadButton = document.getElementById('gantt-download');
    if (isIOS() && state.model && !state.exportFile && !state.exportError) downloadButton.disabled = true;
    const selectFileButton = document.getElementById('gantt-select-file');
    selectFileButton.hidden = !state.model || Boolean(state.file);
    selectFileButton.disabled = blocked;
    document.getElementById('gantt-copy').hidden = Boolean(state.file || state.model?.events.length);
    const retry = document.getElementById('gantt-retry');
    retry.hidden = Boolean(state.model && !state.dirty);
    retry.disabled = state.busy || Boolean(state.saving);
}

function eventMarkup(event, layout, model) {
    const activity = model.activities.find(item => item.id === event.activity);
    const description = [activity.name, event.place, `${time(event.start)}–${time(event.end)}`, event.text].filter(Boolean).join(' | ');
    const style = `--event-color:${activity.color};top:${(event.start - DAY_START) / SLOT_MINUTES * SLOT_PIXELS}px;height:${(event.end - event.start) / SLOT_MINUTES * SLOT_PIXELS}px;inset-inline-start:${event.lane / layout.count * 100}%;width:${100 / layout.count}%`;
    const id = html(event.id);
    return `<div class="gantt-event${event.end - event.start <= SLOT_MINUTES ? ' is-compact' : ''}" style="${style}" data-event="${id}">`
        + `<button class="gantt-event-edit" type="button" data-edit="${id}" title="${html(description)}" aria-label="${html(description)}"><strong>${html(event.place || activity.name)}</strong><span class="gantt-event-time" dir="ltr">${time(event.start)}–${time(event.end)}</span><span class="gantt-event-detail">${html(event.place ? activity.name : event.text)}</span></button>`
        + `<button class="gantt-resize gantt-resize-start" type="button" title="שינוי שעת התחלה" aria-label="שינוי שעת התחלה" data-resize="start" data-event-id="${id}"></button>`
        + `<button class="gantt-resize gantt-resize-end" type="button" title="שינוי שעת סיום" aria-label="שינוי שעת סיום" data-resize="end" data-event-id="${id}"></button>`
        + `<button class="gantt-move" type="button" title="הזזת פעילות" aria-label="הזזת פעילות" data-move="${id}">${icon('grip-vertical')}</button></div>`;
}

function render() {
    if (!state.model) return;
    const model = state.model;
    document.getElementById('gantt-week').value = model.week;
    document.getElementById('gantt-range').textContent = `${shortDate(model.week)}–${shortDate(shift(model.week, 4))}`;
    const now = new Date();
    const todayIso = iso(now);
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const dayDate = index => shift(model.week, index);
    document.getElementById('gantt-days').innerHTML = DAYS.map((day, index) => `<button type="button" data-day="${index}" class="${state.day === index ? 'is-active' : ''}${dayDate(index) === todayIso ? ' is-today' : ''}" aria-pressed="${state.day === index}" aria-label="${day} ${dayDate(index).slice(8)}.${dayDate(index).slice(5, 7)}"><span>${day}</span><b>${Number(dayDate(index).slice(8))}</b></button>`).join('');
    const hours = Array.from({ length: SLOTS_PER_DAY }, (_, slot) => `<div class="gantt-time${slot % 2 === 0 ? ' is-half-hour' : ' is-quarter'}">${time(DAY_START + slot * SLOT_MINUTES)}</div>`).join('');
    const layouts = DAYS.map((day, index) => lanes(model.events.filter(event => event.day === index)));
    const columns = DAYS.map((day, index) => {
        const layout = layouts[index];
        const slots = Array.from({ length: SLOTS_PER_DAY }, (_, slot) => `<button class="gantt-slot${slot % 2 === 0 ? ' is-half-hour' : ''}" type="button" data-slot="${slot}" data-day="${index}" aria-label="הוסף פעילות ביום ${day} בשעה ${time(DAY_START + slot * SLOT_MINUTES)}"></button>`).join('');
        const events = layout.events.map(event => eventMarkup(event, layout, model)).join('');
        const nowLine = dayDate(index) === todayIso && nowMinutes >= DAY_START && nowMinutes <= DAY_END ? `<div class="gantt-now" style="top:${(nowMinutes - DAY_START) / SLOT_MINUTES * SLOT_PIXELS}px" aria-hidden="true"><span>${time(nowMinutes)}</span></div>` : '';
        return `<div class="gantt-day ${index === state.day ? 'is-selected' : ''}"><div class="gantt-day-head"><strong>${day}</strong><span>${shortDate(shift(model.week, index))}</span></div><div class="gantt-day-body" data-column="${index}">${slots}${events}${nowLine}</div></div>`;
    }).join('');
    const tracks = layouts.map(layout => `minmax(${Math.max(140, layout.count * 115)}px, ${layout.count}fr)`).join(' ');
    document.getElementById('gantt-board').innerHTML = `<div class="gantt-times"><div class="gantt-day-head">שעות</div>${hours}</div><div class="gantt-week" style="grid-template-columns:${tracks}" tabindex="0" role="region" aria-label="לוח השבוע">${columns}</div>`;
    document.getElementById('gantt-legend').innerHTML = model.activities.map(activity => `<button type="button" class="gantt-legend-item" data-type="${html(activity.id)}" title="עריכת סוג פעילות"><span style="background:${activity.color}"></span>${html(activity.name)}</button>`).join('')
        + `<button type="button" class="btn-secondary" id="gantt-new-type">${icon('plus')} סוג פעילות</button>`;
    renderButtons();
}

function updatePlaceFields(form) {
    const isGardenActivity = form.elements.activity.value === 'type-0';
    const isFreeText = form.elements.gardenSelect.value === FREE_TEXT;
    document.getElementById('gantt-garden-field').hidden = !isGardenActivity;
    document.getElementById('gantt-free-garden-field').hidden = !isGardenActivity || !isFreeText;
    document.getElementById('gantt-free-garden').required = isGardenActivity && isFreeText;
    document.getElementById('gantt-place-field').hidden = isGardenActivity;
}

function editEvent(id, day = state.day, start = 480) {
    if (state.busy || !state.model) return;
    const event = state.model.events.find(item => item.id === id);
    const gardens = gardenNames();
    const form = document.getElementById('gantt-form');
    form.reset();
    form.dataset.id = event?.id || '';
    document.getElementById('gantt-editor-title').textContent = event ? 'עריכת פעילות' : 'פעילות חדשה';
    form.elements.day.innerHTML = DAYS.map((name, index) => `<option value="${index}">${name}</option>`).join('');
    form.elements.activity.innerHTML = state.model.activities.map(activity => `<option value="${html(activity.id)}">${html(activity.name)}</option>`).join('');
    form.elements.day.value = event?.day ?? day;
    form.elements.start.value = time(event?.start ?? start);
    form.elements.end.value = time(event?.end ?? Math.min(start + 60, DAY_END));
    form.elements.activity.value = event?.activity || state.model.activities[0].id;
    form.elements.place.value = event?.place || '';
    form.elements.gardenSelect.innerHTML = gardens.map((name, index) => `<option value="garden:${index}">${html(name)}</option>`).join('') + `<option value="${FREE_TEXT}">טקסט חופשי</option>`;
    form.elements.gardenSelect.value = '';
    form.elements.customGarden.value = '';
    if (form.elements.activity.value === 'type-0') {
        const gardenIndex = gardens.indexOf(event?.place || '');
        if (gardenIndex >= 0) form.elements.gardenSelect.value = `garden:${gardenIndex}`;
        else if (event?.place || !gardens.length) {
            form.elements.gardenSelect.value = FREE_TEXT;
            form.elements.customGarden.value = event?.place || '';
        } else form.elements.gardenSelect.value = 'garden:0';
    }
    updatePlaceFields(form);
    form.elements.text.value = event?.text || '';
    document.getElementById('gantt-gardens').innerHTML = gardens.map(name => `<option value="${html(name)}"></option>`).join('');
    document.getElementById('gantt-delete').hidden = !event;
    document.getElementById('gantt-editor').showModal();
}

function editType(id) {
    const existing = state.model.activities.find(activity => activity.id === id);
    const form = document.getElementById('gantt-type-form');
    form.dataset.id = id || '';
    form.elements.name.value = existing?.name || '';
    form.elements.color.value = existing?.color || '#FADBD8';
    document.getElementById('gantt-type-editor').showModal();
}

const TOOLBAR = () => `<div class="gantt-toolbar"><div><h2>גאנט למדריכה</h2><div id="gantt-range" class="muted-note"></div></div><div class="gantt-actions"><button id="gantt-drive" class="btn-secondary" type="button" title="פתיחה בדרייב" aria-label="פתיחה בדרייב">${icon('external-link')} פתיחה בדרייב</button><button id="gantt-download" class="btn-secondary" type="button" title="הורדת אקסל" aria-label="הורדת אקסל">${icon('download')} הורדה</button></div></div>`
    + `<div class="gantt-weekbar"><button id="gantt-prev" class="icon-btn" type="button" title="השבוע הקודם" aria-label="השבוע הקודם">${icon('chevron-right')}</button><label class="field"><span>שבוע שמתחיל ביום ראשון</span><input id="gantt-week" type="date"></label><button id="gantt-next" class="icon-btn" type="button" title="השבוע הבא" aria-label="השבוע הבא">${icon('chevron-left')}</button><button id="gantt-today" class="btn-secondary" type="button">השבוע</button></div>`
    + `<div class="gantt-controls"><button id="gantt-add" class="btn" type="button">${icon('plus')} פעילות</button><button id="gantt-copy" class="btn-secondary" type="button">${icon('copy')} העתק משבוע קודם</button><button id="gantt-select-file" class="btn-secondary" type="button" hidden>פתיחת קובץ קיים</button><span id="gantt-status" role="status" aria-live="polite">בחר שבוע</span><button id="gantt-retry" class="btn-secondary" type="button" hidden>${icon('cloud-upload')} שמור שוב</button></div>`
    + '<div id="gantt-days" class="gantt-days" aria-label="יום לתצוגה"></div><div id="gantt-board" class="gantt-board"></div><h3 class="gantt-legend-title">מקרא פעילויות</h3><div id="gantt-legend" class="gantt-legend"></div>';

const DIALOGS = () => `<dialog id="gantt-editor" class="gantt-dialog" dir="rtl"><form id="gantt-form"><div class="sheet-head"><h3 id="gantt-editor-title">פעילות חדשה</h3><button class="icon-btn" type="button" data-close="gantt-editor" title="סגירה" aria-label="סגירה">${icon('x')}</button></div>`
    + '<div class="field-row"><label class="field"><span>יום</span><select name="day"></select></label><label class="field"><span>סוג פעילות</span><select name="activity"></select></label></div>'
    + '<div class="field-row"><label class="field"><span>התחלה</span><input name="start" type="time" min="08:00" max="19:45" step="900" required></label><label class="field"><span>סיום</span><input name="end" type="time" min="08:15" max="20:00" step="900" required></label></div>'
    + '<label class="field" id="gantt-garden-field"><span>גן</span><select name="gardenSelect"></select></label>'
    + '<label class="field" id="gantt-free-garden-field"><span>שם הגן</span><input id="gantt-free-garden" name="customGarden" type="text" maxlength="200"></label>'
    + '<label class="field" id="gantt-place-field"><span>גן / מקום</span><input name="place" list="gantt-gardens" maxlength="200"><datalist id="gantt-gardens"></datalist></label>'
    + '<label class="field gantt-text"><span>תוכן הפעילות</span><textarea name="text" maxlength="2000"></textarea></label>'
    + '<div class="gantt-dialog-actions"><button id="gantt-delete" class="btn-danger" type="button">מחק</button><button class="btn" type="submit">שמור</button></div></form></dialog>'
    + `<dialog id="gantt-type-editor" class="gantt-dialog" dir="rtl"><form id="gantt-type-form"><div class="sheet-head"><h3>סוג פעילות</h3><button class="icon-btn" type="button" data-close="gantt-type-editor" title="סגירה" aria-label="סגירה">${icon('x')}</button></div>`
    + '<label class="field"><span>שם</span><input name="name" maxlength="150" required></label><label class="field gantt-color"><span>צבע</span><input name="color" type="color" required></label>'
    + '<div class="gantt-dialog-actions"><button class="btn" type="submit">שמור</button></div></form></dialog>';

function setupForms() {
    const eventForm = document.getElementById('gantt-form');
    eventForm.elements.activity.addEventListener('change', () => {
        if (eventForm.elements.activity.value === 'type-0' && !eventForm.elements.gardenSelect.value) {
            eventForm.elements.gardenSelect.value = gardenNames().length ? 'garden:0' : FREE_TEXT;
        }
        updatePlaceFields(eventForm);
    });
    eventForm.elements.gardenSelect.addEventListener('change', () => updatePlaceFields(eventForm));
    document.querySelectorAll('[data-close]').forEach(button => { button.onclick = () => document.getElementById(button.dataset.close).close(); });

    eventForm.addEventListener('submit', event => {
        event.preventDefault();
        const form = event.currentTarget;
        const start = minutes(form.elements.start.value), end = minutes(form.elements.end.value);
        if (start >= end || start < DAY_START || end > DAY_END || start % SLOT_MINUTES || end % SLOT_MINUTES) { showToast('בחר שעות ברבעי שעה בין 08:00 ל־20:00, עם סיום אחרי ההתחלה.', true); return; }
        const activity = form.elements.activity.value;
        let place = form.elements.place.value.trim();
        if (activity === 'type-0') {
            const gardenChoice = form.elements.gardenSelect.value;
            place = gardenChoice === FREE_TEXT ? form.elements.customGarden.value.trim() : gardenNames()[Number(gardenChoice.slice(7))] || '';
            if (!place) { showToast('נא לבחור גן או להזין שם גן.', true); return; }
        }
        const saved = { id: form.dataset.id || crypto.randomUUID(), day: Number(form.elements.day.value), start, end, activity, place, text: form.elements.text.value.trim() };
        mutate(model => { const index = model.events.findIndex(item => item.id === saved.id); if (index < 0) model.events.push(saved); else model.events[index] = saved; });
        document.getElementById('gantt-editor').close();
    });
    document.getElementById('gantt-delete').onclick = async () => {
        const id = eventForm.dataset.id;
        const approved = await openDialog({ title: 'מחיקת פעילות', text: 'למחוק את הפעילות מהתכנון השבועי?', confirmLabel: 'מחק', danger: true });
        if (!approved) return;
        mutate(model => { model.events = model.events.filter(event => event.id !== id); });
        document.getElementById('gantt-editor').close();
    };
    document.getElementById('gantt-type-form').addEventListener('submit', event => {
        event.preventDefault();
        const form = event.currentTarget;
        const name = form.elements.name.value.trim();
        if (!name) return;
        const activity = { id: form.dataset.id || crypto.randomUUID(), name, color: form.elements.color.value };
        mutate(model => { const index = model.activities.findIndex(item => item.id === activity.id); if (index < 0) model.activities.push(activity); else model.activities[index] = activity; });
        document.getElementById('gantt-type-editor').close();
    });
}

function setupDragging(section) {
    let dragging = null;
    section.addEventListener('pointerdown', event => {
        const resizeHandle = event.target.closest('[data-resize]');
        if (resizeHandle && !state.busy && !state.saving) {
            const modelEvent = state.model.events.find(item => item.id === resizeHandle.dataset.eventId);
            if (!modelEvent) return;
            dragging = { mode: 'resize', edge: resizeHandle.dataset.resize, event: modelEvent, element: resizeHandle.closest('.gantt-event'), y: event.clientY, pointerId: event.pointerId };
            dragging.element.classList.add('is-resizing');
            resizeHandle.setPointerCapture(event.pointerId);
            event.preventDefault();
            return;
        }
        const handle = event.target.closest('[data-move]');
        if (!handle || state.busy || state.saving) return;
        const modelEvent = state.model.events.find(item => item.id === handle.dataset.move);
        if (!modelEvent) return;
        dragging = { mode: 'move', event: modelEvent, element: handle.closest('.gantt-event'), x: event.clientX, y: event.clientY, pointerId: event.pointerId };
        handle.setPointerCapture(event.pointerId);
        event.preventDefault();
    });
    section.addEventListener('pointermove', event => {
        if (!dragging || event.pointerId !== dragging.pointerId) return;
        if (dragging.mode === 'move') {
            dragging.element.style.transform = `translate(${event.clientX - dragging.x}px,${event.clientY - dragging.y}px)`;
            dragging.element.classList.add('is-dragging');
            return;
        }
        const delta = Math.round((event.clientY - dragging.y) / SLOT_PIXELS) * SLOT_MINUTES;
        const start = dragging.edge === 'start'
            ? Math.max(DAY_START, Math.min(dragging.event.end - SLOT_MINUTES, dragging.event.start + delta))
            : dragging.event.start;
        const end = dragging.edge === 'end'
            ? Math.min(DAY_END, Math.max(dragging.event.start + SLOT_MINUTES, dragging.event.end + delta))
            : dragging.event.end;
        dragging.preview = { start, end };
        dragging.element.style.top = `${(start - DAY_START) / SLOT_MINUTES * SLOT_PIXELS}px`;
        dragging.element.style.height = `${(end - start) / SLOT_MINUTES * SLOT_PIXELS}px`;
        dragging.element.classList.add('is-resizing');
        dragging.element.querySelector('.gantt-event-time').textContent = `${time(start)}–${time(end)}`;
    });
    const drop = event => {
        if (!dragging || event.pointerId !== dragging.pointerId) return;
        const current = dragging; dragging = null;
        current.element.style.transform = '';
        current.element.style.top = '';
        current.element.style.height = '';
        current.element.classList.remove('is-dragging', 'is-resizing');
        const restoreTime = () => { current.element.querySelector('.gantt-event-time').textContent = `${time(current.event.start)}–${time(current.event.end)}`; };
        if (event.type === 'pointercancel') { restoreTime(); return; }
        if (current.mode === 'resize') {
            if (current.preview && (current.preview.start !== current.event.start || current.preview.end !== current.event.end)) {
                mutate(model => {
                    const resized = model.events.find(item => item.id === current.event.id);
                    if (resized) Object.assign(resized, current.preview);
                });
            } else restoreTime();
            return;
        }
        const target = [...document.querySelectorAll('[data-column]')].find(column => { const rect = column.getBoundingClientRect(); return rect.width && event.clientX >= rect.left && event.clientX <= rect.right; });
        if (!target || Math.abs(event.clientY - current.y) + Math.abs(event.clientX - current.x) < 8) return;
        const duration = current.event.end - current.event.start;
        const start = Math.max(DAY_START, Math.min(DAY_END - duration, current.event.start + Math.round((event.clientY - current.y) / SLOT_PIXELS) * SLOT_MINUTES));
        mutate(model => { const moved = model.events.find(item => item.id === current.event.id); Object.assign(moved, { day: Number(target.dataset.column), start, end: start + duration }); });
    };
    section.addEventListener('pointerup', drop);
    section.addEventListener('pointercancel', drop);
}

// Brings the part of the day that matters into view: the current time today, otherwise the first activity.
export function scrollToFocus() {
    const target = document.querySelector('.gantt-day.is-selected .gantt-now') || document.querySelector('.gantt-day.is-selected .gantt-event');
    if (!target) return;
    const scroller = document.querySelector('main');
    const top = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight * 0.35;
    scroller.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
}

export function setupView() {
    hooks.render = render;
    hooks.renderButtons = renderButtons;
    const section = document.getElementById('view-gantt');
    section.innerHTML = TOOLBAR();
    document.body.insertAdjacentHTML('beforeend', DIALOGS());
    setupForms();

    const safe = action => () => Promise.resolve().then(action).catch(reportError);
    document.getElementById('gantt-week').addEventListener('change', event => { if (event.target.value) loadWeek(event.target.value); });
    document.getElementById('gantt-prev').onclick = () => loadWeek(shift(state.model.week, -7));
    document.getElementById('gantt-next').onclick = () => loadWeek(shift(state.model.week, 7));
    document.getElementById('gantt-today').onclick = () => loadWeek(iso(new Date()));
    document.getElementById('gantt-add').onclick = () => editEvent();
    document.getElementById('gantt-copy').onclick = safe(copyPrevious);
    document.getElementById('gantt-select-file').onclick = safe(selectExistingFile);
    document.getElementById('gantt-retry').onclick = safe(() => (state.model ? flush() : open()));
    document.getElementById('gantt-download').onclick = () => { download().catch(reportError); };
    document.getElementById('gantt-drive').onclick = safe(async () => {
        await flush();
        const fileId = state.file.id;
        if (await openDialog({ title: 'פתיחה בדרייב', text: 'העריכה נשמרת דרך הפורטל. שינויים ישירות בשיטס אינם מיובאים אוטומטית ועלולים להתנגש עם התכנון בפורטל.', confirmLabel: 'פתח' })) window.open(`https://docs.google.com/spreadsheets/d/${fileId}/edit`, '_blank', 'noopener');
    });
    section.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button || button.disabled || state.busy || !state.model) return;
        if (button.dataset.edit) editEvent(button.dataset.edit);
        else if (button.dataset.slot !== undefined) editEvent(null, Number(button.dataset.day), DAY_START + Number(button.dataset.slot) * SLOT_MINUTES);
        else if (button.closest('#gantt-days')) { state.day = Number(button.dataset.day); render(); }
        else if (button.dataset.type) editType(button.dataset.type);
        else if (button.id === 'gantt-new-type') editType();
    });
    setupDragging(section);
    window.addEventListener('beforeunload', event => { if (state.dirty || state.saving) { event.preventDefault(); event.returnValue = ''; } });
    renderButtons();
}
