// Fretboard model for whichever instrument is selected: standard mandolin
// (4 courses, tuned in fifths, G3-D4-A4-E5 like a violin) or standard guitar
// (6 strings, tuned in fourths except the G-B major third, E2-A2-D3-G3-B3-E4).
// All fretboard math below takes an `instrument` object (one of INSTRUMENTS'
// values) rather than assuming a fixed string count, so callers pick an
// instrument once and every function here follows it.
import { midiNumber, noteFromMidi } from './notes.js';
import { buildScale, scaleNoteSequence } from './keys.js';

export const INSTRUMENTS = {
  mandolin: {
    id: 'mandolin',
    name: 'Mandolin',
    // Course names are conventional; each course is a doubled pair of unison
    // (or octave, for low G/D on some sets) strings tuned to the same pitch,
    // so we model one pitch per course.
    strings: [
      { name: 'G', openLetter: 'G', openAccidental: '', openOctave: 3 },
      { name: 'D', openLetter: 'D', openAccidental: '', openOctave: 4 },
      { name: 'A', openLetter: 'A', openAccidental: '', openOctave: 4 },
      { name: 'E', openLetter: 'E', openAccidental: '', openOctave: 5 },
    ],
    // First-position range: frets 0-5. Because courses are tuned a fifth
    // apart (7 semitones) and 5 frets only spans 5 semitones, this range
    // never overlaps between adjacent strings - every pitch in it has
    // exactly one fret/string position, so a flashcard's "correct" answer
    // is unambiguous.
    maxFret: 5,
    // Wider range for converting full tunes and multi-octave scale
    // exercises, where a pitch typically has several valid fret/string
    // options. 17 frets is a realistic ceiling for most mandolins.
    fullMaxFret: 17,
  },
  guitar: {
    id: 'guitar',
    name: 'Guitar',
    strings: [
      { name: 'E', openLetter: 'E', openAccidental: '', openOctave: 2 },
      { name: 'A', openLetter: 'A', openAccidental: '', openOctave: 2 },
      { name: 'D', openLetter: 'D', openAccidental: '', openOctave: 3 },
      { name: 'G', openLetter: 'G', openAccidental: '', openOctave: 3 },
      { name: 'B', openLetter: 'B', openAccidental: '', openOctave: 3 },
      { name: 'E', openLetter: 'E', openAccidental: '', openOctave: 4 },
    ],
    // Standard "open position": frets 0-4. Unlike the mandolin's fifths,
    // most adjacent guitar strings are a fourth apart (5 semitones), so this
    // range still doesn't overlap them - except the G-B pair, a major third
    // (4 semitones) apart, where fret 4 on G lands on the same pitch as
    // open B. That one-pitch overlap is harmless (real guitarists learn
    // that exact equivalence early) and not worth shrinking the whole
    // range over.
    maxFret: 4,
    // Guitar necks commonly run to 19+ frets; 15 comfortably covers the
    // range a beginner-to-intermediate player would actually use for
    // converting a tune or running a multi-octave scale.
    fullMaxFret: 15,
  },
};

export const DEFAULT_INSTRUMENT = INSTRUMENTS.mandolin;

export function instrumentById(id) {
  return INSTRUMENTS[id] || DEFAULT_INSTRUMENT;
}

// Shared across every tool, rather than per-tool, since which instrument
// you're holding isn't really a per-exercise setting the way a key or tempo
// is - picking "Guitar" once should stick everywhere.
export const INSTRUMENT_STORAGE_KEY = 'mandolin.instrument';

export function fretNote(instrument, stringIndex, fret) {
  const s = instrument.strings[stringIndex];
  const openMidi = midiNumber(s.openLetter, s.openAccidental, s.openOctave);
  const note = noteFromMidi(openMidi + fret);
  return { ...note, stringIndex, fret, stringName: s.name };
}

// All playable notes in the instrument's first-position range, sharp-spelled
// by default.
export function buildFullPool(instrument) {
  const pool = [];
  for (let s = 0; s < instrument.strings.length; s++) {
    for (let fret = 0; fret <= instrument.maxFret; fret++) {
      pool.push(fretNote(instrument, s, fret));
    }
  }
  return pool;
}

// Filters the pool to a key's diatonic notes and re-spells them to match
// that key's key signature (e.g. A# becomes Bb in a flat key).
export function buildPoolForKey(instrument, key) {
  const pool = buildFullPool(instrument);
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

function openMidisFor(instrument) {
  return instrument.strings.map((s) => midiNumber(s.openLetter, s.openAccidental, s.openOctave));
}

export function positionsForMidi(instrument, midi, maxFret = instrument.fullMaxFret) {
  const openMidi = openMidisFor(instrument);
  const positions = [];
  for (let s = 0; s < openMidi.length; s++) {
    const fret = midi - openMidi[s];
    if (fret >= 0 && fret <= maxFret) positions.push({ stringIndex: s, fret });
  }
  return positions;
}

// Fingering picker for a melody line. Biased toward staying in low position
// (open strings / first few frets) above all else - once a phrase drifts up
// one string, comparing only against the previous note's fret (as an
// earlier version of this did) has no way to notice that a much lower
// position is available on a neighboring string, since every subsequent
// note still looks locally "closest" to wherever the hand already is.
// Weighting absolute fret height much more heavily than movement-from-the-
// previous-note fixes that: a lower fret wins unless the pitch genuinely
// isn't reachable down there, and movement/string-change only break ties
// between similarly-low options. Works the same way for guitar's
// overlapping-position fretboard as it does for the mandolin's
// non-overlapping one.
const FRET_HEIGHT_WEIGHT = 3;
const MOVEMENT_WEIGHT = 1;
const STRING_CHANGE_PENALTY = 0.5;

// Finds the best string/fret for one note against the running "prev"
// position (for the movement/string-change part of the score), searching
// progressively further octaves if the note doesn't fit as given - e.g. a
// pitch outside even a wide fretboard's range on this particular
// instrument. Returns null only when nothing is found within +/-36
// semitones, which should only happen for a genuinely extreme pitch.
function bestPositionFor(instrument, midi, maxFret, prev) {
  let octaveShift = 0;
  let candidates = positionsForMidi(instrument, midi, maxFret);
  while (candidates.length === 0 && Math.abs(octaveShift) < 36) {
    octaveShift = octaveShift <= 0 ? -octaveShift + 12 : -octaveShift;
    candidates = positionsForMidi(instrument, midi + octaveShift, maxFret);
  }
  if (candidates.length === 0) return null;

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
  return { stringIndex: best.stringIndex, fret: best.fret, midi: midi + octaveShift, perNoteOctaveShift: octaveShift, score: bestScore };
}

// Fingers the whole sequence with every note additionally shifted by a
// fixed number of semitones (always a multiple of 12, so the melody's
// actual notes/key are untouched - only its register), and totals up the
// fingering cost so callers can compare it against other shifts.
function attemptSequence(instrument, midiSequence, maxFret, globalShift) {
  let prev = null;
  let totalCost = 0;
  let unplayableCount = 0;
  let rescueCount = 0; // notes needing an *individual* shift beyond globalShift - see pickTabPositions
  const positions = midiSequence.map((midi) => {
    if (midi == null) {
      prev = null;
      return null;
    }
    const found = bestPositionFor(instrument, midi + globalShift, maxFret, prev);
    if (!found) {
      unplayableCount++;
      prev = null;
      return null;
    }
    if (found.perNoteOctaveShift !== 0) rescueCount++;
    prev = found;
    totalCost += found.score;
    return { stringIndex: found.stringIndex, fret: found.fret, midi: found.midi, octaveShift: found.perNoteOctaveShift };
  });
  return { positions, totalCost, unplayableCount, rescueCount };
}

// Whole-tune register shifts to try, beyond playing it exactly as written
// (0). A fiddle/mandolin-register tune often only has valid fret positions
// high up a guitar's neck, since a guitar's open strings sit roughly an
// octave below a mandolin's - shifting the WHOLE tune down (or up) by an
// octave, rather than any individual note, keeps its melodic contour
// perfectly intact while landing it back in a comfortable position, the
// same choice a guitarist would make by ear.
const GLOBAL_SHIFT_CANDIDATES = [0, -12, -24, 12, 24];

// Returns { positions, globalShiftOctaves }: `positions` is the same
// per-note {stringIndex, fret, midi, octaveShift} array previous versions
// of this function returned directly (octaveShift here is only the rare
// per-note emergency case - see bestPositionFor), and `globalShiftOctaves`
// reports whichever whole-tune register shift (in octaves, 0 if none) won
// out, so a caller can tell the user "shown an octave lower" rather than
// mislabeling every note as individually forced.
export function pickTabPositions(instrument, midiSequence, maxFret = instrument.fullMaxFret) {
  let best = null;
  for (const globalShift of GLOBAL_SHIFT_CANDIDATES) {
    const attempt = attemptSequence(instrument, midiSequence, maxFret, globalShift);
    // A shift that needs even one note individually rescued to a different
    // octave than the rest defeats the whole point of a *whole-tune* shift -
    // it's exactly the jarring, contour-breaking per-note jump this search
    // exists to avoid (e.g. shifting a wide-ranging tune down two octaves
    // might push its lowest notes below the instrument's lowest open
    // string, even though its highest notes fit beautifully). Reject those
    // outright, the same as fully unplayable, unless nothing does better.
    if (attempt.unplayableCount > 0 || attempt.rescueCount > 0) continue;
    if (!best || attempt.totalCost < best.totalCost) best = { ...attempt, globalShift };
  }

  if (!best) {
    // Nothing achieved a perfectly clean shift - fall back to whichever
    // candidate rescues the fewest individual notes (least contour damage),
    // among those that are at least fully playable.
    for (const globalShift of GLOBAL_SHIFT_CANDIDATES) {
      const attempt = attemptSequence(instrument, midiSequence, maxFret, globalShift);
      if (attempt.unplayableCount > 0) continue;
      if (!best || attempt.rescueCount < best.rescueCount) best = { ...attempt, globalShift };
    }
  }

  // Every candidate left something entirely unplayable (an implausibly wide
  // range) - fall back to the plain unshifted attempt so callers still get
  // whichever notes genuinely fit, rather than nothing.
  if (!best) best = { ...attemptSequence(instrument, midiSequence, maxFret, 0), globalShift: 0 };

  return { positions: best.positions, globalShiftOctaves: best.globalShift / 12 };
}


// A scale must keep every interval. The general tune picker can rescue
// individual notes by moving octaves, which would break this exercise.
export function scaleExercise(instrument, tonic, type, octaves) {
  const opens = openMidisFor(instrument);
  const floor = opens[0];
  const ceiling = opens.at(-1) + instrument.fullMaxFret;
  const start = scaleNoteSequence(tonic, type, { floor })[0].midi;
  const maxOctaves = Math.floor((ceiling - start) / 12);
  const numOctaves = Math.max(1, Math.min(maxOctaves, octaves));
  const notes = scaleNoteSequence(tonic, type, { floor, numOctaves });
  const positions = attemptSequence(instrument, notes.map(n => n.midi), instrument.fullMaxFret, 0).positions;
  return { notes, positions, numOctaves, maxOctaves };
}
