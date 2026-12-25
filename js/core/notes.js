// Core pitch utilities shared by every tool in the toolkit.
// A "note" here is always represented as { letter, accidental, octave }
// where accidental is '', '#', or 'b', and octave uses scientific pitch
// notation (middle C = C4).

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

const LETTER_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LETTER_STEP = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };

export function accidentalOffset(accidental) {
  if (accidental === '#') return 1;
  if (accidental === 'b') return -1;
  if (accidental === '##') return 2;
  if (accidental === 'bb') return -2;
  return 0;
}

export function pitchClass(letter, accidental) {
  return ((LETTER_SEMITONE[letter] + accidentalOffset(accidental)) % 12 + 12) % 12;
}

export function midiNumber(letter, accidental, octave) {
  return LETTER_SEMITONE[letter] + accidentalOffset(accidental) + 12 * (octave + 1);
}

// Diatonic staff position: increments by 1 per natural letter step, ignoring
// accidental (sharps/flats sit on the same line/space as their natural letter).
export function staffStep(letter, octave) {
  return LETTER_STEP[letter] + 7 * octave;
}

export function noteLabel(letter, accidental) {
  const symbol = accidental === '#' ? '♯' : accidental === 'b' ? '♭' : '';
  return `${letter}${symbol}`;
}

// Default chromatic spelling (sharps) for a given MIDI number, used before
// a key's diatonic spelling is applied.
const CHROMATIC_SHARP = [
  { letter: 'C', accidental: '' }, { letter: 'C', accidental: '#' },
  { letter: 'D', accidental: '' }, { letter: 'D', accidental: '#' },
  { letter: 'E', accidental: '' },
  { letter: 'F', accidental: '' }, { letter: 'F', accidental: '#' },
  { letter: 'G', accidental: '' }, { letter: 'G', accidental: '#' },
  { letter: 'A', accidental: '' }, { letter: 'A', accidental: '#' },
  { letter: 'B', accidental: '' },
];

export function noteFromMidi(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const spelling = CHROMATIC_SHARP[pc];
  return { letter: spelling.letter, accidental: spelling.accidental, octave, pitchClass: pc, midi };
}
