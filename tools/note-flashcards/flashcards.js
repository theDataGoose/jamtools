import { read, write } from '../../js/core/storage.js';
import { KEYS, keyById } from '../../js/core/keys.js';
import { buildPoolForKey, instrumentById, INSTRUMENT_STORAGE_KEY } from '../../js/core/fretboard.js';
import { renderStaffSVG, renderTabSVG, labelFor } from '../../js/core/notation.js';

const STORAGE_KEY_ID = 'mandolin.flashcards.keyId';
const STORAGE_TIMING = 'mandolin.flashcards.timing';

const instrumentSelect = document.getElementById('instrument-select');
const keySelect = document.getElementById('key-select');
const timingInputs = document.querySelectorAll('input[name="timing"]');
const card = document.querySelector('.flashcard');
const cardInner = document.getElementById('card-inner');
const frontContainer = document.getElementById('card-front-content');
const backContainer = document.getElementById('card-back-content');
const noteNameEl = document.getElementById('note-name');
const promptEl = document.getElementById('card-prompt');

for (const key of KEYS) {
  const option = document.createElement('option');
  option.value = key.id;
  option.textContent = key.name;
  keySelect.appendChild(option);
}

let pool = [];
let currentNote = null;
let lastNote = null;
let currentInstrument = instrumentById(instrumentSelect.value);
let phase = 'question';
let timerId = null;

function getTiming() {
  return document.querySelector('input[name="timing"]:checked').value;
}

function pickNote() {
  if (pool.length === 1) return pool[0];
  let candidate;
  do {
    candidate = pool[Math.floor(Math.random() * pool.length)];
  } while (lastNote && candidate.midi === lastNote.midi && candidate.stringIndex === lastNote.stringIndex);
  return candidate;
}

function showQuestion() {
  clearTimeout(timerId);
  phase = 'question';
  card.setAttribute('aria-label', 'Reveal answer');
  currentNote = pickNote();
  lastNote = currentNote;
  frontContainer.innerHTML = renderStaffSVG(currentNote);
  cardInner.classList.remove('flipped');
  promptEl.textContent = 'Tap the card, or press Space';

  const timing = getTiming();
  if (timing !== 'click') {
    timerId = setTimeout(flipToAnswer, Number(timing) * 1000);
  }
}

function flipToAnswer() {
  if (phase !== 'question') return;
  clearTimeout(timerId);
  phase = 'answer';
  card.setAttribute('aria-label', 'Next card');
  backContainer.innerHTML = renderTabSVG(currentNote, currentInstrument.strings.length);
  noteNameEl.textContent = labelFor(currentNote);
  cardInner.classList.add('flipped');
  promptEl.textContent = 'Tap the card for the next note';
}

function handleAdvance() {
  if (phase === 'question') {
    flipToAnswer();
  } else {
    showQuestion();
  }
}

function rebuildPool() {
  currentInstrument = instrumentById(instrumentSelect.value);
  const key = keyById(keySelect.value);
  pool = buildPoolForKey(currentInstrument, key);
  showQuestion();
}

function restoreSettings() {
  const savedInstrumentId = read(INSTRUMENT_STORAGE_KEY);
  if (savedInstrumentId && instrumentById(savedInstrumentId).id === savedInstrumentId) {
    instrumentSelect.value = savedInstrumentId;
  }
  const savedKeyId = read(STORAGE_KEY_ID);
  if (savedKeyId && keyById(savedKeyId).id === savedKeyId) {
    keySelect.value = savedKeyId;
  }
  const savedTiming = read(STORAGE_TIMING);
  if (savedTiming) {
    const match = document.querySelector(`input[name="timing"][value="${savedTiming}"]`);
    if (match) match.checked = true;
  }
}

instrumentSelect.addEventListener('change', () => {
  write(INSTRUMENT_STORAGE_KEY, instrumentSelect.value);
  rebuildPool();
});

keySelect.addEventListener('change', () => {
  write(STORAGE_KEY_ID, keySelect.value);
  rebuildPool();
});

for (const input of timingInputs) {
  input.addEventListener('change', () => {
    write(STORAGE_TIMING, getTiming());
    if (phase === 'question') {
      clearTimeout(timerId);
      const timing = getTiming();
      if (timing !== 'click') {
        timerId = setTimeout(flipToAnswer, Number(timing) * 1000);
      }
    }
  });
}

card.addEventListener('click', handleAdvance);
document.addEventListener('keydown', (e) => {
  if (e.target !== document.body || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.code === 'Space' || e.code === 'Enter') {
    e.preventDefault();
    handleAdvance();
  }
});

restoreSettings();
rebuildPool();
