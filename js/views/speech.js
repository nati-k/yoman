import { icon } from '../ui/icons.js';
import { showToast } from '../ui/toast.js';

let recognition = null;
let isRecording = false;
let activeButton = null;

const MIC_LABEL = `${icon('mic')}<span>הקלטה</span>`;
const RECORDING_LABEL = `${icon('mic')}<span>מאזין · עצירה</span>`;

function browserInfo() {
    const ua = navigator.userAgent || '';
    return {
        isIOS: /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
        isAndroid: /Android/i.test(ua),
        isChrome: /Chrome|CriOS|Chromium/i.test(ua)
    };
}

function focusKeyboardDictation(field, message) {
    if (field) {
        field.focus();
        field.selectionStart = field.selectionEnd = field.value.length;
    }
    showToast(message, true);
}

function setButton(button, recording) {
    if (!button) return;
    button.classList.toggle('recording', recording);
    button.innerHTML = recording ? RECORDING_LABEL : MIC_LABEL;
    button.setAttribute('aria-pressed', String(recording));
}

function stop() {
    isRecording = false;
    setButton(activeButton, false);
}

export function initMicButton(button) {
    setButton(button, false);
}

/** Starts or stops dictation into `field`; onTranscript receives each recognized phrase. */
export function toggleSpeech(field, button, onTranscript) {
    if (isRecording) {
        recognition?.stop();
        return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!window.isSecureContext) {
        showToast('ההכתבה הקולית דורשת אתר מאובטח (https)', true);
        return;
    }
    if (!SpeechRecognition) {
        const { isIOS, isAndroid, isChrome } = browserInfo();
        if (isIOS) focusKeyboardDictation(field, 'ב-Chrome באייפון, ההכתבה עשויה לעבוד רק דרך Dictation של המקלדת. אם המיקרופון חסום, אפשר להפעיל אותו בהגדרות האפליקציה/אתר.');
        else if (isAndroid && isChrome) focusKeyboardDictation(field, 'ב-Chrome באנדרואיד, אם ההקלטה לא מופעלת, אפשר להפעיל מיקרופון מהגדרות האתר או להשתמש בהכתבה מהמקלדת.');
        else focusKeyboardDictation(field, 'ההכתבה באתר אינה זמינה בדפדפן הזה. השתמש במקלדת/Dictation או ב-Chrome/Edge עם הרשאת מיקרופון.');
        return;
    }

    recognition = new SpeechRecognition();
    recognition.lang = 'he-IL';
    // Keep listening across pauses and show words as they are recognised; the user stops it with the button.
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.maxAlternatives = 1;
    activeButton = button;

    recognition.onstart = () => { isRecording = true; setButton(button, true); };
    const baseText = field.value.trim();
    recognition.onresult = event => {
        const parts = Array.from(event.results, result => ({ text: result[0]?.transcript || '', final: result.isFinal }));
        const finalText = parts.filter(part => part.final).map(part => part.text.trim()).join(' ').trim();
        const interimText = parts.filter(part => !part.final).map(part => part.text.trim()).join(' ').trim();
        field.value = [baseText, finalText, interimText].filter(Boolean).join(' ');
        field.dispatchEvent(new Event('input', { bubbles: true }));
        if (finalText) onTranscript?.(finalText);
    };
    recognition.onerror = event => {
        const messages = {
            'audio-capture': 'לא נמצא מיקרופון פעיל. בדוק שהוא מחובר ושנבחר כמיקרופון המערכת.',
            'network': 'שירות ההכתבה הקולית אינו זמין ברשת הזו. נסה Chrome או Edge ובדוק את חיבור האינטרנט.',
            'no-speech': 'לא זוהה קול. נסה לדבר קרוב יותר למיקרופון.'
        };
        stop();
        if (event.error === 'service-not-allowed' || event.error === 'not-allowed') {
            focusKeyboardDictation(field, 'הגישה למיקרופון נחסמה. בדפדפן/מערכת ההפעלה, אפשר הרשאת מיקרופון או השתמש בהכתבה מהמקלדת.');
        } else if (event.error !== 'aborted') {
            showToast(messages[event.error] || `שגיאת הכתבה: ${event.error || 'לא ידועה'}`, true);
        }
    };
    recognition.onend = stop;
    try { recognition.start(); } catch { stop(); }
}
