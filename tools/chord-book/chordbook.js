import {
  CHORD_QUALITIES, qualityById, rootById, parseChordName, chordDisplayName,
  chordTones, findVoicings, voicingMidis, voicingBaseFret, renderChordDiagramSVG,
} from '../../js/core/chords.js';
import { instrumentById, INSTRUMENT_STORAGE_KEY } from '../../js/core/fretboard.js';
import { reportSaveErrors, read, write } from '../../js/core/storage.js';
import { playChord, stopAll } from '../../js/core/audio.js';
import {
  getChordSets, createChordSet, renameChordSet, deleteChordSet,
  addChordToSet, removeChordFromSet, moveChordInSet,
} from '../../js/core/chordsets.js';

const edit = reportSaveErrors(document.querySelector('main'));
const STORAGE_PREFIX = 'mandolin.chordBook.';
const NEW_SET_VALUE = '__new__';

// The root chips use one spelling per pitch - the one a fiddle-tune player
// most often sees - while the search box accepts either (A♯ or B♭).
const ROOT_CHIP_IDS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const $ = (id) => document.getElementById(id);
const searchInput = $('chord-search');
const instrumentSelect = $('instrument-select');
const rootChips = $('root-chips');
const qualityChips = $('quality-chips');
const chordName = $('chord-name');
const chordInfo = $('chord-info');
const searchStatus = $('search-status');
const voicingGrid = $('voicing-grid');
const targetSetSelect = $('target-set-select');
const setsList = $('sets-list');
const setsEmpty = $('sets-empty');
const setsCount = $('sets-count');

// Current chord: { root: {letter, accidental}, quality, bass }
let current = null;
let currentVoicings = [];

function store(key, value) {
  write(STORAGE_PREFIX + key, value);
}
function recall(key) {
  return read(STORAGE_PREFIX + key);
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function rootIdOf(root) {
  return root.letter + root.accidental;
}

function positionLabel(frets) {
  const base = voicingBaseFret(frets);
  const fretted = frets.filter((f) => f != null && f > 0);
  if (!fretted.length || Math.max(...fretted) <= 5) return frets.includes(0) ? 'Open position' : `Fret ${base}`;
  return `Fret ${base}`;
}

// Spelled note name per string for the label row under a diagram.
function toneLabelsFor(instrument, frets, root, quality) {
  const spelled = new Map(chordTones(root, quality).map((t) => [t.pitchClass, t.label]));
  return voicingMidis(instrument, frets).map((m) => (m == null ? '' : spelled.get(m % 12) || ''));
}

// --- Pickers ----------------------------------------------------------------

for (const id of ROOT_CHIP_IDS) {
  const root = rootById(id);
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'chip';
  chip.dataset.root = id;
  chip.textContent = root.name;
  chip.addEventListener('click', () => selectChord({ letter: root.letter, accidental: root.accidental }, current ? current.quality : qualityById('maj'), null));
  rootChips.appendChild(chip);
}

for (const quality of CHORD_QUALITIES) {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'chip chip-quality';
  chip.dataset.quality = quality.id;
  chip.textContent = quality.id === 'maj' ? 'maj' : quality.symbol;
  chip.title = quality.name;
  chip.addEventListener('click', () => selectChord(current ? current.root : { letter: 'G', accidental: '' }, quality, current ? current.bass : null));
  qualityChips.appendChild(chip);
}

function syncChips() {
  const pc = (r) => ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[r.letter] + (r.accidental === '#' ? 1 : r.accidental === 'b' ? -1 : 0) + 12) % 12;
  for (const chip of rootChips.children) {
    const r = rootById(chip.dataset.root);
    chip.classList.toggle('active', !!current && pc(r) === pc(current.root));
  }
  for (const chip of qualityChips.children) {
    chip.classList.toggle('active', !!current && chip.dataset.quality === current.quality.id);
  }
  for (const row of [rootChips, qualityChips]) {
    const active = row.querySelector('.active');
    if (active && row.scrollWidth > row.clientWidth) {
      row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2;
    }
  }
}

// --- Search -----------------------------------------------------------------

function selectChord(root, quality, bass, { fromInput = false } = {}) {
  current = { root, quality, bass };
  if (!fromInput) searchInput.value = chordDisplayName(root, quality, bass).replace('♯', '#').replace('♭', 'b');
  store('query', searchInput.value);
  syncChips();
  renderVoicings();
}

searchInput.addEventListener('input', () => {
  const parsed = parseChordName(searchInput.value);
  if (parsed) {
    searchStatus.hidden = true;
    selectChord(parsed.root, parsed.quality, parsed.bass, { fromInput: true });
  } else {
    current = null;
    currentVoicings = [];
    voicingGrid.replaceChildren();
    chordName.textContent = chordInfo.textContent = '';
    syncChips();
    searchStatus.hidden = !searchInput.value.trim();
    searchStatus.textContent = `Don't recognise "${searchInput.value.trim()}" yet - try something like G, Am7, B♭maj7, Edim7 or D/F♯.`;
  }
});

instrumentSelect.addEventListener('change', () => {
  write(INSTRUMENT_STORAGE_KEY, instrumentSelect.value);
  renderVoicings();
});

function renderVoicings() {
  if (!current) return;
  const instrument = instrumentById(instrumentSelect.value);
  const { root, quality, bass } = current;
  const name = chordDisplayName(root, quality, bass);
  const tones = chordTones(root, quality).map((t) => t.label);
  chordName.textContent = name;
  let info = `${quality.name} · ${tones.join(' – ')}`;
  if (bass && instrument.id === 'mandolin') info += ' · slash bass left to the bass player on mandolin';
  chordInfo.textContent = info;

  currentVoicings = findVoicings(instrument, root, quality, { bass });
  searchStatus.hidden = currentVoicings.length > 0;
  if (!currentVoicings.length) searchStatus.textContent = `No comfortable ${instrument.name.toLowerCase()} voicings found for ${name}.`;

  voicingGrid.innerHTML = '';
  currentVoicings.forEach((v, i) => {
    const card = document.createElement('div');
    card.className = 'chord-card';
    card.innerHTML = `
      <button type="button" class="diagram-btn" title="Play">
        ${renderChordDiagramSVG(v.frets, { toneLabels: toneLabelsFor(instrument, v.frets, root, quality) })}
      </button>
      <div class="card-meta">
        <span class="card-pos">${positionLabel(v.frets)}</span>
        <span class="card-frets">${v.frets.map((f) => (f == null ? 'x' : f)).join(v.frets.some((f) => f > 9) ? '-' : '')}</span>
      </div>
      <div class="card-actions">
        <button type="button" class="play-btn" aria-label="Play ${escapeHtml(name)}">▶</button>
        <button type="button" class="save-btn"></button>
      </div>`;
    const play = () => playChord(v.midis);
    card.querySelector('.diagram-btn').addEventListener('click', play);
    card.querySelector('.play-btn').addEventListener('click', play);
    const saveBtn = card.querySelector('.save-btn');
    saveBtn.dataset.index = i;
    saveBtn.addEventListener('click', edit(() => saveVoicing(v, saveBtn)));
    voicingGrid.appendChild(card);
  });
  refreshSaveButtons();
}

// --- Saving -----------------------------------------------------------------

function chordRefFor(v) {
  const instrument = instrumentById(instrumentSelect.value);
  const { root, quality, bass } = current;
  return {
    instrumentId: instrument.id,
    rootId: rootIdOf(root),
    qualityId: quality.id,
    bass,
    name: chordDisplayName(root, quality, bass),
    frets: v.frets,
  };
}

function sameVoicing(a, b) {
  return a.instrumentId === b.instrumentId && a.name === b.name && a.frets.join() === b.frets.join();
}

function refreshTargetSelect() {
  const sets = getChordSets();
  const previous = targetSetSelect.value || recall('targetSet');
  targetSetSelect.innerHTML = '';
  for (const set of sets) {
    const opt = document.createElement('option');
    opt.value = set.id;
    opt.textContent = `${set.name} (${set.chords.length})`;
    targetSetSelect.appendChild(opt);
  }
  const newOpt = document.createElement('option');
  newOpt.value = NEW_SET_VALUE;
  newOpt.textContent = sets.length ? '+ New set…' : '+ New set… (none yet)';
  targetSetSelect.appendChild(newOpt);
  if (sets.some((s) => s.id === previous)) targetSetSelect.value = previous;
  else targetSetSelect.value = sets.length ? sets[sets.length - 1].id : NEW_SET_VALUE;
  setsCount.textContent = sets.length ? `(${sets.length})` : '';
}

function promptNewSet() {
  const name = window.prompt('Name for the new chord set:', current ? `${chordDisplayName(current.root, current.quality)} and friends` : 'My chords');
  if (!name || !name.trim()) return null;
  const set = createChordSet(name.trim().slice(0, 60));
  store('targetSet', set.id);
  refreshTargetSelect();
  targetSetSelect.value = set.id;
  return set;
}

targetSetSelect.addEventListener('change', edit(() => {
  if (targetSetSelect.value === NEW_SET_VALUE) {
    if (!promptNewSet()) refreshTargetSelect();
  } else {
    store('targetSet', targetSetSelect.value);
  }
  refreshSaveButtons();
}));

function saveVoicing(v, button) {
  let setId = targetSetSelect.value;
  if (setId === NEW_SET_VALUE) {
    const set = promptNewSet();
    if (!set) return;
    setId = set.id;
  }
  const set = getChordSets().find((s) => s.id === setId);
  const ref = chordRefFor(v);
  const existingIndex = set ? set.chords.findIndex((c) => sameVoicing(c, ref)) : -1;
  if (existingIndex >= 0) {
    removeChordFromSet(setId, existingIndex); // second click un-saves
  } else {
    addChordToSet(setId, ref);
  }
  refreshTargetSelect();
  refreshSaveButtons();
  renderSets();
  button.blur();
}

function refreshSaveButtons() {
  const set = getChordSets().find((s) => s.id === targetSetSelect.value);
  for (const btn of voicingGrid.querySelectorAll('.save-btn')) {
    const v = currentVoicings[Number(btn.dataset.index)];
    const saved = !!set && set.chords.some((c) => sameVoicing(c, chordRefFor(v)));
    btn.textContent = saved ? '✓ Saved' : '+ Save';
    btn.classList.toggle('saved', saved);
    btn.title = saved ? `In "${set.name}" - click to remove` : set ? `Save to "${set.name}"` : 'Save to a new set';
  }
}

// --- Sets view --------------------------------------------------------------

function renderSets() {
  stopThrough();
  const sets = getChordSets();
  setsEmpty.hidden = sets.length > 0;
  setsList.innerHTML = '';
  for (const set of sets) {
    const panel = document.createElement('section');
    panel.className = 'set-panel';
    panel.innerHTML = `
      <div class="set-header">
        <h2>${escapeHtml(set.name)}</h2>
        <span class="set-count">${set.chords.length} chord${set.chords.length === 1 ? '' : 's'}</span>
        <div class="set-header-actions">
          <button type="button" class="link-btn" data-act="play-all">▶ Play through</button>
          <button type="button" class="link-btn" data-act="rename">Rename</button>
          <button type="button" class="link-btn danger" data-act="delete">Delete</button>
        </div>
      </div>
      <div class="chord-grid"></div>
      ${set.chords.length ? '' : '<p class="empty-message">Empty - go to <em>Find chords</em>, pick this set under “Save to”, and hit <strong>+ Save</strong>.</p>'}`;

    panel.querySelector('[data-act="rename"]').addEventListener('click', edit(() => {
      const name = window.prompt('Rename chord set:', set.name);
      if (name && name.trim()) {
        renameChordSet(set.id, name.trim().slice(0, 60));
        renderSets();
        refreshTargetSelect();
      }
    }));
    panel.querySelector('[data-act="delete"]').addEventListener('click', edit(() => {
      if (!window.confirm(`Delete the chord set "${set.name}"? This can't be undone.`)) return;
      deleteChordSet(set.id);
      renderSets();
      refreshTargetSelect();
      refreshSaveButtons();
    }));
    const playAll = panel.querySelector('[data-act="play-all"]');
    playAll.disabled = !set.chords.length;
    playAll.addEventListener('click', () => playThrough(set, playAll));

    const grid = panel.querySelector('.chord-grid');
    set.chords.forEach((chord, i) => grid.appendChild(savedChordCard(set, chord, i)));
    setsList.appendChild(panel);
  }
}

function savedChordCard(set, chord, index) {
  const instrument = instrumentById(chord.instrumentId);
  const quality = qualityById(chord.qualityId);
  const root = rootById(chord.rootId);
  const midis = voicingMidis(instrument, chord.frets);
  const card = document.createElement('div');
  card.className = 'chord-card';
  const otherInstrument = chord.instrumentId !== instrumentSelect.value;
  card.innerHTML = `
    <div class="card-title">${escapeHtml(chord.name)}${otherInstrument ? ` <span class="badge">${instrument.name}</span>` : ''}</div>
    <button type="button" class="diagram-btn" title="Play">
      ${renderChordDiagramSVG(chord.frets, { toneLabels: toneLabelsFor(instrument, chord.frets, root, quality) })}
    </button>
    <div class="card-meta"><span class="card-pos">${positionLabel(chord.frets)}</span></div>
    <div class="card-actions">
      <button type="button" data-act="left" aria-label="Move earlier" ${index === 0 ? 'disabled' : ''}>←</button>
      <button type="button" data-act="right" aria-label="Move later" ${index === set.chords.length - 1 ? 'disabled' : ''}>→</button>
      <button type="button" data-act="look" title="Show all ${escapeHtml(chord.name)} voicings">🔍</button>
      <button type="button" data-act="remove" class="danger" aria-label="Remove">✕</button>
    </div>`;
  card.querySelector('.diagram-btn').addEventListener('click', () => { stopThrough(); playChord(midis); });
  card.querySelector('[data-act="left"]').addEventListener('click', edit(() => { moveChordInSet(set.id, index, -1); renderSets(); }));
  card.querySelector('[data-act="right"]').addEventListener('click', edit(() => { moveChordInSet(set.id, index, 1); renderSets(); }));
  card.querySelector('[data-act="remove"]').addEventListener('click', edit(() => {
    if (!window.confirm('Remove ' + chord.name + ' from this set?')) return;
    removeChordFromSet(set.id, index);
    renderSets();
    refreshTargetSelect();
    refreshSaveButtons();
  }));
  card.querySelector('[data-act="look"]').addEventListener('click', () => {
    instrumentSelect.value = chord.instrumentId;
    write(INSTRUMENT_STORAGE_KEY, chord.instrumentId);
    targetSetSelect.value = set.id;
    store('targetSet', set.id);
    selectChord({ letter: root.letter, accidental: root.accidental }, quality, chord.bass || null);
    showView('find');
  });
  return card;
}

let playThroughTimer = null;
let playingButton = null;
function stopThrough() {
  if (!playingButton) return;
  clearTimeout(playThroughTimer);
  stopAll();
  playingButton.textContent = '▶ Play through';
  playingButton = null;
}

function playThrough(set, button) {
  const wasPlaying = playingButton === button;
  stopThrough();
  if (wasPlaying) return;
  playingButton = button;
  button.textContent = '■ Stop';
  const chords = set.chords;
  let i = 0;
  const step = () => {
    if (i >= chords.length) return stopThrough();
    const c = chords[i++];
    playChord(voicingMidis(instrumentById(c.instrumentId), c.frets), { seconds: 1.4 });
    playThroughTimer = setTimeout(step, 1300);
  };
  step();
}

$('create-set-form').addEventListener('submit', edit((e) => {
  e.preventDefault();
  const input = $('new-set-name');
  const name = input.value.trim();
  if (!name) return;
  const set = createChordSet(name.slice(0, 60));
  input.value = '';
  store('targetSet', set.id);
  refreshTargetSelect();
  targetSetSelect.value = set.id;
  refreshSaveButtons();
  renderSets();
}));

// --- Views ------------------------------------------------------------------

function showView(view) {
  stopThrough();
  $('view-find').hidden = view !== 'find';
  $('view-sets').hidden = view !== 'sets';
  for (const tab of document.querySelectorAll('.view-tab')) {
    const active = tab.dataset.view === view;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  store('view', view);
  if (view === 'sets') renderSets();
  else syncChips();
}

for (const tab of document.querySelectorAll('.view-tab')) {
  tab.addEventListener('click', () => showView(tab.dataset.view));
}

// --- Init -------------------------------------------------------------------

const savedInstrument = read(INSTRUMENT_STORAGE_KEY);
if (savedInstrument && instrumentById(savedInstrument).id === savedInstrument) instrumentSelect.value = savedInstrument;

refreshTargetSelect();

const initial = parseChordName(recall('query') || '') || parseChordName('G');
searchInput.value = recall('query') || 'G';
selectChord(initial.root, initial.quality, initial.bass, { fromInput: true });

showView(recall('view') === 'sets' ? 'sets' : 'find');
