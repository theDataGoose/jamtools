// Major-key definitions and diatonic scale generation.
import { LETTERS, pitchClass, midiNumber, noteFromMidi } from './notes.js';

const LETTER_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const MAJOR_INTERVALS = [0, 2, 4, 5, 7, 9, 11];

// Ordered roughly around the circle of fifths so the dropdown reads naturally.
export const KEYS = [
  { id: 'chromatic', name: 'No specific key (chromatic)' },
  { id: 'C', name: 'C major', tonicLetter: 'C', tonicAccidental: '' },
  { id: 'G', name: 'G major', tonicLetter: 'G', tonicAccidental: '' },
  { id: 'D', name: 'D major', tonicLetter: 'D', tonicAccidental: '' },
  { id: 'A', name: 'A major', tonicLetter: 'A', tonicAccidental: '' },
  { id: 'E', name: 'E major', tonicLetter: 'E', tonicAccidental: '' },
  { id: 'B', name: 'B major', tonicLetter: 'B', tonicAccidental: '' },
  { id: 'F#', name: 'F♯ major', tonicLetter: 'F', tonicAccidental: '#' },
  { id: 'F', name: 'F major', tonicLetter: 'F', tonicAccidental: '' },
  { id: 'Bb', name: 'B♭ major', tonicLetter: 'B', tonicAccidental: 'b' },
  { id: 'Eb', name: 'E♭ major', tonicLetter: 'E', tonicAccidental: 'b' },
  { id: 'Ab', name: 'A♭ major', tonicLetter: 'A', tonicAccidental: 'b' },
  { id: 'Db', name: 'D♭ major', tonicLetter: 'D', tonicAccidental: 'b' },
];

// Returns the 7 diatonic degrees of a major key as { letter, accidental, pitchClass }.
export function buildScale(key) {
  const startIndex = LETTERS.indexOf(key.tonicLetter);
  const tonicPc = pitchClass(key.tonicLetter, key.tonicAccidental);
  const scale = [];
  for (let i = 0; i < 7; i++) {
    const letter = LETTERS[(startIndex + i) % 7];
    const targetPc = (tonicPc + MAJOR_INTERVALS[i]) % 12;
    let diff = targetPc - LETTER_SEMITONE[letter];
    if (diff > 6) diff -= 12;
    if (diff < -6) diff += 12;
    const accidental = diff === 1 ? '#' : diff === -1 ? 'b' : diff === 2 ? '##' : diff === -2 ? 'bb' : '';
    scale.push({ letter, accidental, pitchClass: targetPc });
  }
  return scale;
}

export function keyById(id) {
  return KEYS.find((k) => k.id === id) || KEYS[0];
}

// --- Scale Practice's tonic + mode model -----------------------------------
// Kept separate from KEYS/buildScale above (which stay major-only, used by
// the flashcard and ear-training note pools) since Scale Practice needs the
// tonic pitch and the scale type to vary independently.

export const TONICS = [
  { id: 'C', name: 'C', letter: 'C', accidental: '' },
  { id: 'G', name: 'G', letter: 'G', accidental: '' },
  { id: 'D', name: 'D', letter: 'D', accidental: '' },
  { id: 'A', name: 'A', letter: 'A', accidental: '' },
  { id: 'E', name: 'E', letter: 'E', accidental: '' },
  { id: 'B', name: 'B', letter: 'B', accidental: '' },
  { id: 'F#', name: 'F♯', letter: 'F', accidental: '#' },
  { id: 'F', name: 'F', letter: 'F', accidental: '' },
  { id: 'Bb', name: 'B♭', letter: 'B', accidental: 'b' },
  { id: 'Eb', name: 'E♭', letter: 'E', accidental: 'b' },
  { id: 'Ab', name: 'A♭', letter: 'A', accidental: 'b' },
  { id: 'Db', name: 'D♭', letter: 'D', accidental: 'b' },
];

export function tonicById(id) {
  return TONICS.find((t) => t.id === id) || TONICS[0];
}

// Each mode's own semitone intervals from its tonic. These aren't derived by
// "rotating" MAJOR_INTERVALS at generation time - they're just each mode's
// well-known interval pattern, which is simpler and clearer to read here
// than reconstructing it.
export const SCALE_TYPES = [
  { id: 'major', name: 'Major (Ionian)', intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'dorian', name: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'phrygian', name: 'Phrygian', intervals: [0, 1, 3, 5, 7, 8, 10] },
  { id: 'lydian', name: 'Lydian', intervals: [0, 2, 4, 6, 7, 9, 11] },
  { id: 'mixolydian', name: 'Mixolydian', intervals: [0, 2, 4, 5, 7, 9, 10] },
  { id: 'minor', name: 'Minor (Aeolian)', intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'locrian', name: 'Locrian', intervals: [0, 1, 3, 5, 6, 8, 10] },
  { id: 'chromatic', name: 'Chromatic', intervals: Array.from({ length: 12 }, (_, i) => i) },
];

export function scaleTypeById(id) {
  return SCALE_TYPES.find((s) => s.id === id) || SCALE_TYPES[0];
}

// Lowest MIDI note at or above G3 (the mandolin's lowest open string) whose
// pitch class matches - i.e. "the lowest this tonic can start," rather than
// always anchoring at some arbitrary fixed octave regardless of key.
function lowestOccurrence(pitchClassValue, floor = 55) {
  for (let m = floor; m < floor + 12; m++) {
    if (((m % 12) + 12) % 12 === pitchClassValue) return m;
  }
  return floor;
}

// One ascending pass worth of {interval-from-tonic, degree-index} pairs,
// covering `numOctaves` octaves plus the final top-octave note. degreeIndex
// is which of the scale's own letters/steps this is (0-6, cycling every
// octave) - shared by scaleMidiSequence and scaleNoteSequence so both stay
// in exact sync with each other.
function buildScaleSteps(scaleType, numOctaves) {
  const perOctave = scaleType.intervals;
  const steps = [];
  for (let oct = 0; oct < numOctaves; oct++) {
    perOctave.forEach((iv, degreeIndex) => steps.push({ interval: iv + 12 * oct, degreeIndex }));
  }
  steps.push({ interval: 12 * numOctaves, degreeIndex: 0 });
  return steps;
}

// Ascending then descending MIDI sequence for `tonic` in `scaleType`, over
// `numOctaves` octaves. Starts as low as the tonic can go by default (pass
// lowest: false to anchor at octave 4 instead) so e.g. A major doesn't
// always start on the open A string when a lower A is reachable on the G
// string. `core/fretboard.js`'s position-picker handles turning whatever
// comes out of this into fret positions.
export function scaleMidiSequence(tonic, scaleType, { numOctaves = 1, lowest = true, floor = 55 } = {}) {
  const tonicMidi = lowest
    ? lowestOccurrence(pitchClass(tonic.letter, tonic.accidental), floor)
    : midiNumber(tonic.letter, tonic.accidental, 4);
  const steps = buildScaleSteps(scaleType, numOctaves);
  const up = steps.map((s) => tonicMidi + s.interval);
  const down = steps
    .slice(0, -1)
    .reverse()
    .map((s) => tonicMidi + s.interval);
  return [...up, ...down];
}

// Diatonic letter+accidental spelling for one scale degree, given the
// tonic's letter, the degree's index within the octave (0-6), and its
// target pitch class. Generalizes buildScale's spelling algorithm above to
// any 7-note interval pattern, since every mode is still "one note per
// natural letter" - only which pitch class lands on each letter changes.
function spellDegree(tonicLetter, degreeIndex, targetPc) {
  const letter = LETTERS[(LETTERS.indexOf(tonicLetter) + degreeIndex) % 7];
  let diff = targetPc - LETTER_SEMITONE[letter];
  if (diff > 6) diff -= 12;
  if (diff < -6) diff += 12;
  const accidental = diff === 1 ? '#' : diff === -1 ? 'b' : diff === 2 ? '##' : diff === -2 ? 'bb' : '';
  return { letter, accidental };
}

// Same sequence as scaleMidiSequence, but with each note spelled out as
// { midi, letter, accidental, octave } for staff notation. Chromatic has no
// clean 7-letter diatonic cycle, so it falls back to notes.js's standard
// sharp spelling instead of trying to force one.
export function scaleNoteSequence(tonic, scaleType, { numOctaves = 1, lowest = true, floor = 55 } = {}) {
  const tonicPc = pitchClass(tonic.letter, tonic.accidental);
  const tonicMidi = lowest ? lowestOccurrence(tonicPc, floor) : midiNumber(tonic.letter, tonic.accidental, 4);
  const isChromatic = scaleType.intervals.length === 12;
  const steps = buildScaleSteps(scaleType, numOctaves);

  function noteForStep(step) {
    const midi = tonicMidi + step.interval;
    if (isChromatic) {
      const spelled = noteFromMidi(midi);
      return { midi, letter: spelled.letter, accidental: spelled.accidental, octave: spelled.octave };
    }
    const targetPc = (((tonicPc + step.interval) % 12) + 12) % 12;
    const { letter, accidental } = spellDegree(tonic.letter, step.degreeIndex, targetPc);
    const octave = (midi - midiNumber(letter, accidental, 0)) / 12;
    return { midi, letter, accidental, octave };
  }

  const up = steps.map(noteForStep);
  const down = steps.slice(0, -1).reverse().map(noteForStep);
  return [...up, ...down];
}
