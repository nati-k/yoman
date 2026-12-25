import { ABSENCE_COLOR } from '../config.js';
import { store } from '../data/repository.js';
import { $, escapeHtml } from '../ui/dom.js';
import { todayIso } from '../utils/dates.js';

const WEEKDAYS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
let month = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let lastOptions = null;

// Colors are spread evenly around the hue circle, ordered by name so they stay stable.
export function gardenColors(gardens) {
    const sorted = [...gardens].sort((first, second) => (first.name < second.name ? -1 : first.name > second.name ? 1 : 0));
    return new Map(sorted.map((garden, index) => [garden.id, `hsl(${(index * 360 / sorted.length).toFixed(2)} 68% 40%)`]));
}

export function resetCalendarMonth() {
    month = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
}

export function initCalendar() {
    $('calendar-prev').addEventListener('click', () => changeMonth(-1));
    $('calendar-next').addEventListener('click', () => changeMonth(1));
    $('calendar-toggle').addEventListener('click', () => {
        const wrap = $('report-calendar-wrap');
        wrap.hidden = !wrap.hidden;
        $('calendar-toggle').setAttribute('aria-expanded', String(!wrap.hidden));
    });
}

function changeMonth(offset) {
    month = new Date(month.getFullYear(), month.getMonth() + offset, 1);
    if (lastOptions) renderCalendar(lastOptions);
}

/** options: { gardenId (null = all), selectedDate, onSelect(date) } */
export function renderCalendar(options) {
    lastOptions = options;
    const calendar = $('report-calendar');
    const year = month.getFullYear();
    const monthIndex = month.getMonth();
    const prefix = `${year}-${String(monthIndex + 1).padStart(2, '0')}-`;
    const monthName = month.toLocaleDateString('he-IL', { month: 'long' });
    $('calendar-month-label').textContent = month.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });

    const gardens = options.gardenId === null ? store.gardens : store.gardens.filter(garden => garden.id === options.gardenId);
    const colors = gardenColors(store.gardens);
    const gardensByDate = new Map();
    const visibleIds = new Set(gardens.map(garden => garden.id));
    store.entries.forEach(entry => {
        if (!visibleIds.has(entry.gardenId) || !entry.date.startsWith(prefix)) return;
        if (!gardensByDate.has(entry.date)) gardensByDate.set(entry.date, new Set());
        gardensByDate.get(entry.date).add(entry.gardenId);
    });
    const absentDays = new Set();
    store.absences.forEach(absence => {
        for (let day = 1; day <= 31; day++) {
            const date = `${prefix}${String(day).padStart(2, '0')}`;
            if (absence.from <= date && date <= absence.to) absentDays.add(date);
        }
    });

    const cells = WEEKDAYS.map(day => `<div class="calendar-weekday">${day}</div>`);
    const firstWeekday = new Date(year, monthIndex, 1).getDay();
    for (let blank = 0; blank < firstWeekday; blank++) cells.push('<div aria-hidden="true"></div>');
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    for (let day = 1; day <= daysInMonth; day++) {
        const date = `${prefix}${String(day).padStart(2, '0')}`;
        const ids = [...(gardensByDate.get(date) || [])];
        const names = ids.map(id => store.gardens.find(garden => garden.id === id)?.name || '');
        const absent = absentDays.has(date);
        const dots = ids.map((id, index) => `<span class="calendar-dot" style="background:${colors.get(id)}" title="${escapeHtml(names[index])}"></span>`).join('') +
            (absent ? `<span class="calendar-dot is-absence" style="background:${ABSENCE_COLOR}" title="חופשה / מחלה"></span>` : '');
        const label = `${day} ${monthName}${ids.length ? `, ${ids.length} גנים עם עדכון` : ''}${absent ? ', חופשה או מחלה' : ''}`;
        const classes = `calendar-day${ids.length || absent ? ' has-reports' : ''}${date === options.selectedDate ? ' is-selected' : ''}${date === todayIso() ? ' is-today' : ''}`;
        cells.push(`<button type="button" class="${classes}" data-date="${date}" aria-label="${escapeHtml(label)}" title="${escapeHtml([...names, ...(absent ? ['חופשה / מחלה'] : [])].join(', ') || String(day))}"><span class="calendar-day-number">${day}</span><span class="calendar-dots">${dots}</span></button>`);
    }
    calendar.innerHTML = cells.join('');
    calendar.onclick = event => {
        const button = event.target.closest('[data-date]');
        if (button) options.onSelect(button.dataset.date);
    };

    $('calendar-legend').innerHTML = gardens.map(garden => `<span class="activity-legend-item"><span class="activity-legend-dot" style="background:${colors.get(garden.id)}"></span>${escapeHtml(garden.name)}</span>`).join('') +
        (store.absences.length ? `<span class="activity-legend-item"><span class="activity-legend-dot is-absence" style="background:${ABSENCE_COLOR}"></span>חופשה / מחלה</span>` : '');
}
