import { expect, test } from '@playwright/test';
import { CLIENT_ID } from '../js/config.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
const EMAIL = 'admin@example.com';

async function setup(page, role) {
  await page.route('https://accounts.google.com/**', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('https://www.googleapis.com/oauth2/v3/userinfo**', route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({ email: EMAIL })
  }));
  await page.addInitScript(({ role, email, clientId }) => {
    localStorage.setItem('yoman_access_token', 'mock-access-token');
    localStorage.setItem('yoman_token_expiry', String(Date.now() + 3600000));
    localStorage.setItem('yoman_token_client_id', clientId);
    window.__adminMock = {
      users: {
        admin: { email, role, googleName: 'Admin' },
        other: { email: 'other@example.com', googleName: 'Teacher', lastSeenAt: new Date().toISOString() }
      },
      activity: Array.from({ length: 101 }, (_, i) => ({
        uid: 'other', email: 'other@example.com', action: i === 0 ? '=unsafe' : 'entry_create',
        details: { text: `entry ${i}` }, at: new Date(Date.now() - i * 1000).toISOString()
      })),
      calls: [], listener: null
    };
    window.__revoke = () => {
      window.__adminMock.users.admin.role = 'user';
      window.__adminMock.listener({ exists: () => true, data: () => window.__adminMock.users.admin, metadata: { fromCache: false } });
    };
  }, { role, email: EMAIL, clientId: CLIENT_ID });

  const modules = {
    app: `export const initializeApp = config => ({ config });`,
    'app-check': `
      export class ReCaptchaEnterpriseProvider { constructor(siteKey) { this.siteKey = siteKey; } }
      export const initializeAppCheck = (app, options) => ({ app, options });`,
    auth: `
      export const indexedDBLocalPersistence = {}, browserLocalPersistence = {};
      export const initializeAuth = () => ({ currentUser: null, authStateReady: async () => {} });
      export const GoogleAuthProvider = { credential: (id, token) => ({ token }) };
      export async function signInWithCredential(auth) {
        auth.currentUser = { uid: 'admin', email: '${EMAIL}' };
        return { user: auth.currentUser };
      }
      export async function signOut() {}`,
    firestore: `
      const state = window.__adminMock;
      export const persistentLocalCache = () => ({});
      export const persistentMultipleTabManager = () => ({});
      export const initializeFirestore = () => ({});
      export const doc = (db, collection, id) => ({ collection, id });
      export const collection = (db, name) => ({ name });
      export const orderBy = () => ({});
      export const limit = count => ({ count });
      export const startAfter = doc => ({ after: doc.index });
      export const query = (ref, ...constraints) => ({ ...ref, constraints });
      export async function getDocFromServer(ref) {
        state.calls.push('get:' + ref.collection);
        const data = state.users[ref.id];
        return { exists: () => Boolean(data), data: () => data, metadata: { hasPendingWrites: false } };
      }
      export function onSnapshot(ref, callback) {
        state.listener = callback;
        return () => { state.listener = null; };
      }
      export async function getDocsFromServer(ref) {
        state.calls.push('list:' + ref.name);
        if (ref.name === 'users') return { docs: Object.entries(state.users).map(([id, value]) => ({ id, data: () => ({ ...value }) })) };
        const after = ref.constraints.find(item => item.after !== undefined)?.after ?? -1;
        const count = ref.constraints.find(item => item.count)?.count ?? 100;
        return { docs: state.activity.slice(after + 1, after + 1 + count).map((value, offset) => ({
          id: String(after + 1 + offset), index: after + 1 + offset, data: () => value
        })) };
      }
      export async function updateDoc(ref, changes) {
        Object.assign(state.users[ref.id], changes);
      }`
  };
  await page.route(`${SDK}/**`, route => {
    const name = route.request().url().match(/firebase-([\w-]+)\.js$/)[1];
    return route.fulfill({ contentType: 'text/javascript', body: modules[name], headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto('/admin.html', { waitUntil: 'domcontentloaded' });
}

test.use({ serviceWorkers: 'block' });

test('denies non-admins without requesting user lists or activity', async ({ page }) => {
  await setup(page, 'user');
  await expect(page.locator('#admin-status')).toContainText('אין לחשבון זה הרשאת ניהול');
  await expect(page.locator('#admin-content')).toBeHidden();
  expect(await page.evaluate(() => window.__adminMock.calls)).toEqual(['get:users']);
});

test('keeps the admin screen readable and usable on a narrow viewport', async ({ page }) => {
  await setup(page, 'admin');
  await page.setViewportSize({ width: 390, height: 844 });

  await expect(page.locator('#admin-content')).toBeVisible();
  await expect(page.locator('#users td').first()).toHaveAttribute('data-label', 'שם');
  expect(await page.locator('#users td').first().evaluate(element => getComputedStyle(element).display)).toBe('grid');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole('button', { name: 'ניהול Teacher' }).click();
  await expect(page.locator('#user-editor')).toBeVisible();
  expect(await page.locator('[name="phone"]').evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('admin manages users, filters and exports loaded activity, and loses access on revocation', async ({ page }) => {
  await setup(page, 'admin');
  await expect(page.locator('#admin-content')).toBeVisible();
  await expect(page.locator('#activity-count')).toContainText('100 מתוך 100');
  await expect(page.locator('#activity-more')).toBeVisible();
  await page.getByRole('button', { name: 'ניהול Admin' }).click();
  await expect(page.locator('[name="role"]')).toBeDisabled();
  await expect(page.locator('[name="blocked"]')).toBeDisabled();
  await page.getByRole('button', { name: 'ניהול Teacher' }).click();
  await page.locator('[name="phone"]').fill('invalid');
  await page.getByRole('button', { name: 'שמירת פרטים' }).click();
  await expect(page.locator('#admin-status')).toContainText('מספר הטלפון אינו תקין');
  await page.locator('[name="phone"]').clear();
  await page.locator('[name="displayName"]').fill('New name');
  await page.locator('[name="blocked"]').check();
  await page.getByRole('button', { name: 'שמירת פרטים' }).click();
  await expect(page.locator('#admin-status')).toContainText('נשמרו');
  expect(await page.evaluate(() => window.__adminMock.users.other)).toMatchObject({ displayName: 'New name', blocked: true });

  await page.getByRole('button', { name: 'הצגת פעילות המשתמש' }).click();
  await expect(page.locator('#activity-user')).toHaveValue('other');
  await page.locator('#activity-action').fill('=unsafe');
  await expect(page.locator('#activity-count')).toContainText('1 מתוך 100');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#activity-export').click();
  const download = await downloadPromise;
  const fs = require('node:fs/promises');
  expect(await fs.readFile(await download.path(), 'utf8')).toContain(`"'=unsafe"`);
  await page.locator('#activity-action').clear();
  await page.locator('#activity-more').click();
  await expect(page.locator('#activity-count')).toContainText('101 מתוך 101');
  await expect(page.locator('#activity-more')).toBeHidden();

  await page.evaluate(() => window.__revoke());
  await expect(page.locator('#admin-content')).toBeHidden();
  await expect(page.locator('#admin-status')).toContainText('אינה זמינה עוד');
});
