import { promises as fs } from 'node:fs';
import { expect, test } from '@playwright/test';
import { CLIENT_ID, GOOGLE_SCOPES } from '../js/config.js';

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

function makeMockGoogle({ seedJournal = true, hideJournalFromDrive = false, extraGardens = 0 } = {}) {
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
  for (let index = 1; index <= extraGardens; index++) addSheet(journal, `גן נוסף ${index}`, 300 + index, [GARDEN_HEADERS]);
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

    if (url.hostname === 'www.googleapis.com' && url.pathname === '/oauth2/v3/userinfo') {
      return json(route, { name: 'Ronit Levi', email: 'teacher@example.com' });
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
        .filter(file => !(hideJournalFromDrive && file.id === JOURNAL_ID) && (!name || file.name === name) && (folderQuery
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
    seedRow(title, row) {
      spreadsheets.get(JOURNAL_ID).sheets.get(title).rows.push([...row]);
    },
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
  await page.addInitScript(clientId => {
    if (window.__pickerSelection === undefined) window.__pickerSelection = null;
    window.google = window.google || {};
    window.google.picker = {
      Action: { CANCEL: 'cancel', PICKED: 'picked', LOADED: 'loaded', ERROR: 'error' },
      Document: { ID: 'id', NAME: 'name', MIME_TYPE: 'mimeType' },
      Response: { DOCUMENTS: 'docs' },
      ViewId: { SPREADSHEETS: 'spreadsheets' },
      DocsView: class { setIncludeFolders() { return this; } },
      PickerBuilder: class {
        setAppId() { return this; }
        setDeveloperKey() { return this; }
        setOAuthToken() { return this; }
        setOrigin() { return this; }
        setTitle() { return this; }
        addView() { return this; }
        setCallback(callback) { this.callback = callback; return this; }
        build() {
          return {
            setVisible: visible => {
              if (!visible) return;
              this.callback({ action: 'loaded' });
              queueMicrotask(() => {
                const file = window.__pickerSelection;
                this.callback(file
                  ? { action: 'picked', docs: [{ id: file.id, name: file.name, mimeType: 'application/vnd.google-apps.spreadsheet' }] }
                  : { action: 'cancel' });
              });
            }
          };
        }
      }
    };
    localStorage.setItem('yoman_access_token', 'mock-access-token');
    localStorage.setItem('yoman_token_expiry', String(Date.now() + 60 * 60 * 1000));
    localStorage.setItem('yoman_token_client_id', clientId);
  }, CLIENT_ID);
}

async function openJournal(page, mock) {
  await installGoogleMock(page, mock);
  await page.goto(`${BASE_URL}/index.html`);
  await expect(page.locator('#app-screen')).toBeVisible();
}

test.beforeEach(async ({ page }, testInfo) => {
  const homeScreen = testInfo.project.metadata.homeScreen;
  if (!homeScreen) return;
  await page.addInitScript(mode => {
    if (mode === 'iphone') {
      Object.defineProperty(navigator, 'standalone', { value: true });
    } else {
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = query => matchMedia(query === '(display-mode: standalone)' ? 'all' : query);
    }
  }, homeScreen);
});

test('keeps the save button legible while the form is incomplete and while busy', async ({ page }) => {
  await openJournal(page, makeMockGoogle());
  const button = page.locator('#save-btn');
  await expect(button).toHaveClass(/is-off/);
  const background = await button.evaluate(element => getComputedStyle(element).backgroundColor);
  expect(background).not.toBe('rgba(0, 0, 0, 0)');
  await button.evaluate(element => { element.disabled = true; });
  await expect(button).toHaveCSS('opacity', '1');
  await button.evaluate(element => { element.disabled = false; });
  await page.locator('#entry-text').fill('דיווח');
  await expect(button).not.toHaveClass(/is-off/);
  await expect(button).toHaveCSS('background-color', background);
});

test('gives commonly used capture controls at least 44px touch targets', { tag: '@cross-platform' }, async ({ page }) => {
  await openJournal(page, makeMockGoogle());
  for (const selector of [
    '#profile-btn',
    '#kind-chips .chip',
    '#garden-chips [data-garden-chip]',
    '[data-action="manage-gardens"]',
    '#mic-btn'
  ]) {
    const box = await page.locator(selector).first().boundingBox();
    expect(Math.round(box?.height ?? 0), selector).toBeGreaterThanOrEqual(44);
  }
  await page.locator('#kind-chips [data-kind="חופשה"]').click();
  for (const selector of ['#absence-from', '#absence-to']) {
    const box = await page.locator(selector).boundingBox();
    expect(Math.round(box?.height ?? 0), selector).toBeGreaterThanOrEqual(44);
  }
});

test('shows ten gardens before folding the rest, and links to garden management', async ({ page }) => {
  await openJournal(page, makeMockGoogle({ extraGardens: 10 }));
  const chips = page.locator('#garden-chips [data-garden-chip]');
  await expect(chips).toHaveCount(10);
  await expect(page.locator('#garden-chips [data-garden-more]')).toHaveText('עוד גנים (2)');
  await page.locator('#garden-chips [data-garden-more]').click();
  await expect(chips).toHaveCount(12);

  await page.locator('#report-fields').getByRole('button', { name: 'ניהול גנים' }).click();
  await expect(page.locator('#gardens-sheet')).toBeVisible();
});

test('brings the report text back into view when the keyboard shrinks the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 420 });
  await openJournal(page, makeMockGoogle({ extraGardens: 10 }));
  await page.locator('#garden-chips [data-garden-more]').click();
  await page.locator('#entry-text').evaluate(element => element.focus({ preventScroll: true }));
  const state = () => page.evaluate(() => {
    const main = document.querySelector('main').getBoundingClientRect();
    const field = document.getElementById('entry-text').getBoundingClientRect();
    const bar = document.querySelector('.save-bar').getBoundingClientRect();
    return { top: field.top, bottom: field.bottom, mainTop: main.top, saveBarTop: bar.top };
  });
  await page.evaluate(() => {
    const main = document.querySelector('main');
    const spacer = document.createElement('div');
    spacer.style.height = '600px';
    main.append(spacer);
    const field = document.getElementById('entry-text').getBoundingClientRect();
    const bar = document.querySelector('.save-bar').getBoundingClientRect();
    main.scrollTop -= bar.top - field.bottom + 40;
  });
  const hiddenField = await state();
  expect(hiddenField.bottom).toBeGreaterThan(hiddenField.saveBarTop);
  await page.evaluate(() => {
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await expect.poll(async () => {
    const bounds = await state();
    return bounds.top >= bounds.mainTop && bounds.bottom <= bounds.saveBarTop;
  }, { timeout: 3000 }).toBe(true);
});

test('shows that a report is being saved and ignores a second tap meanwhile', async ({ page }) => {
  const mock = makeMockGoogle();
  await openJournal(page, mock);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let writes = 0;
  await page.route('https://sheets.googleapis.com/**', async route => {
    if (route.request().method() === 'GET') return route.fallback();
    writes++;
    await held;
    await route.fallback();
  });
  await page.locator('#garden-chips .chip').first().click();
  await page.locator('#entry-text').fill('דיווח איטי');
  const button = page.locator('#save-btn');
  await button.click();
  await expect(button).toHaveClass(/is-saving/);
  await expect(button).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#save-detail')).toHaveText('שומר…');
  await expect(button).toHaveCSS('opacity', '1');
  await button.click({ force: true });
  release();
  await expect(page.locator('#save-title')).toHaveText('הדיווח נשמר ביומן');
  await expect(button).not.toHaveClass(/is-saving/);
  expect(writes).toBe(1);
});

test.describe('touch screens', () => {
  test.use({ hasTouch: true });

  test('saves on the first tap while the keyboard is open, exactly once', { tag: '@cross-platform' }, async ({ page }) => {
    const mock = makeMockGoogle();
    await openJournal(page, mock);
    let writes = 0;
    await page.route('https://sheets.googleapis.com/**', route => {
      if (route.request().method() !== 'GET') writes++;
      return route.fallback();
    });
    await page.locator('#garden-chips .chip').first().tap();
    await page.locator('#entry-text').fill('דיווח מהטלפון');
    await page.locator('#entry-text').focus();
    await page.evaluate(() => { window.__saveClicks = 0; document.getElementById('save-btn').addEventListener('click', () => { window.__saveClicks++; }); });
    await page.locator('#save-btn').tap();
    await expect(page.locator('#save-title')).toHaveText('הדיווח נשמר ביומן');
    expect(await page.evaluate(() => document.activeElement?.id)).not.toBe('entry-text');
    expect(writes).toBe(1);
    expect(await page.evaluate(() => window.__saveClicks)).toBe(0);
  });
});

test('creates the default journal on the first visit', async ({ page }) => {
  const mock = makeMockGoogle({ seedJournal: false });
  await installGoogleMock(page, mock);
  await page.goto(`${BASE_URL}/index.html`);
  await expect(page.locator('#dialog')).toBeVisible();
  await expect(page.locator('#dialog-title')).toHaveText('יצירת קובץ יומן');
  await page.locator('#dialog-confirm').click();

  await expect(page.locator('#app-screen')).toBeVisible();
  await expect(page.locator('#entry-garden option')).toHaveCount(6);
  const journal = mock.getSpreadsheetByName(JOURNAL_TITLE);
  expect(journal).toBeTruthy();
  expect(mock.getSpreadsheetRows(journal.id, 'גן 1')[0]).toEqual(GARDEN_HEADERS);
  expect(mock.getSpreadsheetRows(journal.id, ATTENDANCE_TITLE)[0]).toEqual(ATTENDANCE_HEADERS);
  expect(mock.getSpreadsheetRows(journal.id, ABSENCES_TITLE)[0]).toEqual(ABSENCE_HEADERS);
});

test('loads an existing journal selected through Google Picker', async ({ page }) => {
  const mock = makeMockGoogle({ hideJournalFromDrive: true });
  await page.addInitScript(() => {
    window.__pickerSelection = { id: 'journal-1', name: 'יומן ליווי גנים' };
  });
  await openJournal(page, mock);
  await expect(page.locator('#entry-garden option')).toHaveCount(2);
  expect(await page.evaluate(() => localStorage.getItem('yoman_sheet_id'))).toBe('journal-1');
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

test('shows the latest report first within each day, including across gardens', async ({ page }) => {
  const mock = makeMockGoogle();
  mock.seedRow('גן א', [today(), 'דיווח קודם שנוסף אחרי הדיווח הקודם', '12:00', 'לא', 'מעטפת מקצועית', 'a2']);
  mock.seedRow('גן ב', [today(), 'הדיווח האחרון', '18:00', 'לא', 'מעטפת מקצועית', 'b1']);
  await openJournal(page, mock);

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('[data-range="all"]').click();

  await expect(page.locator('.entry-card').first()).toContainText('הדיווח האחרון');
});

test('creates, reports, moves, edits, and deletes a report with undo support', async ({ page }) => {
  const mock = makeMockGoogle();
  await openJournal(page, mock);

  await page.locator('[data-garden-chip="101"]').click();
  await page.locator('#entry-text').fill('פגישת צוות חדשה');
  await page.getByLabel('מעטפת מקצועית').check();
  await page.locator('#save-btn').click();
  await expect(page.locator('#save-summary')).toContainText('הדיווח נשמר');

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('[data-range="all"]').click();
  let card = page.locator('.entry-card').filter({ hasText: 'פגישת צוות חדשה' });
  await expect(card).toBeVisible();
  await card.locator('[data-reported-toggle]').click();
  await expect(card.locator('[data-reported-toggle]')).toBeChecked();

  await card.getByRole('button', { name: 'עריכה' }).click();
  await expect(page.locator('#edit-sheet')).toBeVisible();
  await page.locator('[data-garden-chip="102"]').click();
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

  await card.getByRole('button', { name: 'מחיקה' }).click();
  await page.getByRole('button', { name: 'בטל' }).click();
  await expect(page.locator('.entry-card').filter({ hasText: 'פגישת צוות עודכנה' })).toBeVisible();

  card = page.locator('.entry-card').filter({ hasText: 'פגישת צוות עודכנה' });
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
  await expect(page.locator('#save-summary')).toContainText('החופשה נשמרה');
  expect(mock.getSheetRows(ABSENCES_TITLE)).toHaveLength(2);

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('[data-range="all"]').click();
  let card = page.locator('.entry-card').filter({ hasText: 'חופשה משפחתית' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'עריכה' }).click();
  await page.locator('#absence-note').fill('חופשה עודכנה');
  await page.locator('#save-btn').click();
  await expect(page.locator('#toast-text')).toContainText('ההיעדרות נשמרה');
  await expect.poll(() => mock.getSheetRows(ABSENCES_TITLE)[1][3]).toBe('חופשה עודכנה');

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('[data-range="all"]').click();
  card = page.locator('.entry-card').filter({ hasText: 'חופשה עודכנה' });
  await card.getByRole('button', { name: 'מחיקה' }).click();
  await page.getByRole('button', { name: 'בטל' }).click();
  await expect(page.locator('.entry-card').filter({ hasText: 'חופשה עודכנה' })).toBeVisible();
});

test('adds, renames, and deletes gardens while keeping attendance linked', async ({ page }) => {
  const mock = makeMockGoogle();
  await openJournal(page, mock);

  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('#profile-btn').click();
  await page.getByRole('button', { name: 'ניהול גנים' }).click();
  await page.getByRole('button', { name: /הוסף גן/ }).click();
  await page.locator('#dialog-input').fill('גן חדש');
  await page.locator('#dialog-confirm').click();
  await expect(page.locator('#gardens-manage-list')).toContainText('גן חדש');
  expect(mock.getSheetRows('גן חדש')[0]).toEqual(GARDEN_HEADERS);

  const gardenA = page.locator('#gardens-manage-list .manage-row').filter({ hasText: 'גן א' });
  await gardenA.getByRole('button', { name: 'שינוי שם' }).click();
  await page.locator('#dialog-input').fill('גן א עודכן');
  await page.locator('#dialog-confirm').click();
  await expect(page.locator('#gardens-manage-list')).toContainText('גן א עודכן');
  expect(mock.getSheetRows(ATTENDANCE_TITLE)[1][3]).toBe('גן א עודכן');

  const renamedGarden = page.locator('#gardens-manage-list .manage-row').filter({ hasText: 'גן א עודכן' });
  await renamedGarden.getByRole('button', { name: 'מחיקה' }).click();
  await page.getByRole('button', { name: 'מחק', exact: true }).click();
  await expect(page.locator('#gardens-manage-list')).not.toContainText('גן א עודכן');
  expect(mock.getJournalTitles()).not.toContain('גן א עודכן');
  expect(mock.getSheetRows(ATTENDANCE_TITLE)).toHaveLength(1);
});

test('exposes garden and report actions on small screens', { tag: '@cross-platform' }, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const mock = makeMockGoogle();
  await openJournal(page, mock);
  await page.locator('#profile-btn').click();
  await page.locator('#profile-sheet').getByRole('button', { name: 'ניהול גנים' }).click();
  const row = page.locator('#gardens-manage-list .manage-row').filter({ hasText: 'גן א' });
  const included = row.getByRole('checkbox', { name: 'נכלל בדוח הנוכחות' });
  await expect(included).toBeChecked();
  await expect(row.getByRole('button', { name: 'שינוי שם' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'מחיקה' })).toBeVisible();
  await expect(row.locator('[data-menu-toggle]')).toHaveCount(0);
  await expect(page.locator('[data-action="add-garden"]')).toHaveCSS('background-color', 'rgb(42, 40, 35)');
  await included.click();
  await expect.poll(() => mock.getSheetRows('גן א')[0][6]).toBe('לא בדוח נוכחות');
  await expect(included).not.toBeChecked();
  await row.getByRole('button', { name: 'שינוי שם' }).click();
  await expect(page.locator('#dialog')).toBeVisible();
  await page.locator('#dialog-cancel').click();
  await page.locator('[data-action="close-gardens"]').click();
  await page.getByRole('button', { name: 'דיווחים' }).click();
  await page.locator('[data-range="all"]').click();
  const card = page.locator('.entry-card').filter({ hasText: 'דיווח קיים' });
  await expect(card.getByRole('button', { name: 'עריכה' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'מחיקה' })).toBeVisible();
  await expect(card.locator('[data-menu-toggle]')).toHaveCount(0);
  await expect(card.locator('[data-reported-toggle]')).not.toBeChecked();
  const actionBoxes = [];
  for (const selector of ['[data-reported-toggle]', '[data-action="entry-edit"]', '[data-action="entry-delete"]']) {
    const box = await card.locator(selector).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.height).toBeGreaterThanOrEqual(44);
    actionBoxes.push(box);
  }
  expect(Math.abs(actionBoxes[0].y - actionBoxes[1].y)).toBeLessThan(3);
  expect(Math.abs(actionBoxes[1].y - actionBoxes[2].y)).toBeLessThan(3);
  await card.locator('[data-reported-toggle]').click();
  await expect(card.locator('[data-reported-toggle]')).toBeChecked();
  await expect(card).toHaveClass(/is-reported/);
  await card.getByRole('button', { name: 'עריכה' }).click();
  await expect(page.locator('#edit-sheet')).toBeVisible();
});

test('opens the Gantt at the top even late in the day', { tag: '@cross-platform' }, async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 8, 19, 0));
  await openJournal(page, makeMockGoogle());
  await page.getByRole('button', { name: 'גאנט למדריכה' }).click();
  await expect(page.locator('#gantt-status')).toContainText('שבוע חדש');
  await expect(page.locator('#gantt-board .gantt-now')).toHaveCount(1);
  await expect.poll(() => page.locator('main').evaluate(element => element.scrollTop)).toBe(0);
  await expect(page.locator('#gantt-add')).toBeInViewport();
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

test('builds the monthly attendance report with hours and downloads it as Word', async ({ page }) => {
  const mock = makeMockGoogle();
  mock.seedRow('גן א', ['2026-11-10', 'ביקור', '10:00', 'כן', 'הדרכת צוות, תצפית', 'a1']);
  mock.seedRow(ATTENDANCE_TITLE, ['2026-11-10', '', '', 'גן א', 'הדרכת צוות, תצפית', 'כן', 'a1']);
  mock.seedRow('גן ב', ['2026-11-11', 'ישיבה', '11:00', 'כן', 'ישיבה', 'b1']);
  mock.seedRow(ATTENDANCE_TITLE, ['2026-11-11', '', '', 'גן ב', 'ישיבה', 'כן', 'b1']);
  await page.route('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js', route => route.fulfill({
    path: 'node_modules/jszip/dist/jszip.min.js', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }
  }));
  await openJournal(page, mock);

  await page.getByRole('button', { name: 'נוכחות' }).click();
  await expect(page.locator('#att-name')).toHaveText('שם: Ronit Levi');
  const now = new Date();
  const offset = (2026 - now.getFullYear()) * 12 + 10 - now.getMonth();
  for (let step = 0; step < Math.abs(offset); step++) {
    await page.locator(`[data-action="attendance-${offset > 0 ? 'next' : 'prev'}"]`).click();
  }
  await expect(page.locator('#att-month-label')).toHaveText('נובמבר 2026');
  await expect(page.locator('#att-days .att-day')).toHaveCount(30);
  await expect(page.locator('.att-day[data-date="2026-11-06"] .att-hours')).toContainText('שישי');
  await expect(page.locator('.att-day[data-date="2026-11-07"] .att-hours')).toContainText('שבת');
  const reported = page.locator('.att-day[data-date="2026-11-10"]');
  await expect(reported).toContainText('גן א');
  await expect(reported).toContainText('הדרכת צוות, תצפית');
  await expect(page.locator('.att-day[data-date="2026-11-12"]')).toContainText('אין דיווח');
  await expect(page.locator('#att-default-entry')).toHaveValue('08:00');
  await expect(page.locator('#att-default-exit')).toHaveValue('17:00');
  await expect(reported.locator('.att-hours')).toContainText('08:00–17:00');

  await page.locator('#att-default-entry').fill('08:00');
  await page.locator('#att-default-entry').dispatchEvent('change');
  await page.locator('#att-default-exit').fill('14:00');
  await page.locator('#att-default-exit').dispatchEvent('change');
  await expect(reported.locator('.att-hours')).toContainText('08:00–14:00');
  await expect(page.locator('.att-day[data-date="2026-11-12"] .att-hours')).toContainText('הוספת שעות');
  expect(mock.getSheetRows('שעות נוכחות')).toEqual([['תאריך', 'שעת כניסה', 'שעת יציאה'], ['2026-11', '08:00', '14:00']]);

  await page.locator('.att-day[data-date="2026-11-12"] .att-hours').click();
  await expect(page.locator('#att-day-form [name="entryTime"]')).toHaveValue('08:00');
  await expect(page.locator('#att-day-form [name="exitTime"]')).toHaveValue('14:00');
  await page.locator('[data-action="attendance-close-day"]').click();

  const ownDay = page.locator('.att-day[data-date="2026-11-11"]');
  await ownDay.locator('.att-hours').click();
  await page.locator('#att-day-form [name="entryTime"]').fill('09:30');
  await page.locator('#att-day-form [name="exitTime"]').fill('12:00');
  await page.locator('#att-day-form button[type="submit"]').click();
  await expect(ownDay.locator('.att-hours')).toContainText('09:30–12:00');
  await expect(ownDay.locator('.att-hours')).toHaveClass(/is-own/);
  expect(mock.getSheetRows('שעות נוכחות')).toContainEqual(['2026-11-11', '09:30', '12:00']);

  const downloadPromise = page.waitForEvent('download');
  await page.locator('#att-download').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('דוח נוכחות נובמבר 2026 Ronit Levi.docx');
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await fs.readFile(await download.path()));
  expect(zip.file('word/media/image1.jpeg')).toBeTruthy();
  expect(zip.file('word/media/image2.jpeg')).toBeTruthy();
  const core = await zip.file('docProps/core.xml').async('string');
  expect(core).toContain('<dc:title>דוח נוכחות נובמבר 2026 Ronit Levi</dc:title>');
  expect(core).not.toContain('תמר רבה');
  const xml = await zip.file('word/document.xml').async('string');
  const text = xml.replace(/<[^>]+>/g, '');
  expect(text).toContain('Ronit Levi');
  expect(text).toContain('נובמבר 2026');
  expect(text).toContain('10.11.2026');
  expect(text).toContain('30.11.2026');
  expect(text).not.toContain('31.11.2026');
  expect(text).toContain('הדרכת צוות, תצפית');
  expect(text).toContain('09:30');
  expect((xml.match(/<w:tr[ >]/g) || []).length).toBe(31);

  await ownDay.locator('.att-hours').click();
  await page.locator('#att-day-reset').click();
  await expect(ownDay.locator('.att-hours')).toContainText('08:00–14:00');
  expect(mock.getSheetRows('שעות נוכחות')).not.toContainEqual(['2026-11-11', '09:30', '12:00']);

  await page.locator('#profile-btn').click();
  await page.getByRole('button', { name: 'ניהול גנים' }).click();
  const gardenB = page.locator('#gardens-manage-list .manage-row').filter({ hasText: 'גן ב' });
  await expect(gardenB.getByRole('checkbox', { name: 'נכלל בדוח הנוכחות' })).toBeChecked();
  await gardenB.getByRole('checkbox', { name: 'נכלל בדוח הנוכחות' }).uncheck();
  await expect.poll(() => mock.getSheetRows('גן ב')[0][6]).toBe('לא בדוח נוכחות');
  await page.locator('[data-action="close-gardens"]').click();
  await expect(ownDay).not.toContainText('גן ב');
  await expect(ownDay).toContainText('אין דיווח');
  await expect(reported).toContainText('גן א');

  await page.reload();
  await expect(page.locator('#app-screen')).toBeVisible();
  await page.locator('#profile-btn').click();
  await page.locator('#profile-sheet [data-action="manage-gardens"]').click();
  await expect(gardenB.getByRole('checkbox', { name: 'נכלל בדוח הנוכחות' })).not.toBeChecked();
  await expect(page.locator('#gardens-manage-list .manage-row').filter({ hasText: 'גן א' }).getByRole('checkbox')).toBeChecked();
});

test('restores the home-screen viewport after returning without losing a draft', { tag: '@cross-platform' }, async ({ page }, testInfo) => {
  if (!testInfo.project.metadata.homeScreen) {
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  }
  await page.addInitScript(() => {
    window.__viewportHeight = null;
    const original = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height').get;
    Object.defineProperty(visualViewport, 'height', {
      get() { return window.__viewportHeight ?? original.call(this); }
    });
  });
  await openJournal(page, makeMockGoogle());
  await page.locator('#entry-text').fill('טיוטה שלא נשמרה');
  await page.locator('#entry-text').focus();
  await page.evaluate(() => {
    window.__viewportHeight = Math.round(window.innerHeight / 2);
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await expect.poll(() => page.evaluate(() => document.getElementById('app-screen').getBoundingClientRect().height))
    .toBe(await page.evaluate(() => Math.round(window.innerHeight / 2)));
  await page.locator('#entry-text').blur();
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await expect.poll(() => page.evaluate(() => document.getElementById('app-screen').getBoundingClientRect().height))
    .toBe(await page.evaluate(() => window.innerHeight));
  await expect(page.locator('#entry-text')).toHaveValue('טיוטה שלא נשמרה');
  await expect(page.locator('.app-nav')).toBeVisible();
  const nav = await page.locator('.app-nav').boundingBox();
  expect(Math.round(nav.y + nav.height)).toBe(await page.evaluate(() => window.innerHeight));
});

test('shows the attendance new badge for seven days after first opening the app', async ({ page }) => {
  await openJournal(page, makeMockGoogle());
  const badge = page.locator('[data-attendance-new]');
  await expect(badge).toBeVisible();
  expect(Number(await page.evaluate(() => localStorage.getItem('yoman_attendance_new_since')))).toBeGreaterThan(0);

  await page.evaluate(() => localStorage.setItem('yoman_attendance_new_since', String(Date.now() - 8 * 24 * 60 * 60 * 1000)));
  await page.reload();
  await expect(page.locator('#app-screen')).toBeVisible();
  await expect(badge).toBeHidden();
});

test('updates attendance hours for a reported day', { tag: '@cross-platform' }, async ({ page }, testInfo) => {
  const date = new Date();
  date.setDate(1);
  while (date.getDay() === 5 || date.getDay() === 6) date.setDate(date.getDate() + 1);
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const mock = makeMockGoogle();
  mock.seedRow('גן ב', [day, 'ביקור', '10:00', 'כן', 'הדרכת צוות', 'mobile-attendance']);
  await openJournal(page, mock);
  expect(await page.evaluate(async () => (await import('/js/google/auth.js')).usesRedirectLogin()))
    .toBe(Boolean(testInfo.project.metadata.homeScreen));
  await page.getByRole('button', { name: 'נוכחות' }).click();
  await expect(page.locator('#att-name')).toHaveText('שם: Ronit Levi');
  const row = page.locator(`.att-day[data-date="${day}"]`);
  await expect(row).toContainText('גן ב');
  await expect(row).toContainText('הדרכת צוות');
  await expect(row.locator('.att-hours')).toContainText('08:00–17:00');
  await page.locator('#att-default-entry').fill('09:00');
  await page.locator('#att-default-entry').dispatchEvent('change');
  await expect(row.locator('.att-hours')).toContainText('09:00–17:00');
  await row.locator('.att-hours').click();
  await page.locator('#att-day-form [name="exitTime"]').fill('15:00');
  await page.locator('#att-day-form button[type="submit"]').click();
  await expect(row.locator('.att-hours')).toContainText('09:00–15:00');
  expect(mock.getSheetRows('שעות נוכחות')).toContainEqual([day, '09:00', '15:00']);
});

test('centers the Word name and aligns both time columns on each page', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js', route => route.fulfill({
    path: 'node_modules/jszip/dist/jszip.min.js', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }
  }));
  await page.goto(`${BASE_URL}/index.html`);
  const layout = await page.evaluate(async () => {
    const { attendanceDocx } = await import('/js/attendance/docx.js');
    const { buildMonth } = await import('/js/attendance/model.js');
    const days = buildMonth('2026-11', { entries: [], absences: [], hours: [], gardenName: () => '' });
    const blob = await attendanceDocx({ key: '2026-11', name: 'ישראל ישראלי', days });
    const zip = await window.JSZip.loadAsync(await blob.arrayBuffer());
    const xml = new DOMParser().parseFromString(await zip.file('word/document.xml').async('string'), 'application/xml');
    const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const paragraph = [...xml.getElementsByTagNameNS(ns, 'p')].find(p => p.textContent.includes('שם מלא'));
    const indent = paragraph.getElementsByTagNameNS(ns, 'ind')[0];
    const tables = [...xml.getElementsByTagNameNS(ns, 'tbl')];
    const timeCells = tables.flatMap((table, tableIndex) => {
      const rows = [...table.children].filter(node => node.localName === 'tr').slice(tableIndex === 0 ? 1 : 0);
      return rows.flatMap(row => [...row.children].filter(node => node.localName === 'tc').slice(2, 4));
    });
    return {
      text: [...paragraph.getElementsByTagNameNS(ns, 't')].map(node => node.textContent).join(''),
      left: indent.getAttributeNS(ns, 'left'),
      right: indent.getAttributeNS(ns, 'right'),
      alignment: paragraph.getElementsByTagNameNS(ns, 'jc')[0].getAttributeNS(ns, 'val'),
      logos: paragraph.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing', 'anchor').length,
      timeCells: timeCells.map(cell => ({
        vertical: cell.getElementsByTagNameNS(ns, 'vAlign')[0]?.getAttributeNS(ns, 'val'),
        spacing: cell.getElementsByTagNameNS(ns, 'spacing').length,
        indent: cell.getElementsByTagNameNS(ns, 'ind').length
      }))
    };
  });
  expect(layout).toEqual({
    text: 'שם מלא: ישראל ישראלי', left: '0', right: '0', alignment: 'center', logos: 2,
    timeCells: Array.from({ length: 60 }, () => ({ vertical: 'center', spacing: 0, indent: 0 }))
  });
});

test('shows or hides vacation and sick leave in the attendance preview and Word export', async ({ page }) => {
  const mock = makeMockGoogle();
  mock.seedRow('גן א', ['2026-11-10', 'ביקור', '10:00', 'כן', 'הדרכת צוות', 'absence-report']);
  mock.seedRow('גן א', ['2026-11-16', 'ביקור', '10:00', 'כן', 'תצפית', 'sick-report']);
  mock.seedRow(ABSENCES_TITLE, ['2026-11-10', '2026-11-10', 'חופשה', '', 'vacation']);
  mock.seedRow(ABSENCES_TITLE, ['2026-11-11', '2026-11-11', 'מחלה', '', 'sick']);
  mock.seedRow(ABSENCES_TITLE, ['2026-11-16', '2026-11-16', 'מחלה', '', 'sick-with-report']);
  mock.seedRow(ABSENCES_TITLE, ['2026-11-12', '2026-11-12', 'אחר', '', 'other']);
  await page.route('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js', route => route.fulfill({
    path: 'node_modules/jszip/dist/jszip.min.js', contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }
  }));
  await openJournal(page, mock);
  await page.getByRole('button', { name: 'נוכחות' }).click();
  const now = new Date();
  const offset = (2026 - now.getFullYear()) * 12 + 10 - now.getMonth();
  for (let step = 0; step < Math.abs(offset); step++) {
    await page.locator(`[data-action="attendance-${offset > 0 ? 'next' : 'prev'}"]`).click();
  }
  const vacation = page.locator('.att-day[data-date="2026-11-10"]');
  const sick = page.locator('.att-day[data-date="2026-11-11"]');
  const sickWithReport = page.locator('.att-day[data-date="2026-11-16"]');
  const other = page.locator('.att-day[data-date="2026-11-12"]');
  const toggle = page.getByRole('checkbox', { name: 'הצגת חופשה ומחלה בדוח ובקובץ Word' });
  await expect(toggle).not.toBeChecked();
  await expect(vacation).not.toContainText('חופשה');
  await expect(sick).not.toContainText('מחלה');
  await expect(vacation.locator('.att-hours')).toContainText('08:00–17:00');
  await expect(sick).toContainText('היעדרות');
  await expect(sick.locator('.att-hours')).toContainText('הוספת שעות');
  await expect(sickWithReport.locator('.att-hours')).toContainText('08:00–17:00');

  const downloadText = async () => {
    await expect(page.locator('#att-download')).toBeEnabled();
    const pending = page.waitForEvent('download');
    await page.locator('#att-download').click();
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await fs.readFile(await (await pending).path()));
    const xml = await zip.file('word/document.xml').async('string');
    const rows = [...xml.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)]
      .map(match => match[0].replace(/<[^>]+>/g, ''));
    return { text: rows.join(''), rows };
  };
  const hidden = await downloadText();
  expect(hidden.text).not.toContain('חופשה');
  expect(hidden.text).not.toContain('מחלה');
  expect(hidden.text).toContain('הדרכת צוות');
  expect(hidden.text).toContain('אחר');
  expect(hidden.rows.find(row => row.includes('10.11.2026'))).toContain('08:00');
  expect(hidden.rows.find(row => row.includes('10.11.2026'))).toContain('17:00');
  expect(hidden.rows.find(row => row.includes('11.11.2026'))).not.toContain('08:00');
  expect(hidden.rows.find(row => row.includes('16.11.2026'))).toContain('08:00');
  expect(hidden.rows.find(row => row.includes('16.11.2026'))).toContain('17:00');
  await toggle.check();
  await expect(vacation).toContainText('חופשה');
  await expect(sick).toContainText('מחלה');
  await expect(vacation.locator('.att-hours')).toContainText('08:00–17:00');
  const shown = await downloadText();
  expect(shown.text).toContain('חופשה');
  expect(shown.text).toContain('מחלה');
  expect(shown.rows.find(row => row.includes('10.11.2026'))).toContain('08:00');
  expect(shown.rows.find(row => row.includes('10.11.2026'))).toContain('17:00');
  await toggle.uncheck();
  await expect(sick).not.toContainText('אין דיווח');
  await expect(vacation).toContainText('הדרכת צוות');
  await expect(vacation.locator('.att-hours')).toContainText('08:00–17:00');
  await expect(other).toContainText('אחר');
  expect((await downloadText()).text).not.toContain('חופשה');
  expect(mock.getSheetRows(ABSENCES_TITLE)).toHaveLength(5);
  await toggle.check();
  await expect(sick).toContainText('מחלה');
  expect((await downloadText()).text).toContain('חופשה');
});

test('addresses the reader by the form of Hebrew they choose, and remembers it', async ({ page }) => {
  await openJournal(page, makeMockGoogle());
  await expect(page.locator('#save-btn')).toHaveText('שמירה ביומן');
  await page.locator('#ask-gender').click();
  await page.getByRole('button', { name: 'בלשון נקבה' }).click();
  await page.getByRole('button', { name: 'סגירה' }).click();
  await expect(page.locator('#save-btn')).toHaveText('שמרי ביומן');
  await expect(page.locator('#ask-gender')).toBeHidden();
  await page.reload();
  await expect(page.locator('#save-btn')).toHaveText('שמרי ביומן');
});

test('points at what is missing instead of showing an error, and saves once it is filled in', async ({ page }) => {
  const mock = makeMockGoogle();
  await openJournal(page, mock);
  await expect(page.locator('#save-btn')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#save-detail')).toContainText('עוד אין תיאור');
  // aria-disabled keeps the button tappable so it can point at what is missing.
  await page.locator('#save-btn').click({ force: true });
  await expect(page.locator('#entry-text').locator('xpath=ancestor::div[contains(@class,"composer")]')).toHaveClass(/is-missing/);
  await expect(page.locator('#toast')).toBeHidden();
  await page.locator('#entry-text').fill('דיווח חדש');
  await expect(page.locator('#save-btn')).toHaveAttribute('aria-disabled', 'false');
  await expect(page.locator('#save-detail')).toContainText('מוכן');
  await page.locator('#save-btn').click();
  await expect(page.locator('#save-summary')).toContainText('הדיווח נשמר');
  await expect(page.locator('#add-more-btn')).toBeVisible();
  await page.locator('#add-more-btn').click();
  await expect(page.locator('#save-btn')).toBeVisible();
});

test('sick leave and vacation offer shortcuts, a day count and an overlap warning', async ({ page }) => {
  const mock = makeMockGoogle();
  await openJournal(page, mock);
  await page.locator('#kind-chips [data-kind="חופשה"]').click();
  await expect(page.locator('#save-label')).toHaveText('שמירת חופשה');
  await page.locator('#duration-chips [data-duration="week"]').click();
  await expect(page.locator('#absence-count')).toHaveText('7 ימי חופשה');
  await page.locator('#duration-chips [data-duration="one"]').click();
  await expect(page.locator('#absence-count')).toHaveText('יום חופשה אחד');

  await page.locator('#kind-chips [data-kind="מחלה"]').click();
  await expect(page.locator('#save-label')).toHaveText('שמירת מחלה');
  await expect(page.locator('#absence-hello')).toBeVisible();
  await page.locator('#note-chips [data-note="הוגש אישור מחלה"]').click();
  await expect(page.locator('#absence-note')).toHaveValue('הוגש אישור מחלה');
  await page.locator('#note-chips [data-note="הוגש אישור מחלה"]').click();
  await expect(page.locator('#absence-note')).toHaveValue('');

  // The mock journal already holds a report dated today, so covering today warns about it.
  await page.locator('#duration-chips [data-duration="today"]').click();
  await expect(page.locator('#absence-warn')).toContainText('דיווח אחד');
  await page.locator('#absence-from').fill('2030-01-01');
  await page.locator('#absence-to').fill('2030-01-01');
  await page.locator('#absence-to').dispatchEvent('change');
  await expect(page.locator('#absence-warn')).toBeHidden();
});

test.describe('management backend', () => {
  // The service worker would answer reloads itself, bypassing the routed config.js.
  test.use({ serviceWorkers: 'block' });
  const SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
  const EMAIL = 'teacher@example.com';

  // A tiny in-page stand-in for the Firebase SDK. It keeps the user table and usage log on window.__fb,
  // and window.__fbAdmin(changes) plays an admin editing the user's record from the portal.
  const FAKE_SDK = {
    app: `export const initializeApp = config => ({ config });`,
    'app-check': `
      const fb = window.__fb;
      export class ReCaptchaEnterpriseProvider { constructor(siteKey) { this.siteKey = siteKey; } }
      export const initializeAppCheck = (app, options) => {
        fb.appCheck = { siteKey: options.provider.siteKey, isTokenAutoRefreshEnabled: options.isTokenAutoRefreshEnabled };
        return {};
      };`,
    auth: `
      const fb = window.__fb;
      export const indexedDBLocalPersistence = {};
      export const browserLocalPersistence = {};
      export const initializeAuth = () => (fb.auth = { currentUser: null, authStateReady: async () => {} });
      export const GoogleAuthProvider = { credential: (idToken, accessToken) => ({ accessToken }) };
      export async function signInWithCredential(auth, credential) {
        fb.signIns.push(credential.accessToken);
        auth.currentUser = { uid: 'uid-1', email: '${EMAIL}' };
        return { user: auth.currentUser };
      }
      export async function signOut(auth) { auth.currentUser = null; fb.signedOut = true; }`,
    firestore: `
      const fb = window.__fb;
      const resolve = (current = {}, changes) => {
        const next = { ...current };
        for (const [key, value] of Object.entries(changes)) {
          next[key] = value === '__server__' ? new Date().toISOString() : value?.__increment ? (current[key] || 0) + value.__increment : value;
        }
        return next;
      };
      const emit = path => fb.listeners[path]?.({ exists: () => Boolean(fb.users[path]), data: () => fb.users[path] });
      window.__fbAdmin = changes => { fb.users['users/uid-1'] = resolve(fb.users['users/uid-1'], changes); emit('users/uid-1'); };
      export const persistentLocalCache = () => ({});
      export const persistentMultipleTabManager = () => ({});
      export const initializeFirestore = () => ({});
      export const serverTimestamp = () => '__server__';
      export const increment = amount => ({ __increment: amount });
      export const doc = (db, ...path) => ({ path: path.join('/') });
      export const collection = (db, name) => ({ name });
      export async function addDoc(ref, data) { fb.usage.push(JSON.parse(JSON.stringify(data))); }
      export async function getDoc(ref) { const data = fb.users[ref.path]; return { exists: () => Boolean(data), data: () => data }; }
      export async function setDoc(ref, data) { fb.users[ref.path] = resolve({}, data); emit(ref.path); }
      export async function updateDoc(ref, data) { fb.users[ref.path] = resolve(fb.users[ref.path], data); emit(ref.path); }
      export function onSnapshot(ref, next) { fb.listeners[ref.path] = next; emit(ref.path); return () => delete fb.listeners[ref.path]; }`
  };

  async function enableFirebase(page, { available = true } = {}) {
    await page.route('**/js/config.js', async route => {
      const original = await (await route.fetch()).text();
      const body = original
        .replace("apiKey: ''", "apiKey: 'test-key'")
        .replace("projectId: ''", "projectId: 'test-project'")
        .replace("APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY = ''", "APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY = 'test-site-key'");
      await route.fulfill({ contentType: 'text/javascript', body });
    });
    await page.route(`${SDK}/**`, route => {
      if (!available) return route.abort();
      const name = route.request().url().match(/firebase-([\w-]+)\.js$/)[1];
      return route.fulfill({ contentType: 'text/javascript', body: FAKE_SDK[name], headers: { 'access-control-allow-origin': '*' } });
    });
    await page.addInitScript(() => {
      const saved = JSON.parse(sessionStorage.getItem('fb') || 'null');
      window.__fb = { users: saved?.users || {}, usage: [], listeners: {}, signIns: [], appCheck: null };
      // The fake user table survives reloads, like the real one.
      window.addEventListener('pagehide', () => sessionStorage.setItem('fb', JSON.stringify({ users: window.__fb.users })));
    });
  }

  async function openWithFirebase(page, options) {
    const mock = makeMockGoogle();
    await installGoogleMock(page, mock);
    await page.route('https://www.googleapis.com/oauth2/v3/userinfo**', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ name: 'Ronit Levi', email: EMAIL })
    }));
    await enableFirebase(page, options);
    await page.goto(`${BASE_URL}/index.html`);
    await expect(page.locator('#app-screen')).toBeVisible();
    return mock;
  }

  const usage = page => page.evaluate(() => window.__fb.usage);
  const userRecord = page => page.evaluate(() => window.__fb.users['users/uid-1']);

  test('creates the user record and logs every action in the background', async ({ page }) => {
    await openWithFirebase(page);
    await expect.poll(async () => (await userRecord(page))?.email).toBe(EMAIL);
    const record = await userRecord(page);
    expect(record).toMatchObject({ googleName: 'Ronit Levi', sessionCount: 1 });
    expect(record.role).toBeUndefined();
    expect(await page.evaluate(() => window.__fb.signIns)).toEqual(['mock-access-token']);
    expect(await page.evaluate(() => window.__fb.appCheck)).toEqual({
      siteKey: 'test-site-key',
      isTokenAutoRefreshEnabled: true
    });

    await page.locator('#entry-garden').selectOption('101');
    await page.locator('#entry-text').fill('ביקור בגן');
    await page.getByLabel('מעטפת מקצועית').check();
    await page.locator('#save-btn').click();
    await expect(page.locator('#save-summary')).toContainText('הדיווח נשמר');
    await page.getByRole('button', { name: 'דיווחים' }).click();

    await expect.poll(async () => (await usage(page)).map(item => item.action)).toEqual(['app_open', 'entry_create', 'view_open']);
    const entry = (await usage(page))[1];
    expect(entry).toMatchObject({ uid: 'uid-1', email: EMAIL, at: '__server__', details: { garden: 'גן א', text: 'ביקור בגן', activity: 'מעטפת מקצועית' } });
    expect(entry.sessionId).toBeTruthy();
  });

  test('lets the user edit their details and address form from the profile', async ({ page }) => {
    await openWithFirebase(page);
    await page.getByRole('button', { name: 'נוכחות' }).click();
    await page.getByRole('button', { name: 'עריכת השם בפרופיל' }).click();
    const form = page.locator('#details-form');
    await expect(form).toBeVisible();
    await form.getByLabel('שם לתצוגה').fill('רונית לוי');
    await form.getByLabel('טלפון').fill('050-1234567');
    await form.getByLabel('תפקיד').fill('מדריכה');
    await form.getByRole('button', { name: 'שמירת פרטים' }).click();
    await expect(page.locator('#toast-text')).toContainText('הפרטים נשמרו');
    await page.getByRole('button', { name: 'בלשון נקבה' }).click();

    await expect.poll(() => userRecord(page)).toMatchObject({ displayName: 'רונית לוי', phone: '050-1234567', position: 'מדריכה', gender: 'f' });
    await expect(page.locator('#profile-name')).toHaveText('רונית לוי');
    await expect(page.locator('#profile-btn')).toHaveText('ר');
    await page.locator('#profile-sheet [data-action="close-profile"]').click();
    await expect(page.locator('#att-name')).toHaveText('שם: רונית לוי');
    const actions = (await usage(page)).map(item => item.action);
    expect(actions).toEqual(expect.arrayContaining(['profile_update', 'gender_change']));
  });

  test('shows a no-access screen while an admin blocks the user', async ({ page }) => {
    await openWithFirebase(page);
    await expect.poll(async () => (await userRecord(page))?.email).toBe(EMAIL);
    await page.evaluate(() => window.__fbAdmin({ blocked: true }));
    await expect(page.locator('#blocked-screen')).toBeVisible();
    await expect(page.locator('#app-screen')).toBeHidden();

    // Remembered for the next launch, before Firebase answers.
    await page.reload();
    await expect(page.locator('#blocked-screen')).toBeVisible();
    await expect.poll(async () => (await usage(page)).map(item => item.action)).toContain('blocked_open');

    await page.evaluate(() => window.__fbAdmin({ blocked: false }));
    await expect(page.locator('#app-screen')).toBeVisible();
  });

  test('works exactly as before when Firebase cannot be reached', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error));
    await openWithFirebase(page, { available: false });
    await page.getByRole('button', { name: 'נוכחות' }).click();
    await expect(page.locator('#att-name-unavailable')).toBeVisible();
    await expect(page.locator('#att-name-edit')).toBeHidden();
    await page.getByRole('button', { name: 'תיעוד' }).click();
    await page.locator('#entry-garden').selectOption('101');
    await page.locator('#entry-text').fill('בלי רשת לניהול');
    await page.getByLabel('מעטפת מקצועית').check();
    await page.locator('#save-btn').click();
    await expect(page.locator('#save-summary')).toContainText('הדיווח נשמר');
    await page.locator('#profile-btn').click();
    await expect(page.locator('#details-form')).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test.describe('home-screen app sign-in', () => {
  const signedOutMock = async (page, mock) => {
    await page.route('https://accounts.google.com/**', route => mock.handle(route));
    await page.route('https://www.googleapis.com/**', route => mock.handle(route));
    await page.route('https://sheets.googleapis.com/**', route => mock.handle(route));
  };

  test('shows the configured app name to signed-out visitors', async ({ page }) => {
    await signedOutMock(page, makeMockGoogle());
    await page.goto(`${BASE_URL}/index.html`);

    const appName = page.locator('#auth-screen .auth-brand');
    await expect(appName).toBeVisible();
    await expect(appName).toHaveText('יומן ליווי גנים');
    await expect(page.locator('#auth-screen')).toHaveAttribute('lang', 'en');
    await expect(page.locator('#auth-screen .auth-title')).toHaveText('A journal for your work in kindergartens');
    await expect(page.locator('#auth-screen .google-btn')).toContainText('Continue with Google');
    await expect(page.locator('#auth-screen .auth-privacy-link')).toHaveText('Privacy policy');
  });

  test('clears a saved token from the previous OAuth client', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('yoman_access_token', 'old-client-token');
      localStorage.setItem('yoman_token_expiry', String(Date.now() + 60 * 60 * 1000));
    });
    await signedOutMock(page, makeMockGoogle());
    await page.goto(`${BASE_URL}/index.html`);

    await expect(page.locator('#auth-screen')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('yoman_access_token'))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('yoman_token_expiry'))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('yoman_token_client_id'))).toBe(CLIENT_ID);
  });

  test('signs in by redirect, because the Google popup does not open in a home-screen app', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'standalone', { value: true });
      Object.defineProperty(Crypto.prototype, 'randomUUID', { value: undefined });
    });
    await signedOutMock(page, makeMockGoogle());
    await page.goto(`${BASE_URL}/index.html`);
    const request = page.waitForRequest(req => req.url().startsWith('https://accounts.google.com/o/oauth2/v2/auth'));
    await page.locator('[data-action="login"]').click();
    const params = new URL((await request).url()).searchParams;
    expect(params.get('response_type')).toBe('token');
    expect(params.get('redirect_uri')).toBe(`${BASE_URL}/`);
    expect(params.get('scope')).toBe(GOOGLE_SCOPES);
    expect(params.get('state')).toBeTruthy();
  });

  test('reconnects an expired home-screen session on launch', async ({ page }) => {
    await page.addInitScript(clientId => {
      Object.defineProperty(navigator, 'standalone', { value: true });
      localStorage.setItem('yoman_access_token', 'expired-token');
      localStorage.setItem('yoman_token_expiry', String(Date.now() - 1000));
      localStorage.setItem('yoman_token_client_id', clientId);
    }, CLIENT_ID);
    await signedOutMock(page, makeMockGoogle());
    const request = page.waitForRequest(req => req.url().startsWith('https://accounts.google.com/o/oauth2/v2/auth'));
    await page.goto(`${BASE_URL}/index.html`).catch(() => {});
    expect(new URL((await request).url()).searchParams.get('state')).toBeTruthy();
  });

  test('reconnects when Google rejects a token during launch', async ({ page }) => {
    await page.addInitScript(clientId => {
      Object.defineProperty(navigator, 'standalone', { value: true });
      localStorage.setItem('yoman_access_token', 'revoked-token');
      localStorage.setItem('yoman_token_expiry', String(Date.now() + 3600000));
      localStorage.setItem('yoman_token_client_id', clientId);
    }, CLIENT_ID);
    await signedOutMock(page, makeMockGoogle());
    await page.route('https://www.googleapis.com/drive/v3/files**', route => route.fulfill({ status: 401 }));
    const request = page.waitForRequest(req => req.url().startsWith('https://accounts.google.com/o/oauth2/v2/auth'));
    await page.goto(`${BASE_URL}/index.html`);
    expect(new URL((await request).url()).searchParams.get('state')).toBeTruthy();
  });

  test('does not retry automatically after a cancelled redirect', async ({ page }) => {
    await page.addInitScript(clientId => {
      Object.defineProperty(navigator, 'standalone', { value: true });
      localStorage.setItem('yoman_access_token', 'expired-token');
      localStorage.setItem('yoman_token_expiry', String(Date.now() - 1000));
      localStorage.setItem('yoman_token_client_id', clientId);
      localStorage.setItem('yoman_oauth_state', 'state-1');
      sessionStorage.setItem('yoman_auto_reconnect_attempted', '1');
    }, CLIENT_ID);
    await signedOutMock(page, makeMockGoogle());
    await page.goto(`${BASE_URL}/index.html#error=access_denied&state=state-1`);
    await expect(page.locator('#auth-screen')).toBeVisible();
    await expect(page.locator('body')).toContainText('ההתחברות בוטלה.');
    expect(await page.evaluate(() => location.hash)).toBe('');
  });

  test('does not loop when Google rejects a token returned by automatic reconnect', async ({ page }) => {
    await page.addInitScript(clientId => {
      Object.defineProperty(navigator, 'standalone', { value: true });
      localStorage.setItem('yoman_token_client_id', clientId);
      localStorage.setItem('yoman_oauth_state', 'state-1');
      sessionStorage.setItem('yoman_auto_reconnect_attempted', '1');
    }, CLIENT_ID);
    await signedOutMock(page, makeMockGoogle());
    await page.route('https://www.googleapis.com/drive/v3/files**', route => route.fulfill({ status: 401 }));
    await page.goto(`${BASE_URL}/index.html#access_token=invalid-token&expires_in=3600&state=state-1`);
    await expect(page.locator('#auth-screen')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('yoman_access_token'))).toBeNull();
    expect(page.url()).toBe(`${BASE_URL}/index.html`);
  });

  test('shows the reconnect prompt on return before saving and preserves the form', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await openJournal(page, makeMockGoogle());
    await page.locator('#entry-text').fill('טיוטה שטרם נשמרה');
    await page.evaluate(() => {
      const now = Date.now();
      Date.now = () => now + 2 * 60 * 60 * 1000;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.locator('#reconnect-banner')).toBeVisible();
    await expect(page.locator('#entry-text')).toHaveValue('טיוטה שטרם נשמרה');
  });

  test('opens the journal with the token Google returns, and clears it from the address bar', async ({ page }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1');
        sessionStorage.setItem('yoman_auto_reconnect_attempted', '1');
        localStorage.setItem('yoman_oauth_state', 'state-1');
      }
    });
    await signedOutMock(page, makeMockGoogle());
    await page.goto(`${BASE_URL}/index.html#access_token=redirect-token&token_type=Bearer&expires_in=3600&state=state-1`);
    await expect(page.locator('#app-screen')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('yoman_access_token'))).toBe('redirect-token');
    expect(await page.evaluate(() => location.hash)).toBe('');
    expect(await page.evaluate(() => sessionStorage.getItem('yoman_auto_reconnect_attempted'))).toBeNull();
  });

  test('ignores a fragment that did not come from our own sign-in request', async ({ page }) => {
    await signedOutMock(page, makeMockGoogle());
    await page.goto(`${BASE_URL}/index.html#access_token=forged&state=unknown`);
    await expect(page.locator('#auth-screen')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('yoman_access_token'))).toBeNull();
  });
});

test.describe('mobile layout', () => {
  test.use({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });

  test('fits attendance controls and keeps every day accessible on a small screen', { tag: '@cross-platform' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 568 });
    if (testInfo.project.name === 'desktop') {
      await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    }
    await openJournal(page, makeMockGoogle());
    await page.addStyleTag({ content: ':root { --safe-bottom: 34px !important; }' });
    await page.getByRole('button', { name: 'נוכחות' }).click();
    await expect(page.locator('#att-name')).toHaveText('שם: Ronit Levi');
    await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)));
    await expect(page.locator('#att-days .att-day')).toHaveCount(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate());
    const main = page.locator('main');
    const first = page.locator('#att-days .att-day').first();
    const last = page.locator('#att-days .att-day').last();
    const layout = await page.evaluate(() => {
      const rect = selector => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width };
      };
      const main = document.querySelector('main');
      return {
        main: rect('main'), first: rect('#att-days .att-day'), entry: rect('#att-default-entry'),
        exit: rect('#att-default-exit'), scrollWidth: main.scrollWidth, clientWidth: main.clientWidth
      };
    });

    expect(layout.scrollWidth).toBe(layout.clientWidth);
    expect(layout.first.top).toBeGreaterThanOrEqual(layout.main.top);
    expect(layout.first.bottom).toBeLessThanOrEqual(layout.main.bottom - 6);
    expect(layout.entry.top).toBeCloseTo(layout.exit.top, 0);
    for (const field of [layout.entry, layout.exit]) {
      expect(field.left).toBeGreaterThanOrEqual(layout.main.left);
      expect(field.right).toBeLessThanOrEqual(layout.main.right);
      expect(field.width).toBeLessThan(layout.main.width / 2);
    }

    await first.locator('.att-hours').tap();
    await expect(page.locator('#att-day-sheet')).toBeVisible();
    const dialogFields = await page.locator('#att-day-form input[type="time"]').evaluateAll(fields => fields.map(field => {
      const rect = field.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    }));
    expect(dialogFields).toHaveLength(2);
    for (const field of dialogFields) {
      expect(field.left).toBeGreaterThanOrEqual(0);
      expect(field.right).toBeLessThanOrEqual(320);
      expect(field.width).toBeLessThan(160);
    }
    await page.locator('[data-action="attendance-close-day"]').click();
    await main.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(last).toBeInViewport();
    expect(await main.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  });

  test('keeps the tab bar and save bar fixed while the content scrolls, and the page itself never scrolls', async ({ page }) => {
    await openJournal(page, makeMockGoogle());
    // Desktop Chrome has no iPhone home-indicator inset, so simulate one.
    await page.addStyleTag({ content: ':root { --safe-bottom: 34px !important; }' });
    const nav = page.locator('.app-nav');
    const saveBar = page.locator('.save-bar');
    const main = page.locator('main');
    // The view slides in when it appears; measure once it has settled.
    await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)));

    const bars = async () => ({ nav: await nav.boundingBox(), save: await saveBar.boundingBox() });
    const before = await bars();
    expect(before.nav.y + before.nav.height).toBeCloseTo(664, 0);
    expect(before.save.y + before.save.height).toBeCloseTo(before.nav.y, 0);

    await main.evaluate(element => { element.scrollTop = 400; });
    const after = await bars();
    expect(after.nav).toEqual(before.nav);
    expect(after.save).toEqual(before.save);
    // Only the middle scrolls: the document itself has nothing to scroll, so browser toolbars never move.
    expect(await page.evaluate(() => document.scrollingElement.scrollHeight <= window.innerHeight)).toBe(true);
    expect(await main.evaluate(element => element.scrollTop)).toBeGreaterThan(0);

    await page.locator('#entry-text').focus();
    await expect(nav).toBeHidden();
    const typing = await saveBar.boundingBox();
    expect(typing.y + typing.height).toBeCloseTo(664, 0);
  });

  test('shows one Gantt day at a time and switches with the day tabs', async ({ page }) => {
    await openJournal(page, makeMockGoogle());
    await page.getByRole('button', { name: 'גאנט למדריכה' }).click();
    await expect(page.locator('#gantt-days button')).toHaveCount(5);
    await expect(page.locator('.gantt-day:visible')).toHaveCount(1);
    await page.locator('#gantt-days [data-day="3"]').click();
    await expect(page.locator('.gantt-day:visible .gantt-day-head strong')).toHaveText('רביעי');
  });

  test('filters reports from the filter sheet and counts the active filters', async ({ page }) => {
    await openJournal(page, makeMockGoogle());
    await page.getByRole('button', { name: 'דיווחים' }).click();
    await page.locator('[data-range="all"]').click();
    await expect(page.locator('#filter-count')).toBeHidden();
    await page.locator('#filter-open').click();
    await page.locator('#filter-unreported').click();
    await page.getByRole('button', { name: 'הצג תוצאות' }).click();
    await expect(page.locator('#filter-count')).toHaveText('1');
    await page.locator('#filter-open').click();
    await page.getByRole('button', { name: 'נקה סינון' }).click();
    await page.getByRole('button', { name: 'הצג תוצאות' }).click();
    await expect(page.locator('#filter-count')).toBeHidden();
  });
});

test.describe('service worker', () => {
  test.use({ serviceWorkers: 'allow' });

  test('refreshes a cached asset online and serves it offline', { tag: '@cross-platform' }, async ({ page, context }) => {
    await page.route('https://**', route => route.abort());
    await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const url = '/css/attendance.css?offline-test';
    const cacheName = await page.evaluate(async () => (await caches.keys()).find(key => key.startsWith('yoman-shell-')));
    expect(cacheName).toBeTruthy();
    await page.evaluate(async ({ url, cacheName }) => {
      await (await caches.open(cacheName)).put(url, new Response('stale version'));
    }, { url, cacheName });
    const online = await page.evaluate(url => fetch(url).then(response => response.text()), url);
    expect(online).not.toBe('stale version');
    await expect.poll(() => page.evaluate(async url => (await caches.match(url))?.text(), url)).toBe(online);
    await context.setOffline(true);
    const offline = await page.evaluate(url => fetch(url).then(response => response.text()), url);
    expect(offline).toBe(online);
  });
});
