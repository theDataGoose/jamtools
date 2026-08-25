// Turns an abcjs-parsed tune into a flat, instrument-agnostic event stream:
// notes (with resolved MIDI pitch), rests, and bar lines. Isolates the
// abcjs-specific object shape so the rest of the app deals with plain data.
//
// v1 scope: first voice only, and only the top pitch of any chord - session
// tunes are overwhelmingly single-melody-line anyway. Ornaments/decorations
// (rolls, cuts, etc.) and ties are read but not specially rendered; ties are
// exposed as tieStart/tieEnd flags for a future pass to draw sustain marks.
import { LETTERS, midiNumber } from './notes.js';

function accidentalSymbol(acc) {
  if (acc === 'sharp') return '#';
  if (acc === 'flat') return 'b';
  if (acc === 'dblsharp') return '##';
  if (acc === 'dblflat') return 'bb';
  return '';
}

function letterOctaveFromDiatonicStep(step) {
  const letterIndex = ((step % 7) + 7) % 7;
  return { letter: LETTERS[letterIndex], octave: 4 + Math.floor(step / 7) };
}

export function extractEvents(tune) {
  const firstStaff = tune.lines.find((l) => l.staff)?.staff[0];
  const keyAccidentals = new Map();
  for (const a of firstStaff?.key?.accidentals || []) {
    keyAccidentals.set(a.note.toUpperCase(), a.acc);
  }
  // For a renderer to draw a proper key signature (the sharps/flats drawn
  // once, right after the clef), rather than only per-note accidentals.
  const keySignature = [...keyAccidentals.entries()].map(([letter, acc]) => ({
    letter,
    accidental: accidentalSymbol(acc),
  }));

  const events = [];
  let measureOverrides = new Map();
  let activeTripletMultiplier = 1;

  for (const line of tune.lines) {
    if (!line.staff) continue;
    for (const staff of line.staff) {
      const voice = staff.voices?.[0] || [];
      for (const el of voice) {
        if (el.el_type === 'bar') {
          measureOverrides = new Map();
          events.push({
            type: 'bar',
            barType: el.type,
            startEnding: el.startEnding || null,
          });
        } else if (el.el_type === 'note') {
          // abcjs only puts tripletMultiplier on a triplet's first note, so
          // track it across the group - lets the rhythm-glyph row show the
          // *written* note value (e.g. eighth) rather than the shorter
          // *sounding* duration a triplet actually plays for.
          if (el.startTriplet) activeTripletMultiplier = el.tripletMultiplier || 1;
          const notatedDuration = el.duration / activeTripletMultiplier;
          if (el.endTriplet) activeTripletMultiplier = 1;

          if (el.rest || !el.pitches?.length) {
            events.push({ type: 'rest', duration: el.duration, notatedDuration });
            continue;
          }
          const p = el.pitches[0];
          const { letter, octave } = letterOctaveFromDiatonicStep(p.pitch);
          const posKey = `${letter}${octave}`;

          // Two different things share the name "accidental" here: the
          // pitch that actually sounds (soundingAcc - has to account for the
          // key signature even when nothing is written on this particular
          // note) vs. what a renderer should draw a glyph for (displayAcc -
          // only when the ABC source explicitly wrote one). Conflating them
          // was why every key-signature-implied note got a redundant inline
          // "#"/"b" even once a proper key signature is drawn once at the
          // clef; only an explicit accidental (a real deviation, or a
          // courtesy restatement the transcriber chose to include) should
          // get a glyph of its own.
          let soundingAcc;
          let displayAcc = '';
          if (p.accidental) {
            soundingAcc = accidentalSymbol(p.accidental);
            displayAcc = soundingAcc;
            measureOverrides.set(posKey, soundingAcc);
          } else if (measureOverrides.has(posKey)) {
            soundingAcc = measureOverrides.get(posKey);
          } else if (keyAccidentals.has(letter)) {
            soundingAcc = accidentalSymbol(keyAccidentals.get(letter));
          } else {
            soundingAcc = '';
          }

          events.push({
            type: 'note',
            letter,
            accidental: displayAcc,
            octave,
            midi: midiNumber(letter, soundingAcc, octave),
            duration: el.duration,
            notatedDuration,
            tieStart: !!p.startTie,
            tieEnd: !!p.endTie,
            // abcjs already works out beam grouping from the ABC source's
            // own note-spacing - reusing that instead of re-deriving
            // meter-aware beat groups ourselves means beamed groups always
            // match what the original transcriber intended.
            startBeam: !!el.startBeam,
            endBeam: !!el.endBeam,
          });
        }
      }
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
  const body = abcBody.replace(/!/g, '\n');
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
