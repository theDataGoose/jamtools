import { readJSON, write } from './storage.js';
import { getSetLists } from './setlists.js';

const BASE = 'https://thesession.org';
const PREFIX = 'mandolin.tuneCache.';

export function keyName(value) {
  return String(value || '').replace(/^([A-G][#b]?)(.*)$/i, (_, tonic, mode) => {
    mode = mode.trim().replace(/^(dorian|mixolydian|aeolian|ionian|lydian|phrygian|locrian)$/i,
      name => name[0].toUpperCase() + name.slice(1));
    return mode ? tonic + ' ' + mode : tonic;
  });
}

export async function sessionJSON(path, signal) {
  const response = await fetch(BASE + path, { signal });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json();
}

// Derive links from validated numeric IDs, keeping external strings out
// of both markup and link targets.
export function tuneURL(id) {
  if (!Number.isSafeInteger(Number(id)) || Number(id) < 1) throw new Error('Invalid tune ID.');
  return BASE + '/tunes/' + Number(id);
}

export function attribution(el, tune, setting) {
  const link = document.createElement('a');
  link.textContent = tune.name;
  link.href = tuneURL(tune.id);
  link.target = '_blank';
  link.rel = 'noopener';
  const license = link.cloneNode();
  license.href = 'https://opendatacommons.org/licenses/odbl/1-0/';
  license.textContent = 'Open Database License';
  el.replaceChildren(link, ' on The Session · Setting by ', setting.member?.name || 'a contributor', ' · ', license);
  el.hidden = false;
}

// Limit opportunistic cache entries. Never evict tunes from saved lists.
function trimCache() {
  try {
    const saved = new Set(getSetLists().flatMap(l => l.tunes.map(t => PREFIX + t.tuneId)));
    const loose = Object.keys(localStorage).filter(k => k.startsWith(PREFIX) && !saved.has(k));
    for (const key of loose.slice(0, Math.max(0, loose.length - 19))) localStorage.removeItem(key);
  } catch { /* Caching is optional. */ }
}

export async function getTuneCached(id, signal) {
  tuneURL(id);
  const key = PREFIX + id;
  const cached = readJSON(key, null);
  if (cached?.settings?.length) return cached;
  const tune = await sessionJSON('/tunes/' + id + '?format=json', signal);
  if (!tune.settings?.length) throw new Error('No playable settings found.');
  trimCache();
  write(key, JSON.stringify(tune));
  return tune;
}
