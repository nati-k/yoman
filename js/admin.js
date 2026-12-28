import { getGoogleUserInfo, hasValidToken, requestToken, takeRedirectError } from './google/auth.js';
import { connect, isEnabled } from './firebase/client.js';
import { DETAIL_FIELDS } from './firebase/account.js';

const $ = id => document.getElementById(id);
const PAGE_SIZE = 100;
let session = null;
let unsubscribe = null;
let generation = 0;
let users = [];
let activity = [];
let cursor = null;
let hasMore = false;
let selectedUser = null;
let loadingMore = false;

function status(message, error = false) {
    $('admin-status').textContent = message;
    $('admin-status').classList.toggle('is-error', error);
}

function clearAccess(message, error = true) {
    generation++;
    unsubscribe?.();
    unsubscribe = null;
    session = null;
    users = [];
    activity = [];
    selectedUser = null;
    cursor = null;
    hasMore = false;
    loadingMore = false;
    $('admin-content').hidden = true;
    $('user-editor').hidden = true;
    $('users').replaceChildren();
    $('activity').replaceChildren();
    $('activity-user').replaceChildren(new Option('כל המשתמשים', ''));
    $('user-form').reset();
    $('edit-email').textContent = '';
    $('overview').textContent = '';
    $('admin-login').hidden = false;
    status(message, error);
}

function reportError(message, error) {
    console.error(message, error);
    status(`${message} ${error.message || ''}`, true);
}

function timestamp(value) {
    if (!value) return null;
    const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function localDay(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function cell(row, value, label) {
    const td = document.createElement('td');
    td.textContent = value ?? '';
    td.dataset.label = label;
    row.append(td);
    return td;
}

function renderOverview() {
    const activeSince = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const active = users.filter(user => timestamp(user.lastSeenAt)?.getTime() >= activeSince).length;
    const actions = new Map();
    activity.forEach(item => actions.set(item.action, (actions.get(item.action) || 0) + 1));
    const top = [...actions].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, count]) => `${name}: ${count}`).join(' · ');
    $('overview').textContent = `${users.length} משתמשים · ${active} פעילים ב־30 הימים האחרונים · ${activity.length} פעולות שנטענו${top ? ` · פעולות נפוצות: ${top}` : ''}`;
}

function renderUsers() {
    const search = $('user-search').value.trim().toLocaleLowerCase();
    const visible = users.filter(user => [user.displayName, user.googleName, user.email, user.position]
        .some(value => String(value || '').toLocaleLowerCase().includes(search)));
    $('users').replaceChildren();
    visible.forEach(user => {
        const row = document.createElement('tr');
        cell(row, user.displayName || user.googleName || '—', 'שם');
        cell(row, user.email, 'דוא״ל');
        cell(row, timestamp(user.lastSeenAt)?.toLocaleString('he-IL') || '—', 'כניסה אחרונה');
        cell(row, `${user.role === 'admin' ? 'מנהל' : 'משתמש'}${user.blocked ? ' · חסום' : ''}`, 'סטטוס');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'ניהול';
        button.setAttribute('aria-label', `ניהול ${user.displayName || user.googleName || user.email || 'משתמש'}`);
        button.addEventListener('click', () => editUser(user));
        cell(row, '', 'ניהול').append(button);
        $('users').append(row);
    });
    $('users-empty').hidden = visible.length > 0;
}

function renderUserOptions() {
    const select = $('activity-user');
    const current = select.value;
    select.replaceChildren(new Option('כל המשתמשים', ''));
    users.forEach(user => select.add(new Option(user.displayName || user.googleName || user.email || user.id, user.id)));
    select.value = users.some(user => user.id === current) ? current : '';
}

function editUser(user) {
    selectedUser = user;
    const form = $('user-form');
    $('edit-email').textContent = user.email || '';
    DETAIL_FIELDS.forEach(field => { form.elements[field].value = user[field] || ''; });
    form.elements.role.value = user.role === 'admin' ? 'admin' : 'user';
    form.elements.blocked.checked = user.blocked === true;
    const self = user.id === session.uid;
    form.elements.role.disabled = self;
    form.elements.blocked.disabled = self;
    $('self-notice').hidden = !self;
    $('user-editor').hidden = false;
    $('user-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function filteredActivity() {
    const user = $('activity-user').value;
    const action = $('activity-action').value.trim().toLocaleLowerCase();
    const from = $('activity-from').value;
    const to = $('activity-to').value;
    return activity.filter(item => {
        const date = timestamp(item.at) || timestamp(item.clientAt);
        const day = date ? localDay(date) : '';
        return (!user || item.uid === user)
            && (!action || String(item.action || '').toLocaleLowerCase().includes(action))
            && (!from || (day && day >= from)) && (!to || (day && day <= to));
    });
}

function detailsText(details) {
    return details && typeof details === 'object' ? JSON.stringify(details) : '';
}

function renderActivity() {
    const visible = filteredActivity();
    $('activity').replaceChildren();
    visible.forEach(item => {
        const row = document.createElement('tr');
        cell(row, (timestamp(item.at) || timestamp(item.clientAt))?.toLocaleString('he-IL') || '—', 'תאריך');
        cell(row, item.email || item.uid, 'משתמש');
        cell(row, item.action, 'פעולה');
        cell(row, detailsText(item.details), 'פרטים');
        $('activity').append(row);
    });
    $('activity-count').textContent = `${visible.length} מתוך ${activity.length} רשומות שנטענו${hasMore ? ' · קיימות רשומות נוספות' : ''}`;
    $('activity-more').hidden = !hasMore;
}

async function loadActivity() {
    if (!session || loadingMore) return;
    loadingMore = true;
    const run = generation;
    const { sdk, db } = session;
    $('activity-more').disabled = true;
    try {
        const constraints = [sdk.orderBy('at', 'desc'), sdk.limit(PAGE_SIZE)];
        if (cursor) constraints.push(sdk.startAfter(cursor));
        const snapshot = await sdk.getDocsFromServer(sdk.query(sdk.collection(db, 'usage'), ...constraints));
        if (run !== generation) return;
        activity.push(...snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
        cursor = snapshot.docs.at(-1) || cursor;
        hasMore = snapshot.docs.length === PAGE_SIZE;
        renderActivity();
        renderOverview();
    } catch (error) {
        if (run === generation) {
            hasMore = true;
            renderActivity();
            reportError('לא ניתן לטעון פעילות. אפשר לנסות שוב.', error);
        }
    } finally {
        if (run === generation) {
            loadingMore = false;
            $('activity-more').disabled = false;
        }
    }
}

async function loadUsers() {
    const run = generation;
    const { sdk, db } = session;
    const snapshot = await sdk.getDocsFromServer(sdk.collection(db, 'users'));
    if (run !== generation) return;
    users = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
    users.sort((a, b) => (a.displayName || a.googleName || a.email || '').localeCompare(b.displayName || b.googleName || b.email || '', 'he'));
    renderUsers();
    renderUserOptions();
    renderOverview();
}

async function start() {
    if (!isEnabled()) { clearAccess('Firebase אינו מוגדר.'); return; }
    if (!hasValidToken()) { clearAccess('יש להתחבר כדי לבדוק הרשאות.', false); return; }
    const run = ++generation;
    $('admin-login').hidden = true;
    status('בודק הרשאות...');
    try {
        const profile = await getGoogleUserInfo();
        const email = profile.email;
        if (!email) throw new Error('לא התקבלה כתובת דוא״ל מחשבון Google.');
        const active = await connect(email);
        if (run !== generation) return;
        if (!active || active.email.toLowerCase() !== email.toLowerCase()) throw new Error('לא ניתן לאמת את חשבון Google.');
        const { sdk, db, uid } = active;
        const ref = sdk.doc(db, 'users', uid);
        const snapshot = await sdk.getDocFromServer(ref);
        if (run !== generation) return;
        if (snapshot.metadata.hasPendingWrites || !snapshot.exists() || snapshot.data().role !== 'admin' || snapshot.data().blocked === true) {
            clearAccess('אין לחשבון זה הרשאת ניהול.');
            return;
        }
        session = active;
        unsubscribe?.();
        unsubscribe = sdk.onSnapshot(ref, next => {
            if (!next.metadata.fromCache && !next.metadata.hasPendingWrites && (!next.exists() || next.data().role !== 'admin' || next.data().blocked === true)) {
                clearAccess('הרשאת הניהול אינה זמינה עוד.');
            }
        }, error => {
            console.error('Admin permission listener failed', error);
            clearAccess('לא ניתן לבדוק הרשאות ניהול.');
        });
        $('admin-content').hidden = false;
        status(`מחובר כמנהל: ${email}`);
        await loadUsers();
        if (run === generation) await loadActivity();
    } catch (error) {
        if (run === generation) {
            console.error('Admin sign-in failed', error);
            clearAccess(`לא ניתן להתחבר למסך הניהול: ${error.message || 'שגיאת תקשורת'}`);
        }
    }
}

$('admin-login').addEventListener('click', async () => {
    try {
        await requestToken();
        await start();
    } catch (error) {
        reportError('ההתחברות נכשלה.', error);
    }
});

$('user-search').addEventListener('input', renderUsers);
['activity-user', 'activity-action', 'activity-from', 'activity-to'].forEach(id => {
    $(id).addEventListener('input', renderActivity);
    $(id).addEventListener('change', renderActivity);
});
$('show-user-activity').addEventListener('click', () => {
    if (!selectedUser) return;
    $('activity-user').value = selectedUser.id;
    renderActivity();
    $('activity-title').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('activity-more').addEventListener('click', loadActivity);

$('user-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!session || !selectedUser) return;
    const run = generation;
    const user = selectedUser;
    const form = event.currentTarget;
    const changes = Object.fromEntries(DETAIL_FIELDS.map(field => [field, form.elements[field].value.trim()]));
    if (changes.phone && !/^[\d\s()+-]{7,20}$/.test(changes.phone)) {
        status('מספר הטלפון אינו תקין.', true);
        form.elements.phone.focus();
        return;
    }
    if (user.id !== session.uid) {
        changes.role = form.elements.role.value;
        changes.blocked = form.elements.blocked.checked;
    }
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
        await session.sdk.updateDoc(session.sdk.doc(session.db, 'users', user.id), changes);
        if (run !== generation) return;
        Object.assign(user, changes);
        renderUsers();
        renderUserOptions();
        status('פרטי המשתמש נשמרו.');
    } catch (error) {
        if (run === generation) reportError('לא ניתן לשמור את פרטי המשתמש.', error);
    } finally {
        submit.disabled = false;
    }
});

$('activity-export').addEventListener('click', () => {
    const escape = value => {
        const text = String(value ?? '');
        return `"${(/^[\s]*[=+\-@\t\r]/.test(text) ? "'" : '') + text.replaceAll('"', '""')}"`;
    };
    const rows = [['תאריך', 'משתמש', 'פעולה', 'פרטים'], ...filteredActivity().map(item => [
        (timestamp(item.at) || timestamp(item.clientAt))?.toISOString() || '',
        item.email || item.uid, item.action, detailsText(item.details)
    ])];
    const blob = new Blob(['\ufeff', rows.map(row => row.map(escape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'activity.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
});

const redirectError = takeRedirectError();
if (redirectError) clearAccess(redirectError);
else start();
