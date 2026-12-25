import { read, write } from '../../js/core/storage.js';
import { KEYS, keyById } from '../../js/core/keys.js';
import { buildPoolForKey, pickTabPositions, instrumentById, INSTRUMENT_STORAGE_KEY } from '../../js/core/fretboard.js';
import { renderStaffSVG, renderTabSVG, labelFor, renderTuneTabSVG } from '../../js/core/notation.js';
import { parseTuneAbc } from '../../js/core/abc.js';
import * as audio from '../../js/core/audio.js';

import { getTuneCached, sessionJSON, attribution } from '../../js/core/session.js';
let request;
const retry = document.getElementById('retry');
retry.onclick = nextCard;
const MODE_KEY = 'mandolin.earTraining.mode';
const SINGLE_KEY_STORAGE = 'mandolin.earTraining.keyId';

const modeTabs = document.querySelectorAll('.mode-tab');
const singleSettings = document.getElementById('single-settings');
const snippetSettings = document.getElementById('snippet-settings');
const instrumentSelect = document.getElementById('instrument-select');
const keySelect = document.getElementById('key-select');
const statusEl = document.getElementById('status');
const card = document.querySelector('.flashcard');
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

// Jumps to a random page of thesession.org's full "all settings" listing
// (perpage=1, so the page number *is* the random draw) to land on an
// arbitrary setting from anywhere across their ~55,000 tunes, then fetches
// that tune's full detail for the actual ABC.
async function fetchRandomTuneSetting(signal) {
  const meta = await sessionJSON('/tunes/new?format=json&perpage=1&page=1', signal);
  const randomPage = 1 + Math.floor(Math.random() * meta.pages);
  const page = await sessionJSON(`/tunes/new?format=json&perpage=1&page=${randomPage}`, signal);
  const settingRef = page.settings[0];
  const tune = await getTuneCached(settingRef.tune.id, signal);
  const setting = tune.settings.find((s) => s.id === settingRef.id) || tune.settings[0];
  return { tune, setting };
}

function buildSnippetFromSetting(tune, setting, instrument) {
  const parsed = parseTuneAbc(setting.abc, { key: setting.key, type: tune.type });
  const { events, beatLength, suggestedBpm } = parsed;

  const phrase = events.filter(e => e.type !== 'bar');
  const indices = phrase.flatMap((e,i) => e.type === 'note' ? [i] : []);
  if (indices.length < 4) return null;
  const length = Math.min(indices.length, 4 + Math.floor(Math.random() * 4));
  const start = Math.floor(Math.random() * (indices.length - length + 1));
  const { positions } = pickTabPositions(instrument, indices.map(i => phrase[i].midi));
  let i = start;
  const slice = phrase.slice(indices[start], indices[start + length - 1] + 1).map(ev => {
    if (ev.type === 'rest') return { ...ev, kind: 'rest' };
    const pos = positions[i++];
    return pos ? { ...ev, ...pos, kind: 'note' } : { kind: 'rest', duration: ev.duration };
  });
  const rendered = renderTuneTabSVG(slice, beatLength, true, instrument.strings.length);
  return { rendered, suggestedBpm };
}

function setMode(newMode) {
  mode = newMode;
  write(MODE_KEY, mode);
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
  card.setAttribute('aria-label', 'Reveal answer');
  cardInner.classList.remove('flipped');
  cardPrompt.textContent = 'Tap Play to listen, then tap the card to reveal';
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
    cardBackContent.innerHTML = `<span class="note-reveal-notation">${renderStaffSVG(note)}${renderTabSVG(note, instrument.strings.length)}</span><span class="note-name">${labelFor(note)}${note.octave}</span>`;
  } else if (current.kind === 'snippet') {
    cardBackContent.innerHTML = `<span class="card-back-snippet">${current.rendered.svg}</span>`;
    const { tune, setting } = current;
    attribution(attributionEl, tune, setting);
    const link = document.createElement('a');
    link.href = '../tune-importer/index.html?' + new URLSearchParams({ tuneId: tune.id, settingId: setting.id });
    link.textContent = 'Practice this tune →';
    attributionEl.append(' · ', link);
  }
}

function showBack() {
  if (!current) return; // still fetching (snippet mode) - nothing to reveal yet
  phase = 'answer';
  card.setAttribute('aria-label', 'Next card');
  renderBack();
  cardInner.classList.add('flipped');
  cardPrompt.textContent = 'Tap the card for a new one';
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
  request?.abort();
  request = new AbortController();
  const { signal } = request;
  retry.hidden = true;
  card.disabled = playAudioBtn.disabled = false;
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
  card.disabled = playAudioBtn.disabled = true;
  setStatus('Fetching a random tune…');

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { tune, setting } = await fetchRandomTuneSetting(signal);
      if (signal.aborted) return;
      const snippet = buildSnippetFromSetting(tune, setting, instrument);
      if (!snippet) continue; // too short, try another
      current = { kind: 'snippet', ...snippet, tune, setting };
      card.disabled = playAudioBtn.disabled = false;
      setStatus('');
      return;
    } catch {
      if (signal.aborted) return;
    }
  }
  setStatus('Could not load a playable phrase. Try another tune.', true);
  retry.hidden = false;
  cardPrompt.textContent = '';
}

card.addEventListener('click', () => {
  if (phase === 'question') showBack();
  else nextCard();
});

document.addEventListener('keydown', (e) => {
  if (e.target !== document.body || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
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
  write(INSTRUMENT_STORAGE_KEY, instrumentSelect.value);
  nextCard();
});

keySelect.addEventListener('change', () => {
  write(SINGLE_KEY_STORAGE, keySelect.value);
  nextCard();
});

const savedInstrumentId = read(INSTRUMENT_STORAGE_KEY);
if (savedInstrumentId && instrumentById(savedInstrumentId).id === savedInstrumentId) instrumentSelect.value = savedInstrumentId;

const savedKeyId = read(SINGLE_KEY_STORAGE);
if (savedKeyId && keyById(savedKeyId).id === savedKeyId) keySelect.value = savedKeyId;

const savedMode = read(MODE_KEY);
setMode(savedMode === 'snippet' ? 'snippet' : 'single');
