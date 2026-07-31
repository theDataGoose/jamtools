// Mandolin fretboard model: standard tuning, 4 courses, G3-D4-A4-E5 (like a violin).
import { midiNumber, noteFromMidi } from './notes.js';
import { buildScale } from './keys.js';

// Ordered low string to high string. Course names are conventional; each
// course is a doubled pair of unison (or octave, for low G/D on some sets)
// strings tuned to the same pitch, so we model one pitch per course.
export const STRINGS = [
  { name: 'G', openLetter: 'G', openAccidental: '', openOctave: 3 },
  { name: 'D', openLetter: 'D', openAccidental: '', openOctave: 4 },
  { name: 'A', openLetter: 'A', openAccidental: '', openOctave: 4 },
  { name: 'E', openLetter: 'E', openAccidental: '', openOctave: 5 },
];

// First-position range: frets 0-5 on each string. Because courses are tuned
// a fifth apart (7 semitones) and 5 frets only spans 5 semitones, this range
// never overlaps between adjacent strings - every pitch has exactly one
// fret/string position, so there's no fingering ambiguity to resolve for v1.
export const MAX_FRET = 5;

export function fretNote(stringIndex, fret) {
  const s = STRINGS[stringIndex];
  const openMidi = midiNumber(s.openLetter, s.openAccidental, s.openOctave);
  const note = noteFromMidi(openMidi + fret);
  return { ...note, stringIndex, fret, stringName: s.name };
}

// All 24 playable notes in the first-position range, sharp-spelled by default.
export function buildFullPool() {
  const pool = [];
  for (let s = 0; s < STRINGS.length; s++) {
    for (let fret = 0; fret <= MAX_FRET; fret++) {
      pool.push(fretNote(s, fret));
    }
  }
  return pool;
}

// Filters the pool to a key's diatonic notes and re-spells them to match
// that key's key signature (e.g. A# becomes Bb in a flat key).
export function buildPoolForKey(key) {
  const pool = buildFullPool();
  if (key.id === 'chromatic') return pool;

  const scale = buildScale(key);
  const spellingByPc = new Map(scale.map((d) => [d.pitchClass, d]));
  return pool
    .filter((n) => spellingByPc.has(n.pitchClass))
    .map((n) => {
      const spelling = spellingByPc.get(n.pitchClass);
      return { ...n, letter: spelling.letter, accidental: spelling.accidental };
    });
}

// Wider range for converting full tunes and multi-octave scale exercises,
// where a pitch typically has several valid fret/string options (unlike the
// flashcard tool's ambiguity-free first-position pool). 17 frets is a
// realistic ceiling for most mandolins and gives multi-octave scales enough
// headroom that a low-starting scale doesn't need to octave-shift its
// higher notes back down to fit.
export const FULL_MAX_FRET = 17;

const OPEN_MIDI = STRINGS.map((s) => midiNumber(s.openLetter, s.openAccidental, s.openOctave));

export function positionsForMidi(midi, maxFret = FULL_MAX_FRET) {
  const positions = [];
  for (let s = 0; s < OPEN_MIDI.length; s++) {
    const fret = midi - OPEN_MIDI[s];
    if (fret >= 0 && fret <= maxFret) positions.push({ stringIndex: s, fret });
  }
  return positions;
}

// Fingering picker for a melody line. Biased toward staying in low position
// (open strings / first few frets) above all else, since courses are tuned a
// fifth apart, so a pitch reachable high up one string is almost always
// reachable much lower down on the next string up - e.g. fret 9 on A is the
// same pitch as fret 2 on E. Comparing only against the previous note's fret
// (as an earlier version of this did) has no way to notice that: once a
// phrase drifts up one string, every subsequent note still looks locally
// "closest" to wherever the hand already is, so it never has a reason to
// jump back down to the open/low position on a higher string, even when
// that position is sitting right there. Weighting absolute fret height much
// more heavily than movement-from-the-previous-note fixes that: a lower
// fret wins unless the pitch genuinely isn't reachable down there, and
// movement/string-change only break ties between similarly-low options.
const FRET_HEIGHT_WEIGHT = 3;
const MOVEMENT_WEIGHT = 1;
const STRING_CHANGE_PENALTY = 0.5;

export function pickTabPositions(midiSequence, maxFret = FULL_MAX_FRET) {
  let prev = null;
  return midiSequence.map((midi) => {
    if (midi == null) {
      prev = null;
      return null;
    }

    let octaveShift = 0;
    let candidates = positionsForMidi(midi, maxFret);
    while (candidates.length === 0 && Math.abs(octaveShift) < 36) {
      octaveShift = octaveShift <= 0 ? -octaveShift + 12 : -octaveShift;
      candidates = positionsForMidi(midi + octaveShift, maxFret);
    }
    if (candidates.length === 0) {
      prev = null;
      return null; // genuinely unplayable; caller should flag this to the user
    }

    let best = candidates[0];
    let bestScore = Infinity;
    for (const c of candidates) {
      const movement = prev ? Math.abs(c.fret - prev.fret) : 0;
      const stringChange = prev && c.stringIndex !== prev.stringIndex ? STRING_CHANGE_PENALTY : 0;
      const score = c.fret * FRET_HEIGHT_WEIGHT + movement * MOVEMENT_WEIGHT + stringChange;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    prev = best;
    return { ...best, octaveShift };
  });
}
