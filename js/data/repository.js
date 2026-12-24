// Single entry point for reading and writing journal data. Views talk only to this module, so the
// storage backend (today Google Sheets) can be replaced without touching the UI.
export { openJournal, loadJournal } from './load.js';
export { createEntry, updateEntry, setEntriesReported, deleteEntry } from './entries.js';
export { saveAbsence, deleteAbsence } from './absences.js';
export { addGarden, renameGarden, deleteGarden, validateGardenName } from './gardens.js';
export { store, onStoreChange, gardenById, gardenName, entriesOfGarden, resetStore } from './store.js';
