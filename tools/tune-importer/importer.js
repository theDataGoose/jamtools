import { parseTuneAbc } from '../../js/core/abc.js';
import { pickTabPositions, instrumentById, INSTRUMENT_STORAGE_KEY } from '../../js/core/fretboard.js';
import { renderScore } from '../../js/core/notation.js';
import { selectedTimeline } from '../../js/core/form.js';
import { createPlaybackController, validTempo } from '../../js/core/playback.js';
import { onResize, positionMarker } from '../../js/core/responsive.js';
import { getSetLists, getSetList, createSetList, addTuneToSetList } from '../../js/core/setlists.js';
import { sessionJSON, getTuneCached, attribution, tuneURL, keyName } from '../../js/core/session.js';
import { read, readJSON, write } from '../../js/core/storage.js';

const $ = id => document.getElementById(id);
const instrument = $('instrument-select');
const notation = $('notation-select');
const settings = $('setting-select');
const pane = $('tab-output');
const canvas = $('score');
const loop = $('loop-toggle');
const count = $('count-toggle');
const options = $('options');
const listSelect = $('setlist-select');
const notationKey = 'mandolin.tuneImporter.notation';
notation.value = read(notationKey) === 'staff' ? 'staff' : 'tab';
instrument.value = instrumentById(read(INSTRUMENT_STORAGE_KEY)).id;
count.checked = read('mandolin.countIn') !== 'false';

let tune, setting, parsed, score, marker, buttons, prefs, practiceKey;
let parts, range, timeline, lastBar;
let request, listId, entryId;
let selecting = false;
let anchor = null;
let following = true;

function message(id, text = '', error = false) {
  const el = $(id);
  el.hidden = !text;
  el.textContent = text;
  el.classList.toggle('status-error', error);
}

function remember() {
  if (!practiceKey) return;
  prefs.bpm = player.tempo;
  prefs.loop = loop.checked;
  if (!write(practiceKey, JSON.stringify(prefs))) {
    message(options.open ? 'options-status' : 'warning', 'Practice settings could not be saved on this device.', true);
  }
}

const player = createPlaybackController({
  playBtn: $('play-btn'), restartBtn: $('restart-btn'), bpmInput: $('bpm-input'),
  soundToggle: $('sound-toggle'), scrubInput: $('scrub-input'), loopToggle: loop, countToggle: count,
  onPosition: showPosition, onTempo: remember, onError: err => message('warning', err, true),
});
$('slower').onclick = () => player.setTempo(player.tempo - 5);
$('faster').onclick = () => player.setTempo(player.tempo + 5);
loop.onchange = remember;
count.onchange = () => write('mandolin.countIn', String(count.checked));
$('done').onclick = () => options.close();
$('options-btn').onclick = () => {
  message('options-status');
  message('setlist-status');
  populateLists();
  partFields();
  options.showModal();
};

function newRequest() {
  request?.abort();
  request = new AbortController();
  return request.signal;
}

function closeTune() {
  player.load([], 80);
  options.close();
  tune = setting = parsed = score = practiceKey = null;
  canvas.replaceChildren();
  $('practice').hidden = true;
  $('follow').hidden = true;
  $('finder').hidden = false;
  $('setlist-nav').hidden = true;
  $('attribution').hidden = true;
  document.title = 'Tune Importer — Jam Tools';
  message('warning');
}

function clearLink() {
  listId = entryId = null;
  history.replaceState(null, '', location.pathname);
}

$('back-btn').onclick = () => {
  if (listId && $('setlist-nav-label').href) return location.assign($('setlist-nav-label').href);
  newRequest();
  closeTune();
  clearLink();
  message('status');
  $('search-input').focus();
};

$('search-form').onsubmit = async e => {
  e.preventDefault();
  const query = $('search-input').value.trim();
  if (!query) return;
  const signal = newRequest();
  closeTune();
  clearLink();
  $('results-list').replaceChildren();
  message('status', 'Searching…');
  try {
    const data = await sessionJSON('/tunes/search?q=' + encodeURIComponent(query) + '&format=json&perpage=25', signal);
    if (signal.aborted) return;
    message('status', data.tunes?.length ? '' : 'No tunes found for “' + query + '”.');
    for (const result of data.tunes || []) {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.className = 'result-item';
      const type = document.createElement('span');
      type.className = 'result-type';
      type.textContent = result.type;
      button.append(result.name, type);
      button.onclick = () => selectTune(result.id);
      li.append(button);
      $('results-list').append(li);
    }
  } catch (err) {
    if (!signal.aborted) message('status', 'Search failed. ' + err.message, true);
  }
};

$('search-input').disabled = false;
$('search-form').querySelector('button').disabled = false;

async function selectTune(id, preferredId) {
  const signal = newRequest();
  closeTune();
  message('status', 'Loading tune…');
  try {
    const data = await getTuneCached(id, signal);
    if (signal.aborted) return;
    tune = data;
    settings.replaceChildren(...tune.settings.map((s, i) => new Option(
      'Setting ' + (i + 1) + ' · ' + keyName(s.key), i)));
    const index = Math.max(0, tune.settings.findIndex(s => String(s.id) === String(preferredId)));
    settings.value = index;
    $('tune-name').textContent = tune.name;
    $('full-name').textContent = tune.name;
    $('tune-link').href = tuneURL(tune.id);
    $('finder').hidden = true;
    $('practice').hidden = false;
    document.title = tune.name + ' — Jam Tools';
    window.scrollTo(0, 0);
    loadSetting();
  } catch (err) {
    if (signal.aborted) return;
    closeTune();
    message('status', 'Could not open tune. ' + err.message, true);
  }
}

function loadSetting() {
  player.load([], 80);
  setting = tune.settings[Number(settings.value)];
  parsed = null;
  score = null;
  canvas.replaceChildren();
  message('warning');
  message('fingering');
  message('options-status');
  message('setlist-status');
  $('tune-info').textContent = [keyName(setting.key), tune.type, 'Setting ' + (settings.selectedIndex + 1)].join(' · ');
  attribution($('attribution'), tune, setting);
  refreshNavigation();
  try {
    const data = parseTuneAbc(setting.abc, { key: setting.key, type: tune.type });
    if (!data.events.some(e => e.type === 'note')) throw new Error('No melody found.');
    parsed = data;
  } catch (err) {
    message('warning', 'Cannot play this setting. Choose another in Options. ' + err.message, true);
    $('parts').replaceChildren();
    $('range-label').textContent = $('bar-label').textContent = '';
  }
  $('part-editor').hidden = !parsed;
  $('pick-bars').disabled = $('play-btn').disabled = !parsed;
  $('follow').hidden = true;
  if (!parsed) {
    practiceKey = null;
    return;
  }
  practiceKey = 'mandolin.practice.' + tune.id + '.' + (setting.id ?? settings.value);
  prefs = readJSON(practiceKey, {});
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) prefs = {};
  loop.checked = prefs.loop === true;
  $('beat-unit').textContent = parsed.beatLength === 0.375 ? '♩. BPM' : '♩ BPM';
  selecting = false;
  anchor = null;
  drawScore(false);
  partFields();
}

function drawScore(preserve, reschedule = false) {
  const inst = instrumentById(instrument.value);
  const staff = notation.value === 'staff';
  const { events, beatLength, keySignature: key, timeSignature: meter } = parsed;
  const midis = events.filter(e => e.type === 'note').map(e => e.midi);
  const { positions, globalShiftOctaves } = pickTabPositions(inst, midis);
  let i = 0, shifted = 0, skipped = 0;
  const music = events.map(e => {
    const ev = { ...e, kind: e.type };
    if (staff || e.type !== 'note') return ev;
    const pos = positions[i++];
    if (!pos) {
      skipped++;
      return { ...ev, kind: 'rest', midi: undefined };
    }
    if (pos.octaveShift) shifted++;
    return { ...ev, stringIndex: pos.stringIndex, fret: pos.fret, octaveShift: pos.octaveShift, soundingMidi: pos.midi };
  });
  const shift = globalShiftOctaves;
  message('octave-note', !staff && shift ? 'Tab plays ' + Math.abs(shift) + ' octave(s) ' +
    (shift < 0 ? 'lower' : 'higher') + ' than written.' : '');
  message('fingering', shifted || skipped ? shifted + ' notes moved by an octave, ' + skipped + ' skipped.' : '');

  const width = Math.max(250, pane.clientWidth - 4);
  score = renderScore(music, beatLength, width, { staff, numStrings: inst.strings.length, key, meter });
  canvas.style.width = width + 'px';
  canvas.innerHTML = score.svg;
  buttons = score.bars.map(bar => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bar-hit';
    b.dataset.bar = bar.number;
    b.setAttribute('aria-label', bar.number ? 'Bar ' + bar.number : 'Pickup');
    const { x, y, width, height } = bar.bounds;
    Object.assign(b.style, { left: x+'px', top: y+'px', width: width+'px', height: height+'px' });
    b.onclick = () => tapBar(bar.index);
    canvas.append(b);
    return b;
  });
  marker = document.createElement('div');
  marker.className = 'playhead';
  canvas.append(marker);
  parts = score.parts.map((part, j) => {
    const edit = prefs.edits?.[j];
    return validRange(edit) ? { ...part, ...edit, source: 'edited' } : part;
  });
  if (!validRange(prefs.custom)) delete prefs.custom;
  loadRange(preserve, reschedule);
}

function validRange(r) {
  return r && Number.isInteger(r.from) && Number.isInteger(r.to) &&
    r.from >= 0 && r.to < score.bars.length && r.from <= r.to;
}

function barLabel(r) {
  const from = score.bars[r.from].number;
  const to = score.bars[r.to].number;
  return from === to ? (from ? 'Bar ' + from : 'Pickup') : 'Bars ' + from + '–' + to;
}

function loadRange(preserve = false, reschedule = false) {
  range = prefs.active === 'custom' ? prefs.custom : parts[prefs.active];
  if (!validRange(range)) range = null;
  timeline = selectedTimeline(score, range);
  buttons[lastBar]?.classList.remove('current');
  lastBar = null;
  if (!preserve) follow(true);
  renderChoices();
  const meter = parsed.timeSignature;
  const beats = meter ? Math.round(meter.num / meter.den / parsed.beatLength) : 4;
  player.load(timeline, validTempo(prefs.bpm, parsed.suggestedBpm), { preserve, reschedule, count: beats });
}

function choose(active) {
  selecting = false;
  anchor = null;
  prefs.active = active;
  loop.checked = active !== 'all';
  loadRange();
  remember();
}

function renderChoices() {
  const row = $('parts');
  row.replaceChildren();
  function choice(name, id, selected) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.setAttribute('aria-pressed', String(selected && !selecting));
    b.onclick = () => choose(id);
    row.append(b);
  }
  choice(prefs.custom || parts.length > 2 ? 'All' : 'Full tune', 'all', !range);
  parts.forEach((part, index) => choice(part.label + (part.source === 'suggested' ? '?' : ''), index, part === range));
  if (prefs.custom) {
    const label = barLabel(prefs.custom);
    choice(label.replace(/^Bars? /, ''), 'custom', range === prefs.custom);
    row.lastChild.setAttribute('aria-label', label);
  }
  $('pick-bars').textContent = selecting ? 'Cancel' : 'Select bars';
  $('pick-bars').setAttribute('aria-pressed', String(selecting));
  $('follow').hidden = selecting || following;
  canvas.classList.toggle('selecting', selecting);
  const active = row.querySelector('[aria-pressed=true]');
  if (active) row.scrollLeft = Math.max(0, active.offsetLeft - row.offsetLeft + active.offsetWidth - row.clientWidth + 4);
  const sources = { label: 'Marked part', repeat: 'From repeats', suggested: 'Suggested', edited: 'Edited', custom: 'Custom loop' };
  $('range-label').textContent = selecting
    ? anchor == null ? 'Tap the first bar' : 'Tap last bar, or tap again for one'
    : range ? barLabel(range) + ' · ' + sources[range.source] : score.bars.length + ' bars · ' + (notation.value === 'staff' ? 'Staff' : instrumentById(instrument.value).name);
  buttons.forEach((button, i) => {
    const selected = !selecting && range && i >= range.from && i <= range.to;
    button.classList.toggle('in-range', !!selected);
    button.classList.toggle('anchor', i === anchor);
    button.setAttribute('aria-pressed', String(!!selected || i === anchor));
  });
  marker.hidden = selecting;
}

$('pick-bars').onclick = () => {
  player.pause();
  selecting = !selecting;
  anchor = null;
  renderChoices();
};
function tapBar(i) {
  if (selecting) {
    if (anchor == null) {
      anchor = i;
      renderChoices();
    } else {
      prefs.custom = { from: Math.min(anchor, i), to: Math.max(anchor, i), custom: true, source: 'custom' };
      choose('custom');
    }
    return;
  }
  if (range && (i < range.from || i > range.to)) choose('all');
  follow(true);
  player.seek(timeline.find(s => s.bar === i)?.beatStart ?? 0);
}

let lastSegment;
function showPosition(segment, beat, playing) {
  const bar = score.bars[segment.bar];
  if (lastBar !== bar.index) {
    buttons[lastBar]?.classList.remove('current');
    buttons[bar.index].classList.add('current');
    lastBar = bar.index;
    $('bar-label').textContent = bar.number ? 'Bar ' + bar.number : 'Pickup';
    if (following && !selecting) reveal(bar);
  }
  if (beat < 0) $('bar-label').textContent = 'Count ' + Math.ceil(-beat);
  else if ($('bar-label').textContent.startsWith('Count')) $('bar-label').textContent = bar.number ? 'Bar ' + bar.number : 'Pickup';
  if (playing && selecting) {
    selecting = false;
    anchor = null;
    renderChoices();
  }
  if (lastSegment !== segment) {
    positionMarker(marker, segment);
    lastSegment = segment;
  }
}
function reveal(bar) {
  const { y, height } = bar.bounds;
  const room = pane.clientHeight;
  const next = score.bars.find(b => b.bounds.y > y);
  const end = next ? next.bounds.y + next.bounds.height : y + height;
  const visibleEnd = end - y <= room ? end : y + height;
  if (y < pane.scrollTop || visibleEnd > pane.scrollTop + room) {
    // Align with a whole row when bringing a new phrase into view.
    const prior = score.bars.findLast(b => b.bounds.y < y);
    pane.scrollTop = prior && end - prior.bounds.y <= room ? prior.bounds.y : y;
  }
}
function follow(on) {
  following = on;
  $('follow').hidden = on || selecting;
  if (on && lastBar != null && score) reveal(score.bars[lastBar]);
}
for (const event of ['touchmove', 'wheel']) pane.addEventListener(event, () => {
  if (!selecting && pane.scrollHeight > pane.clientHeight) follow(false);
}, { passive: true });
$('follow').onclick = () => follow(true);

settings.onchange = loadSetting;
instrument.onchange = () => {
  write(INSTRUMENT_STORAGE_KEY, instrument.value);
  if (parsed) drawScore(true, true);
};
notation.onchange = () => {
  write(notationKey, notation.value);
  if (parsed) drawScore(true, true);
};
onResize(() => {
  if (parsed && score && Math.max(250, pane.clientWidth - 4) !== score.width) drawScore(true);
});

function partFields() {
  $('part-fields').replaceChildren();
  $('part-editor').hidden = !parsed || !parts.length;
  if (!parsed) return;
  for (const part of parts) {
    const row = document.createElement('div');
    for (const [name, value] of [['Part', part.label], ['First', score.bars[part.from].number], ['Last', score.bars[part.to].number]]) {
      const label = document.createElement('label');
      label.className = 'setting';
      label.textContent = name;
      const input = document.createElement('input');
      input.required = true;
      if (name !== 'Part') {
        input.type = 'number';
        input.min = score.bars[0].number;
        input.max = score.bars.at(-1).number;
        input.inputMode = 'numeric';
      } else input.maxLength = 32;
      input.value = value;
      label.append(input);
      row.append(label);
    }
    $('part-fields').append(row);
  }
}
$('edit-parts').onsubmit = e => {
  e.preventDefault();
  const first = score.bars[0].number;
  const edits = Array.from($('part-fields').children, row => {
    const [label, from, to] = row.querySelectorAll('input');
    return { label: label.value.trim(), from: Number(from.value) - first, to: Number(to.value) - first };
  });
  if (edits.some(r => !r.label || !validRange(r))) {
    message('options-status', 'Give each part a name and put its first bar before or at its last bar.', true);
    return;
  }
  prefs.edits = edits;
  applyParts();
};
$('reset-parts').onclick = () => { delete prefs.edits; applyParts(); };
function applyParts() {
  drawScore(false);
  partFields();
  message('options-status', 'Parts updated.');
  remember();
}

function populateLists(preferred = listSelect.value) {
  const lists = getSetLists();
  listSelect.replaceChildren(...lists.map(l => new Option(l.name, l.id)), new Option('+ New set list…', 'new'));
  if (lists.some(l => l.id === preferred)) listSelect.value = preferred;
  $('new-setlist-wrap').hidden = listSelect.value !== 'new';
}
listSelect.onchange = () => { $('new-setlist-wrap').hidden = listSelect.value !== 'new'; };
$('add-to-setlist-btn').onclick = () => {
  const ref = { tuneId: tune.id, settingId: setting.id, tuneName: tune.name, tuneType: tune.type, settingKey: setting.key };
  try {
    let name;
    if (listSelect.value === 'new') {
      const input = $('new-setlist-name');
      name = input.value.trim();
      if (!name) return message('setlist-status', 'Enter a list name first.', true);
      const created = createSetList(name, ref);
      populateLists(created.id);
      input.value = '';
    } else {
      name = listSelect.selectedOptions[0].textContent;
      addTuneToSetList(listSelect.value, ref);
    }
    message('setlist-status', 'Added to “' + name + '”.');
    refreshNavigation();
  } catch (err) {
    message('setlist-status', err.message, true);
  }
};

function refreshNavigation() {
  const query = new URLSearchParams({ tuneId: tune.id, settingId: setting.id });
  const list = listId && getSetList(listId);
  let index = -1;
  if (list) {
    const matches = t => t.tuneId === tune.id && t.settingId === setting.id;
    index = list.tunes.findIndex(t => matches(t) && t.entryId === entryId);
    if (index === -1) index = list.tunes.findIndex(matches);
  }
  $('setlist-nav').hidden = index < 0;
  $('back-btn').setAttribute('aria-label', list ? 'Back to set list' : 'Back to search');
  const label = $('setlist-nav-label');
  if (list) label.href = '../set-lists/index.html?listId=' + encodeURIComponent(listId);
  else label.removeAttribute('href');
  if (index >= 0) {
    entryId = list.tunes[index].entryId;
    query.set('listId', listId);
    query.set('entryId', entryId);
    label.textContent = list.name + ' · ' + (index + 1) + ' of ' + list.tunes.length;
    for (const [id, next] of [['setlist-prev-btn', index-1], ['setlist-next-btn', index+1]]) {
      const ref = list.tunes[next];
      $(id).disabled = !ref;
      $(id).onclick = () => {
        if (!ref) return;
        entryId = ref.entryId;
        selectTune(ref.tuneId, ref.settingId);
      };
    }
  }
  history.replaceState(null, '', '?' + query);
}

const params = new URLSearchParams(location.search);
listId = params.get('listId');
entryId = params.get('entryId');
if (params.get('tuneId')) selectTune(params.get('tuneId'), params.get('settingId'));
