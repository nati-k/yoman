import { track } from '../firebase/index.js';
import { getAccessToken } from '../google/auth.js';
import { getSpreadsheetId } from '../google/sheets.js';
import { openDialog } from '../ui/dialog.js';
import { showToast } from '../ui/toast.js';
import { batchUpdate, createSpreadsheet, driveFile, findFile, folder, isOwnedBy, loadAccountId, ownerValue, readModel, updateFile } from './drive.js';
import { blank, dimensionRequests, iso, sheetsFor, shift, shortDate, sunday, title, validateModel } from './model.js';
import { draftKey, hooks, identity, isIOS, persist, reportError, state, status } from './state.js';
import { XLSX_MIME, templateXlsx } from './xlsx.js';

export function mutate(change) {
    if (state.busy || !state.model) return;
    change(state.model);
    state.exportVersion++;
    state.exportFile = null;
    state.exportError = false;
    state.dirty = true;
    persist();
    hooks.render();
    status('ממתין לשמירה…');
    clearTimeout(state.timer);
    state.timer = setTimeout(() => flush().catch(reportError), 700);
}

export async function prepareIosDownload() {
    if (!isIOS() || !state.model || !state.file || state.dirty || state.saving || state.exportFile || state.exportPromise) return;
    const version = state.exportVersion;
    const owner = state.owner;
    const model = structuredClone(state.model);
    const promise = (async () => new File([await templateXlsx(model)], `${title(model.week)}.xlsx`, { type: XLSX_MIME }))();
    state.exportPromise = promise;
    state.exportError = false;
    hooks.renderButtons();
    try {
        const file = await promise;
        if (state.exportVersion === version && state.owner === owner && state.model?.week === model.week && !state.dirty) state.exportFile = file;
    } catch (error) {
        state.exportError = true;
        throw error;
    } finally {
        if (state.exportPromise === promise) state.exportPromise = null;
        hooks.renderButtons();
    }
    if (state.exportVersion !== version && state.file && !state.dirty) queueMicrotask(() => prepareIosDownload().catch(reportError));
}

export async function flush() {
    clearTimeout(state.timer);
    if (state.saving) { await state.saving; return state.dirty ? flush() : undefined; }
    if (!state.dirty) return;
    if (!getAccessToken() || state.owner !== getSpreadsheetId()) throw new Error('יש להתחבר מחדש כדי לשמור את הלו״ז.');
    const snapshot = structuredClone(state.model);
    state.saving = (async () => {
        status('שומר בדרייב…');
        hooks.renderButtons();
        const sheets = sheetsFor(validateModel(snapshot, snapshot.week));
        let createdFile = false;
        if (!state.file) {
            const existing = await findFile(snapshot.week, identity());
            if (existing) state.file = existing;
            else {
                const parent = await folder(identity());
                const created = await createSpreadsheet({ properties: { title: title(snapshot.week) }, sheets });
                state.file = { id: created.spreadsheetId };
                createdFile = true;
                persist();
                await batchUpdate(state.file.id, dimensionRequests(snapshot));
                state.file = await updateFile(state.file.id, `addParents=${parent.id}&`, { appProperties: { yomanOwner: ownerValue(identity()), yomanWeek: snapshot.week } });
            }
        }
        if (!createdFile) {
            let remote = await driveFile(state.file.id);
            if (!remote.appProperties?.yomanOwner) {
                const parent = await folder(identity());
                remote = await updateFile(remote.id, `addParents=${parent.id}&`, { appProperties: { yomanOwner: ownerValue(identity()), yomanWeek: snapshot.week } });
            }
            if (!isOwnedBy(remote, identity())) throw new Error('קובץ השבוע שייך ליומן אחר.');
            if (state.accountId && remote.appProperties.yomanOwner !== state.accountId) {
                remote = await updateFile(remote.id, '', { appProperties: { yomanOwner: state.accountId } });
            }
            const requests = [
                { unmergeCells: { range: { sheetId: 0 } } },
                ...sheets.map(sheet => ({ updateSheetProperties: { properties: sheet.properties, fields: 'gridProperties,rightToLeft,hidden' } })),
                ...sheets.map(sheet => ({ updateCells: { range: { sheetId: sheet.properties.sheetId }, rows: sheet.data[0].rowData, fields: 'userEnteredValue,userEnteredFormat' } })),
                ...sheets[0].merges.map(range => ({ mergeCells: { range, mergeType: 'MERGE_ALL' } })),
                ...dimensionRequests(snapshot)
            ];
            await batchUpdate(state.file.id, requests);
            state.file = remote;
        }
        state.dirty = JSON.stringify(state.model) !== JSON.stringify(snapshot);
        if (state.dirty) persist();
        else localStorage.removeItem(draftKey(snapshot.week));
        status(state.dirty ? 'ממתין לשמירה…' : 'נשמר בדרייב');
        track('gantt_save', { week: snapshot.week, activities: snapshot.activities?.length ?? 0, events: snapshot.events?.length ?? 0 });
    })();
    try { await state.saving; }
    finally { state.saving = null; hooks.renderButtons(); }
    if (state.dirty) return flush();
    prepareIosDownload().catch(reportError);
}

export async function loadWeek(value) {
    if (state.busy) return;
    const week = sunday(value);
    const oldWeek = state.model?.week;
    state.busy = true;
    hooks.renderButtons();
    try {
        await flush();
        status('טוען שבוע…');
        const stored = localStorage.getItem(draftKey(week));
        const draft = stored ? JSON.parse(stored) : null;
        let file = await findFile(week, identity());
        if (!file && draft?.fileId) {
            const recovered = await driveFile(draft.fileId);
            if (recovered.name !== title(week) || (recovered.appProperties?.yomanOwner && !isOwnedBy(recovered, identity()))) throw new Error('לא ניתן לשייך את קובץ הטיוטה לשבוע הזה.');
            file = recovered;
        }
        let model = file ? await readModel(file, week) : blank(week);
        let dirty = false;
        if (draft) {
            model = validateModel(draft.model, week);
            dirty = true;
        }
        state.exportVersion++;
        Object.assign(state, { file, model, dirty, exportFile: null, exportError: false });
        hooks.render();
        status(dirty ? 'טיוטה מקומית שטרם נשמרה' : file ? 'נשמר בדרייב' : 'שבוע חדש');
        track('gantt_week_open', { week, saved: Boolean(file) });
    } catch (error) {
        if (oldWeek) document.getElementById('gantt-week').value = oldWeek;
        reportError(error);
    } finally {
        state.busy = false;
        hooks.renderButtons();
        if (state.file && !state.dirty) prepareIosDownload().catch(reportError);
    }
}

export async function open() {
    const spreadsheetId = getSpreadsheetId();
    if (!getAccessToken() || !spreadsheetId || state.busy) return;
    if (state.owner !== spreadsheetId) reset();
    state.owner = spreadsheetId;
    if (state.model) { hooks.render(); return; }
    try {
        if (!state.accountId) state.accountId = await loadAccountId();
        await loadWeek(iso(new Date()));
    } catch (error) { reportError(error); }
}

export function reset() {
    clearTimeout(state.timer);
    state.exportVersion++;
    Object.assign(state, { owner: null, accountId: null, model: null, file: null, dirty: false, exportFile: null, exportPromise: null, exportError: false });
    document.getElementById('gantt-editor')?.close();
    const board = document.getElementById('gantt-board');
    if (board) board.innerHTML = '';
}

export async function copyPrevious() {
    if (state.busy) return;
    const week = state.model.week;
    state.busy = true;
    hooks.renderButtons();
    try {
        const previous = shift(week, -7);
        const file = await findFile(previous, identity());
        if (!file) throw new Error('לא נמצא לו״ז לשבוע הקודם.');
        const model = await readModel(file, previous);
        if (!await openDialog({ title: 'העתקה משבוע קודם', text: `להעתיק את התכנון של ${shortDate(previous)} לשבוע הנבחר?`, confirmLabel: 'העתק' })) return;
        state.busy = false;
        mutate(target => { target.activities = model.activities; target.events = model.events.map(event => ({ ...event, id: crypto.randomUUID() })); });
        track('gantt_copy_previous', { from: previous, to: week });
    } catch (error) { reportError(error); }
    finally { state.busy = false; hooks.renderButtons(); }
}

export async function download() {
    if (state.busy || state.saving) return;
    if (isIOS()) {
        if (!state.exportFile) {
            if (!state.exportPromise) prepareIosDownload().catch(reportError);
            return;
        }
        if (navigator.share && navigator.canShare?.({ files: [state.exportFile] })) {
            const sharing = navigator.share({ files: [state.exportFile] });
            return sharing.then(() => { status('הקובץ נשלח לשמירה'); track('gantt_download', { week: state.model?.week, via: 'share' }); }, error => {
                if (error.name !== 'AbortError') reportError(error);
            });
        }
        showToast('שיתוף קובץ אינו נתמך בדפדפן הזה. פתח את הפורטל ב-Safari.', true);
        return;
    }
    try {
        state.dirty = true;
        persist();
        await flush();
        state.busy = true;
        hooks.renderButtons();
        const file = new File([await templateXlsx(state.model)], `${title(state.model.week)}.xlsx`, { type: XLSX_MIME });
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url; link.download = file.name;
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        track('gantt_download', { week: state.model.week, via: 'file' });
    } catch (error) { if (error.name !== 'AbortError') reportError(error); }
    finally { state.busy = false; hooks.renderButtons(); }
}
