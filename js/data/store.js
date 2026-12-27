// In-memory copy of the journal. Gardens are identified by their sheet id, which survives renames.
export const store = {
    gardens: [],      // { id, name, inAttendance }
    entries: [],      // { id, gardenId, date, text, timestamp, reported, activity, rowNumber, legacy }
    attendance: [],   // { date, entryTime, exitTime, garden, extras, reported, sourceKey, rowNumber, legacy }
    absences: [],     // { id, from, to, type, note, rowNumber }
    hours: []         // { key, entryTime, exitTime, rowNumber }
};

const listeners = new Set();

export const onStoreChange = listener => listeners.add(listener);
export const notifyStoreChange = () => listeners.forEach(listener => listener());

export const gardenById = id => store.gardens.find(garden => garden.id === id) || null;
export const gardenName = id => gardenById(id)?.name || '';
export const entriesOfGarden = id => store.entries.filter(entry => entry.gardenId === id);
export const attendanceOf = entry => store.attendance.find(item => item.sourceKey && item.sourceKey === entry.id) || null;

export function resetStore() {
    Object.assign(store, { gardens: [], entries: [], attendance: [], absences: [], hours: [] });
}

// After rows are deleted from a sheet, every remembered row below them moves up.
export function shiftRowsAfterDelete(items, deletedRows) {
    if (!deletedRows.length) return;
    items.forEach(item => {
        const removedAbove = deletedRows.filter(row => row < item.rowNumber).length;
        if (removedAbove) item.rowNumber -= removedAbove;
    });
}
