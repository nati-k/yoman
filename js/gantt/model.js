// Weekly schedule model and its Google Sheets layout.
export const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי'];
export const SLOT_MINUTES = 15;
export const SLOT_PIXELS = 24;
export const DAY_START = 480;
export const DAY_END = 1200;
export const SLOTS_PER_DAY = (DAY_END - DAY_START) / SLOT_MINUTES;
export const DEFAULTS = [
    ['עבודה בגנים', '#FADBD8'], ['מעבר בין גנים', '#FFF2CC'],
    ["סופרוויז'ן קבוצתי / ישיבת צוות", '#E2EFDA'],
    ['קמפוס סייעות / הכשרת תומכות', '#D9E1F2'],
    ["סופרוויז'ן דואט / נמל", '#E8DDF2'], ['פגישות ממשקים', '#D1F2EB'],
    ['ישיבות צוות בגנים', '#BDD7EE'], ['הדרכה אישית לאשת צוות', '#FCE4D6'],
    ["סופרוויז'ן אישי חודשי", '#E2EFDA'],
    ["סופרוויז'ן ללמוד לחיות ביחד/הורים", '#E8DDF2'],
    ['העברת הכשרות לצוותים והורים', '#D9E1F2']
].map(([name, color], index) => ({ id: `type-${index}`, name, color }));
export const blank = week => ({ version: 1, week, activities: structuredClone(DEFAULTS), events: [] });
export const time = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const minutes = value => Number(value.split(':')[0]) * 60 + Number(value.split(':')[1]);
export const iso = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const dateAt = value => new Date(`${value}T12:00:00`);
export const shift = (week, count) => { const date = dateAt(week); date.setDate(date.getDate() + count); return iso(date); };
export const sunday = value => { const date = dateAt(value); date.setDate(date.getDate() - date.getDay()); return iso(date); };
export const shortDate = value => dateAt(value).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' });
export const title = week => `גאנט למדריכה ${shortDate(week)}–${shortDate(shift(week, 4))}`;

export function lanes(events) {
    const ends = [];
    const arranged = [...events].sort((first, second) => first.start - second.start || first.end - second.end).map(event => {
        let lane = ends.findIndex(end => end <= event.start);
        if (lane < 0) lane = ends.length;
        ends[lane] = event.end;
        return { ...event, lane };
    });
    return { count: Math.max(1, ends.length), events: arranged };
}

export function validateModel(model, week) {
    if (model.version !== 1 || model.week !== week || !Array.isArray(model.activities) || !Array.isArray(model.events)) throw new Error('קובץ השבוע אינו בפורמט של הפורטל.');
    if (model.activities.some(activity => !activity.id || typeof activity.name !== 'string' || !/^#[0-9a-f]{6}$/i.test(activity.color))) throw new Error('מקראת הפעילויות אינה תקינה.');
    if (model.events.some(event => !event.id || !Number.isInteger(event.day) || event.day < 0 || event.day > 4 || !Number.isInteger(event.start) || !Number.isInteger(event.end) || event.start < DAY_START || event.end > DAY_END || event.start >= event.end || event.start % SLOT_MINUTES || event.end % SLOT_MINUTES || !model.activities.some(activity => activity.id === event.activity))) throw new Error('נתוני הלו״ז אינם תקינים.');
    return model;
}

export function legendFor(model) {
    return model.activities.filter(activity => {
        const original = DEFAULTS.find(item => item.id === activity.id);
        return !original || Number(activity.id.slice(5)) < 8 || activity.name !== original.name || activity.color.toUpperCase() !== original.color;
    });
}

export function dimensionsFor(model) {
    const layouts = DAYS.map((day, index) => lanes(model.events.filter(event => event.day === index)));
    const heights = [35, 20, 12, 30, ...Array(SLOTS_PER_DAY).fill(12), 15, 25, 10, ...Array(Math.ceil(legendFor(model).length / 4)).fill(26)];
    const widths = [16, ...layouts.flatMap(layout => Array(layout.count).fill(25 / layout.count))];
    return { heights, widths, layouts };
}

export function dimensionRequests(model) {
    const dimensions = dimensionsFor(model);
    // Adjacent rows or columns with the same size share one request.
    const grouped = (dimension, sizes) => {
        const requests = [];
        sizes.forEach((size, index) => {
            const last = requests.at(-1)?.updateDimensionProperties;
            if (last && last.properties.pixelSize === size) last.range.endIndex = index + 1;
            else requests.push({ updateDimensionProperties: { range: { sheetId: 0, dimension, startIndex: index, endIndex: index + 1 }, properties: { pixelSize: size }, fields: 'pixelSize' } });
        });
        return requests;
    };
    return [
        ...grouped('ROWS', dimensions.heights.map(height => Math.round(height * 96 / 72))),
        ...grouped('COLUMNS', dimensions.widths.map(width => Math.floor(width * 7 + 5)))
    ];
}

export function sheetsFor(model) {
    const layouts = DAYS.map((day, index) => lanes(model.events.filter(event => event.day === index)));
    const columns = 1 + layouts.reduce((sum, layout) => sum + layout.count, 0);
    const rgb = color => ({ red: parseInt(color.slice(1, 3), 16) / 255, green: parseInt(color.slice(3, 5), 16) / 255, blue: parseInt(color.slice(5, 7), 16) / 255 });
    const profiles = {
        plain: { textFormat: { fontFamily: 'Arial', fontSize: 11, bold: false } },
        title: { textFormat: { fontFamily: 'Calibri', fontSize: 16, bold: true, foregroundColor: rgb('#203764') } },
        subtitle: { textFormat: { fontFamily: 'Calibri', fontSize: 11, bold: false, foregroundColor: rgb('#595959') } },
        heading: { textFormat: { fontFamily: 'Calibri', fontSize: 11, bold: true, foregroundColor: rgb('#203764') } },
        body: { textFormat: { fontFamily: 'Calibri', fontSize: 10, bold: false, foregroundColor: rgb('#000000') } },
        activity: { textFormat: { fontFamily: 'Calibri', fontSize: 10, bold: true, foregroundColor: rgb('#000000') } },
        legendTitle: { textFormat: { fontFamily: 'Calibri', fontSize: 12, bold: true, foregroundColor: rgb('#203764') } }
    };
    const cell = (text = '', color = null, profile = 'plain') => {
        const format = structuredClone(profiles[profile]);
        if (profile !== 'plain') Object.assign(format, { horizontalAlignment: profile === 'legendTitle' ? 'RIGHT' : 'CENTER', verticalAlignment: 'MIDDLE', wrapStrategy: profile === 'legendTitle' ? 'OVERFLOW_CELL' : 'WRAP' });
        if (color) Object.assign(format, { backgroundColor: rgb(color), borders: Object.fromEntries(['top', 'bottom', 'left', 'right'].map(side => [side, { style: 'SOLID', color: rgb('#D3D3D3') }])) });
        return { userEnteredValue: { stringValue: String(text) }, userEnteredFormat: format };
    };
    const legend = legendFor(model);
    const legendTitleRow = 5 + SLOTS_PER_DAY;
    const legendStartRow = legendTitleRow + 2;
    const rows = Array.from({ length: legendStartRow + Math.ceil(legend.length / 4) }, () => ({ values: Array.from({ length: columns }, () => cell()) }));
    rows[0].values[0] = cell('מערכת שעות שבועית', null, 'title');
    rows[1].values[0] = cell('מלווה גני ילדים - תכנון שבועי מלא', null, 'subtitle');
    rows[3].values[0] = cell('שעות', '#C9D0F8', 'heading');
    const merges = [{ sheetId: 0, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: columns }, { sheetId: 0, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: columns }, { sheetId: 0, startRowIndex: legendTitleRow, endRowIndex: legendTitleRow + 1, startColumnIndex: 0, endColumnIndex: columns }];
    const displayTime = value => `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
    for (let slot = 0; slot < SLOTS_PER_DAY; slot++) rows[slot + 4].values[0] = cell(`${displayTime(DAY_START + slot * SLOT_MINUTES)}-${displayTime(DAY_START + (slot + 1) * SLOT_MINUTES)}`, '#FFFFFF', 'heading');
    let column = 1;
    layouts.forEach((layout, day) => {
        for (let offset = 0; offset < layout.count; offset++) {
            rows[3].values[column + offset] = cell(offset ? '' : DAYS[day], '#C9D0F8', 'heading');
            for (let row = 4; row < 4 + SLOTS_PER_DAY; row++) rows[row].values[column + offset] = cell('', '#FFFFFF', 'body');
        }
        if (layout.count > 1) merges.push({ sheetId: 0, startRowIndex: 3, endRowIndex: 4, startColumnIndex: column, endColumnIndex: column + layout.count });
        layout.events.forEach(event => {
            const activity = model.activities.find(item => item.id === event.activity);
            const startRow = 4 + (event.start - DAY_START) / SLOT_MINUTES;
            const endRow = 4 + (event.end - DAY_START) / SLOT_MINUTES;
            const label = [event.place, event.text].filter(Boolean).join('\n') || activity.name;
            for (let row = startRow; row < endRow; row++) rows[row].values[column + event.lane] = cell(row === startRow ? label : '', activity.color, activity.id === 'type-1' ? 'body' : 'activity');
            if (endRow - startRow > 1) merges.push({ sheetId: 0, startRowIndex: startRow, endRowIndex: endRow, startColumnIndex: column + event.lane, endColumnIndex: column + event.lane + 1 });
        });
        column += layout.count;
    });
    rows[legendTitleRow].values[0] = cell('מקרא הצבעים', null, 'legendTitle');
    legend.forEach((activity, index) => {
        const day = index % 4;
        const startColumn = 1 + layouts.slice(0, day).reduce((sum, layout) => sum + layout.count, 0);
        const endColumn = startColumn + layouts[day].count;
        const row = legendStartRow + Math.floor(index / 4);
        for (let offset = startColumn; offset < endColumn; offset++) rows[row].values[offset] = cell(offset === startColumn ? activity.name : '', activity.color, 'activity');
        if (endColumn - startColumn > 1) merges.push({ sheetId: 0, startRowIndex: row, endRowIndex: row + 1, startColumnIndex: startColumn, endColumnIndex: endColumn });
    });
    const dataRows = ['yoman-gantt-v1', model.week, JSON.stringify(model.activities), ...model.events.map(event => JSON.stringify(event))].map(value => ({ values: [cell(value)] }));
    if (dataRows.some(row => row.values[0].userEnteredValue.stringValue.length > 45000)) throw new Error('הנתונים ארוכים מדי לשמירה.');
    return [
        { properties: { sheetId: 0, title: 'מערכת שעות שבועית', rightToLeft: true, gridProperties: { rowCount: rows.length, columnCount: columns, frozenRowCount: 0, frozenColumnCount: 0, hideGridlines: true } }, data: [{ startRow: 0, startColumn: 0, rowData: rows }], merges },
        { properties: { sheetId: 1, title: '_portal_data', hidden: true, gridProperties: { rowCount: Math.max(100, dataRows.length), columnCount: 1 } }, data: [{ startRow: 0, startColumn: 0, rowData: dataRows }] }
    ];
}
