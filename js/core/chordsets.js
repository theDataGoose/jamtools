// Chord sets: named collections of specific chord voicings (e.g. "Key of G
// session chords", "Swing tune changes") saved from the Chord Book for
// quick reference. Same localStorage-only approach as set lists.
//
// Unlike a saved tune, a saved chord *is* instrument-specific - a fret
// array only means something on the instrument it was found for - so each
// entry records its instrument id.
const STORAGE_KEY = 'mandolin.chordSets';

function loadAll() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAll(sets) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sets));
  } catch {
    // Storage full/unavailable - skip persisting rather than crash.
  }
}

function generateId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getChordSets() {
  return loadAll();
}

export function createChordSet(name) {
  const sets = loadAll();
  const set = { id: generateId(), name, chords: [] };
  sets.push(set);
  saveAll(sets);
  return set;
}

export function renameChordSet(id, name) {
  const sets = loadAll();
  const set = sets.find((s) => s.id === id);
  if (!set) return;
  set.name = name;
  saveAll(sets);
}

export function deleteChordSet(id) {
  saveAll(loadAll().filter((s) => s.id !== id));
}

// chordRef: { instrumentId, rootId, qualityId, bass ({letter, accidental}|null), name, frets }
// Returns false if that exact voicing is already in the set.
export function addChordToSet(setId, chordRef) {
  const sets = loadAll();
  const set = sets.find((s) => s.id === setId);
  if (!set) return false;
  const key = chordKey(chordRef);
  if (set.chords.some((c) => chordKey(c) === key)) return false;
  set.chords.push({ ...chordRef, addedAt: Date.now() });
  saveAll(sets);
  return true;
}

export function removeChordFromSet(setId, index) {
  const sets = loadAll();
  const set = sets.find((s) => s.id === setId);
  if (!set) return;
  set.chords.splice(index, 1);
  saveAll(sets);
}

export function moveChordInSet(setId, index, direction) {
  const sets = loadAll();
  const set = sets.find((s) => s.id === setId);
  if (!set) return;
  const target = index + direction;
  if (target < 0 || target >= set.chords.length) return;
  [set.chords[index], set.chords[target]] = [set.chords[target], set.chords[index]];
  saveAll(sets);
}

function chordKey(c) {
  return `${c.instrumentId}|${c.name}|${c.frets.map((f) => (f == null ? 'x' : f)).join(',')}`;
}
