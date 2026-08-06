// Set lists: named, ordered collections of tunes (tune + setting), so a
// session's repertoire can be saved once from Tune Importer and pulled back
// up later instead of re-searching thesession.org every time. Like every
// other tool's persisted settings, this lives entirely in localStorage -
// there's no backend to talk to.
const STORAGE_KEY = 'mandolin.setLists';

function loadAll() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return []; // corrupted/unavailable storage - fail open rather than crash the page
  }
}

function saveAll(lists) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lists));
  } catch {
    // localStorage full or unavailable - not critical, just skip persisting this time.
  }
}

function generateId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getSetLists() {
  return loadAll();
}

export function getSetList(id) {
  return loadAll().find((list) => list.id === id) || null;
}

export function createSetList(name) {
  const lists = loadAll();
  const list = { id: generateId(), name, tunes: [] };
  lists.push(list);
  saveAll(lists);
  return list;
}

export function renameSetList(id, name) {
  const lists = loadAll();
  const list = lists.find((l) => l.id === id);
  if (!list) return;
  list.name = name;
  saveAll(lists);
}

export function deleteSetList(id) {
  saveAll(loadAll().filter((l) => l.id !== id));
}

// tuneRef: { tuneId, settingId, tuneName, tuneType, settingKey }. Deliberately
// instrument-agnostic - which instrument you're playing is already a single
// shared preference across every tool (see fretboard.INSTRUMENT_STORAGE_KEY),
// not something worth duplicating per saved tune.
export function addTuneToSetList(listId, tuneRef) {
  const lists = loadAll();
  const list = lists.find((l) => l.id === listId);
  if (!list) return;
  list.tunes.push({ ...tuneRef, addedAt: Date.now() });
  saveAll(lists);
}

export function removeTuneFromSetList(listId, index) {
  const lists = loadAll();
  const list = lists.find((l) => l.id === listId);
  if (!list) return;
  list.tunes.splice(index, 1);
  saveAll(lists);
}

// Swaps the tune at `index` with its neighbor in the given direction (-1 up,
// +1 down) - simpler and more reliable on a touchscreen than drag-and-drop
// reordering.
export function moveTuneInSetList(listId, index, direction) {
  const lists = loadAll();
  const list = lists.find((l) => l.id === listId);
  if (!list) return;
  const target = index + direction;
  if (target < 0 || target >= list.tunes.length) return;
  [list.tunes[index], list.tunes[target]] = [list.tunes[target], list.tunes[index]];
  saveAll(lists);
}
