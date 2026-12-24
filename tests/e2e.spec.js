import { expect, test } from '@playwright/test';

const BASE_URL = 'http://127.0.0.1:4173';
const SHEETS_URL = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_URL = 'https://www.googleapis.com/drive/v3/files';
const JOURNAL_ID = 'journal-1';
const JOURNAL_TITLE = 'יומן ליווי גנים';
const ATTENDANCE_TITLE = 'דוח נוכחות';
const ABSENCES_TITLE = 'יומן היעדרויות';
const GARDEN_HEADERS = ['תאריך', 'תוכן העדכון', 'שעת רישום', 'דווח', 'פעילות', 'מזהה'];
const ATTENDANCE_HEADERS = ['יום', 'שעת כניסה', 'שעת יציאה', 'גן', 'נוספים - הערות', 'דווחה', 'מזהה מקור'];
const ABSENCE_HEADERS = ['מתאריך', 'עד תאריך', 'סוג', 'הערה', 'מזהה'];

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const columnIndex = letters => [...letters].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1;
const cellValues = row => (row?.values || []).map(cell => cell?.userEnteredValue?.stringValue ?? '');
const sheetTitleFromRange = range => {
  const match = range.match(/^'((?:[^']|'')*)'!/);
  if (!match) throw new Error(`Unsupported Sheets range: ${range}`);
  return match[1].replace(/''/g, "'");
};

function makeMockGoogle({ seedJournal = true } = {}) {
  let nextSpreadsheet = 1;
  let nextDriveFile = 1;
  let nextSheetId = 1000;
  const spreadsheets = new Map();
  const driveFiles = new Map();

  const addSheet = (spreadsheet, title, sheetId, rows = []) => {
    spreadsheet.sheets.set(title, { sheetId, rows: rows.map(row => [...row]) });
  };
  const journal = { id: JOURNAL_ID, name: JOURNAL_TITLE, sheets: new Map() };
  addSheet(journal, 'גן א', 101, [
    GARDEN_HEADERS,
    [today(), 'דיווח קיים', '09:00', 'לא', 'מעטפת מקצועית', '']
  ]);
  addSheet(journal, 'גן ב', 102, [GARDEN_HEADERS]);
  addSheet(journal, ATTENDANCE_TITLE, 201, [
    ATTENDANCE_HEADERS,
    [today(), '08:00', '09:00', 'גן א', 'מעטפת מקצועית', 'לא', '']
  ]);
  addSheet(journal, ABSENCES_TITLE, 202, [ABSENCE_HEADERS]);
  addSheet(journal, 'גיליון אחר', 203, [['מזהה', 'נתונים'], ['x', 'לא גן']]);
  if (seedJournal) {
    spreadsheets.set(journal.id, journal);
    driveFiles.set(journal.id, {
      id: journal.id, name: journal.name, mimeType: 'application/vnd.google-apps.spreadsheet',
      appProperties: {}, parents: []
    });
  }

  const sheetById = (spreadsheet, id) => {
    for (const [title, sheet] of spreadsheet.sheets) if (sheet.sheetId === id) return { ...sheet, title };
    throw new Error(`Unknown sheet id: ${id}`);
  };
  const parseRange = range => {
    const match = range.match(/!([A-Z]+)(\d*)?(?::([A-Z]+)(\d*)?)?$/);
    if (!match) throw new Error(`Unsupported Sheets range: ${range}`);
    return {
      startColumn: columnIndex(match[1]),
      startRow: Number(match[2] || 1) - 1,
      endColumn: columnIndex(match[3] || match[1]) + 1,
      endRow: match[4] ? Number(match[4]) : Infinity
    };
  };
  const readRange = (spreadsheet, range) => {
    const title = sheetTitleFromRange(range);
    const sheet = spreadsheet.sheets.get(title);
    if (!sheet) throw new Error(`Unknown sheet: ${title}`);
    const { startColumn, startRow, endColumn, endRow } = parseRange(range);
    return sheet.rows.slice(startRow, endRow).map(row => row.slice(startColumn, endColumn));
  };
  const setCells = (sheet, startRow, startColumn, rows) => {
    rows.forEach((rowData, rowOffset) => {
      const rowIndex = startRow + rowOffset;
      while (sheet.rows.length <= rowIndex) sheet.rows.push([]);
      const values = cellValues(rowData);
      values.forEach((value, columnOffset) => {
        sheet.rows[rowIndex][startColumn + columnOffset] = value;
      });
    });
  };
  const json = (route, body, status = 200) => route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body)
  });

  async function handle(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const body = request.postDataJSON?.() || {};

    if (url.hostname === 'accounts.google.com') {
      return route.fulfill({
        contentType: 'text/javascript',
        body: 'window.google = window.google || {};',
        headers: { 'access-control-allow-origin': '*' }
      });
    }

    if (url.hostname === 'www.googleapis.com' && url.pathname === '/drive/v3/about') {
      return json(route, { user: { permissionId: 'mock-account' } });
    }

    if (url.hostname === 'www.googleapis.com' && url.pathname === '/drive/v3/files') {
      if (method === 'POST') {
        const id = `drive-${nextDriveFile++}`;
        const file = { id, ...body, parents: [] };
        driveFiles.set(id, file);
        return json(route, { id, name: file.name, appProperties: file.appProperties || {}, parents: [] });
      }
      const query = url.searchParams.get('q') || '';
      const name = query.match(/name='((?:\\.|[^'])*)'/)?.[1]?.replace(/\\'/g, "'");
      const folderQuery = query.includes("mimeType='application/vnd.google-apps.folder'");
      const files = [...driveFiles.values()]
        .filter(file => (!name || file.name === name) && (folderQuery
          ? file.mimeType === 'application/vnd.google-apps.folder'
          : file.mimeType === 'application/vnd.google-apps.spreadsheet'))
        .map(file => ({ ...file, modifiedTime: '2026-01-01T00:00:00Z' }));
      return json(route, { files });
    }

    const driveFileMatch = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
    if (url.hostname === 'www.googleapis.com' && driveFileMatch) {
      const id = decodeURIComponent(driveFileMatch[1]);
      const file = driveFiles.get(id);
      if (!file) return json(route, { error: { message: 'File not found' } }, 404);
      if (method === 'PATCH') {
        Object.assign(file, body, { appProperties: { ...file.appProperties, ...body.appProperties } });
        if (url.searchParams.has('addParents')) file.parents = [...new Set([...file.parents, url.searchParams.get('addParents')])];
      }
      return json(route, { id, name: file.name, appProperties: file.appProperties || {}, parents: file.parents || [] });
    }

    if (url.hostname !== 'sheets.googleapis.com' || !url.pathname.startsWith('/v4/spreadsheets')) {
      return json(route, { error: { message: `Unhandled mock request: ${method} ${url.href}` } }, 500);
    }

    if (url.pathname === '/v4/spreadsheets' && method === 'POST') {
      const id = `spreadsheet-${nextSpreadsheet++}`;
      const spreadsheet = { id, name: body.properties?.title || '', sheets: new Map() };
      for (const item of body.sheets || []) {
        const properties = item.properties || {};
        const initialRows = (item.data?.[0]?.rowData || []).map(cellValues);
        addSheet(spreadsheet, properties.title, properties.sheetId ?? nextSheetId++, initialRows);
      }
      spreadsheets.set(id, spreadsheet);
      driveFiles.set(id, {
        id, name: spreadsheet.name, mimeType: 'application/vnd.google-apps.spreadsheet',
        appProperties: {}, parents: []
      });
      return json(route, {
        spreadsheetId: id,
        sheets: [...spreadsheet.sheets].map(([title, sheet]) => ({
          properties: { title, sheetId: sheet.sheetId }
        }))
      });
    }

    const spreadsheetMatch = url.pathname.match(/^\/v4\/spreadsheets\/([^/:]+)(?::batchUpdate)?$/);
    if (!spreadsheetMatch) {
      const valuesMatch = url.pathname.match(/^\/v4\/spreadsheets\/([^/]+)\/values:batchGet$/);
      if (valuesMatch && method === 'GET') {
        const spreadsheet = spreadsheets.get(decodeURIComponent(valuesMatch[1]));
        if (!spreadsheet) return json(route, { error: { message: 'Spreadsheet not found' } }, 404);
        return json(route, { valueRanges: url.searchParams.getAll('ranges').map(range => ({ values: readRange(spreadsheet, range) })) });
      }
      const singleValuesMatch = url.pathname.match(/^\/v4\/spreadsheets\/([^/]+)\/values\/(.+)$/);
      if (singleValuesMatch && method === 'GET') {
        const spreadsheet = spreadsheets.get(decodeURIComponent(singleValuesMatch[1]));
        const range = decodeURIComponent(singleValuesMatch[2]);
        return json(route, { values: readRange(spreadsheet, range) });
      }
      return json(route, { error: { message: `Unhandled Sheets request: ${method} ${url.pathname}` } }, 500);
    }

    const id = decodeURIComponent(spreadsheetMatch[1]);
    const spreadsheet = spreadsheets.get(id);
    if (!spreadsheet) return json(route, { error: { message: 'Spreadsheet not found' } }, 404);
    if (method === 'GET') {
      return json(route, {
        sheets: [...spreadsheet.sheets].map(([title, sheet]) => ({ properties: { title, sheetId: sheet.sheetId } }))
      });
    }
    if (method !== 'POST') return json(route, { error: { message: `Unsupported method: ${method}` } }, 405);

    for (const change of body.requests || []) {
      if (change.addSheet) {
        const { title, sheetId } = change.addSheet.properties;
        addSheet(spreadsheet, title, sheetId);
      } else if (change.appendCells) {
        const sheet = sheetById(spreadsheet, change.appendCells.sheetId);
        change.appendCells.rows.forEach(row => sheet.rows.push(cellValues(row)));
      } else if (change.updateCells) {
        const update = change.updateCells;
        const sheet = sheetById(spreadsheet, update.start?.sheetId ?? update.range.sheetId);
        const startRow = update.start?.rowIndex ?? update.range.startRowIndex ?? 0;
        const startColumn = update.start?.columnIndex ?? update.range.startColumnIndex ?? 0;
        setCells(sheet, startRow, startColumn, update.rows || []);
      } else if (change.deleteDimension) {
        const { sheetId, startIndex, endIndex } = change.deleteDimension.range;
        sheetById(spreadsheet, sheetId).rows.splice(startIndex, endIndex - startIndex);
      } else if (change.updateSheetProperties) {
        const properties = change.updateSheetProperties.properties;
        const found = sheetById(spreadsheet, properties.sheetId);
        if (properties.title && properties.title !== found.title) {
          spreadsheet.sheets.delete(found.title);
          spreadsheet.sheets.set(properties.title, found);
        }
      } else if (change.deleteSheet) {
        const found = sheetById(spreadsheet, change.deleteSheet.sheetId);
        spreadsheet.sheets.delete(found.title);
      }
    }
    return json(route, { replies: [] });
  }

  return {
    handle,
    getSheetRows(title, spreadsheetId = JOURNAL_ID) {
      const sheet = spreadsheets.get(spreadsheetId)?.sheets.get(title);
      return sheet?.rows.map(row => [...row]) || [];
    },
    getSpreadsheetByName(name) {
      return [...spreadsheets.values()].find(spreadsheet => typeof name === 'string'
        ? spreadsheet.name === name
        : name.test(spreadsheet.name));
    },
    getSpreadsheetRows(id, title) {
      return spreadsheets.get(id)?.sheets.get(title)?.rows.map(row => [...row]) || [];
    },
    getJournalTitles() {
      return [...(spreadsheets.get(JOURNAL_ID)?.sheets.keys() || [])];
    }
  };
}

async function installGoogleMock(page, mock) {
  await page.route('https://accounts.google.com/**', route => mock.handle(route));
  await page.route('https://www.googleapis.com/**', route => mock.handle(route));
  await page.route('https://sheets.googleapis.com/**', route => mock.handle(route));
  await page.addInitScript(() => {
    localStorage.setItem('yoman_access_token', 'mock-access-token');
    localStorage.setItem('yoman_token_expiry', String(Date.now() + 60 * 60 * 1000));
  });
}

async function openJournal(page, mock) {
  await installGoogleMock(page, mock);
  await page.goto(`${BASE_URL}/index.html`);
  await expect(page.locator('#app-screen')).toBeVisible();
}

test('creates the default journal on the first visit', async ({ page }) => {
  const mock = makeMockGoogle({ seedJournal: false });
  await installGoogleMock(page, mock);
  await page.goto(`${BASE_URL}/index.html`);
  await expect(page.locator('#dialog')).toBeVisible();
  await expect(page.locator('#dialog-title')).toHaveText('לא נמצא קובץ נתונים');
  await page.locator('#dialog-confirm').click();

  await expect(page.locator('#app-screen')).toBeVisible();
  await expect(page.locator('#entry-garden option')).toHaveCount(6);
  const journal = mock.getSpreadsheetByName(JOURNAL_TITLE);
  expect(journal).toBeTruthy();
  expect(mock.getSpreadsheetRows(journal.id, 'גן 1')[0]).toEqual(GARDEN_HEADERS);
  expect(mock.getSpreadsheetRows(journal.id, ATTENDANCE_TITLE)[0]).toEqual(ATTENDANCE_HEADERS);
  expect(mock.getSpreadsheetRows(journal.id, ABSENCES_TITLE)[0]).toEqual(ABSENCE_HEADERS);
});

test('loads the journal, ignores unrelated sheets, and backfills linked row IDs', async ({ page }) => {
  const mock = makeMockGoogle();
  await openJournal(page, mock);

  await expect(page.locator('#entry-garden option')).toHaveCount(2);
  await expect(page.locator('#entry-garden')).toContainText('גן א');
  await expect(page.locator('#entry-garden')).not.toContainText('גיליון אחר');
  expect(mock.getJournalTitles()).toContain('גיליון אחר');
  expect(mock.getSheetRows('גן א')[1][5]).toMatch(/^entry-/);
  expect(mock.getSheetRows(ATTENDANCE_TITLE)[1][6]).toBe(mock.getSheetRows('גן א')[1][5]);

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('[data-range="all"]').click();
  await expect(page.locator('#reports-results')).toContainText('דיווח קיים');
});

test('creates, reports, moves, edits, and deletes a report with undo support', async ({ page }) => {
  const mock = makeMockGoogle();
  await openJournal(page, mock);

  await page.locator('#entry-garden').selectOption('101');
  await page.locator('#entry-text').fill('פגישת צוות חדשה');
  await page.getByLabel('מעטפת מקצועית').check();
  await page.locator('#save-btn').click();
  await expect(page.locator('#toast-text')).toContainText('הדיווח נשמר');

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('[data-range="all"]').click();
  let card = page.locator('.entry-card').filter({ hasText: 'פגישת צוות חדשה' });
  await expect(card).toBeVisible();
  await card.locator('[data-reported-toggle]').check();
  await expect(card.locator('[data-reported-toggle]')).toBeChecked();

  await card.locator('[data-menu-toggle]').click();
  await card.getByRole('button', { name: 'עריכה' }).click();
  await expect(page.locator('#view-capture')).toHaveClass(/is-active/);
  await page.locator('#entry-garden').selectOption('102');
  await page.locator('#entry-text').fill('פגישת צוות עודכנה');
  await page.locator('#save-btn').click();
  await expect(page.locator('#toast-text')).toContainText('הדיווח עודכן');

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('[data-range="all"]').click();
  card = page.locator('.entry-card').filter({ hasText: 'פגישת צוות עודכנה' });
  await expect(card).toBeVisible();
  await expect(card.locator('[data-reported-toggle]')).toBeChecked();
  const movedRow = mock.getSheetRows('גן ב').find(row => row[1] === 'פגישת צוות עודכנה');
  expect(movedRow).toBeTruthy();
  expect(mock.getSheetRows('גן א').some(row => row[1] === 'פגישת צוות עודכנה')).toBe(false);
  expect(mock.getSheetRows(ATTENDANCE_TITLE).some(row => row[3] === 'גן ב' && row[6] === movedRow[5])).toBe(true);

  await card.locator('[data-menu-toggle]').click();
  await card.getByRole('button', { name: 'מחיקה' }).click();
  await page.getByRole('button', { name: 'בטל' }).click();
  await expect(page.locator('.entry-card').filter({ hasText: 'פגישת צוות עודכנה' })).toBeVisible();

  card = page.locator('.entry-card').filter({ hasText: 'פגישת צוות עודכנה' });
  await card.locator('[data-menu-toggle]').click();
  await card.getByRole('button', { name: 'מחיקה' }).click();
  await expect(page.locator('.entry-card').filter({ hasText: 'פגישת צוות עודכנה' })).toHaveCount(0);
  await expect.poll(() => mock.getSheetRows('גן ב').some(row => row[1] === 'פגישת צוות עודכנה'), { timeout: 8_000 }).toBe(false);
  expect(mock.getSheetRows(ATTENDANCE_TITLE).some(row => row[6] === movedRow[5])).toBe(false);
});

test('creates, edits, and deletes a vacation absence', async ({ page }) => {
  const mock = makeMockGoogle();
  await openJournal(page, mock);

  await page.locator('#kind-chips [data-kind="חופשה"]').click();
  await page.locator('#absence-from').fill(today());
  await page.locator('#absence-to').fill(today());
  await page.locator('#absence-note').fill('חופשה משפחתית');
  await page.locator('#save-btn').click();
  await expect(page.locator('#toast-text')).toContainText('ההיעדרות נשמרה');
  expect(mock.getSheetRows(ABSENCES_TITLE)).toHaveLength(2);

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('[data-range="all"]').click();
  let card = page.locator('.entry-card').filter({ hasText: 'חופשה משפחתית' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'עריכת היעדרות' }).click();
  await page.locator('#absence-note').fill('חופשה עודכנה');
  await page.locator('#save-btn').click();
  await expect(page.locator('#toast-text')).toContainText('ההיעדרות נשמרה');
  await expect.poll(() => mock.getSheetRows(ABSENCES_TITLE)[1][3]).toBe('חופשה עודכנה');

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('[data-range="all"]').click();
  card = page.locator('.entry-card').filter({ hasText: 'חופשה עודכנה' });
  await card.getByRole('button', { name: 'מחיקת היעדרות' }).click();
  await page.getByRole('button', { name: 'בטל' }).click();
  await expect(page.locator('.entry-card').filter({ hasText: 'חופשה עודכנה' })).toBeVisible();
});

test('adds, renames, and deletes gardens while keeping attendance linked', async ({ page }) => {
  const mock = makeMockGoogle();
  await openJournal(page, mock);

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.getByRole('button', { name: 'ניהול גנים' }).click();
  await page.getByRole('button', { name: /הוסף גן/ }).click();
  await page.locator('#dialog-input').fill('גן חדש');
  await page.locator('#dialog-confirm').click();
  await expect(page.locator('#gardens-manage-list')).toContainText('גן חדש');
  expect(mock.getSheetRows('גן חדש')[0]).toEqual(GARDEN_HEADERS);

  const gardenA = page.locator('#gardens-manage-list .manage-row').filter({ hasText: 'גן א' });
  await gardenA.locator('[data-menu-toggle]').click();
  await gardenA.getByRole('button', { name: 'שינוי שם' }).click();
  await page.locator('#dialog-input').fill('גן א עודכן');
  await page.locator('#dialog-confirm').click();
  await expect(page.locator('#gardens-manage-list')).toContainText('גן א עודכן');
  expect(mock.getSheetRows(ATTENDANCE_TITLE)[1][3]).toBe('גן א עודכן');

  const renamedGarden = page.locator('#gardens-manage-list .manage-row').filter({ hasText: 'גן א עודכן' });
  await renamedGarden.locator('[data-menu-toggle]').click();
  await renamedGarden.getByRole('button', { name: 'מחיקה' }).click();
  await page.getByRole('button', { name: 'מחק', exact: true }).click();
  await expect(page.locator('#gardens-manage-list')).not.toContainText('גן א עודכן');
  expect(mock.getJournalTitles()).not.toContain('גן א עודכן');
  expect(mock.getSheetRows(ATTENDANCE_TITLE)).toHaveLength(1);
});

test('creates a Gantt activity, saves it to Drive, and reloads the saved week', async ({ page }) => {
  const mock = makeMockGoogle();
  await openJournal(page, mock);

  await page.getByRole('button', { name: 'גאנט למדריכה' }).click();
  await expect(page.locator('#gantt-status')).toContainText('שבוע חדש');
  await page.locator('#gantt-add').click();
  await page.locator('#gantt-form [name="start"]').fill('08:00');
  await page.locator('#gantt-form [name="end"]').fill('09:00');
  await page.locator('#gantt-form [name="text"]').fill('תכנון צוות');
  await page.locator('#gantt-form button[type="submit"]').click();
  await expect(page.locator('#gantt-editor')).not.toBeVisible();
  await expect(page.locator('#gantt-status')).toContainText('נשמר בדרייב', { timeout: 10_000 });

  const ganttSpreadsheet = mock.getSpreadsheetByName(/^גאנט למדריכה /);
  expect(ganttSpreadsheet).toBeTruthy();
  const storedRows = mock.getSpreadsheetRows(ganttSpreadsheet.id, '_portal_data');
  expect(storedRows[0][0]).toBe('yoman-gantt-v1');
  expect(storedRows.some(row => row[0]?.includes('"text":"תכנון צוות"'))).toBe(true);

  await page.reload();
  await expect(page.locator('#app-screen')).toBeVisible();
  await page.getByRole('button', { name: 'גאנט למדריכה' }).click();
  await expect(page.locator('#gantt-board .gantt-event-edit')).toHaveAttribute('title', /תכנון צוות/);
  await expect(page.locator('#gantt-status')).toContainText('נשמר בדרייב');
});

test.describe('mobile layout', () => {
  test.use({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });

  test('keeps the save bar above the navigation and moves both aside while typing', async ({ page }) => {
    await openJournal(page, makeMockGoogle());
    // Desktop Chrome has no iPhone insets, so simulate a home-indicator area and a browser toolbar over the page.
    await page.addStyleTag({ content: ':root { --safe-bottom: 34px !important; --browser-bar: 50px !important; }' });
    const saveBar = page.locator('.save-bar');
    const nav = page.locator('.app-nav');

    const saveBox = await saveBar.boundingBox();
    const navBox = await nav.boundingBox();
    expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(navBox.y);
    expect(navBox.y + navBox.height).toBeCloseTo(664 - 50, 0);

    await page.locator('#entry-text').focus();
    await expect(nav).toBeHidden();
    expect(await saveBar.evaluate(element => getComputedStyle(element).position)).toBe('static');

    await page.locator('#entry-text').blur();
    await expect(nav).toBeVisible();
    expect(await saveBar.evaluate(element => getComputedStyle(element).position)).toBe('sticky');
  });
});
