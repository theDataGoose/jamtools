// From the repository root run node --test tests/*.test.mjs
// Uses the bundled abcjs. No network, browser, storage or application writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = name => import(pathToFileURL(resolve('js', name)).href);
globalThis.window = { ABCJS: (await load('lib/abcjs-basic-min.js')).default };
const { parseTuneAbc } = await load('core/abc.js');
const { renderWrappedPitchedStaffSVG, renderWrappedTabSVG } = await load('core/notation.js');
const { midiNumber } = await load('core/notes.js');
const { INSTRUMENTS, pickTabPositions, fretNote, scaleExercise } = await load('core/fretboard.js');
const { SCALE_TYPES, TONICS, scaleMidiSequence } = await load('core/keys.js');
const { CHORD_ROOTS, CHORD_QUALITIES, findVoicings, voicingMidis } = await load('core/chords.js');
const mando = INSTRUMENTS.mandolin;

function tune(abc, type = 'reel', key = 'Dmajor') {
  const parsed = parseTuneAbc(abc, { key, type });
  const { events, beatLength, keySignature, timeSignature } = parsed;
  const notes = events.filter(e => e.type === 'note');
  const { positions } = pickTabPositions(mando, notes.map(e => e.midi));
  let i = 0;
  const data = events.map(e => {
    const ev = { ...e, kind: e.type };
    if (ev.kind !== 'note') return ev;
    const pos = positions[i++];
    return { ...ev, fret: pos.fret, stringIndex: pos.stringIndex, soundingMidi: pos.midi };
  });
  return {
    notes,
    tab: renderWrappedTabSVG(data, beatLength, 407, true, 4),
    staff: renderWrappedPitchedStaffSVG(data, beatLength, 407, keySignature, timeSignature),
  };
}

test('GDAE open courses sound G3 D4 A4 E5', () => {
  assert.deepEqual([0, 1, 2, 3].map(s => fretNote(mando, s, 0).midi), [55, 62, 69, 76]);
});

test('all generated mandolin voicings include the required chord tones', () => {
  for (const root of CHORD_ROOTS) for (const quality of CHORD_QUALITIES) {
    const name = root.id + quality.id;
    const voicings = findVoicings(mando, root, quality);
    assert.ok(voicings.length, name);
    for (const v of voicings) {
      const pcs = voicingMidis(mando, v.frets).map(n => (n - midiNumber(root.letter, root.accidental, 0) + 120) % 12);
      for (const tone of quality.tones) {
        if (!quality.optional.includes(tone.semi)) assert.ok(pcs.includes(tone.semi), name);
      }
      for (const pc of pcs) assert.ok(quality.tones.some(t => t.semi === pc), name);
    }
  }
});

test('one ordinary jig bar takes two dotted-quarter beats', () => {
  const { tab, staff } = tune('DEF ABc|', 'jig');
  for (const view of [tab, staff]) assert.ok(Math.abs(view.totalBeats - 2) < 1e-8);
});

test('tuplet playback fits the written meter in both views', () => {
  const { tab, staff } = tune('(3DEF G2 A2 B2|');
  assert.deepEqual([tab.totalBeats, staff.totalBeats].map(n => +n.toFixed(8)), [4, 4]);
});

test('a triplet of eighth notes retains its written eighth-note values', () => {
  const { notes } = tune('(3DEF G2 A2 B2|');
  assert.deepEqual(notes.slice(0, 3).map(n => n.notatedDuration), [1/8, 1/8, 1/8]);
});

test('D major natural override expires at the bar line', () => {
  assert.deepEqual(tune('F =F F F | F4').notes.map(n => n.midi), [66, 65, 65, 65, 66]);
});

test('staff prints the natural when F sharp is cancelled in D major', () => {
  const { staff } = tune('F =F F F | F4');
  assert.ok(/♮|&#9838;|&#x266[eE];/.test(staff.svg), 'missing natural sign');
});

test('C flat 4 and B sharp 3 sound in the adjacent octave', () => {
  assert.deepEqual([midiNumber('C', 'b', 4), midiNumber('B', '#', 3)], [59, 60]);
});

test('an inline switch from D major to C major changes F sharp to F natural', () => {
  const { notes } = tune('F8 | [K:C] F8 |');
  assert.deepEqual(notes.map(n => n.midi), [66, 65]);
});

test('the documented top note of a chord is selected regardless of input order', () => {
  const { notes } = tune('[DFA] [AFD]');
  assert.deepEqual(notes.map(n => n.midi), [69, 69]);
});

// Playback acceptance checks. If the playback order is moved out of the
// renderer, point these two tests at the resulting performance timeline.
test('a repeated 4/4 measure lasts eight beats', () => {
  const { tab, staff } = tune('|:D2 E2 F2 G2:|');
  assert.deepEqual([tab.totalBeats, staff.totalBeats], [8, 8]);
});

test('first and second endings sound on separate passes', () => {
  const { staff } = tune('|:D8|1 E8:|2 F8||');
  assert.deepEqual(staff.timeline.map(s => s.midi), [62, 64, 62, 66]);
});

test('a phone-width staff does not leave an opening repeat on an empty row', () => {
  const { staff } = tune('|:DEFG ABcd|DEFG A2 d2:|');
  assert.equal(staff.timeline[0].rowTop, 0);
});

test('phone-width tab keeps ending numbers within the SVG', () => {
  const { tab } = tune('|:DEFG ABcd|1DEFG A2 d2:|2ABAG FED2||');
  const width = Number(tab.svg.match(/viewBox="0 0 ([\d.]+)/)[1]);
  const labels = Array.from(tab.svg.matchAll(/<text x="([\d.]+)"[^>]*class="ending-label"/g), m => Number(m[1]));
  assert.equal(labels.length, 2);
  for (const x of labels) assert.ok(x < width, 'ending starts at ' + x.toFixed(2) + ' in a width of ' + width);
});

for (const instrument of Object.values(INSTRUMENTS)) {
  for (const octaves of [1, 2, 3]) {
    test(instrument.name + ' preserves intervals for ' + octaves + ' requested octave(s)', () => {
      for (const tonic of TONICS) for (const type of SCALE_TYPES) {
        const { notes, positions, numOctaves } = scaleExercise(instrument, tonic, type, octaves);
        const played = positions.map(p => fretNote(instrument, p.stringIndex, p.fret).midi);
        const floor = fretNote(instrument, 0, 0).midi;
        const ceiling = fretNote(instrument, instrument.strings.length-1, instrument.fullMaxFret).midi;
        const expected = scaleMidiSequence(tonic, type, { numOctaves, floor });
        assert.equal(numOctaves, Math.min(octaves, Math.floor((ceiling - expected[0]) / 12)));
        assert.deepEqual(played, expected);
        assert.deepEqual(notes.map(n => midiNumber(n.letter, n.accidental, n.octave)), expected);
      }
    });
  }
}
