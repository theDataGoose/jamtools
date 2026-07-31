import { parseTuneAbc } from '../../js/core/abc.js';
import { pickTabPositions } from '../../js/core/fretboard.js';
import { renderWrappedTabSVG, renderWrappedPitchedStaffSVG } from '../../js/core/notation.js';
import { createPlaybackController } from '../../js/core/playback.js';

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
const settingSelect = document.getElementById('setting-select');
const notationSelect = document.getElementById('notation-select');
const warningEl = document.getElementById('warning');
const tabOutput = document.getElementById('tab-output');
const attributionEl = document.getElementById('attribution');
const playbackPanel = document.getElementById('playback-panel');
const playBtn = document.getElementById('play-btn');
const restartBtn = document.getElementById('restart-btn');
const bpmInput = document.getElementById('bpm-input');
const soundToggle = document.getElementById('sound-toggle');
const scrubInput = document.getElementById('scrub-input');

const playback = createPlaybackController({ playBtn, restartBtn, bpmInput, soundToggle, scrubInput });

const savedNotation = localStorage.getItem(NOTATION_STORAGE_KEY);
if (savedNotation === 'tab' || savedNotation === 'staff') notationSelect.value = savedNotation;

let currentTune = null;
let currentSettingIndex = 0;

notationSelect.addEventListener('change', () => {
  localStorage.setItem(NOTATION_STORAGE_KEY, notationSelect.value);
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
    button.addEventListener('click', () => selectTune(tune.id));
    li.appendChild(button);
    resultsList.appendChild(li);
  }
}

// preferredSettingId: when arriving via a deep link from another tool (see
// the query-string handling at the bottom of this file), jump straight to
// that specific setting instead of defaulting to the first one.
async function selectTune(id, preferredSettingId) {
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
  playbackPanel.hidden = true;

  let parsed;
  try {
    parsed = parseTuneAbc(setting.abc, { key: setting.key, type: tune.type });
  } catch (err) {
    setStatus(`Couldn't parse this tune's notation: ${err.message}`, true);
    return;
  }
  const { events, beatLength, suggestedBpm, keySignature } = parsed;

  const noteMidis = events.filter((e) => e.type === 'note').map((e) => e.midi);
  const positions = pickTabPositions(noteMidis);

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
      midi: ev.midi,
      letter: ev.letter,
      accidental: ev.accidental,
      octave: ev.octave,
      startBeam: ev.startBeam,
      endBeam: ev.endBeam,
    };
  });

  const rendered =
    notationSelect.value === 'staff'
      ? renderWrappedPitchedStaffSVG(tabEvents, beatLength, 640, keySignature)
      : renderWrappedTabSVG(tabEvents, beatLength, 640);

  tabOutput.innerHTML = `<div class="tab-output-wrap"><div class="tab-scroll">${rendered.svg}</div><div class="playhead"></div></div>`;
  const playheadEl = tabOutput.querySelector('.playhead');
  playback.load(rendered.timeline, rendered.totalBeats, suggestedBpm, null, playheadEl);
  playbackPanel.hidden = !rendered.timeline.length;

  if (shiftedCount || unplayableCount) {
    const parts = [];
    if (shiftedCount) parts.push(`${shiftedCount} note${shiftedCount === 1 ? '' : 's'} moved an octave to stay playable`);
    if (unplayableCount) parts.push(`${unplayableCount} note${unplayableCount === 1 ? '' : 's'} couldn't be placed on the fretboard and were skipped`);
    warningEl.textContent = parts.join('; ') + '.';
    warningEl.hidden = false;
  }

  attributionEl.innerHTML = `Tune data from <a href="${tune.url}" target="_blank" rel="noopener">The Session</a> (setting by ${setting.member?.name || 'a contributor'}), used under the <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">Open Database License</a>.`;
  attributionEl.hidden = false;
}

// Lets other tools (Ear Training's snippet mode) deep-link straight to a
// specific tune/setting instead of dumping the visitor at an empty search
// box - e.g. index.html?tuneId=1&settingId=1.
const deepLinkParams = new URLSearchParams(window.location.search);
const deepLinkTuneId = Number(deepLinkParams.get('tuneId'));
if (deepLinkTuneId) {
  const deepLinkSettingId = Number(deepLinkParams.get('settingId')) || undefined;
  selectTune(deepLinkTuneId, deepLinkSettingId);
}
