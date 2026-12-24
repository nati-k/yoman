import { SLOTS_PER_DAY, dimensionsFor, sheetsFor } from './model.js';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const JSZIP_URL = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
const JSZIP_INTEGRITY = 'sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG';

let jsZipPromise = null;
let templateBytes = null;

// JSZip is only needed to export the weekly Excel file, so it is fetched on first use.
function loadJsZip() {
    if (globalThis.JSZip) return Promise.resolve(globalThis.JSZip);
    if (!jsZipPromise) {
        jsZipPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = JSZIP_URL;
            script.integrity = JSZIP_INTEGRITY;
            script.crossOrigin = 'anonymous';
            script.onload = () => (globalThis.JSZip ? resolve(globalThis.JSZip) : reject(new Error('ספריית האקסל לא נטענה.')));
            script.onerror = () => reject(new Error('לא ניתן לטעון את ספריית האקסל. בדוק את החיבור לאינטרנט.'));
            document.head.append(script);
        }).catch(error => { jsZipPromise = null; throw error; });
    }
    return jsZipPromise;
}

export async function templateXlsx(model) {
    const JSZip = await loadJsZip();
    if (!templateBytes) {
        templateBytes = fetch(new URL('גאנט למדריכה ריק_8220.xlsx', document.baseURI)).then(response => {
            if (!response.ok) throw new Error('לא ניתן לטעון את תבנית האקסל המקורית.');
            return response.arrayBuffer();
        }).catch(error => { templateBytes = null; throw error; });
    }
    const zip = await JSZip.loadAsync(await templateBytes);
    const parse = async path => {
        const xml = new DOMParser().parseFromString(await zip.file(path).async('string'), 'application/xml');
        if (xml.getElementsByTagName('parsererror').length) throw new Error('תבנית האקסל אינה תקינה.');
        return xml;
    };
    const worksheet = await parse('xl/worksheets/sheet1.xml');
    const styles = await parse('xl/styles.xml');
    const strings = await parse('xl/sharedStrings.xml');
    const namespace = worksheet.documentElement.namespaceURI;
    const element = (xml, name, attributes = {}) => {
        const node = xml.createElementNS(namespace, name);
        Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));
        return node;
    };
    const serialize = xml => {
        const content = new XMLSerializer().serializeToString(xml).replace(/^<\?xml[^?]*\?>\s*/i, '');
        return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${content}`;
    };
    const fills = styles.getElementsByTagName('fills')[0];
    const formats = styles.getElementsByTagName('cellXfs')[0];
    const originalFillCount = fills.children.length;
    const originalFormatCount = formats.children.length;
    const colors = color => [color.red || 0, color.green || 0, color.blue || 0].map(channel => Math.round(channel * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
    const styleFor = cell => {
        const format = cell.userEnteredFormat;
        const font = format.textFormat;
        if (!format.backgroundColor) return font.fontSize === 16 ? 23 : font.fontSize === 12 ? 22 : font.fontFamily === 'Calibri' ? 15 : 16;
        const color = `FF${colors(format.backgroundColor)}`;
        let fillIndex = [...fills.children].findIndex(fill => fill.getElementsByTagName('fgColor')[0]?.getAttribute('rgb') === color);
        if (fillIndex < 0) {
            const fill = fills.children[4].cloneNode(true);
            fill.getElementsByTagName('fgColor')[0].setAttribute('rgb', color);
            fill.getElementsByTagName('bgColor')[0].setAttribute('rgb', color);
            fillIndex = fills.children.length;
            fills.append(fill);
        }
        const fontId = font.fontSize === 11 ? 3 : font.bold ? 5 : 4;
        let styleIndex = [...formats.children].findIndex(style => Number(style.getAttribute('fontId')) === fontId && Number(style.getAttribute('fillId')) === fillIndex && style.getAttribute('borderId') === '1');
        if (styleIndex < 0) {
            const style = formats.children[font.bold ? 13 : 4].cloneNode(true);
            style.setAttribute('fontId', String(fontId));
            style.setAttribute('fillId', String(fillIndex));
            styleIndex = formats.children.length;
            formats.append(style);
        }
        return styleIndex;
    };
    const shared = [...strings.documentElement.children].map(item => [...item.getElementsByTagName('t')].map(text => text.textContent).join(''));
    const stringIndices = new Map(shared.map((text, index) => [text, index]));
    let stringCount = 0;
    const stringFor = text => {
        stringCount++;
        if (!stringIndices.has(text)) {
            const item = element(strings, 'si');
            const value = element(strings, 't');
            value.textContent = text;
            if (text.trim() !== text) value.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
            item.append(value);
            strings.documentElement.append(item);
            stringIndices.set(text, stringIndices.size);
        }
        return stringIndices.get(text);
    };
    const columnName = index => {
        let name = '';
        for (let number = index + 1; number; number = Math.floor((number - 1) / 26)) name = String.fromCharCode(65 + (number - 1) % 26) + name;
        return name;
    };
    const sheet = sheetsFor(model)[0];
    const dimensions = dimensionsFor(model);
    const legendTitleRow = 5 + SLOTS_PER_DAY;
    const sheetData = worksheet.getElementsByTagName('sheetData')[0];
    const originalRows = [...sheetData.children];
    const output = element(worksheet, 'sheetData');
    sheet.data[0].rowData.forEach((rowData, rowIndex) => {
        const row = (originalRows[rowIndex] || originalRows[32]).cloneNode(false);
        row.setAttribute('r', String(rowIndex + 1));
        row.setAttribute('ht', String(dimensions.heights[rowIndex]));
        row.setAttribute('spans', `1:${dimensions.widths.length}`);
        rowData.values.forEach((cell, column) => {
            const text = cell.userEnteredValue.stringValue;
            const borderless = !cell.userEnteredFormat.backgroundColor;
            if (!text && borderless && ![0, 1, legendTitleRow].includes(rowIndex)) return;
            const node = element(worksheet, 'c', { r: `${columnName(column)}${rowIndex + 1}`, s: text || !borderless ? styleFor(cell) : 16 });
            if (text) {
                node.setAttribute('t', 's');
                const value = element(worksheet, 'v');
                value.textContent = String(stringFor(text));
                node.append(value);
            }
            row.append(node);
        });
        output.append(row);
    });
    sheetData.replaceWith(output);
    worksheet.getElementsByTagName('dimension')[0].setAttribute('ref', `A1:${columnName(dimensions.widths.length - 1)}${dimensions.heights.length}`);
    if (dimensions.widths.length !== 6) {
        const columns = element(worksheet, 'cols');
        dimensions.widths.forEach((width, index) => columns.append(element(worksheet, 'col', { min: index + 1, max: index + 1, width, customWidth: 1 })));
        worksheet.getElementsByTagName('cols')[0].replaceWith(columns);
    }
    const ranges = sheet.merges.map(merge => {
        const start = `${columnName(merge.startColumnIndex)}${merge.startRowIndex + 1}`;
        const end = `${columnName(merge.endColumnIndex - 1)}${merge.endRowIndex}`;
        return start === end ? start : `${start}:${end}`;
    });
    const merges = element(worksheet, 'mergeCells', { count: ranges.length });
    ranges.forEach(ref => merges.append(element(worksheet, 'mergeCell', { ref })));
    worksheet.getElementsByTagName('mergeCells')[0].replaceWith(merges);
    strings.documentElement.setAttribute('count', String(stringCount));
    strings.documentElement.setAttribute('uniqueCount', String(stringIndices.size));
    zip.file('xl/worksheets/sheet1.xml', serialize(worksheet));
    zip.file('xl/sharedStrings.xml', serialize(strings));
    if (fills.children.length !== originalFillCount || formats.children.length !== originalFormatCount) {
        fills.setAttribute('count', String(fills.children.length));
        formats.setAttribute('count', String(formats.children.length));
        zip.file('xl/styles.xml', serialize(styles));
    }
    return zip.generateAsync({ type: 'blob', mimeType: XLSX_MIME, compression: 'DEFLATE' });
}
