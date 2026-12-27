const JSZIP_URL = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
const JSZIP_INTEGRITY = 'sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG';

let jsZipPromise = null;

// JSZip is only needed to export Office files, so it is fetched on first use.
export function loadJsZip() {
    if (globalThis.JSZip) return Promise.resolve(globalThis.JSZip);
    if (!jsZipPromise) {
        jsZipPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = JSZIP_URL;
            script.integrity = JSZIP_INTEGRITY;
            script.crossOrigin = 'anonymous';
            script.onload = () => (globalThis.JSZip ? resolve(globalThis.JSZip) : reject(new Error('ספריית הקבצים לא נטענה.')));
            script.onerror = () => reject(new Error('לא ניתן לטעון את ספריית הקבצים. בדוק את החיבור לאינטרנט.'));
            document.head.append(script);
        }).catch(error => { jsZipPromise = null; throw error; });
    }
    return jsZipPromise;
}

export function serializeXml(xml) {
    const content = new XMLSerializer().serializeToString(xml).replace(/^<\?xml[^?]*\?>\s*/i, '');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${content}`;
}
