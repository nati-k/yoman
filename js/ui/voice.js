import { STORAGE_KEYS } from '../config.js';

// Hebrew addresses the reader by gender, so every direct instruction has a feminine, masculine and neutral form.
const TEXTS = {
    save: { f: 'שמרי ביומן', m: 'שמור ביומן', n: 'שמירה ביומן' },
    saveAbsence: { f: 'שמרי היעדרות', m: 'שמור היעדרות', n: 'שמירת היעדרות' },
    saveVacation: { f: 'שמרי חופשה', m: 'שמור חופשה', n: 'שמירת חופשה' },
    saveSick: { f: 'שמרי יום מחלה', m: 'שמור יום מחלה', n: 'שמירת מחלה' },
    addMore: { f: 'הוסיפי עוד', m: 'הוסף עוד', n: 'עוד אחד' },
    getWell: { f: 'מקווים שתרגישי טוב מהר', m: 'מקווים שתרגיש טוב מהר', n: 'החלמה מהירה' },
    updateEntry: { f: 'עדכני דיווח', m: 'עדכן דיווח', n: 'עדכון דיווח' },
    updateAbsence: { f: 'עדכני היעדרות', m: 'עדכן היעדרות', n: 'עדכון היעדרות' },
    markReported: { f: 'סמני כדווח', m: 'סמן כדווח', n: 'לסמן כדווח' },
    markAllReported: { f: 'סמני הכל כדווח', m: 'סמן הכל כדווח', n: 'לסמן הכל כדווח' },
    tellMe: { f: 'ספרי לי', m: 'ספר לי', n: 'מה קרה?' }
};

const GENDERS = ['f', 'm', 'n'];
let account = 'default';
let gender = 'n';

const readChoices = () => {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.voice) || '{}'); } catch { return {}; }
};

export function useAccount(key) {
    account = key || 'default';
    const saved = readChoices()[account];
    gender = GENDERS.includes(saved) ? saved : 'n';
}

export const hasChosenGender = () => GENDERS.includes(readChoices()[account]);
export const getGender = () => gender;

export function setGender(value) {
    if (!GENDERS.includes(value)) return;
    gender = value;
    localStorage.setItem(STORAGE_KEYS.voice, JSON.stringify({ ...readChoices(), [account]: value }));
}

export const say = key => TEXTS[key][gender];

// Static markup marks its wording with data-say; this fills it in for the current reader.
export function applyVoice(root = document) {
    root.querySelectorAll('[data-say]').forEach(element => { element.textContent = say(element.dataset.say); });
}
