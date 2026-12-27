import { addGarden, deleteGarden, entriesOfGarden, renameGarden, setGardenInAttendance, store, validateGardenName } from '../data/repository.js';
import { registerActions } from '../ui/actions.js';
import { runWrite } from '../ui/busy.js';
import { openDialog } from '../ui/dialog.js';
import { $, emptyState, escapeHtml } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showToast } from '../ui/toast.js';

const countLabel = count => (count === 0 ? 'אין דיווחים' : count === 1 ? 'דיווח אחד' : `${count} דיווחים`);
const findGarden = id => store.gardens.find(garden => String(garden.id) === id);

export function initGardensSheet() {
    const sheet = $('gardens-sheet');
    sheet.addEventListener('click', event => { if (event.target === sheet) sheet.close(); });
    $('gardens-manage-list').addEventListener('change', event => {
        if (event.target.matches('[data-garden-attendance]')) toggleAttendance(event.target);
    });
    registerActions({
        'manage-gardens': () => { $('profile-sheet').close(); sheet.showModal(); renderGardensSheet(); },
        'close-gardens': () => sheet.close(),
        'add-garden': addGardenFlow,
        'garden-rename': button => renameGardenFlow(findGarden(button.dataset.id)),
        'garden-delete': button => deleteGardenFlow(findGarden(button.dataset.id))
    });
}

export function renderGardensSheet() {
    const list = $('gardens-manage-list');
    if (!$('gardens-sheet').open) return;
    if (!store.gardens.length) {
        list.innerHTML = emptyState(icon('house'), 'אין גנים עדיין', 'הוסף גן ראשון כדי להתחיל לתעד.');
        return;
    }
    list.innerHTML = store.gardens.map(garden => `
        <div class="manage-row">
            <div>
                <div class="garden-row-name">${escapeHtml(garden.name)}</div>
                <div class="garden-row-count">${countLabel(entriesOfGarden(garden.id).length)}</div>
                <label class="garden-row-toggle">
                    <input type="checkbox" data-garden-attendance data-id="${garden.id}"${garden.inAttendance !== false ? ' checked' : ''}>
                    <span>נכלל בדוח הנוכחות</span>
                </label>
            </div>
            <div class="card-menu">
                <button class="icon-btn" type="button" data-menu-toggle aria-haspopup="true" aria-expanded="false" aria-label="פעולות עבור ${escapeHtml(garden.name)}">${icon('ellipsis-vertical')}</button>
                <div class="menu-pop">
                    <button type="button" data-action="garden-rename" data-id="${garden.id}">שינוי שם</button>
                    <button type="button" class="is-danger" data-action="garden-delete" data-id="${garden.id}">מחיקה</button>
                </div>
            </div>
        </div>`).join('');
}

async function toggleAttendance(input) {
    const garden = findGarden(input.dataset.id);
    if (!garden) return;
    const include = input.checked;
    await runWrite(() => setGardenInAttendance(garden, include), {
        busyLabel: 'מעדכן...',
        success: include ? `${garden.name} ייכלל בדוח הנוכחות` : `${garden.name} לא ייכלל בדוח הנוכחות`,
        failure: 'העדכון נכשל'
    });
    input.checked = garden.inAttendance !== false;
}

async function addGardenFlow() {
    const name = await openDialog({ title: 'הוספת גן', text: 'השם ישמש גם ככותרת הגיליון ב-Google Sheets.', confirmLabel: 'הוסף', inputValue: '' });
    if (!name) return;
    const error = validateGardenName(name);
    if (error) { showToast(error, true); return; }
    await runWrite(() => addGarden(name), { busyLabel: 'מוסיף גן...', success: `${name} נוסף`, failure: 'הוספת הגן נכשלה' });
}

async function renameGardenFlow(garden) {
    if (!garden) return;
    const newName = await openDialog({ title: 'שינוי שם הגן', confirmLabel: 'שמור', inputValue: garden.name });
    if (!newName || newName === garden.name) return;
    const error = validateGardenName(newName, garden);
    if (error) { showToast(error, true); return; }
    await runWrite(() => renameGarden(garden, newName), { busyLabel: 'מעדכן...', success: 'שם הגן עודכן', failure: 'שינוי שם הגן נכשל' });
}

async function deleteGardenFlow(garden) {
    if (!garden) return;
    if (store.gardens.length <= 1) { showToast('חייב להישאר לפחות גן אחד', true); return; }
    const approved = await openDialog({
        title: `מחיקת ${garden.name}`,
        text: 'כל הדיווחים של הגן יימחקו מהגיליון ומדוח הנוכחות. לא ניתן לשחזר.',
        confirmLabel: 'מחק',
        danger: true
    });
    if (!approved) return;
    const name = garden.name;
    await runWrite(() => deleteGarden(garden), { busyLabel: 'מוחק...', success: `${name} נמחק`, failure: 'מחיקת הגן נכשלה' });
}
