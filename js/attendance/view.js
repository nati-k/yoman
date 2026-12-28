import { getAccount, track } from '../firebase/index.js';
import { clearHours, gardenName, hoursFor, saveHours, store } from '../data/repository.js';
import { registerActions } from '../ui/actions.js';
import { runWrite } from '../ui/busy.js';
import { $, escapeHtml } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { fullName, onProfileChange } from '../ui/profile.js';
import { showToast } from '../ui/toast.js';
import { getCurrentView } from '../views/navigation.js';
import { DOCX_MIME, attendanceDocx, attendanceFileName } from './docx.js';
import { DEFAULT_HOURS, buildMonth, monthKey, monthTitle, shiftMonth, shortDate } from './model.js';

const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let currentKey = monthKey(new Date());
let editingDate = null;
let downloading = false;
// iOS shares a file only straight from the tap, so the file is prepared ahead of time there.
let prepared = { signature: '', file: null, promise: null };

const attendanceEntries = () => {
    const included = new Set(store.gardens.filter(garden => garden.inAttendance !== false).map(garden => garden.id));
    return store.entries.filter(entry => included.has(entry.gardenId));
};
const currentDays = () => buildMonth(currentKey, {
    entries: attendanceEntries(), absences: store.absences, hours: store.hours, gardenName,
    showAbsences: $('att-show-absences').checked
});
const signatureOf = (key, name, days) => JSON.stringify({ key, name, days });

export function initAttendance() {
    ['att-default-entry', 'att-default-exit'].forEach(id => $(id).addEventListener('change', saveMonthHours));
    $('att-show-absences').addEventListener('change', renderAttendance);
    const sheet = $('att-day-sheet');
    sheet.addEventListener('click', event => { if (event.target === sheet) sheet.close(); });
    $('att-day-form').addEventListener('submit', saveDayHours);
    registerActions({
        'attendance-prev': () => changeMonth(-1),
        'attendance-next': () => changeMonth(1),
        'attendance-edit-day': button => openDay(button.dataset.date),
        'attendance-close-day': () => sheet.close(),
        'attendance-reset-day': resetDayHours,
        'attendance-download': () => { downloadReport(); }
    });
    onProfileChange(() => { if (getCurrentView() === 'attendance') renderAttendance(); });
}

function changeMonth(offset) {
    currentKey = shiftMonth(currentKey, offset);
    renderAttendance();
}

const validRange = (entryTime, exitTime) => !entryTime || !exitTime || entryTime < exitTime;

function hoursLabel(day) {
    if (day.entryTime || day.exitTime) return `<span dir="ltr">${escapeHtml(day.entryTime || '—')}–${escapeHtml(day.exitTime || '—')}</span>`;
    if (day.weekend && !day.hasOwnHours) return `<span class="visually-hidden">${escapeHtml(day.weekend)}</span>`;
    return 'הוספת שעות';
}

function dayMarkup(day) {
    const isWorkday = !day.weekend;
    const missing = isWorkday && !day.hasReports && !day.hasAbsences;
    const classes = ['att-day', day.weekend ? 'is-weekend' : '', day.hasAbsences ? 'is-absence' : '', missing ? 'is-unreported' : '', day.hasReports ? 'is-reported' : ''].filter(Boolean).join(' ');
    const content = [
        day.gardens.length ? `<div class="att-gardens">${escapeHtml(day.gardens.join(', '))}</div>` : '',
        day.activities.length ? `<div class="att-activities">${escapeHtml(day.activities.join(', '))}</div>` : '',
        day.absences.length ? `<div class="att-absence">${escapeHtml(day.absences.join(', '))}</div>` : '',
        day.hasAbsences && !day.absences.length && !day.hasReports ? '<div class="att-empty">היעדרות</div>' : '',
        missing ? '<div class="att-empty">אין דיווח</div>' : ''
    ].join('');
    const hasHours = Boolean(day.entryTime || day.exitTime);
    return `<div class="${classes}" data-date="${day.date}">
        <div class="att-date"><b>${day.day}</b><span>${WEEKDAYS[day.weekday]}</span></div>
        <div class="att-content">${content}</div>
        <button type="button" class="att-hours${hasHours ? ' has-hours' : ''}${day.hasOwnHours ? ' is-own' : ''}" data-action="attendance-edit-day" data-date="${day.date}" aria-label="שעות ליום ${shortDate(day.date)}">${hasHours ? '' : icon('plus')}${hoursLabel(day)}${hasHours ? icon('pencil') : ''}</button>
    </div>`;
}

export function renderAttendance() {
    const days = currentDays();
    const name = fullName();
    $('att-month-label').textContent = monthTitle(currentKey);
    $('att-name').textContent = name ? `שם: ${name}` : 'שם: לא הוגדר';
    $('att-name-edit').hidden = !getAccount();
    $('att-name-unavailable').hidden = Boolean(getAccount());
    const defaults = hoursFor(currentKey) || DEFAULT_HOURS;
    [['att-default-entry', defaults.entryTime], ['att-default-exit', defaults.exitTime]].forEach(([id, value]) => {
        if (document.activeElement !== $(id)) $(id).value = value || '';
    });
    const reported = days.filter(day => day.hasReports).length;
    const missing = days.filter(day => !day.weekend && !day.hasReports && !day.hasAbsences).length;
    $('att-summary').textContent = `${reported} ימים עם דיווח${missing ? ` · ${missing} ימי חול ללא דיווח` : ''}`;
    $('att-days').innerHTML = days.map(dayMarkup).join('');
    if (isIOS()) prepareFile(days, name).catch(() => {});
}

async function saveMonthHours() {
    const entryTime = $('att-default-entry').value;
    const exitTime = $('att-default-exit').value;
    if (!validRange(entryTime, exitTime)) {
        showToast('שעת היציאה חייבת להיות אחרי שעת הכניסה.', true);
        return;
    }
    const key = currentKey;
    await runWrite(() => saveHours(key, { entryTime, exitTime }), { busyLabel: 'שומר שעות...', failure: 'שמירת השעות נכשלה' });
    renderAttendance();
}

function openDay(date) {
    const day = currentDays().find(item => item.date === date);
    if (!day) return;
    editingDate = date;
    const form = $('att-day-form');
    // A day without hours of its own starts from the month's hours, so it only needs a tweak.
    const month = hoursFor(currentKey) || DEFAULT_HOURS;
    const start = day.hasOwnHours || day.entryTime || day.exitTime ? day : month;
    form.elements.entryTime.value = start.entryTime;
    form.elements.exitTime.value = start.exitTime;
    $('att-day-title').textContent = `יום ${WEEKDAYS[day.weekday]} ${shortDate(date)}`;
    $('att-day-note').textContent = day.hasOwnHours ? 'ליום הזה הוגדרו שעות משלו.' : 'השעות שיישמרו כאן יחליפו את השעות הכלליות ביום הזה.';
    $('att-day-reset').hidden = !day.hasOwnHours;
    $('att-day-sheet').showModal();
}

async function saveDayHours(event) {
    event.preventDefault();
    const form = $('att-day-form');
    const entryTime = form.elements.entryTime.value;
    const exitTime = form.elements.exitTime.value;
    if (!validRange(entryTime, exitTime)) {
        showToast('שעת היציאה חייבת להיות אחרי שעת הכניסה.', true);
        return;
    }
    const date = editingDate;
    $('att-day-sheet').close();
    await runWrite(() => saveHours(date, { entryTime, exitTime }), { busyLabel: 'שומר שעות...', failure: 'שמירת השעות נכשלה' });
}

async function resetDayHours() {
    const date = editingDate;
    $('att-day-sheet').close();
    await runWrite(() => clearHours(date), { busyLabel: 'מעדכן...', failure: 'העדכון נכשל' });
}

function prepareFile(days, name) {
    const signature = signatureOf(currentKey, name, days);
    if (prepared.signature === signature) return prepared.promise;
    const key = currentKey;
    const promise = attendanceDocx({ key, name, days }).then(blob => {
        const file = new File([blob], attendanceFileName(key, name), { type: DOCX_MIME });
        if (prepared.signature === signature) prepared.file = file;
        return file;
    });
    prepared = { signature, file: null, promise };
    promise.catch(() => { if (prepared.promise === promise) prepared = { signature: '', file: null, promise: null }; });
    return promise;
}

function saveWithLink(file) {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function downloadReport() {
    if (downloading) return;
    const days = currentDays();
    const name = fullName();
    const ready = prepared.signature === signatureOf(currentKey, name, days) ? prepared.file : null;
    if (ready && isIOS() && navigator.canShare?.({ files: [ready] })) {
        navigator.share({ files: [ready] }).then(() => track('attendance_download', { month: currentKey, via: 'share' }), error => {
            if (error.name !== 'AbortError') saveWithLink(ready);
        });
        return;
    }
    downloading = true;
    const button = $('att-download');
    button.disabled = true;
    button.classList.add('is-loading');
    try {
        const file = await prepareFile(days, name);
        saveWithLink(file);
        track('attendance_download', { month: currentKey, via: 'file' });
    } catch (error) {
        console.error(error);
        showToast(`הורדת הדוח נכשלה: ${error.message}`, true);
    } finally {
        downloading = false;
        button.disabled = false;
        button.classList.remove('is-loading');
    }
}
