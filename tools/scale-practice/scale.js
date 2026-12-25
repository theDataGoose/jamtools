import { read, write } from '../../js/core/storage.js';
import { TONICS, tonicById, SCALE_TYPES, scaleTypeById } from '../../js/core/keys.js';
import { scaleExercise, instrumentById, INSTRUMENT_STORAGE_KEY } from '../../js/core/fretboard.js';
import { renderWrappedTabSVG, renderWrappedStaffSVG } from '../../js/core/notation.js';
import { createPlaybackController } from '../../js/core/playback.js';
import { positionMarker, onResize } from '../../js/core/responsive.js';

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

let marker, lastRow, lastWidth;
const playback = createPlaybackController({
  playBtn, restartBtn, bpmInput, soundToggle,
  countToggle: document.getElementById('count-toggle'),
  loopToggle: document.getElementById('loop-toggle'),
  onTempo: value => write(STORAGE_PREFIX + 'tempo', value),
  onPosition(segment, beat, playing) {
    positionMarker(marker, segment);
    playBtn.textContent = beat < 0 ? 'Count ' + Math.ceil(-beat) : playing ? 'Ⅱ Pause' : '▶ Play';
    if (playing && segment.rowTop !== lastRow) {
      lastRow = segment.rowTop;
      const rect = marker.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > document.getElementById('playback-panel').getBoundingClientRect().top) {
        marker.scrollIntoView({ block: 'center' });
      }
    }
  },
});
document.getElementById('slower').onclick = () => playback.setTempo(playback.tempo - 5);
document.getElementById('faster').onclick = () => playback.setTempo(playback.tempo + 5);
bpmInput.value = read(STORAGE_PREFIX + 'tempo') || '80';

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

function loadScale(preserve = false) {
  const instrument = instrumentById(instrumentSelect.value);
  const tonic = tonicById(tonicSelect.value);
  const scaleType = scaleTypeById(typeSelect.value);
  const requested = Number(octavesSelect.value);
  const { notes, positions, maxOctaves, numOctaves } = scaleExercise(instrument, tonic, scaleType, requested);
  for (const opt of octavesSelect.options) opt.disabled = Number(opt.value) > maxOctaves;
  octavesSelect.value = numOctaves;
  const info = document.getElementById('range-info');
  info.hidden = maxOctaves >= 3;
  info.textContent = tonic.name + ' fits ' + maxOctaves + ' octaves within ' + instrument.fullMaxFret + ' frets.';
  lastWidth = tabOutput.clientWidth;
  const rendered = displaySelect.value === 'staff'
    ? renderWrappedStaffSVG(notes, BEAT_LENGTH, lastWidth)
    : renderWrappedTabSVG(positions.map(pos => ({
        ...pos, kind: 'note', duration: NOTE_DURATION,
      })), BEAT_LENGTH, lastWidth, false, instrument.strings.length);
  tabOutput.innerHTML = `<div class="scale-score">${rendered.svg}<div class="playhead"></div></div>`;
  marker = tabOutput.querySelector('.playhead');
  lastRow = null;
  playback.load(rendered.timeline, Number(bpmInput.value), { preserve, count: 4 });
}

function saveSettings() {
  write(INSTRUMENT_STORAGE_KEY, instrumentSelect.value);
  write(STORAGE_PREFIX + 'tonicId', tonicSelect.value);
  write(STORAGE_PREFIX + 'typeId', typeSelect.value);
  write(STORAGE_PREFIX + 'octaves', octavesSelect.value);
  write(STORAGE_PREFIX + 'display', displaySelect.value);
}

for (const el of [instrumentSelect, tonicSelect, typeSelect, octavesSelect, displaySelect]) {
  el.addEventListener('change', () => {
    loadScale(el === displaySelect);
    saveSettings();
  });
}

const savedInstrumentId = read(INSTRUMENT_STORAGE_KEY);
if (savedInstrumentId && instrumentById(savedInstrumentId).id === savedInstrumentId) instrumentSelect.value = savedInstrumentId;

const savedTonicId = read(STORAGE_PREFIX + 'tonicId');
if (savedTonicId && tonicById(savedTonicId).id === savedTonicId) tonicSelect.value = savedTonicId;

const savedTypeId = read(STORAGE_PREFIX + 'typeId');
if (savedTypeId && scaleTypeById(savedTypeId).id === savedTypeId) typeSelect.value = savedTypeId;

const savedOctaves = read(STORAGE_PREFIX + 'octaves');
if (savedOctaves === '1' || savedOctaves === '2' || savedOctaves === '3') octavesSelect.value = savedOctaves;

const savedDisplay = read(STORAGE_PREFIX + 'display');
if (savedDisplay === 'tab' || savedDisplay === 'staff') displaySelect.value = savedDisplay;

// Re-flows to the new width on rotation/resize, rather than leaving the
// exercise stuck at whatever width it first rendered at.
onResize(() => { if (lastWidth !== tabOutput.clientWidth) loadScale(true); });

loadScale();
