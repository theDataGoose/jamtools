import { parseTuneAbc } from '../../js/core/abc.js';
import { pickTabPositions, instrumentById, INSTRUMENT_STORAGE_KEY } from '../../js/core/fretboard.js';
import { renderWrappedTabSVG, renderWrappedPitchedStaffSVG } from '../../js/core/notation.js';
import { createPlaybackController } from '../../js/core/playback.js';
import { computeMaxRowWidth, computeDisplayScale, onResize } from '../../js/core/responsive.js';
import { getSetLists, getSetList, createSetList, addTuneToSetList } from '../../js/core/setlists.js';

const API_BASE = 'https://thesession.org';
const CACHE_PREFIX = 'mandolin.tuneCache.';
const NOTATION_STORAGE_KEY = 'mandolin.tuneImporter.notation';

const searchForm = document.getElementById('search-form');
const searchInput = document.getElementById('search-input');
const statusEl = document.getElementById('status');
const resultsList = document.getElementById('results-list');
const settingsPanel = document.getElementById('settings-panel');
const tuneNameEl = document.getElementById('tune-name');
const tuneLinkEl = document.getElementById('tune-link');
const instrumentSelect = document.getElementById('instrument-select');
const settingSelect = document.getElementById('setting-select');
const notationSelect = document.getElementById('notation-select');
const octaveNoteEl = document.getElementById('octave-note');
const warningEl = document.getElementById('warning');
const tabOutput = document.getElementById('tab-output');
const attributionEl = document.getElementById('attribution');
const playbackPanel = document.getElementById('playback-panel');
const playBtn = document.getElementById('play-btn');
const restartBtn = document.getElementById('restart-btn');
const bpmInput = document.getElementById('bpm-input');
const soundToggle = document.getElementById('sound-toggle');
const scrubInput = document.getElementById('scrub-input');
const setlistPanel = document.getElementById('setlist-panel');
const setlistSelect = document.getElementById('setlist-select');
const newSetlistWrap = document.getElementById('new-setlist-wrap');
const newSetlistNameInput = document.getElementById('new-setlist-name');
const addToSetlistBtn = document.getElementById('add-to-setlist-btn');
const setlistStatusEl = document.getElementById('setlist-status');
// One nav bar above the settings panel, one below the rendered tune - same
// session navigator in both places, so it's always in reach whether you've
// scrolled down to look at the tab or not.
const setlistNavs = [
  {
    nav: document.getElementById('setlist-nav'),
    prevBtn: document.getElementById('setlist-prev-btn'),
    nextBtn: document.getElementById('setlist-next-btn'),
    label: document.getElementById('setlist-nav-label'),
  },
  {
    nav: document.getElementById('setlist-nav-bottom'),
    prevBtn: document.getElementById('setlist-prev-btn-bottom'),
    nextBtn: document.getElementById('setlist-next-btn-bottom'),
    label: document.getElementById('setlist-nav-label-bottom'),
  },
];

const playback = createPlaybackController({ playBtn, restartBtn, bpmInput, soundToggle, scrubInput });

const savedNotation = localStorage.getItem(NOTATION_STORAGE_KEY);
if (savedNotation === 'tab' || savedNotation === 'staff') notationSelect.value = savedNotation;

const savedInstrumentId = localStorage.getItem(INSTRUMENT_STORAGE_KEY);
if (savedInstrumentId && instrumentById(savedInstrumentId).id === savedInstrumentId) instrumentSelect.value = savedInstrumentId;

let currentTune = null;
let currentSettingIndex = 0;
// Set when arriving via a set list's tune link (or Prev/Next within one) -
// drives the "N of M" navigator below the search box. Cleared on a fresh
// manual search, since that means the visitor has left session-navigation
// mode.
let currentListId = null;

// Re-flows the current tune to the new width on rotation/resize, rather
// than leaving it stuck at whatever width it first rendered at.
onResize(() => {
  if (currentTune) convertSetting(currentTune, currentSettingIndex);
});

notationSelect.addEventListener('change', () => {
  localStorage.setItem(NOTATION_STORAGE_KEY, notationSelect.value);
  if (currentTune) convertSetting(currentTune, currentSettingIndex);
});

instrumentSelect.addEventListener('change', () => {
  localStorage.setItem(INSTRUMENT_STORAGE_KEY, instrumentSelect.value);
  if (currentTune) convertSetting(currentTune, currentSettingIndex);
});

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

searchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = searchInput.value.trim();
  if (!q) return;

  resultsList.innerHTML = '';
  settingsPanel.hidden = true;
  tabOutput.innerHTML = '';
  attributionEl.hidden = true;
  warningEl.hidden = true;
  setStatus('Searching…');

  try {
    const data = await fetchJson(`${API_BASE}/tunes/search?q=${encodeURIComponent(q)}&format=json&perpage=25`);
    if (!data.tunes?.length) {
      setStatus(`No tunes found for "${q}".`);
      return;
    }
    setStatus('');
    renderResults(data.tunes);
  } catch (err) {
    setStatus(`Search failed: ${err.message}`, true);
  }
});

function renderResults(tunes) {
  resultsList.innerHTML = '';
  for (const tune of tunes) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'result-item';
    button.innerHTML = `<span class="result-name">${tune.name}</span><span class="result-type">${tune.type}</span>`;
    button.addEventListener('click', () => {
      currentListId = null; // a fresh manual search leaves set-list session navigation
      selectTune(tune.id);
    });
    li.appendChild(button);
    resultsList.appendChild(li);
  }
}

// preferredSettingId: when arriving via a deep link from another tool (see
// the query-string handling at the bottom of this file), jump straight to
// that specific setting instead of defaulting to the first one.
async function selectTune(id, preferredSettingId) {
  // The search results have done their job once one's been picked - left in
  // place, a 25-item list sits above the settings panel and the tune itself,
  // adding a large scroll-past-this-first tax on a phone screen for no
  // benefit (the visitor has already made their choice).
  resultsList.innerHTML = '';
  tabOutput.innerHTML = '';
  attributionEl.hidden = true;
  warningEl.hidden = true;
  setStatus('Loading tune…');

  try {
    const tune = await getTuneCached(id);
    setStatus('');
    tuneNameEl.textContent = `${tune.name} (${tune.type})`;
    tuneLinkEl.href = tune.url;
    tuneLinkEl.textContent = 'View on The Session';

    settingSelect.innerHTML = '';
    tune.settings.forEach((setting, i) => {
      const option = document.createElement('option');
      option.value = String(i);
      option.textContent = `Setting ${i + 1} — ${setting.key}`;
      settingSelect.appendChild(option);
    });
    settingsPanel.hidden = false;
    setlistPanel.hidden = false;
    setlistStatusEl.hidden = true;
    populateSetlistSelect();

    if (preferredSettingId != null) {
      const preferredIndex = tune.settings.findIndex((s) => s.id === preferredSettingId);
      if (preferredIndex !== -1) settingSelect.value = String(preferredIndex);
    }

    const convertCurrent = () => convertSetting(tune, Number(settingSelect.value));
    settingSelect.onchange = convertCurrent;
    convertCurrent();
  } catch (err) {
    setStatus(`Couldn't load that tune: ${err.message}`, true);
  }
}

const NEW_SETLIST_VALUE = '__new__';

function populateSetlistSelect() {
  const lists = getSetLists();
  setlistSelect.innerHTML =
    lists.map((list) => `<option value="${list.id}">${list.name}</option>`).join('') +
    `<option value="${NEW_SETLIST_VALUE}">+ New set list…</option>`;
  // No lists saved yet - skip straight to naming one instead of making the
  // user pick "+ New set list…" out of a dropdown with nothing else in it.
  newSetlistWrap.hidden = lists.length > 0;
  if (lists.length === 0) setlistSelect.value = NEW_SETLIST_VALUE;
}

setlistSelect.addEventListener('change', () => {
  newSetlistWrap.hidden = setlistSelect.value !== NEW_SETLIST_VALUE;
});

addToSetlistBtn.addEventListener('click', () => {
  if (!currentTune) return;
  const setting = currentTune.settings[currentSettingIndex];
  let listId = setlistSelect.value;
  let listName;

  if (listId === NEW_SETLIST_VALUE) {
    const name = newSetlistNameInput.value.trim();
    if (!name) {
      setlistStatusEl.textContent = 'Name the new list first.';
      setlistStatusEl.hidden = false;
      return;
    }
    const list = createSetList(name);
    listId = list.id;
    listName = list.name;
    populateSetlistSelect();
    setlistSelect.value = listId;
    newSetlistWrap.hidden = true;
    newSetlistNameInput.value = '';
  } else {
    listName = setlistSelect.options[setlistSelect.selectedIndex]?.textContent;
  }

  addTuneToSetList(listId, {
    tuneId: currentTune.id,
    settingId: setting.id,
    tuneName: currentTune.name,
    tuneType: currentTune.type,
    settingKey: setting.key,
  });

  setlistStatusEl.textContent = `Added to "${listName}".`;
  setlistStatusEl.hidden = false;
});

// Shows/hides and populates the "N of M in <list>" navigator, based on
// whether the currently-loaded tune+setting is actually found in
// currentListId's tunes - re-reads the list fresh each time (rather than
// caching it) so a reorder made elsewhere is always respected. Called
// whenever a tune finishes loading (see convertSetting).
function refreshSetNav() {
  const list = currentListId ? getSetList(currentListId) : null;
  const setting = currentTune?.settings[currentSettingIndex];
  const index = list && setting ? list.tunes.findIndex((t) => t.tuneId === currentTune.id && t.settingId === setting.id) : -1;

  if (!list || index === -1) {
    for (const { nav } of setlistNavs) nav.hidden = true;
    return;
  }

  for (const { nav, prevBtn, nextBtn, label } of setlistNavs) {
    nav.hidden = false;
    label.textContent = `${list.name} — ${index + 1} of ${list.tunes.length}`;
    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === list.tunes.length - 1;
    prevBtn.onclick = () => goToSetTune(list, index - 1);
    nextBtn.onclick = () => goToSetTune(list, index + 1);
  }
}

function goToSetTune(list, index) {
  const tune = list.tunes[index];
  if (!tune) return;
  history.replaceState(null, '', `?tuneId=${tune.tuneId}&settingId=${tune.settingId}&listId=${list.id}`);
  selectTune(tune.tuneId, tune.settingId);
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

function convertSetting(tune, settingIndex) {
  currentTune = tune;
  currentSettingIndex = settingIndex;
  const setting = tune.settings[settingIndex];
  tabOutput.innerHTML = '';
  warningEl.hidden = true;
  octaveNoteEl.hidden = true;
  playbackPanel.hidden = true;

  let parsed;
  try {
    parsed = parseTuneAbc(setting.abc, { key: setting.key, type: tune.type });
  } catch (err) {
    setStatus(`Couldn't parse this tune's notation: ${err.message}`, true);
    return;
  }
  const { events, beatLength, suggestedBpm, keySignature, timeSignature } = parsed;
  const instrument = instrumentById(instrumentSelect.value);

  const noteMidis = events.filter((e) => e.type === 'note').map((e) => e.midi);
  const { positions, globalShiftOctaves } = pickTabPositions(instrument, noteMidis);

  let posIndex = 0;
  let shiftedCount = 0;
  let unplayableCount = 0;
  const tabEvents = events.map((ev) => {
    if (ev.type === 'bar') return { kind: 'bar', barType: ev.barType, startEnding: ev.startEnding };
    if (ev.type === 'rest') return { kind: 'rest', duration: ev.duration };
    const pos = positions[posIndex++];
    if (!pos) {
      unplayableCount++;
      return { kind: 'rest', duration: ev.duration };
    }
    if (pos.octaveShift) shiftedCount++;
    return {
      kind: 'note',
      stringIndex: pos.stringIndex,
      fret: pos.fret,
      duration: ev.duration,
      notatedDuration: ev.notatedDuration,
      octaveShift: pos.octaveShift,
      // midi is the tune's canonical (as-published) pitch - the staff view
      // reads that so it always shows/sounds the tune at its written
      // register. soundingMidi is what the tab position actually plays,
      // which can differ by a whole-tune octave shift (see globalShiftOctaves
      // below) - the tab view's audio follows soundingMidi so what you hear
      // always matches what's fretted.
      midi: ev.midi,
      soundingMidi: pos.midi,
      letter: ev.letter,
      accidental: ev.accidental,
      octave: ev.octave,
      startBeam: ev.startBeam,
      endBeam: ev.endBeam,
    };
  });

  const maxRowWidth = computeMaxRowWidth(tabOutput);
  const displayScale = computeDisplayScale(tabOutput);
  const rendered =
    notationSelect.value === 'staff'
      ? renderWrappedPitchedStaffSVG(tabEvents, beatLength, maxRowWidth, keySignature, timeSignature)
      : renderWrappedTabSVG(tabEvents, beatLength, maxRowWidth, true, instrument.strings.length);

  // zoom (not a transform) so the shrink actually reduces the space this
  // takes in the page's layout, not just its visual size - and applied to
  // the wrap, not just .tab-scroll, so the playhead (an absolutely
  // positioned sibling inside it, in the same coordinate space as the SVG)
  // shrinks and stays aligned right along with the notation.
  tabOutput.innerHTML = `<div class="tab-output-wrap" style="zoom: ${displayScale}"><div class="tab-scroll">${rendered.svg}</div><div class="playhead"></div></div>`;
  const playheadEl = tabOutput.querySelector('.playhead');
  playback.load(rendered.timeline, rendered.totalBeats, suggestedBpm, null, playheadEl);
  playbackPanel.hidden = !rendered.timeline.length;

  if (globalShiftOctaves) {
    const dir = globalShiftOctaves < 0 ? 'lower' : 'higher';
    const n = Math.abs(globalShiftOctaves);
    octaveNoteEl.textContent = `Shown ${n} octave${n === 1 ? '' : 's'} ${dir} than written, for a comfortable fretting range on ${instrument.name.toLowerCase()}.`;
    octaveNoteEl.hidden = false;
  }

  if (shiftedCount || unplayableCount) {
    const parts = [];
    if (shiftedCount) parts.push(`${shiftedCount} note${shiftedCount === 1 ? '' : 's'} moved an extra octave to stay playable`);
    if (unplayableCount) parts.push(`${unplayableCount} note${unplayableCount === 1 ? '' : 's'} couldn't be placed on the fretboard and were skipped`);
    warningEl.textContent = parts.join('; ') + '.';
    warningEl.hidden = false;
  }

  attributionEl.innerHTML = `Tune data from <a href="${tune.url}" target="_blank" rel="noopener">The Session</a> (setting by ${setting.member?.name || 'a contributor'}), used under the <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">Open Database License</a>.`;
  attributionEl.hidden = false;

  refreshSetNav();
}

// Lets other tools (Ear Training's snippet mode, Set Lists) deep-link
// straight to a specific tune/setting instead of dumping the visitor at an
// empty search box - e.g. index.html?tuneId=1&settingId=1. An additional
// &listId= (Set Lists only) turns on the Prev/Next session navigator above,
// see refreshSetNav.
const deepLinkParams = new URLSearchParams(window.location.search);
const deepLinkTuneId = Number(deepLinkParams.get('tuneId'));
const deepLinkListId = deepLinkParams.get('listId');
if (deepLinkListId) currentListId = deepLinkListId;
if (deepLinkTuneId) {
  const deepLinkSettingId = Number(deepLinkParams.get('settingId')) || undefined;
  selectTune(deepLinkTuneId, deepLinkSettingId);
}
