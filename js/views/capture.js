import { ACTIVITIES, ACTIVITY_COLORS, STORAGE_KEYS } from '../config.js';
import { createEntry, gardenById, saveAbsence, store, updateEntry } from '../data/repository.js';
import { registerActions } from '../ui/actions.js';
import { runWrite } from '../ui/busy.js';
import { $, escapeHtml, setPressed } from '../ui/dom.js';
import { firstName, onProfileChange } from '../ui/profile.js';
import { showToast } from '../ui/toast.js';
import { say } from '../ui/voice.js';
import { dateOffsetIso, todayIso } from '../utils/dates.js';
import { initMicButton, toggleSpeech } from './speech.js';

let entryKind = 'report';
let editingEntry = null;
let editingAbsence = null;
let selectedActivities = [];
let pendingDraftGardenId = null;
let gardensExpanded = false;
const VISIBLE_GARDEN_CHIPS = 5;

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
    $('activity-picker').addEventListener('change', () => {
        selectedActivities = Array.from($('activity-picker').querySelectorAll('input:checked'), input => input.value);
        saveDraft();
    });

    registerActions({
        'save-entry': saveCurrent,
        'cancel-edit': cancelEdit,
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
    onProfileChange(() => { renderGreeting(); updateEditControls(); });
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
    updateEditControls();
}

function updateEditControls() {
    const isEditing = Boolean(editingEntry || editingAbsence);
    $('save-btn').textContent = say(editingAbsence ? 'updateAbsence' : editingEntry ? 'updateEntry' : entryKind === 'report' ? 'save' : 'saveAbsence');
    $('cancel-edit-btn').hidden = !isEditing;
    document.querySelectorAll('#kind-chips .chip').forEach(chip => { chip.disabled = isEditing && !chip.classList.contains('is-active'); });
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
    if (editingEntry) return;
    const draft = { text: $('entry-text').value, date: $('entry-date').value, garden: $('entry-garden').value, activities: selectedActivities };
    if (!draft.text.trim() && !draft.activities.length) localStorage.removeItem(STORAGE_KEYS.draft);
    else localStorage.setItem(STORAGE_KEYS.draft, JSON.stringify(draft));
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
}

function resetReportForm() {
    $('entry-text').value = '';
    $('entry-date').value = todayIso();
    selectedActivities = [];
    renderActivityPicker();
    syncDateChips();
    localStorage.removeItem(STORAGE_KEYS.draft);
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
    updateEditControls();
    openEditSheet('עריכת היעדרות');
    $('absence-from').focus();
}

// Called when an item disappears (deleted here or elsewhere) so the form never edits a ghost.
export function forgetItem(item) {
    if (item === editingEntry || item === editingAbsence) cancelEdit();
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
    if (!gardenById(gardenId)) { showToast('נא לבחור גן', true); return; }
    if (!text) { showToast('נא להזין טקסט לדיווח', true); return; }
    if (!date) { showToast('נא לבחור תאריך', true); return; }

    const entry = editingEntry;
    const saved = await runWrite(
        () => (entry ? updateEntry(entry, { gardenId, date, text, activity }) : createEntry({ gardenId, date, text, activity })),
        { success: entry ? 'הדיווח עודכן' : undefined }
    );
    if (!saved) return;
    localStorage.setItem(STORAGE_KEYS.lastGarden, String(gardenId));
    editingEntry = null;
    resetReportForm();
    updateEditControls();
    closeEditSheet();
    // The garden stays selected, so a second entry for the same place is one tap away.
    if (!entry) showToast('הדיווח נשמר', false, { actionLabel: 'הוסף עוד', onAction: () => $('entry-text').focus() });
}

async function saveCurrentAbsence() {
    const from = $('absence-from').value;
    const to = $('absence-to').value;
    const note = $('absence-note').value.trim();
    if (!from || !to) { showToast('נא לבחור תאריך התחלה ותאריך סיום', true); return; }
    if (to < from) { showToast('תאריך הסיום חייב להיות אחרי תאריך ההתחלה', true); return; }

    const saved = await runWrite(() => saveAbsence(editingAbsence, { from, to, type: entryKind, note }), { success: 'ההיעדרות נשמרה', failure: 'שמירת ההיעדרות נכשלה' });
    if (!saved) return;
    editingAbsence = null;
    resetAbsenceForm();
    updateEditControls();
    closeEditSheet();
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
