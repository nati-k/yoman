// Single entry point for reading and writing journal data. Views talk only to this module, so the
// storage backend (today Google Sheets) can be replaced without touching the UI.
// Every write is also recorded in the management usage log once it succeeds.
import { tracked } from '../firebase/index.js';
import * as absences from './absences.js';
import * as entries from './entries.js';
import * as gardens from './gardens.js';
import * as hours from './hours.js';
import { gardenName } from './store.js';

export { openJournal, loadJournal } from './load.js';
export { validateGardenName } from './gardens.js';
export { hoursFor } from './hours.js';
export { store, onStoreChange, gardenById, gardenName, entriesOfGarden, resetStore } from './store.js';

const entryDetails = ({ gardenId, date, text, activity }) => ({ garden: gardenName(gardenId), date, activity: activity || '', text });

export const createEntry = tracked('entry_create', entries.createEntry, entryDetails);
export const updateEntry = tracked('entry_update', entries.updateEntry, (entry, next) => ({
    ...entryDetails(next), id: entry.id, ...(next.gardenId !== entry.gardenId ? { fromGarden: gardenName(entry.gardenId) } : {})
}));
export const setEntriesReported = tracked('entries_reported', entries.setEntriesReported, (items, reported) => ({ reported, count: items.length, ids: items.map(item => item.id) }));
export const deleteEntry = tracked('entry_delete', entries.deleteEntry, entry => ({ ...entryDetails(entry), id: entry.id }));

export const saveAbsence = tracked(existing => (existing ? 'absence_update' : 'absence_create'), absences.saveAbsence,
    (existing, { from, to, type, note }) => ({ id: existing?.id, from, to, type, note }));
export const deleteAbsence = tracked('absence_delete', absences.deleteAbsence, ({ id, from, to, type, note }) => ({ id, from, to, type, note }));

export const saveHours = tracked('hours_save', hours.saveHours, (key, { entryTime, exitTime }) => ({ key, entryTime, exitTime }));
export const clearHours = tracked('hours_clear', hours.clearHours, key => ({ key }));

export const addGarden = tracked('garden_add', gardens.addGarden, name => ({ name }));
export const renameGarden = tracked('garden_rename', gardens.renameGarden, (garden, name) => ({ from: garden.name, to: name }));
export const setGardenInAttendance = tracked('garden_attendance', gardens.setGardenInAttendance, (garden, inAttendance) => ({ name: garden.name, inAttendance }));
export const deleteGarden = tracked('garden_delete', gardens.deleteGarden, garden => ({ name: garden.name }));
