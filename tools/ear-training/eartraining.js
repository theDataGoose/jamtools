import { KEYS, keyById } from '../../js/core/keys.js';
import { buildPoolForKey, pickTabPositions, instrumentById, INSTRUMENT_STORAGE_KEY } from '../../js/core/fretboard.js';
import { renderStaffSVG, renderTabSVG, labelFor, renderTuneTabSVG } from '../../js/core/notation.js';
import { parseTuneAbc } from '../../js/core/abc.js';
import * as audio from '../../js/core/audio.js';

const API_BASE = 'https://thesession.org';
const CACHE_PREFIX = 'mandolin.tuneCache.';
const MODE_KEY = 'mandolin.earTraining.mode';
const SINGLE_KEY_STORAGE = 'mandolin.earTraining.keyId';

const modeTabs = document.querySelectorAll('.mode-tab');
const singleSettings = document.getElementById('single-settings');
const snippetSettings = document.getElementById('snippet-settings');
const instrumentSelect = document.getElementById('instrument-select');
const keySelect = document.getElementById('key-select');
const statusEl = document.getElementById('status');
const cardInner = document.getElementById('card-inner');
const cardBackContent = document.getElementById('card-back-content');
const playAudioBtn = document.getElementById('play-audio-btn');
const cardPrompt = document.getElementById('card-prompt');
const attributionEl = document.getElementById('attribution');

for (const key of KEYS) {
  const option = document.createElement('option');
  option.value = key.id;
  option.textContent = key.name;
  keySelect.appendChild(option);
}

let mode = 'single';
let phase = 'question'; // 'question' | 'answer'
let current = null; // { kind: 'note', note } | { kind: 'snippet', timeline, totalBeats, bpm, tune, setting }

function setStatus(message, isError = false) {
  statusEl.hidden = !message;
  statusEl.textContent = message || '';
  statusEl.classList.toggle('status-error', isError);
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}

async function getTuneCached(id) {
  const cacheKey = CACHE_PREFIX + id;
  const cached = localStorage.getItem(cacheKey);
  if (cached) return JSON.parse(cached);
  const tune = await fetchJson(`${API_BASE}/tunes/${id}?format=json`);
  try {
    localStorage.setItem(cacheKey, JSON.stringify(tune));
  } catch {
    // localStorage full or unavailable - not fetching-critical, just skip caching.
  }
  return tune;
}

// Jumps to a random page of thesession.org's full "all settings" listing
// (perpage=1, so the page number *is* the random draw) to land on an
// arbitrary setting from anywhere across their ~55,000 tunes, then fetches
// that tune's full detail for the actual ABC.
async function fetchRandomTuneSetting() {
  const meta = await fetchJson(`${API_BASE}/tunes/new?format=json&perpage=1&page=1`);
  const randomPage = 1 + Math.floor(Math.random() * meta.pages);
  const page = await fetchJson(`${API_BASE}/tunes/new?format=json&perpage=1&page=${randomPage}`);
  const settingRef = page.settings[0];
  const tune = await getTuneCached(settingRef.tune.id);
  const setting = tune.settings.find((s) => s.id === settingRef.id) || tune.settings[0];
  return { tune, setting };
}

function buildSnippetFromSetting(tune, setting, instrument) {
  const parsed = parseTuneAbc(setting.abc, { key: setting.key, type: tune.type });
  const { events, beatLength, suggestedBpm } = parsed;

  const noteEvents = events.filter((e) => e.type === 'note');
  const { positions } = pickTabPositions(instrument, noteEvents.map((e) => e.midi));

  const tabEvents = noteEvents
    .map((ev, i) => {
      const pos = positions[i];
      if (!pos) return null;
      return {
        kind: 'note',
        stringIndex: pos.stringIndex,
        fret: pos.fret,
        duration: ev.duration,
        notatedDuration: ev.notatedDuration,
        octaveShift: pos.octaveShift,
        midi: pos.midi,
        startBeam: ev.startBeam,
        endBeam: ev.endBeam,
      };
    })
    .filter(Boolean);

  if (tabEvents.length < 4) return null; // too short/sparse a tune to slice - caller retries

  const snippetLength = Math.min(tabEvents.length, 4 + Math.floor(Math.random() * 4));
  const maxStart = tabEvents.length - snippetLength;
  const start = Math.floor(Math.random() * (maxStart + 1));
  const slice = tabEvents.slice(start, start + snippetLength);

  const rendered = renderTuneTabSVG(slice, beatLength, true, instrument.strings.length);
  return { rendered, suggestedBpm };
}

function setMode(newMode) {
  mode = newMode;
  localStorage.setItem(MODE_KEY, mode);
  for (const tab of modeTabs) tab.classList.toggle('active', tab.dataset.mode === mode);
  singleSettings.hidden = mode !== 'single';
  snippetSettings.hidden = mode !== 'snippet';
  attributionEl.hidden = true;
  nextCard();
}

for (const tab of modeTabs) {
  tab.addEventListener('click', () => setMode(tab.dataset.mode));
}

function showFront() {
  phase = 'question';
  cardInner.classList.remove('flipped');
  cardPrompt.textContent = 'Click Play to listen, then click the card to reveal';
}

// Renders whatever `current` holds into the back face. Deliberately called
// only right when the card is about to flip to it (from showBack, below) -
// not the moment a new note/snippet is picked - because the flip-back
// transition takes half a second, and if the *next* card's answer were
// already sitting in the back face's DOM while that animation played, it'd
// be readable mid-rotation before you'd even heard the new prompt.
function renderBack() {
  if (!current) return;
  if (current.kind === 'note') {
    const { note, instrument } = current;
    cardBackContent.innerHTML = `<div class="note-reveal-notation">${renderStaffSVG(note)}${renderTabSVG(note, instrument.strings.length)}</div><div class="note-name">${labelFor(note)}${note.octave}</div>`;
  } else if (current.kind === 'snippet') {
    cardBackContent.innerHTML = `<div class="card-back-snippet">${current.rendered.svg}</div>`;
    attributionEl.innerHTML = current.attributionHTML;
    attributionEl.hidden = false;
  }
}

function showBack() {
  if (!current) return; // still fetching (snippet mode) - nothing to reveal yet
  phase = 'answer';
  renderBack();
  cardInner.classList.add('flipped');
  cardPrompt.textContent = 'Click the card for a new one';
}

function playCurrent() {
  if (!current) return;
  if (current.kind === 'note') {
    audio.playNote(current.note.midi);
  } else if (current.kind === 'snippet') {
    audio.scheduleFrom(current.rendered.timeline, 0, current.suggestedBpm);
  }
}

async function nextCard() {
  showFront();
  attributionEl.hidden = true;
  cardBackContent.innerHTML = ''; // clear immediately - see renderBack's note on why this is deferred
  audio.stopAll();
  current = null;

  const instrument = instrumentById(instrumentSelect.value);

  if (mode === 'single') {
    const key = keyById(keySelect.value);
    const pool = buildPoolForKey(instrument, key);
    const note = pool[Math.floor(Math.random() * pool.length)];
    current = { kind: 'note', note, instrument };
    setStatus('');
    return;
  }

  // Snippet mode: fetch a random tune, retrying if it's too short to slice
  // or the network hiccups, rather than leaving the user stuck on a dead card.
  setStatus('Fetching a random tune…');

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { tune, setting } = await fetchRandomTuneSetting();
      const snippet = buildSnippetFromSetting(tune, setting, instrument);
      if (!snippet) continue; // too short, try another
      const importerUrl = `../tune-importer/index.html?tuneId=${tune.id}&settingId=${setting.id}`;
      const attributionHTML = `From <a href="${tune.url}" target="_blank" rel="noopener">${tune.name}</a> on <a href="https://thesession.org" target="_blank" rel="noopener">The Session</a> (setting by ${setting.member?.name || 'a contributor'}), used under the <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">Open Database License</a>. <a href="${importerUrl}" target="_blank" rel="noopener">Open this tune in Tune Importer &rarr;</a>`;
      current = { kind: 'snippet', ...snippet, tune, setting, attributionHTML };
      setStatus('');
      return;
    } catch (err) {
      if (attempt === 4) setStatus(`Couldn't fetch a tune: ${err.message}`, true);
    }
  }
}

cardInner.addEventListener('click', () => {
  if (phase === 'question') showBack();
  else nextCard();
});

document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'Enter') {
    e.preventDefault();
    if (phase === 'question') showBack();
    else nextCard();
  }
});

playAudioBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  playCurrent();
});

instrumentSelect.addEventListener('change', () => {
  localStorage.setItem(INSTRUMENT_STORAGE_KEY, instrumentSelect.value);
  nextCard();
});

keySelect.addEventListener('change', () => {
  localStorage.setItem(SINGLE_KEY_STORAGE, keySelect.value);
  nextCard();
});

const savedInstrumentId = localStorage.getItem(INSTRUMENT_STORAGE_KEY);
if (savedInstrumentId && instrumentById(savedInstrumentId).id === savedInstrumentId) instrumentSelect.value = savedInstrumentId;

const savedKeyId = localStorage.getItem(SINGLE_KEY_STORAGE);
if (savedKeyId && keyById(savedKeyId).id === savedKeyId) keySelect.value = savedKeyId;

const savedMode = localStorage.getItem(MODE_KEY);
setMode(savedMode === 'snippet' ? 'snippet' : 'single');
