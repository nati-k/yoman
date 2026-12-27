import { loadJsZip, serializeXml } from '../utils/zip.js';
import { dayCells, monthTitle } from './model.js';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const TEMPLATE_URL = 'resources/attendance-report.docx';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml';
// The template's first table holds days 1–21; the second, on the next page, holds the rest of the month.
const FIRST_TABLE_DAYS = 21;
// Paragraph properties that must come after <w:bidi/>, per the WordprocessingML schema order.
const AFTER_BIDI = new Set(['adjustRightInd', 'snapToGrid', 'spacing', 'ind', 'contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc', 'textDirection', 'textAlignment', 'textboxTightWrap', 'outlineLvl', 'divId', 'cnfStyle', 'rPr', 'sectPr', 'pPrChange']);
const HEBREW = /[\u0590-\u05FF]/;

let templateBytes = null;

export const attendanceTitle = (key, name) => `דוח נוכחות ${monthTitle(key)} ${name || ''}`.trim();
export const attendanceFileName = (key, name) => `${attendanceTitle(key, name).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}.docx`;

function loadTemplate() {
    if (!templateBytes) {
        templateBytes = fetch(new URL(TEMPLATE_URL, document.baseURI)).then(response => {
            if (!response.ok) throw new Error('לא ניתן לטעון את תבנית דוח הנוכחות.');
            return response.arrayBuffer();
        }).catch(error => { templateBytes = null; throw error; });
    }
    return templateBytes;
}

const children = (node, name) => [...node.childNodes].filter(child => child.namespaceURI === W && child.localName === name);
const textOf = node => [...node.getElementsByTagNameNS(W, 't')].map(text => text.textContent).join('');

function element(doc, name, attributes = {}) {
    const node = doc.createElementNS(W, `w:${name}`);
    Object.entries(attributes).forEach(([key, value]) => node.setAttributeNS(W, `w:${key}`, value));
    return node;
}

function setParagraphEnd(paragraph, text) {
    const texts = paragraph.getElementsByTagNameNS(W, 't');
    const last = texts[texts.length - 1];
    last.textContent = text;
    last.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
}

function setCellText(doc, cell, text) {
    const [paragraph, ...extra] = children(cell, 'p');
    extra.forEach(node => node.remove());
    [...paragraph.childNodes].forEach(node => { if (node.localName !== 'pPr') node.remove(); });
    if (!text) return;
    const rtl = HEBREW.test(text);
    const properties = children(paragraph, 'pPr')[0];
    if (rtl && properties && !children(properties, 'bidi').length) {
        const before = [...properties.childNodes].find(node => AFTER_BIDI.has(node.localName)) || null;
        properties.insertBefore(element(doc, 'bidi'), before);
    }
    const run = element(doc, 'r');
    const runProperties = element(doc, 'rPr');
    runProperties.append(
        element(doc, 'rFonts', { asciiTheme: 'minorBidi', hAnsiTheme: 'minorBidi', cstheme: 'minorBidi' }),
        element(doc, 'sz', { val: '18' }),
        element(doc, 'szCs', { val: '18' })
    );
    if (rtl) runProperties.append(element(doc, 'rtl'));
    const value = element(doc, 't');
    value.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    value.textContent = text;
    run.append(runProperties, value);
    paragraph.append(run);
}

function dayRow(doc, template, day) {
    const row = template.cloneNode(true);
    // Paragraph ids must stay unique in the document; Word regenerates them when missing.
    [row, ...row.getElementsByTagNameNS(W, 'p')].forEach(node => {
        node.removeAttributeNS(W14, 'paraId');
        node.removeAttributeNS(W14, 'textId');
    });
    const cells = dayCells(day);
    // Cells are stored left to right: notes | garden | exit | entry | date.
    const [notes, garden, exit, entry, date] = children(row, 'tc');
    [exit, entry].forEach(cell => {
        const cellProperties = children(cell, 'tcPr')[0];
        let verticalAlignment = children(cellProperties, 'vAlign')[0];
        if (!verticalAlignment) {
            verticalAlignment = element(doc, 'vAlign');
            cellProperties.append(verticalAlignment);
        }
        verticalAlignment.setAttributeNS(W, 'w:val', 'center');
        const properties = children(children(cell, 'p')[0], 'pPr')[0];
        children(properties, 'spacing').forEach(node => node.remove());
        children(properties, 'ind').forEach(node => node.remove());
    });
    [[notes, cells.notes], [garden, cells.garden], [exit, cells.exit], [entry, cells.entry], [date, cells.date]]
        .forEach(([cell, text]) => setCellText(doc, cell, text));
    return row;
}

// The template's Word properties still describe the sample file it came from, so they are replaced.
async function replaceProperties(zip, title, name) {
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const values = { title, creator: name, lastModifiedBy: name, created: now, modified: now };
    const edit = async (path, update) => {
        const file = zip.file(path);
        if (!file) return;
        const xml = new DOMParser().parseFromString(await file.async('string'), 'application/xml');
        if (xml.getElementsByTagName('parsererror').length) return;
        update(xml);
        zip.file(path, serializeXml(xml));
    };
    await edit('docProps/core.xml', xml => {
        [...xml.documentElement.childNodes].forEach(node => {
            if (node.localName in values) node.textContent = values[node.localName];
        });
    });
    await edit('docProps/app.xml', xml => {
        const parts = [...xml.getElementsByTagName('TitlesOfParts')].flatMap(node => [...node.getElementsByTagName('vt:lpstr')]);
        parts.forEach(node => { node.textContent = title; });
    });
}

export async function attendanceDocx({ key, name, days }) {
    const [JSZip, bytes] = await Promise.all([loadJsZip(), loadTemplate()]);
    const zip = await JSZip.loadAsync(bytes);
    const doc = new DOMParser().parseFromString(await zip.file('word/document.xml').async('string'), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('תבנית דוח הנוכחות אינה תקינה.');

    const paragraphs = [...doc.getElementsByTagNameNS(W, 'p')];
    const nameParagraph = paragraphs.find(paragraph => textOf(paragraph).includes('שם מלא'));
    const monthParagraph = paragraphs.find(paragraph => textOf(paragraph).includes('חודש'));
    if (!nameParagraph || !monthParagraph) throw new Error('תבנית דוח הנוכחות אינה תקינה.');
    const nameIndent = nameParagraph.getElementsByTagNameNS(W, 'ind')[0];
    if (!nameIndent) throw new Error('תבנית דוח הנוכחות אינה תקינה.');
    nameIndent.setAttributeNS(W, 'w:left', '0');
    nameIndent.setAttributeNS(W, 'w:right', '0');
    const nameProperties = children(nameParagraph, 'pPr')[0];
    let alignment = children(nameProperties, 'jc')[0];
    if (!alignment) {
        alignment = element(doc, 'jc');
        const afterAlignment = [...nameProperties.childNodes].find(node => ['textDirection', 'textAlignment', 'textboxTightWrap', 'outlineLvl', 'divId', 'cnfStyle', 'rPr', 'sectPr', 'pPrChange'].includes(node.localName)) || null;
        nameProperties.insertBefore(alignment, afterAlignment);
    }
    alignment.setAttributeNS(W, 'w:val', 'center');
    setParagraphEnd(nameParagraph, ` ${name}`);
    setParagraphEnd(monthParagraph, monthTitle(key));

    const tables = [...doc.getElementsByTagNameNS(W, 'tbl')];
    if (tables.length < 2) throw new Error('תבנית דוח הנוכחות אינה תקינה.');
    const [first, second] = tables;
    // The first table starts with its header row, the second has none.
    const firstRows = children(first, 'tr').slice(1);
    const secondRows = children(second, 'tr');
    const firstTemplate = firstRows[0];
    const secondTemplate = secondRows[1] || secondRows[0];
    [...firstRows, ...secondRows].forEach(row => row.remove());
    days.forEach((day, index) => {
        if (index < FIRST_TABLE_DAYS) first.append(dayRow(doc, firstTemplate, day));
        else second.append(dayRow(doc, secondTemplate, day));
    });

    zip.file('word/document.xml', serializeXml(doc));
    await replaceProperties(zip, attendanceTitle(key, name), name);
    return zip.generateAsync({ type: 'blob', mimeType: DOCX_MIME, compression: 'DEFLATE' });
}
