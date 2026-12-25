// Turns an abcjs-parsed tune into a flat, instrument-agnostic event stream:
// notes (with resolved MIDI pitch), rests, and bar lines. Isolates the
// abcjs-specific object shape so the rest of the app deals with plain data.
//
// v1 scope: first voice only, and only the top pitch of any chord - session
// tunes are overwhelmingly single-melody-line anyway. Ornaments/decorations
// (rolls, cuts, etc.) are omitted. Keep ties for playback and engraving.
import { LETTERS, midiNumber } from './notes.js';

function accidentalSymbol(acc) {
  if (acc === 'sharp') return '#';
  if (acc === 'flat') return 'b';
  if (acc === 'dblsharp') return '##';
  if (acc === 'dblflat') return 'bb';
  if (acc === 'natural') return 'natural';
  return '';
}

function letterOctaveFromDiatonicStep(step) {
  const letterIndex = ((step % 7) + 7) % 7;
  return { letter: LETTERS[letterIndex], octave: 4 + Math.floor(step / 7) };
}

function signature(key) {
  return (key?.accidentals || []).filter(a => a.acc !== 'natural')
    .map(a => ({ letter: a.note.toUpperCase(), accidental: accidentalSymbol(a.acc) }));
}

export function extractEvents(tune) {
  const events = [];
  const keySignature = signature(tune.lines.find(l => l.staff)?.staff[0]?.key);
  let activeKey = keySignature;
  const overrides = new Map();
  let multiplier = 1;
  let part = null;
  let tied = null;
  function changeKey(key) {
    const next = signature(key);
    if (JSON.stringify(next) !== JSON.stringify(activeKey)) {
      activeKey = next;
      overrides.clear();
    }
  }

  for (const line of tune.lines) {
    const staff = line.staff?.[0];
    if (!staff) continue;
    if (staff.key) changeKey(staff.key);
    for (const el of staff.voices?.[0] || []) {
      if (el.el_type === 'part') part = el.title?.trim();
      if (el.el_type === 'key') changeKey(el);
      if (el.el_type === 'bar') {
        overrides.clear();
        events.push({ type: 'bar', barType: el.type, startEnding: el.startEnding || null });
      }
      if (el.el_type !== 'note') continue;
      // parseOnly supplies written values. Apply the ratio to every member,
      // including rests, through the final note of the tuplet.
      if (el.startTriplet) multiplier = el.tripletMultiplier || 1;
      const rhythm = {
        duration: el.duration * multiplier, notatedDuration: el.duration,
        tuplet: el.startTriplet, endTuplet: el.endTriplet,
        part, keySignature: activeKey,
      };
      part = null;
      if (el.endTriplet) multiplier = 1;
      if (el.rest || !el.pitches?.length) {
        events.push({ type: 'rest', ...rhythm });
        tied = null;
        continue;
      }

      const pitches = el.pitches.map(p => {
        const { letter, octave } = letterOctaveFromDiatonicStep(p.pitch);
        const accidental = accidentalSymbol(p.accidental);
        if (accidental) overrides.set(p.pitch, accidental);
        const sounding = overrides.get(p.pitch) ?? activeKey.find(a => a.letter === letter)?.accidental;
        const midi = p.endTie && tied?.pitch === p.pitch && !accidental
          ? tied.midi : midiNumber(letter, sounding, octave);
        return { pitch: p.pitch, letter, octave, accidental, midi, tieStart: !!p.startTie, tieEnd: !!p.endTie };
      });
      const top = pitches.reduce((a, b) => a.midi >= b.midi ? a : b);
      tied = top.tieStart ? top : null;
      events.push({ type: 'note', ...rhythm, ...top, startBeam: !!el.startBeam, endBeam: !!el.endBeam });
    }
  }
  return { events, keySignature };
}

// thesession.org's API hands back only a tune *body* - no X:/K:/M:/L:
// header fields at all, and it marks its own line breaks with a bare "!"
// rather than a real newline. Both of those are silently dangerous fed
// straight to abcjs: with no K: field it defaults to C major with zero
// accidentals (so e.g. an E dorian tune's key-signature F#/C# come out
// natural instead), and it parses a standalone "!" as an old-style
// decoration delimiter, swallowing every note up to the next "!" into a
// discarded "unknown decoration" string instead of registering them as
// notes at all. Reconstructing a minimal valid header from `setting.key`
// and the tune's rhythm type (for a meter/unit-length default it can
// otherwise only guess at) and turning "!" back into real line breaks
// fixes both without needing to touch anything downstream.
const METER_BY_TYPE = {
  jig: 'M:6/8\nL:1/8',
  'slip jig': 'M:9/8\nL:1/8',
  polka: 'M:2/4\nL:1/8',
  slide: 'M:12/8\nL:1/8',
  waltz: 'M:3/4\nL:1/8',
  mazurka: 'M:3/4\nL:1/8',
  'three-two': 'M:3/2\nL:1/8',
};

function buildFullAbc(abcBody, { key, type } = {}) {
  const meterLines = METER_BY_TYPE[type] || 'M:4/4\nL:1/8';
  const keyLine = `K:${key || 'C'}`;
  const body = abcBody.replace(/!/g, '\n').replace(/\n+/g, '\n').trim();
  return `X:1\n${meterLines}\n${keyLine}\n${body}`;
}

export function parseTuneAbc(abcString, settingInfo) {
  const tunes = window.ABCJS.parseOnly(buildFullAbc(abcString, settingInfo));
  if (!tunes.length) throw new Error('Could not parse this ABC notation.');
  const tune = tunes[0];
  const { events, keySignature } = extractEvents(tune);
  const meter = tune.getMeterFraction ? tune.getMeterFraction() : null;
  return {
    events,
    keySignature,
    // Real notation always states a meter; the staff renderer draws this
    // once at the head of the first system.
    timeSignature: meter && meter.num && meter.den ? { num: meter.num, den: meter.den } : null,
    // beatLength is a fraction-of-whole-note, e.g. 0.25 for a 4/4 reel's
    // quarter-note beat, 0.375 for a 6/8 jig's dotted-quarter beat. BPM is
    // already expressed in that same beat unit (abcjs converts a Q: field
    // written against a different note value), so (duration / beatLength)
    // gives "beats" independent of tempo - letting playback tempo change
    // live without re-deriving anything from the ABC.
    beatLength: tune.getBeatLength(),
    suggestedBpm: Math.round(tune.getBpm()),
  };
}
