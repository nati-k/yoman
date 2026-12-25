import { STORAGE_KEYS } from '../config.js';
import { DETAIL_FIELDS, DETAIL_LIMITS, getAccount, onAccountChange, saveAccount, track } from '../firebase/index.js';
import { googleJson } from '../google/auth.js';
import { registerActions } from './actions.js';
import { $, escapeHtml } from './dom.js';
import { icon } from './icons.js';
import { showToast } from './toast.js';
import { applyVoice, getGender, hasChosenGender, setGender, useAccount } from './voice.js';

const ABOUT_URL = 'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)';
let profile = readProfile();
const changeListeners = new Set();

function readProfile() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.profile) || '{}'); } catch { return {}; }
}

export const getProfile = () => profile;
// The name the user chose in their details wins over the Google account name.
const shownName = () => (getAccount()?.displayName || profile.name || '').trim();
export const firstName = () => shownName().split(/\s+/)[0] || '';
export const onProfileChange = listener => changeListeners.add(listener);

// The signed-in person decides the greeting: their name comes from Google, how to address them is their own choice.
export async function loadProfile() {
    try {
        const { user } = await googleJson(ABOUT_URL);
        if (user?.displayName || user?.emailAddress) {
            profile = { name: user.displayName || '', email: user.emailAddress || '' };
            localStorage.setItem(STORAGE_KEYS.profile, JSON.stringify(profile));
        }
    } catch (error) {
        console.warn('Could not read the Google profile', error);
    }
    useAccount(profile.email);
    renderProfile();
}

export function clearProfile() {
    profile = {};
    localStorage.removeItem(STORAGE_KEYS.profile);
    useAccount(null);
    renderProfile();
}

export function renderProfile() {
    const name = firstName();
    $('profile-btn').innerHTML = name ? `<span aria-hidden="true">${escapeHtml(name[0])}</span>` : icon('user');
    $('profile-btn').setAttribute('aria-label', name ? `הפרופיל של ${name}` : 'פרופיל');
    $('profile-name').textContent = shownName() || 'שלום!';
    $('profile-mail').textContent = profile.email || '';
    document.querySelectorAll('#gender-seg [data-gender]').forEach(button => {
        const active = button.dataset.gender === getGender() && hasChosenGender();
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', String(active));
    });
    $('ask-gender').hidden = hasChosenGender();
    // Details can be edited only once the management backend knows this user.
    $('details-form').hidden = !getAccount();
    applyVoice();
    changeListeners.forEach(listener => listener());
}

function fillDetailsForm() {
    const account = getAccount();
    const form = $('details-form');
    DETAIL_FIELDS.forEach(field => { form.elements[field].value = account?.[field] || ''; });
}

function saveDetails(event) {
    event.preventDefault();
    const form = $('details-form');
    const changes = {};
    DETAIL_FIELDS.forEach(field => { changes[field] = form.elements[field].value.trim().slice(0, DETAIL_LIMITS[field]); });
    if (changes.phone && !/^[\d\s()+-]{7,20}$/.test(changes.phone)) {
        showToast('מספר הטלפון אינו תקין.', true);
        form.elements.phone.focus();
        return;
    }
    if (!saveAccount(changes)) {
        showToast('לא ניתן לשמור את הפרטים כרגע. נסה שוב מאוחר יותר.', true);
        return;
    }
    track('profile_update', changes);
    renderProfile();
    showToast('הפרטים נשמרו');
}

// The address form follows the account across devices; a choice made in the portal replaces the local one.
function syncFromAccount(account) {
    if (account?.gender && account.gender !== getGender()) setGender(account.gender);
    if (!$('profile-sheet').open || !$('details-form').contains(document.activeElement)) fillDetailsForm();
    renderProfile();
}

export function initProfile() {
    const sheet = $('profile-sheet');
    sheet.addEventListener('click', event => { if (event.target === sheet) sheet.close(); });
    document.querySelectorAll('#gender-seg [data-gender]').forEach(button => button.addEventListener('click', () => {
        setGender(button.dataset.gender);
        if (getAccount()) saveAccount({ gender: button.dataset.gender });
        track('gender_change', { gender: button.dataset.gender });
        renderProfile();
    }));
    Object.entries(DETAIL_LIMITS).forEach(([field, limit]) => { $('details-form').elements[field].maxLength = limit; });
    $('details-form').addEventListener('submit', saveDetails);
    onAccountChange(syncFromAccount);
    registerActions({
        'open-profile': () => { fillDetailsForm(); renderProfile(); sheet.showModal(); },
        'close-profile': () => sheet.close()
    });
    useAccount(profile.email);
    renderProfile();
}
