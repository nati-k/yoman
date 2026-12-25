import { ABSENCE_COLOR, UNDO_DELAY_MS } from '../config.js';
import { deleteAbsence, deleteEntry, gardenName, setEntriesReported, store } from '../data/repository.js';
import { registerActions } from '../ui/actions.js';
import { runWrite } from '../ui/busy.js';
import { openDialog } from '../ui/dialog.js';
import { $, emptyState, escapeHtml, setPressed } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showToast } from '../ui/toast.js';
import { say } from '../ui/voice.js';
import { formatDateRange, formatDayHeading, toIsoDate } from '../utils/dates.js';
import { renderCalendar, resetCalendarMonth } from './calendar.js';
import { activityColor, forgetItem, splitActivities, startEditAbsence, startEditEntry } from './capture.js';

let rangeMode = 'month';
let onlyUnreported = false;
let lastMatches = [];
// Items deleted but still within their undo window are hidden, not yet removed from the sheet.
const hiddenItems = new Set();
let pendingDeletion = null;

const countLabel = count => (count === 0 ? 'אין דיווחים' : count === 1 ? 'דיווח אחד' : `${count} דיווחים`);

export function initReports() {
    $('filter-garden').addEventListener('change', renderReports);
    document.querySelectorAll('#range-chips .chip').forEach(chip => chip.addEventListener('click', () => {
        rangeMode = chip.dataset.range;
        renderReports();
        // A custom range needs its dates, which live in the filter sheet.
        if (rangeMode === 'custom') $('filters-sheet').showModal();
    }));
    const filtersSheet = $('filters-sheet');
    filtersSheet.addEventListener('click', event => { if (event.target === filtersSheet) filtersSheet.close(); });
    $('filter-unreported').addEventListener('click', () => {
        onlyUnreported = !onlyUnreported;
        renderReports();
    });
    ['filter-from', 'filter-to'].forEach(id => $(id).addEventListener('change', renderReports));
    let keywordTimer;
    $('filter-keywords').addEventListener('input', () => {
        clearTimeout(keywordTimer);
        keywordTimer = setTimeout(renderList, 150);
    });
    $('reports-results').addEventListener('change', event => {
        const toggle = event.target.closest('[data-reported-toggle]');
        if (toggle) toggleReported(findEntry(toggle.dataset.id), toggle.checked);
    });
    registerActions({
        'open-filters': () => filtersSheet.showModal(),
        'close-filters': () => filtersSheet.close(),
        'clear-filters': clearFilters,
        'entry-edit': button => startEditEntry(findEntry(button.dataset.id)),
        'entry-delete': button => scheduleDeletion('entry', findEntry(button.dataset.id)),
        'absence-edit': button => startEditAbsence(findAbsence(button.dataset.id)),
        'absence-delete': button => scheduleDeletion('absence', findAbsence(button.dataset.id)),
        'mark-all-reported': markAllReported
    });
    // Leaving the page must not lose a deletion that is waiting for its undo window to pass.
    window.addEventListener('pagehide', () => commitPendingDeletion());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') commitPendingDeletion(); });
}

const findEntry = id => store.entries.find(entry => entry.id === id);
const findAbsence = id => store.absences.find(absence => absence.id === id);

function selectedGardenId() {
    const value = $('filter-garden').value;
    return value ? Number(value) : null;
}

// null = no date limit, false = invalid custom range
function filterRange() {
    if (rangeMode === 'all') return null;
    const today = new Date();
    if (rangeMode === 'custom') {
        const from = $('filter-from').value;
        const to = $('filter-to').value || from;
        if (!from) return null;
        return to < from ? false : { from, to };
    }
    const from = new Date(today);
    if (rangeMode === 'month') from.setDate(1);
    if (rangeMode === 'week') from.setDate(today.getDate() - 6);
    return { from: toIsoDate(from), to: toIsoDate(today) };
}

function syncFilterControls() {
    document.querySelectorAll('#range-chips .chip').forEach(chip => setPressed(chip, chip.dataset.range === rangeMode));
    $('custom-range').hidden = rangeMode !== 'custom';
    setPressed($('filter-unreported'), onlyUnreported);
    const active = (selectedGardenId() !== null ? 1 : 0) + (onlyUnreported ? 1 : 0);
    $('filter-count').textContent = String(active);
    $('filter-count').hidden = !active;
}

function renderGardenFilter() {
    const select = $('filter-garden');
    const previous = select.value;
    select.innerHTML = '<option value="">כל הגנים</option>' + store.gardens.map(garden => `<option value="${garden.id}">${escapeHtml(garden.name)}</option>`).join('');
    if (store.gardens.some(garden => String(garden.id) === previous)) select.value = previous;
}

function clearFilters() {
    $('filter-garden').value = '';
    $('filter-from').value = '';
    $('filter-to').value = '';
    $('filter-keywords').value = '';
    rangeMode = 'month';
    onlyUnreported = false;
    resetCalendarMonth();
    renderReports();
}

export function renderReports() {
    syncFilterControls();
    renderGardenFilter();
    const singleDay = rangeMode === 'custom' && $('filter-from').value && $('filter-from').value === $('filter-to').value ? $('filter-from').value : '';
    renderCalendar({
        gardenId: selectedGardenId(),
        selectedDate: singleDay,
        onSelect: date => {
            rangeMode = 'custom';
            $('filter-from').value = date;
            $('filter-to').value = date;
            renderReports();
            $('reports-results').scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    });
    renderList();
}

function findMatches(range, keywords) {
    const gardenId = selectedGardenId();
    const matchesKeywords = text => keywords.every(keyword => text.includes(keyword));
    const matches = [];
    store.entries.forEach(entry => {
        if (hiddenItems.has(entry)) return;
        if (gardenId !== null && entry.gardenId !== gardenId) return;
        if (range && (entry.date < range.from || entry.date > range.to)) return;
        if (onlyUnreported && entry.reported) return;
        if (!matchesKeywords(`${entry.text} ${entry.activity}`.toLocaleLowerCase('he'))) return;
        matches.push({ entry, date: entry.date, rowNumber: entry.rowNumber });
    });
    // Absences belong to no garden, so the garden filter never hides them.
    store.absences.forEach(absence => {
        if (onlyUnreported || hiddenItems.has(absence)) return;
        if (range && (absence.to < range.from || absence.from > range.to)) return;
        if (!matchesKeywords(`${absence.type} ${absence.note}`.toLocaleLowerCase('he'))) return;
        matches.push({ absence, date: absence.from, rowNumber: absence.rowNumber });
    });
    return matches.sort((first, second) => second.date.localeCompare(first.date) || second.rowNumber - first.rowNumber);
}

function renderList() {
    const results = $('reports-results');
    const range = filterRange();
    if (range === false) {
        results.innerHTML = emptyState(icon('triangle-alert'), 'טווח תאריכים לא תקין', 'תאריך הסיום חייב להיות אחרי תאריך ההתחלה.');
        lastMatches = [];
        return;
    }
    const keywords = $('filter-keywords').value.trim().toLocaleLowerCase('he').split(/\s+/).filter(Boolean);
    const matches = findMatches(range, keywords);
    lastMatches = matches;
    if (!matches.length) {
        results.innerHTML = onlyUnreported
            ? emptyState(icon('circle-check'), 'הכל דווח', 'אין דיווחים שממתינים לדיווח בתקופה הנבחרת.')
            : emptyState(icon('inbox'), 'אין דיווחים להצגה', 'נסה לשנות את הגן או את התקופה.');
        return;
    }

    const gardenId = selectedGardenId();
    const scope = gardenId === null ? 'כל הגנים' : gardenName(gardenId);
    const period = range ? formatDateRange(range.from, range.to) : 'כל התקופות';
    const pending = matches.filter(item => item.entry && !item.entry.reported).length;
    const summary = `${countLabel(matches.length)}${pending && !onlyUnreported ? ` · ${pending} טרם דווחו` : ''} · ${scope} · ${period}${keywords.length ? ` · מילות חיפוש: ${keywords.join(', ')}` : ''}`;
    const parts = [`<div class="results-summary"><span class="muted-note">${escapeHtml(summary)}</span>${onlyUnreported && pending ? `<button type="button" class="bt bt-todo" data-action="mark-all-reported" data-busy-lock>${icon('check-check')}${say('markAllReported')}</button>` : ''}</div>`];
    let lastDate = null;
    matches.forEach(item => {
        if (item.date !== lastDate) {
            lastDate = item.date;
            parts.push(`<h3 class="day-heading">${escapeHtml(formatDayHeading(item.date))}</h3>`);
        }
        parts.push(item.absence ? absenceCard(item.absence) : entryCard(item.entry, gardenId === null));
    });
    results.innerHTML = parts.join('');
}

function entryCard(entry, showGarden) {
    const tags = splitActivities(entry.activity)
        .map(value => `<span class="entry-activity-tag" style="--activity-color:${activityColor(value)}"><span class="activity-tag-dot" aria-hidden="true"></span>${escapeHtml(value)}</span>`).join('');
    const id = escapeHtml(entry.id);
    return `<article class="entry-card">
        <div class="entry-head">
            <div class="entry-meta">
                ${showGarden ? `<span class="entry-garden">${escapeHtml(gardenName(entry.gardenId))}</span>` : ''}
                ${entry.timestamp ? `<span class="entry-date">${escapeHtml(entry.timestamp)}</span>` : ''}
            </div>
            <div class="entry-actions">
                <label class="reported-toggle${entry.reported ? ' is-on' : ''}">
                    <input type="checkbox" data-reported-toggle data-id="${id}" ${entry.reported ? 'checked' : ''}>
                    <span class="when-off">${icon('square')}${say('markReported')}</span><span class="when-on">${icon('check')}דווח</span>
                </label>
                <div class="card-menu">
                    <button class="icon-btn" type="button" data-menu-toggle aria-haspopup="true" aria-expanded="false" aria-label="פעולות">${icon('ellipsis-vertical')}</button>
                    <div class="menu-pop">
                        <button type="button" data-action="entry-edit" data-id="${id}">עריכה</button>
                        <button type="button" class="is-danger" data-action="entry-delete" data-id="${id}">מחיקה</button>
                    </div>
                </div>
            </div>
        </div>
        <div class="entry-text">${escapeHtml(entry.text)}</div>
        ${tags ? `<div class="entry-activities">${tags}</div>` : ''}
    </article>`;
}

function absenceCard(absence) {
    const id = escapeHtml(absence.id);
    return `<article class="entry-card is-absence" style="--absence-color:${ABSENCE_COLOR}">
        <div class="entry-head">
            <div class="entry-meta">
                <span class="entry-garden">${escapeHtml(absence.type)}</span>
                <span class="entry-date">${escapeHtml(formatDateRange(absence.from, absence.to))}</span>
            </div>
            <div class="entry-actions">
                <div class="card-menu">
                    <button class="icon-btn" type="button" data-menu-toggle aria-haspopup="true" aria-expanded="false" aria-label="פעולות להיעדרות">${icon('ellipsis-vertical')}</button>
                    <div class="menu-pop">
                        <button type="button" data-action="absence-edit" data-id="${id}">עריכה</button>
                        <button type="button" class="is-danger" data-action="absence-delete" data-id="${id}">מחיקה</button>
                    </div>
                </div>
            </div>
        </div>
        ${absence.note ? `<div class="entry-text">${escapeHtml(absence.note)}</div>` : ''}
    </article>`;
}

// The checkbox flips at once; if saving fails it flips back.
async function toggleReported(entry, reported) {
    if (!entry) return;
    entry.reported = reported;
    renderList();
    const saved = await runWrite(() => setEntriesReported([entry], reported), { busyLabel: 'מעדכן...', failure: 'עדכון סטטוס הדיווח נכשל' });
    if (!saved) {
        entry.reported = !reported;
        renderList();
    }
}

async function markAllReported() {
    const entries = lastMatches.filter(item => item.entry && !item.entry.reported).map(item => item.entry);
    if (!entries.length) return;
    const approved = await openDialog({ title: 'סימון כדווח', text: `לסמן ${countLabel(entries.length)} כדווחו?`, confirmLabel: 'סמן הכל' });
    if (!approved) return;
    await runWrite(() => setEntriesReported(entries, true), { busyLabel: 'מעדכן...', success: `סומנו כדווחו: ${countLabel(entries.length)}`, failure: 'הסימון נכשל' });
}

function scheduleDeletion(kind, item) {
    if (!item) return;
    commitPendingDeletion();
    forgetItem(item);
    hiddenItems.add(item);
    renderList();
    const deletion = { kind, item, timer: setTimeout(() => commitPendingDeletion(), UNDO_DELAY_MS) };
    pendingDeletion = deletion;
    showToast(kind === 'entry' ? 'הדיווח נמחק' : 'ההיעדרות נמחקה', false, {
        actionLabel: 'בטל',
        duration: UNDO_DELAY_MS,
        onAction: () => {
            if (pendingDeletion !== deletion) return;
            clearTimeout(deletion.timer);
            pendingDeletion = null;
            hiddenItems.delete(item);
            renderList();
            showToast('המחיקה בוטלה');
        }
    });
}

export function commitPendingDeletion() {
    const deletion = pendingDeletion;
    if (!deletion) return Promise.resolve(true);
    clearTimeout(deletion.timer);
    pendingDeletion = null;
    const { kind, item } = deletion;
    return runWrite(() => (kind === 'entry' ? deleteEntry(item) : deleteAbsence(item)), {
        busyLabel: 'מוחק...',
        failure: kind === 'entry' ? 'מחיקת הדיווח נכשלה' : 'מחיקת ההיעדרות נכשלה'
    }).then(saved => {
        hiddenItems.delete(item);
        if (!saved) renderList();
        return saved;
    });
}

export function resetReports() {
    if (pendingDeletion) clearTimeout(pendingDeletion.timer);
    pendingDeletion = null;
    hiddenItems.clear();
}
