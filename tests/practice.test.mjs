import { test } from 'node:test';
import assert from 'node:assert/strict';
import ABCJS from '../js/lib/abcjs-basic-min.js';
import { parseTuneAbc } from '../js/core/abc.js';
import { audioEvents } from '../js/core/audio.js';
import { renderScore, renderWrappedStaffSVG } from '../js/core/notation.js';
import { selectedTimeline } from '../js/core/form.js';
import { validTempo } from '../js/core/playback.js';
import { getSetList, moveTuneInSetList, addTuneToSetList } from '../js/core/setlists.js';
import { createChordSet } from '../js/core/chordsets.js';
import { findVoicings, parseChordName } from '../js/core/chords.js';
import { INSTRUMENTS } from '../js/core/fretboard.js';

globalThis.window = { ABCJS };
function score(body, width = 320) {
  const tune = parseTuneAbc(body, { key: 'Dmajor', type: 'reel' });
  const events = tune.events.map(e => ({ ...e, kind: e.type }));
  return renderScore(events, tune.beatLength, width, { staff: true, key: tune.keySignature, meter: tune.timeSignature });
}

test('explicit parts override inferred starts and can contain repeats', () => {
  const tune = score('P:Intro!D8||!P:A!|:E8:|F8||!P:B!G8|A8|');
  assert.deepEqual(tune.parts.map(p => [p.label,p.from,p.to]), [['Intro',0,0],['A',1,2],['B',3,4]]);
  assert.deepEqual(tune.order, [0,1,1,2,3,4]);
});

test('a pickup is bar zero and the opening repeat excludes it', () => {
  const tune = score('DE|:F8|G8:||:A8|B8:|');
  assert.deepEqual(tune.bars.map(b => b.number), [0,1,2,3,4]);
  assert.deepEqual(tune.parts.map(p => [p.label,p.from,p.to]), [['A',0,2],['B',3,4]]);
  assert.deepEqual(tune.order, [0,1,2,1,2,3,4,3,4]);
});

test('implicit repeat starts follow the previous repeat', () => {
  const tune = score('D8|E8:|F8|G8:|A8|B8:|');
  assert.deepEqual(tune.parts.map(p => p.label), ['A','B','C']);
  assert.deepEqual(tune.order, [0,1,0,1,2,3,2,3,4,5,4,5]);
});

test('alternate endings stay with their part and manual loops play the written range once', () => {
  const tune = score('|:D8|1 E8|F8:|2 G8|A8||!|:B8|c8:|');
  assert.deepEqual(tune.parts.map(p => [p.from,p.to]), [[0,4],[5,6]]);
  const first = selectedTimeline(tune, tune.parts[0]);
  assert.deepEqual(first.map(s => s.bar), [0,1,2,0,3,4]);
  const manual = selectedTimeline(tune, { custom: true, from: 2, to: 4 });
  assert.deepEqual(manual.map(s => s.bar), [2,3,4]);
  assert.equal(manual[0].beatStart, 0);
  assert.equal(manual.at(-1).beatEnd, 12);
  assert.equal(selectedTimeline(tune, { custom: true, from: 4, to: 4 }).length, 1);
});

test('measure count suggestions never change the performance', () => {
  const tune = score('D8|'.repeat(16));
  assert.deepEqual(tune.parts.map(p => p.source), ['suggested','suggested']);
  assert.equal(tune.timeline.length, 16);
  assert.equal(score('D8|'.repeat(11)).parts.length, 0);
  const repeated = score('|:' + 'D8|'.repeat(15) + 'D8:|');
  assert.deepEqual(repeated.parts.map(p => p.source), ['suggested','suggested']);
  assert.equal(repeated.timeline.length, 32);
});

test('a longer second ending stops at the next explicit section', () => {
  const tune = score('|:D8|1E8:|2F8|G8||!|:A8|B8:|');
  assert.deepEqual(tune.parts.map(p => [p.from,p.to]), [[0,3],[4,5]]);
  assert.deepEqual(tune.order, [0,1,0,2,3,4,5,4,5]);
});

test('an internal double bar suggests a split without inventing a repeat', () => {
  const tune = score('D8|E8||F8|G8|A8||');
  assert.deepEqual(tune.parts.map(p => [p.label,p.from,p.to,p.source]),
    [['A',0,1,'suggested'],['B',2,4,'suggested']]);
  assert.deepEqual(tune.order, [0,1,2,3,4]);
});

test('reflow keeps the beat order and every tap target inside its own row', () => {
  const tune = '|:DEFG ABCd|1 E8:|2 F8||!|:G8|ABcd efga:|';
  const small = score(tune, 288);
  const wide = score(tune, 640);
  const sequence = t => t.timeline.map(s => [s.bar,s.beatStart,s.beatEnd,s.midi]);
  assert.deepEqual(sequence(small), sequence(wide));
  for (const view of [small,wide]) {
    assert.doesNotMatch(view.svg, /NaN|undefined/);
    for (const {bounds} of view.bars) {
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= view.width);
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= view.height);
    }
  }
});

test('ties across barlines retain the accidental and one attack', () => {
  const tune = score('=F8-|F4 F4|');
  assert.deepEqual(tune.timeline.map(s => s.midi), [65,65,66]);
  assert.deepEqual(audioEvents(tune.timeline).map(s => [s.midi,s.beatEnd]), [[65,6],[66,8]]);
  assert.match(tune.svg, /class="tie"/);
});

test('an inline key change prints the altered pitch in the same bar', () => {
  const tune = score('F4 [K:C] F2 F2|');
  assert.deepEqual(tune.timeline.map(s => s.midi), [66,65,65]);
  assert.equal(tune.svg.match(/♮/g)?.length, 1);
});

test('a rest in a tuplet takes exactly one third of the beat', () => {
  const tune = score('(3DzF G2 A2 B2|');
  assert.ok(Math.abs(tune.totalBeats - 4) < 1e-8);
  assert.equal(tune.timeline[1].midi, undefined);
  assert.match(tune.svg, /class="tuplet"/);
});

test('scale staff wraps with a valid cursor for every pitch', () => {
  const view = renderWrappedStaffSVG(Array(20).fill({letter:'D',octave:4,midi:62}), 0.25, 280);
  assert.equal(view.timeline.length, 20);
  assert.ok(view.timeline.at(-1).rowTop > 0);
  assert.doesNotMatch(view.svg, /undefined|NaN/);
});

test('mandolin D cannot barre through the two open courses', () => {
  const { root, quality } = parseChordName('D');
  const d = findVoicings(INSTRUMENTS.mandolin, root, quality).find(v => v.frets.join('') === '2002');
  assert.equal(d.fingers, 2);
});

test('invalid tempo entries keep the last speed and valid entries are bounded', () => {
  assert.deepEqual(['', -5, 4, 80.1, 900].map(v => validTempo(v,72)), [72,72,20,80,300]);
});

test('legacy duplicate entries retain distinct identities through reordering', () => {
  const t = { tuneId: 10, settingId: 15 };
  let value = JSON.stringify([{ id: 'list', name: 'Test', tunes: [t,t] }]);
  globalThis.localStorage = { getItem: () => value, setItem: (_,next) => {value = next;} };
  const ids = () => getSetList('list').tunes.map(x => x.entryId);
  const before = ids();
  assert.notEqual(before[0], before[1]);
  moveTuneInSetList('list',0,1);
  assert.deepEqual(ids(), before.reverse());
  addTuneToSetList('list', t);
  assert.equal(new Set(ids()).size, 3);
  delete globalThis.localStorage;
});

test('set and chord saves report storage errors', () => {
  const list = [{ id:'one', name:'Set', tunes:[] }];
  globalThis.localStorage = {
    getItem: key => key === 'mandolin.setLists' ? JSON.stringify(list) : null,
    setItem() { throw new Error('no room'); },
  };
  assert.throws(() => addTuneToSetList('one', {tuneId:1}), /Could not save/);
  assert.throws(() => createChordSet('one'), /Could not save/);
  delete globalThis.localStorage;
});
