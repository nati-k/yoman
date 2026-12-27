export const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

export function toIsoDate(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export const todayIso = () => toIsoDate(new Date());

export function dateOffsetIso(offset) {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return toIsoDate(date);
}

export function formatHebrewDate(dateStr) {
    const parts = (dateStr || '').split('-');
    if (parts.length !== 3) return dateStr || '';
    const month = parseInt(parts[1], 10);
    if (month < 1 || month > 12) return dateStr;
    return `${parseInt(parts[2], 10)} ב${MONTHS[month - 1]} ${parts[0]}`;
}

export function formatDateRange(from, to) {
    return from === to ? formatHebrewDate(from) : `${formatHebrewDate(from)} - ${formatHebrewDate(to)}`;
}

export function formatDayHeading(date) {
    if (date === todayIso()) return 'היום';
    if (date === dateOffsetIso(-1)) return 'אתמול';
    const parsed = new Date(`${date}T12:00:00`);
    if (Number.isNaN(parsed.getTime())) return date;
    const options = { weekday: 'long', day: 'numeric', month: 'long' };
    if (parsed.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
    return parsed.toLocaleDateString('he-IL', options);
}

export function nowTime() {
    return new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
}
