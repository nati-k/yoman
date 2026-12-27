import { MONTHS } from '../utils/dates.js';

export const DEFAULT_HOURS = { entryTime: '08:00', exitTime: '17:00' };
const WEEKEND = { 5: 'שישי', 6: 'שבת' };
const pad = number => String(number).padStart(2, '0');
const unique = values => [...new Set(values.filter(Boolean))];
const splitActivities = value => (value || '').split(',').map(item => item.trim()).filter(Boolean);

export const monthKey = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;

export function shiftMonth(key, offset) {
    const [year, month] = key.split('-').map(Number);
    return monthKey(new Date(year, month - 1 + offset, 1));
}

export function monthTitle(key) {
    const [year, month] = key.split('-').map(Number);
    return `${MONTHS[month - 1]} ${year}`;
}

// The template writes dates like 6.11.2026.
export const shortDate = date => date.split('-').reverse().map(Number).join('.');

/**
 * One row per day of the month: the gardens and activities reported that day, absences, and the hours.
 * A day's own hours win; otherwise days with reports (and no absence) get the month's hours, or DEFAULT_HOURS.
 * Fridays and Saturdays show the day's name in the entry column, as the paper form does.
 */
export function buildMonth(key, { entries, absences, hours, gardenName, showAbsences = true }) {
    const [year, month] = key.split('-').map(Number);
    const dayCount = new Date(year, month, 0).getDate();
    const hoursByKey = new Map(hours.map(item => [item.key, item]));
    const defaults = hoursByKey.get(key) || DEFAULT_HOURS;
    return Array.from({ length: dayCount }, (_, index) => {
        const date = `${key}-${pad(index + 1)}`;
        const dayEntries = entries.filter(entry => entry.date === date).sort((first, second) => first.rowNumber - second.rowNumber);
        const absenceTypes = unique(absences.filter(absence => absence.from <= date && date <= absence.to).map(absence => absence.type));
        const weekday = new Date(year, month - 1, index + 1).getDay();
        const weekend = WEEKEND[weekday] || '';
        const own = hoursByKey.get(date);
        const usesDefault = !own && !weekend && !absenceTypes.length && dayEntries.length > 0;
        const times = own || (usesDefault ? defaults : null);
        return {
            date,
            day: index + 1,
            weekday,
            weekend,
            gardens: unique(dayEntries.map(entry => gardenName(entry.gardenId))),
            activities: unique(dayEntries.flatMap(entry => splitActivities(entry.activity))),
            absences: showAbsences ? absenceTypes : absenceTypes.filter(type => type !== 'חופשה' && type !== 'מחלה'),
            hasAbsences: absenceTypes.length > 0,
            hasReports: dayEntries.length > 0,
            hasOwnHours: Boolean(own),
            entryTime: times?.entryTime || '',
            exitTime: times?.exitTime || ''
        };
    });
}

// The text of each column in the Word form.
export const dayCells = day => ({
    date: shortDate(day.date),
    entry: day.entryTime || (day.hasOwnHours ? '' : day.weekend),
    exit: day.exitTime,
    garden: day.gardens.join(', '),
    notes: [...day.activities, ...day.absences].join(', ')
});
