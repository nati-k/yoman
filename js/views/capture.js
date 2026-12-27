import { ACTIVITIES, ACTIVITY_COLORS, STORAGE_KEYS } from '../config.js';
import { createEntry, gardenById, saveAbsence, store, updateEntry } from '../data/repository.js';
import { registerActions } from '../ui/actions.js';
import { runWrite } from '../ui/busy.js';
import { $, escapeHtml, setPressed } from '../ui/dom.js';
import { firstName, onProfileChange } from '../ui/profile.js';
import { say } from '../ui/voice.js';
import { dateOffsetIso, toIsoDate, todayIso } from '../utils/dates.js';
import { initMicButton, toggleSpeech } from './speech.js';

let entryKind = 'report';
let editingEntry = null;
let editingAbsence = null;
let selectedActivities = [];
let pendingDraftGardenId = null;
let gardensExpanded = false;
const VISIBLE_GARDEN_CHIPS = 5;
let justSaved = null;
let attempted = false;

const VACATION_CHIPS = [['one', 'יום אחד'], ['week-end', 'עד סוף השבוע'], ['week', 'שבוע'], ['other', 'טווח אחר']];
const SICK_CHIPS = [['today', 'היום'], ['yesterday', 'אתמול'], ['other', 'כמה ימים']];
const SICK_NOTES = ['הוגש אישור מחלה', 'חלה הילד'];
const addDays = (iso, count) => { const date = new Date(`${iso}T12:00:00`); date.setDate(date.getDate() + count); return toIsoDate(date); };
const dayCount = (from, to) => Math.round((new Date(`${to}T12:00:00`) - new Date(`${from}T12:00:00`)) / 86400000) + 1;
// The working week runs Sunday to Thursday.
const weekEnd = from => { const day = new Date(`${from}T12:00:00`).getDay(); return day <= 4 ? addDays(from, 4 - day) : from; };
const shortDay = iso => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}`;

export const activityColor = activity => ACTIVITY_COLORS[activity] || '#64748b';
export const splitActivities = value => (value || '').split(',').map(item => item.trim()).filter(Boolean);

export function initCapture() {
    $('entry-date').value = todayIso();
    resetAbsenceForm();
    initMicButton($('mic-btn'));

    document.querySelectorAll('#kind-chips .chip').forEach(chip => chip.addEventListener('click', () => {
        if (!editingEntry && !editingAbsence) setEntryKind(chip.dataset.kind);
    }));
    document.querySelectorAll('#date-chips .chip[data-offset]').forEach(chip => chip.addEventListener('click', () => {
        $('entry-date').value = dateOffsetIso(Number(chip.dataset.offset));
        syncDateChips();
        saveDraft();
    }));
    $('absence-from').addEventListener('change', event => {
        const to = $('absence-to');
        if (!to.value || to.value < event.target.value) to.value = event.target.value;
    });
    ['absence-from', 'absence-to'].forEach(id => $(id).addEventListener('change', syncAbsence));
    $('absence-note').addEventListener('input', syncAbsence);
    $('duration-chips').addEventListener('click', event => {
        const chip = event.target.closest('[data-duration]');
        if (chip) applyDuration(chip.dataset.duration);
    });
    $('note-chips').addEventListener('click', event => {
        const chip = event.target.closest('[data-note]');
        if (chip) toggleNoteChip(chip.dataset.note);
    });
    // Any change to the form retires the "saved" state and the red-pencil hints.
    $('capture-form').addEventListener('input', clearSavedState);
    $('capture-form').addEventListener('click', event => { if (event.target.closest('.chip, .activity-choice')) clearSavedState(); });
    $('entry-date').addEventListener('input', syncDateChips);
    $('entry-garden').addEventListener('change', event => {
        if (event.target.value) localStorage.setItem(STORAGE_KEYS.lastGarden, event.target.value);
        syncGardenChips();
    });
    $('garden-chips').addEventListener('click', event => {
        if (event.target.closest('[data-garden-more]')) { gardensExpanded = true; renderGardenChips(); return; }
        const chip = event.target.closest('[data-garden-chip]');
        if (!chip) return;
        $('entry-garden').value = chip.dataset.gardenChip;
        $('entry-garden').dispatchEvent(new Event('change'));
        saveDraft();
    });
    $('edit-sheet').addEventListener('click', event => { if (event.target === $('edit-sheet')) $('edit-sheet').close(); });
    // Closing the sheet any way at all (Escape, backdrop, X) abandons the edit.
    $('edit-sheet').addEventListener('close', () => {
        $('view-capture').append($('capture-form'));
        if (editingEntry || editingAbsence) cancelEdit();
    });
    $('entry-text').addEventListener('keydown', event => {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            saveCurrent();
        }
    });
    ['entry-text', 'entry-date', 'entry-garden'].forEach(id => $(id).addEventListener('input', saveDraft));
    saveOnTouchEnd($('save-btn'));
    $('activity-picker').addEventListener('change', () => {
        selectedActivities = Array.from($('activity-picker').querySelectorAll('input:checked'), input => input.value);
        saveDraft();
    });

    registerActions({
        'save-entry': saveCurrent,
        'cancel-edit': cancelEdit,
        'add-more': () => { clearSavedState(); (entryKind === 'report' ? $('entry-text') : $('absence-from')).focus(); },
        'close-edit-sheet': () => $('edit-sheet').close(),
        'toggle-mic': button => toggleSpeech($('entry-text'), button, transcript => {
            const garden = findGardenInText(transcript, store.gardens);
            if (garden) { $('entry-garden').value = String(garden.id); syncGardenChips(); }
            saveDraft();
        })
    });

    setEntryKind('report');
    renderActivityPicker();
    restoreDraft();
    syncDateChips();
    renderGreeting();
    onProfileChange(() => { renderGreeting(); renderAbsenceExtras(); updateEditControls(); });
}

function renderGreeting() {
    const now = new Date();
    const hour = now.getHours();
    const salutation = hour >= 5 && hour < 11 ? 'בוקר טוב' : hour >= 11 && hour < 17 ? 'צהריים טובים' : hour >= 17 && hour < 21 ? 'ערב טוב' : 'לילה טוב';
    const name = firstName();
    $('greet-title').textContent = name ? `${salutation}, ${name}` : salutation;
    $('greet-when').textContent = now.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' });
}

export function renderCapture() {
    if ((editingEntry && !store.entries.includes(editingEntry)) || (editingAbsence && !store.absences.includes(editingAbsence))) cancelEdit();
    renderGardenSelect();
    syncSave();
}

function syncDateChips() {
    const value = $('entry-date').value;
    let matched = false;
    document.querySelectorAll('#date-chips .chip[data-offset]').forEach(chip => {
        const on = dateOffsetIso(Number(chip.dataset.offset)) === value;
        matched ||= on;
        setPressed(chip, on);
    });
    const custom = !matched && Boolean(value);
    $('date-other').classList.toggle('is-active', custom);
    $('date-other-label').textContent = custom ? new Date(`${value}T00:00`).toLocaleDateString('he-IL', { day: 'numeric', month: 'long' }) : 'תאריך אחר';
}

// Gardens are picked from chips; the hidden select stays the single source of truth the rest of the code reads.
function renderGardenChips() {
    const selected = $('entry-garden').value;
    const lastId = localStorage.getItem(STORAGE_KEYS.lastGarden);
    const ordered = [...store.gardens].sort((first, second) => (String(second.id) === lastId) - (String(first.id) === lastId));
    const needsMore = ordered.length > VISIBLE_GARDEN_CHIPS;
    const selectedIndex = ordered.findIndex(garden => String(garden.id) === selected);
    if (needsMore && selectedIndex >= VISIBLE_GARDEN_CHIPS - 1) gardensExpanded = true;
    const shown = needsMore && !gardensExpanded ? ordered.slice(0, VISIBLE_GARDEN_CHIPS - 1) : ordered;
    $('garden-chips').innerHTML = shown.map(garden => `<button type="button" class="chip${String(garden.id) === selected ? ' is-active' : ''}" data-garden-chip="${garden.id}" aria-pressed="${String(garden.id) === selected}">${escapeHtml(garden.name)}</button>`).join('')
        + (needsMore && !gardensExpanded ? `<button type="button" class="chip chip-more" data-garden-more>עוד גנים (${ordered.length - shown.length})</button>` : '');
}

function syncGardenChips() {
    const selected = $('entry-garden').value;
    const selectedIsHidden = selected && !$('garden-chips').querySelector(`[data-garden-chip="${selected}"]`);
    if (selectedIsHidden) { renderGardenChips(); return; }
    document.querySelectorAll('#garden-chips [data-garden-chip]').forEach(chip => setPressed(chip, chip.dataset.gardenChip === selected));
}

function setEntryKind(kind) {
    entryKind = kind;
    const isReport = kind === 'report';
    $('report-fields').hidden = !isReport;
    $('absence-fields').hidden = isReport;
    document.querySelectorAll('#kind-chips .chip').forEach(chip => setPressed(chip, chip.dataset.kind === kind));
    justSaved = null;
    renderAbsenceExtras();
    updateEditControls();
}

function updateEditControls() {
    const isEditing = Boolean(editingEntry || editingAbsence);
    const key = editingAbsence ? 'updateAbsence' : editingEntry ? 'updateEntry' : entryKind === 'report' ? 'save' : entryKind === 'חופשה' ? 'saveVacation' : 'saveSick';
    $('save-label').textContent = say(key);
    $('cancel-edit-btn').hidden = !isEditing;
    document.querySelectorAll('#kind-chips .chip').forEach(chip => { chip.disabled = isEditing && !chip.classList.contains('is-active'); });
    syncSave();
}

// What the absence form shows depends on its kind: vacation gets duration shortcuts, sick leave a kind word and note shortcuts.
function renderAbsenceExtras() {
    const isSick = entryKind === 'מחלה';
    $('absence-fields').classList.toggle('is-sick', isSick);
    $('absence-hello').hidden = !isSick;
    $('absence-hello').textContent = say('getWell');
    const chips = isSick ? SICK_CHIPS : VACATION_CHIPS;
    $('duration-chips').innerHTML = chips.map(([id, label]) => `<button type="button" class="chip" data-duration="${id}">${label}</button>`).join('');
    $('note-chips').hidden = !isSick;
    $('note-chips').innerHTML = isSick ? SICK_NOTES.map(note => `<button type="button" class="chip chip-more" data-note="${escapeHtml(note)}">${escapeHtml(note)}</button>`).join('') : '';
    $('absence-note').placeholder = isSick ? 'אפשר להשאיר ריק' : 'למשל: נסיעה משפחתית';
    syncAbsence();
}

function applyDuration(id) {
    const today = todayIso();
    const from = $('absence-from').value || today;
    const targets = {
        one: [from, from], 'week-end': [from, weekEnd(from)], week: [from, addDays(from, 6)],
        today: [today, today], yesterday: [dateOffsetIso(-1), dateOffsetIso(-1)]
    };
    if (id === 'other') { $('absence-to').focus(); return; }
    [$('absence-from').value, $('absence-to').value] = targets[id];
    syncAbsence();
}

function toggleNoteChip(note) {
    const field = $('absence-note');
    const parts = field.value.split(',').map(part => part.trim()).filter(Boolean);
    field.value = (parts.includes(note) ? parts.filter(part => part !== note) : [...parts, note]).join(', ');
    syncAbsence();
}

function activeDuration(from, to) {
    if (!from || !to) return null;
    if (entryKind === 'מחלה') {
        if (from === to && from === todayIso()) return 'today';
        if (from === to && from === dateOffsetIso(-1)) return 'yesterday';
        return 'other';
    }
    if (from === to) return 'one';
    if (to === weekEnd(from)) return 'week-end';
    return to === addDays(from, 6) ? 'week' : 'other';
}

// Keeps everything derived from the absence dates in step: shortcut chips, day count, overlap warning.
function syncAbsence() {
    if (entryKind === 'report') { syncSave(); return; }
    const from = $('absence-from').value, to = $('absence-to').value;
    const active = activeDuration(from, to);
    document.querySelectorAll('#duration-chips [data-duration]').forEach(chip => setPressed(chip, chip.dataset.duration === active));
    const notes = $('absence-note').value.split(',').map(part => part.trim());
    document.querySelectorAll('#note-chips [data-note]').forEach(chip => setPressed(chip, notes.includes(chip.dataset.note)));

    const valid = from && to && to >= from;
    const noun = entryKind === 'מחלה' ? 'מחלה' : 'חופשה';
    const days = valid ? dayCount(from, to) : 0;
    $('absence-count').textContent = valid ? (days === 1 ? `יום ${noun} אחד` : `${days} ימי ${noun}`) : '';
    const entries = valid ? store.entries.filter(entry => entry.date >= from && entry.date <= to).length : 0;
    const overlaps = valid ? store.absences.filter(absence => absence !== editingAbsence && absence.from <= to && absence.to >= from).length : 0;
    const found = [entries ? (entries === 1 ? 'דיווח אחד' : `${entries} דיווחים`) : '', overlaps ? 'היעדרות שחופפת לטווח' : ''].filter(Boolean);
    $('absence-warn').hidden = !found.length;
    $('absence-warn').textContent = found.length ? `בימים האלה כבר יש ${found.join(' ו')}. אפשר לשמור בכל זאת.` : '';
    syncSave();
}

function dayLabel(date) {
    if (date === todayIso()) return 'היום';
    if (date === dateOffsetIso(-1)) return 'אתמול';
    return new Date(`${date}T12:00:00`).toLocaleDateString('he-IL', { day: 'numeric', month: 'long' });
}

// Returns what is missing (a short reason and the element to point at), or null when the form can be saved.
function missingPiece() {
    if (entryKind === 'report') {
        if (!gardenById(Number($('entry-garden').value))) return { reason: 'לא נבחר גן', target: $('garden-chips') };
        if (!$('entry-text').value.trim()) return { reason: 'עוד אין תיאור', target: $('entry-text').closest('.composer') };
        if (!$('entry-date').value) return { reason: 'לא נבחר תאריך', target: $('date-chips') };
        return null;
    }
    const from = $('absence-from').value, to = $('absence-to').value;
    if (!from || !to) return { reason: 'חסר תאריך', target: $('absence-range') };
    if (to < from) return { reason: 'תאריך הסיום לפני ההתחלה', target: $('absence-range') };
    return null;
}

function syncSave() {
    const bar = $('save-bar');
    bar.classList.toggle('is-saved', Boolean(justSaved));
    $('save-btn').hidden = Boolean(justSaved);
    $('add-more-btn').hidden = !justSaved;
    if (justSaved) {
        $('save-title').textContent = justSaved.title;
        $('save-detail').textContent = justSaved.detail;
        $('save-detail').className = 'is-ready';
        return;
    }
    const missing = missingPiece();
    $('save-btn').classList.toggle('is-off', Boolean(missing));
    $('save-btn').setAttribute('aria-disabled', String(Boolean(missing)));
    document.querySelectorAll('.is-missing').forEach(element => { if (element !== missing?.target) element.classList.remove('is-missing'); });
    let title, detail;
    if (entryKind === 'report') {
        const garden = gardenById(Number($('entry-garden').value));
        const count = selectedActivities.length;
        title = `${garden?.name || 'גן'} · ${dayLabel($('entry-date').value || todayIso())}`;
        detail = missing ? missing.reason : `${count ? `${count === 1 ? 'פעילות אחת' : `${count} פעילויות`} · ` : ''}מוכן`;
        if (!editingEntry && localStorage.getItem(STORAGE_KEYS.draft)) detail += ' · טיוטה נשמרה';
    } else {
        const from = $('absence-from').value, to = $('absence-to').value;
        const range = !from ? '' : from === to || !to ? shortDay(from) : `${shortDay(from)}–${shortDay(to)}`;
        title = `${entryKind}${range ? ` · ${range}` : ''}`;
        detail = missing ? missing.reason : (dayCount(from, to) === 1 ? 'יום אחד' : `${dayCount(from, to)} ימים`);
    }
    $('save-title').textContent = title;
    $('save-detail').textContent = detail;
    $('save-detail').className = missing ? (attempted ? 'is-missing-text' : '') : 'is-ready';
}

function clearSavedState() {
    attempted = false;
    justSaved = null;
    syncSave();
}

// Pointing at what is missing replaces an error message: the field is outlined and the bar says why.
function pointAtMissing(missing) {
    attempted = true;
    missing.target.classList.add('is-missing');
    missing.target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const focusable = missing.target.querySelector('textarea, input, button');
    if (focusable && missing.target.id !== 'garden-chips') focusable.focus({ preventScroll: true });
    syncSave();
}

// A short ink stamp confirms the save, and the bar offers to add another entry.
function confirmSaved(title, detail) {
    attempted = false;
    justSaved = { title, detail };
    syncSave();
    const stamp = $('save-stamp');
    stamp.classList.remove('is-on');
    void stamp.offsetWidth;
    stamp.classList.add('is-on');
    navigator.vibrate?.(15);
    clearTimeout(confirmSaved.timer);
    confirmSaved.timer = setTimeout(() => { stamp.classList.remove('is-on'); if (justSaved) clearSavedState(); }, 6000);
}

function renderActivityPicker() {
    $('activity-picker').innerHTML = ACTIVITIES.map(activity => `
        <label class="activity-choice" style="--activity-color:${activityColor(activity)}">
            <input type="checkbox" value="${escapeHtml(activity)}" ${selectedActivities.includes(activity) ? 'checked' : ''}>
            <span>${escapeHtml(activity)}</span>
        </label>`).join('');
}

function renderGardenSelect() {
    const select = $('entry-garden');
    const previous = select.value;
    select.innerHTML = store.gardens.map(garden => `<option value="${garden.id}">${escapeHtml(garden.name)}</option>`).join('');
    const exists = value => store.gardens.some(garden => String(garden.id) === value);
    if (previous && exists(previous)) select.value = previous;
    else {
        const last = localStorage.getItem(STORAGE_KEYS.lastGarden);
        // Older versions saved the garden name instead of its id.
        const byName = store.gardens.find(garden => garden.name === last);
        if (last && exists(last)) select.value = last;
        else if (byName) select.value = String(byName.id);
    }
    // The draft's garden can only be applied once the garden list has loaded.
    if (store.gardens.length && pendingDraftGardenId !== null) {
        const draftGarden = store.gardens.find(garden => String(garden.id) === pendingDraftGardenId || garden.name === pendingDraftGardenId);
        if (draftGarden) select.value = String(draftGarden.id);
        pendingDraftGardenId = null;
    }
    renderGardenChips();
}

function saveDraft() {
    if (!editingEntry) {
        const draft = { text: $('entry-text').value, date: $('entry-date').value, garden: $('entry-garden').value, activities: selectedActivities };
        if (!draft.text.trim() && !draft.activities.length) localStorage.removeItem(STORAGE_KEYS.draft);
        else localStorage.setItem(STORAGE_KEYS.draft, JSON.stringify(draft));
    }
    syncSave();
}

function restoreDraft() {
    try {
        const draft = JSON.parse(localStorage.getItem(STORAGE_KEYS.draft) || 'null');
        if (!draft) return;
        $('entry-text').value = draft.text || '';
        if (draft.date) $('entry-date').value = draft.date;
        pendingDraftGardenId = draft.garden || null;
        selectedActivities = Array.isArray(draft.activities) ? draft.activities : [];
        renderActivityPicker();
    } catch {
        localStorage.removeItem(STORAGE_KEYS.draft);
    }
}

function resetAbsenceForm() {
    $('absence-from').value = todayIso();
    $('absence-to').value = todayIso();
    $('absence-note').value = '';
    syncAbsence();
}

function resetReportForm() {
    $('entry-text').value = '';
    $('entry-date').value = todayIso();
    selectedActivities = [];
    renderActivityPicker();
    syncDateChips();
    localStorage.removeItem(STORAGE_KEYS.draft);
    syncSave();
}

function openEditSheet(title) {
    $('edit-sheet-title').textContent = title;
    $('edit-sheet-body').append($('capture-form'));
    if (!$('edit-sheet').open) $('edit-sheet').showModal();
}

function closeEditSheet() {
    if ($('edit-sheet').open) $('edit-sheet').close();
}

export function cancelEdit() {
    const wasEditingAbsence = Boolean(editingAbsence);
    editingEntry = null;
    editingAbsence = null;
    resetAbsenceForm();
    resetReportForm();
    if (wasEditingAbsence) setEntryKind('report');
    updateEditControls();
    closeEditSheet();
}

export function startEditEntry(entry) {
    editingAbsence = null;
    editingEntry = entry;
    setEntryKind('report');
    renderGardenSelect();
    $('entry-garden').value = String(entry.gardenId);
    renderGardenChips();
    $('entry-date').value = entry.date;
    $('entry-text').value = entry.text;
    selectedActivities = splitActivities(entry.activity);
    renderActivityPicker();
    syncDateChips();
    updateEditControls();
    openEditSheet('עריכת דיווח');
    $('entry-text').focus();
}

export function startEditAbsence(absence) {
    editingEntry = null;
    editingAbsence = absence;
    setEntryKind(absence.type);
    $('absence-from').value = absence.from;
    $('absence-to').value = absence.to;
    $('absence-note').value = absence.note;
    syncAbsence();
    updateEditControls();
    openEditSheet('עריכת היעדרות');
    $('absence-from').focus();
}

// Called when an item disappears (deleted here or elsewhere) so the form never edits a ghost.
export function forgetItem(item) {
    if (item === editingEntry || item === editingAbsence) cancelEdit();
}

// With the iPhone keyboard open, the first tap closes the keyboard and the save bar jumps away before the
// click lands. Saving when the finger lifts happens before that, and the keyboard is closed right after.
function saveOnTouchEnd(button) {
    let start = null;
    button.addEventListener('touchstart', event => {
        const touch = event.touches[0];
        start = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
    }, { passive: true });
    button.addEventListener('touchcancel', () => { start = null; });
    button.addEventListener('touchend', event => {
        const touch = event.changedTouches[0];
        const from = start;
        start = null;
        if (!from || !touch || Math.hypot(touch.clientX - from.x, touch.clientY - from.y) > 10) return;
        const box = button.getBoundingClientRect();
        if (touch.clientX < box.left || touch.clientX > box.right || touch.clientY < box.top || touch.clientY > box.bottom) return;
        event.preventDefault();
        if (button.disabled) return;
        document.activeElement?.blur();
        saveCurrent();
    });
}

// Saving takes a moment; the button says so, otherwise a second tap looks like the one that worked.
async function withSaving(write) {
    const button = $('save-btn');
    button.classList.add('is-saving');
    button.setAttribute('aria-busy', 'true');
    $('save-detail').textContent = 'שומר…';
    $('save-detail').className = '';
    try {
        return await write();
    } finally {
        button.classList.remove('is-saving');
        button.removeAttribute('aria-busy');
        syncSave();
    }
}

async function saveCurrent() {
    if (entryKind === 'report') await saveReport();
    else await saveCurrentAbsence();
}

async function saveReport() {
    const text = $('entry-text').value.trim();
    const date = $('entry-date').value;
    const gardenId = Number($('entry-garden').value);
    const activity = selectedActivities.join(', ');
    const missing = missingPiece();
    if (missing) { pointAtMissing(missing); return; }

    const entry = editingEntry;
    const summaryTitle = `${gardenById(gardenId).name} · ${dayLabel(date)}`;
    const saved = await withSaving(() => runWrite(
        () => (entry ? updateEntry(entry, { gardenId, date, text, activity }) : createEntry({ gardenId, date, text, activity })),
        { success: entry ? 'הדיווח עודכן' : undefined }
    ));
    if (!saved) return;
    localStorage.setItem(STORAGE_KEYS.lastGarden, String(gardenId));
    editingEntry = null;
    resetReportForm();
    updateEditControls();
    closeEditSheet();
    // The garden stays selected, so a second entry for the same place is one tap away.
    if (!entry) confirmSaved('הדיווח נשמר ביומן', summaryTitle);
}

async function saveCurrentAbsence() {
    const from = $('absence-from').value;
    const to = $('absence-to').value;
    const note = $('absence-note').value.trim();
    const missing = missingPiece();
    if (missing) { pointAtMissing(missing); return; }

    const wasEditing = Boolean(editingAbsence);
    const kind = entryKind;
    const summary = `${kind} · ${from === to ? shortDay(from) : `${shortDay(from)}–${shortDay(to)}`}`;
    const saved = await withSaving(() => runWrite(() => saveAbsence(editingAbsence, { from, to, type: kind, note }), { success: wasEditing ? 'ההיעדרות נשמרה' : undefined, failure: 'שמירת ההיעדרות נכשלה' }));
    if (!saved) return;
    editingAbsence = null;
    resetAbsenceForm();
    updateEditControls();
    closeEditSheet();
    if (!wasEditing) confirmSaved(kind === 'חופשה' ? 'החופשה נשמרה ביומן' : 'יום המחלה נשמר ביומן', summary);
}

// Longest name wins and a trailing digit blocks a match, so "גן 10" never resolves to "גן 1".
export function findGardenInText(text, gardens) {
    const lower = text.toLowerCase();
    let best = null;
    gardens.forEach(garden => {
        const needle = garden.name.toLowerCase();
        if (!needle) return;
        for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) {
            const before = lower[at - 1], after = lower[at + needle.length];
            const digitBefore = /\d/.test(needle[0]) && /\d/.test(before || '');
            const digitAfter = /\d/.test(needle[needle.length - 1]) && /\d/.test(after || '');
            if (digitBefore || digitAfter) continue;
            if (!best || garden.name.length > best.name.length) best = garden;
            break;
        }
    });
    return best;
}
