// Set lists: named, ordered collections of tunes (tune + setting), so a
// session's repertoire can be saved once from Tune Importer and pulled back
// up later instead of re-searching thesession.org every time. Like every
// other tool's persisted settings, this lives entirely in localStorage -
// there's no backend to talk to.
import { loadCollection, saveCollection, generateId } from './storage.js';

const STORAGE_KEY = 'mandolin.setLists';

function loadAll() {
  const lists = loadCollection(STORAGE_KEY);
  // Stable even when the migration can't be persisted right away.
  let migrated = false;
  for (const list of lists) {
    list.tunes.forEach((t, i) => {
      if (!t.entryId) {
        t.entryId = 'legacy-' + i;
        migrated = true;
      }
    });
  }
  if (migrated) {
    try { saveAll(lists); } catch { /* IDs remain usable in read-only mode. */ }
  }
  return lists;
}

function saveAll(items) {
  saveCollection(STORAGE_KEY, items);
}

export function getSetLists() {
  return loadAll();
}

export function getSetList(id) {
  return loadAll().find((list) => list.id === id) || null;
}

export function createSetList(name, firstTune = null) {
  const lists = loadAll();
  const list = { id: generateId(), name, tunes: [] };
  if (firstTune) list.tunes.push({ ...firstTune, entryId: generateId(), addedAt: Date.now() });
  lists.push(list);
  saveAll(lists);
  return list;
}

export function renameSetList(id, name) {
  const lists = loadAll();
  const list = lists.find((l) => l.id === id);
  if (!list) throw new Error('This set list no longer exists.');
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
  if (!list) throw new Error('This set list no longer exists.');
  list.tunes.push({ ...tuneRef, entryId: generateId(), addedAt: Date.now() });
  saveAll(lists);
}

export function removeTuneFromSetList(listId, index) {
  const lists = loadAll();
  const list = lists.find((l) => l.id === listId);
  if (!list) throw new Error('This set list no longer exists.');
  list.tunes.splice(index, 1);
  saveAll(lists);
}

// Swaps the tune at `index` with its neighbor in the given direction (-1 up,
// +1 down) - simpler and more reliable on a touchscreen than drag-and-drop
// reordering.
export function moveTuneInSetList(listId, index, direction) {
  const lists = loadAll();
  const list = lists.find((l) => l.id === listId);
  if (!list) throw new Error('This set list no longer exists.');
  const target = index + direction;
  if (target < 0 || target >= list.tunes.length) return;
  [list.tunes[index], list.tunes[target]] = [list.tunes[target], list.tunes[index]];
  saveAll(lists);
}
