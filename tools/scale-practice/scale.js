import { TONICS, tonicById, SCALE_TYPES, scaleTypeById, scaleMidiSequence, scaleNoteSequence } from '../../js/core/keys.js';
import { pickTabPositions, instrumentById, INSTRUMENT_STORAGE_KEY } from '../../js/core/fretboard.js';
import { renderWrappedTabSVG, renderWrappedStaffSVG } from '../../js/core/notation.js';
import { createPlaybackController } from '../../js/core/playback.js';
import { computeMaxRowWidth, computeDisplayScale, onResize } from '../../js/core/responsive.js';

const instrumentSelect = document.getElementById('instrument-select');
const tonicSelect = document.getElementById('tonic-select');
const typeSelect = document.getElementById('type-select');
const octavesSelect = document.getElementById('octaves-select');
const displaySelect = document.getElementById('display-select');
const tabOutput = document.getElementById('tab-output');
const playBtn = document.getElementById('play-btn');
const restartBtn = document.getElementById('restart-btn');
const bpmInput = document.getElementById('bpm-input');
const soundToggle = document.getElementById('sound-toggle');

const NOTE_DURATION = 0.25; // one quarter note per scale step
const BEAT_LENGTH = 0.25; // 1 beat = 1 quarter note, so BPM means what it says
const STORAGE_PREFIX = 'mandolin.scalePractice.';

// No scrub input: the whole exercise is meant to be visible at once (see
// loadScale below), so there's nothing to scrub through.
const playback = createPlaybackController({ playBtn, restartBtn, bpmInput, soundToggle, scrubInput: null });

for (const tonic of TONICS) {
  const option = document.createElement('option');
  option.value = tonic.id;
  option.textContent = tonic.name;
  tonicSelect.appendChild(option);
}

for (const type of SCALE_TYPES) {
  const option = document.createElement('option');
  option.value = type.id;
  option.textContent = type.name;
  typeSelect.appendChild(option);
}

function loadScale() {
  const instrument = instrumentById(instrumentSelect.value);
  const tonic = tonicById(tonicSelect.value);
  const scaleType = scaleTypeById(typeSelect.value);
  const numOctaves = Number(octavesSelect.value) || 1;

  const maxRowWidth = computeMaxRowWidth(tabOutput);
  const displayScale = computeDisplayScale(tabOutput);
  let rendered;
  if (displaySelect.value === 'staff') {
    const notes = scaleNoteSequence(tonic, scaleType, { numOctaves });
    rendered = renderWrappedStaffSVG(notes, BEAT_LENGTH, maxRowWidth);
  } else {
    const midis = scaleMidiSequence(tonic, scaleType, { numOctaves });
    const { positions } = pickTabPositions(instrument, midis);
    const tabEvents = midis.map((midi, i) => {
      const pos = positions[i];
      if (!pos) return { kind: 'rest', duration: NOTE_DURATION };
      return {
        kind: 'note',
        stringIndex: pos.stringIndex,
        fret: pos.fret,
        duration: NOTE_DURATION,
        notatedDuration: NOTE_DURATION,
        octaveShift: pos.octaveShift,
        midi: pos.midi,
      };
    });
    // false: no rhythm row
    rendered = renderWrappedTabSVG(tabEvents, BEAT_LENGTH, maxRowWidth, false, instrument.strings.length);
  }

  tabOutput.innerHTML = `<div class="tab-output-wrap" style="zoom: ${displayScale}"><div class="tab-scroll">${rendered.svg}</div></div>`;
  const scrollDiv = tabOutput.querySelector('.tab-scroll');
  playback.load(rendered.timeline, rendered.totalBeats, Number(bpmInput.value) || 80, scrollDiv);
}

function saveSettings() {
  localStorage.setItem(INSTRUMENT_STORAGE_KEY, instrumentSelect.value);
  localStorage.setItem(STORAGE_PREFIX + 'tonicId', tonicSelect.value);
  localStorage.setItem(STORAGE_PREFIX + 'typeId', typeSelect.value);
  localStorage.setItem(STORAGE_PREFIX + 'octaves', octavesSelect.value);
  localStorage.setItem(STORAGE_PREFIX + 'display', displaySelect.value);
}

for (const el of [instrumentSelect, tonicSelect, typeSelect, octavesSelect, displaySelect]) {
  el.addEventListener('change', () => {
    saveSettings();
    loadScale();
  });
}

const savedInstrumentId = localStorage.getItem(INSTRUMENT_STORAGE_KEY);
if (savedInstrumentId && instrumentById(savedInstrumentId).id === savedInstrumentId) instrumentSelect.value = savedInstrumentId;

const savedTonicId = localStorage.getItem(STORAGE_PREFIX + 'tonicId');
if (savedTonicId && tonicById(savedTonicId).id === savedTonicId) tonicSelect.value = savedTonicId;

const savedTypeId = localStorage.getItem(STORAGE_PREFIX + 'typeId');
if (savedTypeId && scaleTypeById(savedTypeId).id === savedTypeId) typeSelect.value = savedTypeId;

const savedOctaves = localStorage.getItem(STORAGE_PREFIX + 'octaves');
if (savedOctaves === '1' || savedOctaves === '2' || savedOctaves === '3') octavesSelect.value = savedOctaves;

const savedDisplay = localStorage.getItem(STORAGE_PREFIX + 'display');
if (savedDisplay === 'tab' || savedDisplay === 'staff') displaySelect.value = savedDisplay;

// Re-flows to the new width on rotation/resize, rather than leaving the
// exercise stuck at whatever width it first rendered at.
onResize(loadScale);

loadScale();
