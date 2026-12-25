// Chord model for the Chord Book: parsing a typed chord name ("Am7",
// "F#dim", "Bbmaj7", "D/F#"), spelling its tones, and searching the
// selected instrument's fretboard for playable voicings.
//
// Voicings are generated rather than hand-entered, so every chord quality
// below works for every root on both instruments. The generator enumerates
// fret combinations within a hand-sized span, keeps the ones that contain
// every required chord tone (and nothing outside the chord), then scores
// them on how a player would actually rank them: low position, open
// strings, few fingers, small stretch, root in the bass.
import { LETTERS, pitchClass, midiNumber, noteLabel } from './notes.js';

// Each tone is { semi, deg }: semitones above the root, and the letter
// distance from it (0 = root letter, 2 = third, 4 = fifth ...). Storing the
// degree explicitly is what lets Cdim7 spell its 6th tone as B𝄫 rather than
// A, and Caug spell G♯ rather than A♭. `optional` tones may be dropped from a
// voicing - mostly the fifth, which carries little harmonic identity and
// is the first note a 4-string mandolin voicing gives up for a 7th or 9th.
export const CHORD_QUALITIES = [
  { id: 'maj', name: 'Major', symbol: '', aliases: ['', 'maj', 'M', 'major'], tones: [[0, 0], [4, 2], [7, 4]] },
  { id: 'm', name: 'Minor', symbol: 'm', aliases: ['m', 'min', 'mi', '-', 'minor'], tones: [[0, 0], [3, 2], [7, 4]] },
  { id: '7', name: 'Dominant 7th', symbol: '7', aliases: ['7', 'dom7'], tones: [[0, 0], [4, 2], [7, 4], [10, 6]], optional: [7] },
  { id: 'maj7', name: 'Major 7th', symbol: 'maj7', aliases: ['maj7', 'M7', 'Δ', 'Δ7', 'ma7'], tones: [[0, 0], [4, 2], [7, 4], [11, 6]], optional: [7] },
  { id: 'm7', name: 'Minor 7th', symbol: 'm7', aliases: ['m7', 'min7', 'mi7', '-7'], tones: [[0, 0], [3, 2], [7, 4], [10, 6]], optional: [7] },
  { id: '6', name: 'Major 6th', symbol: '6', aliases: ['6', 'maj6', 'M6'], tones: [[0, 0], [4, 2], [7, 4], [9, 5]], optional: [7] },
  { id: 'm6', name: 'Minor 6th', symbol: 'm6', aliases: ['m6', 'min6', '-6'], tones: [[0, 0], [3, 2], [7, 4], [9, 5]], optional: [7] },
  { id: 'sus2', name: 'Suspended 2nd', symbol: 'sus2', aliases: ['sus2'], tones: [[0, 0], [2, 1], [7, 4]] },
  { id: 'sus4', name: 'Suspended 4th', symbol: 'sus4', aliases: ['sus4', 'sus'], tones: [[0, 0], [5, 3], [7, 4]] },
  { id: '7sus4', name: '7th suspended 4th', symbol: '7sus4', aliases: ['7sus4', '7sus'], tones: [[0, 0], [5, 3], [7, 4], [10, 6]], optional: [7] },
  { id: 'add9', name: 'Add 9', symbol: 'add9', aliases: ['add9', 'add2'], tones: [[0, 0], [4, 2], [7, 4], [2, 1]], optional: [7] },
  { id: '9', name: 'Dominant 9th', symbol: '9', aliases: ['9', 'dom9'], tones: [[0, 0], [4, 2], [7, 4], [10, 6], [2, 1]], optional: [7] },
  { id: 'dim', name: 'Diminished', symbol: 'dim', aliases: ['dim', '°', 'o'], tones: [[0, 0], [3, 2], [6, 4]] },
  { id: 'dim7', name: 'Diminished 7th', symbol: 'dim7', aliases: ['dim7', '°7', 'o7'], tones: [[0, 0], [3, 2], [6, 4], [9, 6]] },
  { id: 'm7b5', name: 'Half-diminished', symbol: 'm7♭5', aliases: ['m7b5', 'm7♭5', 'ø', 'ø7', 'min7b5', '-7b5'], tones: [[0, 0], [3, 2], [6, 4], [10, 6]] },
  { id: 'aug', name: 'Augmented', symbol: 'aug', aliases: ['aug', '+'], tones: [[0, 0], [4, 2], [8, 4]] },
  { id: '5', name: 'Power chord (5th)', symbol: '5', aliases: ['5'], tones: [[0, 0], [7, 4]] },
].map((q) => ({
  ...q,
  tones: q.tones.map(([semi, deg]) => ({ semi, deg })),
  optional: q.optional || [],
}));

export function qualityById(id) {
  return CHORD_QUALITIES.find((q) => q.id === id) || CHORD_QUALITIES[0];
}

// Sharps and flats both listed, so "A♯" and "B♭" are each a first-class
// search result spelled the way the player typed it.
export const CHORD_ROOTS = [
  'C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B',
].map((id) => ({ id, letter: id[0], accidental: id.slice(1), name: noteLabel(id[0], id.slice(1)) }));

export function rootById(id) {
  return CHORD_ROOTS.find((r) => r.id === id) || CHORD_ROOTS[0];
}

// Lowercase alias lookup, except where case is meaningful ("M7" is major
// 7th, "m7" is minor 7th) - those are matched case-sensitively first.
function findQuality(suffix) {
  const exact = CHORD_QUALITIES.find((q) => q.aliases.includes(suffix));
  if (exact) return exact;
  const lower = suffix.toLowerCase();
  return CHORD_QUALITIES.find((q) => q.aliases.some((a) => a.toLowerCase() === lower && a !== 'M' && a !== 'M7' && a !== 'M6')) || null;
}

function parseNoteName(text) {
  const match = /^([A-Ga-g])([#♯b♭]?)$/.exec(text);
  if (!match) return null;
  const accidental = match[2] === '♯' ? '#' : match[2] === '♭' ? 'b' : match[2];
  return { letter: match[1].toUpperCase(), accidental };
}

// Returns { root, quality, bass } or null. `bass` is a {letter, accidental}
// for a slash chord, else null.
export function parseChordName(input) {
  const text = input.trim().replace(/\s+/g, '');
  if (!text) return null;
  const match = /^([A-Ga-g])([#♯b♭]?)(.*?)(?:\/([A-Ga-g][#♯b♭]?))?$/.exec(text);
  if (!match) return null;
  const root = parseNoteName(match[1] + match[2]);
  const quality = findQuality(match[3]);
  if (!root || !quality) return null;
  const bass = match[4] ? parseNoteName(match[4]) : null;
  if (match[4] && !bass) return null;
  return { root, quality, bass };
}

export function chordDisplayName(root, quality, bass = null) {
  const base = `${noteLabel(root.letter, root.accidental)}${quality.symbol}`;
  return bass ? `${base}/${noteLabel(bass.letter, bass.accidental)}` : base;
}

// Spells each chord tone from the root's letter, so the tones read the way
// they'd appear in a key signature (E♭ in Cm, not D♯).
export function chordTones(root, quality) {
  const rootPc = pitchClass(root.letter, root.accidental);
  const rootIndex = LETTERS.indexOf(root.letter);
  return quality.tones.map((tone) => {
    const letter = LETTERS[(rootIndex + tone.deg) % 7];
    const targetPc = (rootPc + tone.semi) % 12;
    let diff = targetPc - pitchClass(letter, '');
    if (diff > 6) diff -= 12;
    if (diff < -6) diff += 12;
    const accidental = { 1: '#', [-1]: 'b', 2: '##', [-2]: 'bb' }[diff] || '';
    return { letter, accidental, pitchClass: targetPc, semi: tone.semi, label: toneLabel(letter, accidental) };
  });
}

function toneLabel(letter, accidental) {
  if (accidental === '##') return `${letter}𝄪`;
  if (accidental === 'bb') return `${letter}𝄫`;
  return noteLabel(letter, accidental);
}

// --- Voicing search ---------------------------------------------------------

// Per-instrument hand limits. Mandolin frets are short and its fifths
// tuning makes 4-fret stretches routine (the standard "chop" shapes span
// four frets); guitar frets are longer, so a 4-fret window is the norm.
// Mandolin chord books always sound all four courses; guitar shapes
// routinely mute strings, so we allow that - a run of low strings and/or
// the top string, the two places a strummed or comped shape actually damps
// - as long as at least four strings ring.
//
// bassPenalty: a guitar chord whose lowest note isn't the root sounds like
// an inversion and is printed as a slash chord; on mandolin the low course
// is only a fifth below the next, and standard shapes (D = 2-0-0-2, with A
// on the bottom) routinely put another chord tone there.
// A slash chord's bass is enforced on guitar only: on mandolin it would
// force an F♯ onto the G course at fret 11 for D/F♯, and players just
// leave the bass to the bass player.
const LIMITS = {
  mandolin: { maxSpan: 4, allowMutes: false, minSounding: 4, maxFret: 12, bassPenalty: 1.5, enforceSlashBass: false, openMaxFret: 9 },
  guitar: { maxSpan: 3, allowMutes: true, minSounding: 4, maxFret: 12, bassPenalty: 6, enforceSlashBass: true, openMaxFret: 5 },
};

function openMidis(instrument) {
  return instrument.strings.map((s) => midiNumber(s.openLetter, s.openAccidental, s.openOctave));
}

// A fret array uses null for a muted string.
// A barre cannot cross an open string. The score and the diagram must
// agree on which repeated frets can be held with a single finger.
function barreAt(frets, fret) {
  if (!fret) return null;
  const first = frets.indexOf(fret), last = frets.lastIndexOf(fret);
  if (first === last || frets.slice(first, last).some(f => f == null || f < fret)) return null;
  return { first, last, count: frets.filter(f => f === fret).length };
}

function fingerCount(frets) {
  const fretted = frets.filter(f => f > 0);
  const barre = barreAt(frets, Math.min(...fretted));
  return fretted.length - (barre ? barre.count - 1 : 0);
}

function scoreVoicing(frets, midis, rootPc, bassPc, allPcs, limits) {
  const fretted = frets.filter((f) => f != null && f > 0);
  const minFret = fretted.length ? Math.min(...fretted) : 0;
  const maxFret = fretted.length ? Math.max(...fretted) : 0;
  const span = fretted.length ? maxFret - minFret : 0;
  const opens = frets.filter((f) => f === 0).length;
  const muted = frets.filter((f) => f == null).length;
  const sounding = midis.filter((m) => m != null);
  const lowestPc = Math.min(...sounding) % 12;
  const presentPcs = new Set(sounding.map((m) => m % 12));
  const missingOptional = allPcs.filter((pc) => !presentPcs.has(pc)).length;

  let score = 0;
  score += minFret * 0.5; // lower on the neck is easier to find and play
  score += span * 1.5; // stretch
  score += fingerCount(frets) * 1.0;
  score -= opens * 0.6; // open strings ring and free up fingers
  score += muted * 1.2;
  if (frets[frets.length - 1] == null) score += 1.5; // a damped top string is a comping trick, not a default
  score += missingOptional * 1.5;
  if (lowestPc !== bassPc) score += bassPc === rootPc ? limits.bassPenalty : limits.bassPenalty + 4;
  return score;
}

// Returns voicings sorted up the neck, each:
//   { frets: [fret|null per string], midis, baseFret, score, fingers, label }
export function findVoicings(instrument, root, quality, { bass = null, limit = 12 } = {}) {
  const limits = LIMITS[instrument.id] || LIMITS.guitar;
  const opens = openMidis(instrument);
  const rootPc = pitchClass(root.letter, root.accidental);
  const bassPc = bass ? pitchClass(bass.letter, bass.accidental) : rootPc;
  const tones = quality.tones.map((t) => ({ pc: (rootPc + t.semi) % 12, optional: quality.optional.includes(t.semi) }));
  const allowedPcs = new Set(tones.map((t) => t.pc));
  const useBass = bass && limits.enforceSlashBass;
  if (useBass) allowedPcs.add(bassPc);
  const requiredPcs = tones.filter((t) => !t.optional).map((t) => t.pc);
  if (useBass && !requiredPcs.includes(bassPc)) requiredPcs.push(bassPc);
  const optionalPcs = tones.filter((t) => t.optional).map((t) => t.pc);
  // A 3-note chord on 4+ strings can carry every tone; a 5-note 9th can't on
  // a mandolin, so optional tones only count against a voicing when there
  // were enough strings to include them.
  const numStrings = instrument.strings.length;

  // Per-string candidate frets: only frets that land on a chord tone.
  const candidates = opens.map((open) => {
    const list = [];
    for (let f = 0; f <= limits.maxFret; f++) if (allowedPcs.has((open + f) % 12)) list.push(f);
    return list;
  });

  const results = [];
  const frets = new Array(numStrings);

  function recurse(s, minF, maxF) {
    if (s === numStrings) {
      evaluate();
      return;
    }
    // Guitar: mute a contiguous run from the bass side, or the top string.
    if (limits.allowMutes && ((s === 0 || frets[s - 1] == null) || s === numStrings - 1)) {
      frets[s] = null;
      recurse(s + 1, minF, maxF);
    }
    for (const f of candidates[s]) {
      if (f === 0) {
        frets[s] = 0;
        recurse(s + 1, minF, maxF);
        continue;
      }
      const lo = Math.min(minF, f);
      const hi = Math.max(maxF, f);
      if (hi - lo > limits.maxSpan) continue;
      frets[s] = f;
      recurse(s + 1, lo, hi);
    }
  }

  function evaluate() {
    const midis = frets.map((f, i) => (f == null ? null : opens[i] + f));
    const sounding = midis.filter((m) => m != null);
    if (sounding.length < Math.min(limits.minSounding, numStrings)) return;
    const present = new Set(sounding.map((m) => m % 12));
    if (!requiredPcs.every((pc) => present.has(pc))) return;
    if (fingerCount(frets) > 4) return;
    if (bass && limits.enforceSlashBass && Math.min(...sounding) % 12 !== bassPc) return;
    // Open strings ringing under a shape far up the neck are technically
    // reachable but never what a chord book would print. Guitar's limit is
    // tighter: its open-string hybrids crowd out the standard barre shapes.
    const fretted = frets.filter((f) => f != null && f > 0);
    if (frets.includes(0) && fretted.length && Math.max(...fretted) > limits.openMaxFret) return;
    const relevantOptional = numStrings > requiredPcs.length ? optionalPcs : [];
    const score = scoreVoicing(frets, midis, rootPc, useBass ? bassPc : rootPc, relevantOptional, limits);
    results.push({ frets: [...frets], midis, score, fingers: fingerCount(frets) });
  }

  recurse(0, Infinity, -Infinity);

  // Spread the picks up the neck: at most PER_POSITION shapes from any one
  // position (counting shapes with and without open strings separately),
  // so the best few open shapes can't crowd out every closed / movable
  // shape further up. Then show them in neck order so the list reads like
  // a chord-book page walking up the fingerboard.
  const PER_POSITION = 2;
  results.sort((a, b) => a.score - b.score);
  const chosen = [];
  const perPosition = new Map();
  for (const v of results) {
    v.baseFret = voicingBaseFret(v.frets);
    const bucket = `${v.baseFret}${v.frets.includes(0) ? 'o' : 'c'}`;
    const count = perPosition.get(bucket) || 0;
    if (count >= PER_POSITION) continue;
    perPosition.set(bucket, count + 1);
    chosen.push(v);
    if (chosen.length >= limit) break;
  }
  chosen.sort((a, b) => a.baseFret - b.baseFret || a.score - b.score);
  return chosen;
}

export function voicingBaseFret(frets) {
  const fretted = frets.filter((f) => f != null && f > 0);
  return fretted.length ? Math.min(...fretted) : 0;
}

export function voicingMidis(instrument, frets) {
  const opens = openMidis(instrument);
  return frets.map((f, i) => (f == null ? null : opens[i] + f));
}

// --- Diagram ---------------------------------------------------------------

const DIAGRAM_ROWS = 5;

// Vertical chord-box diagram (strings as vertical lines, low string on the
// left, nut at the top) - the layout every printed chord book uses.
// `toneLabels` maps pitch class -> spelled note name, shown under each string.
export function renderChordDiagramSVG(frets, { toneLabels = null, numStrings = frets.length } = {}) {
  const stringGap = numStrings > 4 ? 18 : 22;
  const fretGap = 22;
  const left = 26;
  const top = 26;
  const width = left * 2 + stringGap * (numStrings - 1);
  const gridBottom = top + fretGap * DIAGRAM_ROWS;
  const height = gridBottom + (toneLabels ? 26 : 10);

  const fretted = frets.filter((f) => f != null && f > 0);
  const maxF = fretted.length ? Math.max(...fretted) : 0;
  const minF = fretted.length ? Math.min(...fretted) : 0;
  // Show from the nut when the whole shape fits in the first rows; otherwise
  // start the grid at the shape's lowest fret and label it.
  const startFret = maxF <= DIAGRAM_ROWS ? 1 : minF;
  const atNut = startFret === 1;

  const parts = [];
  parts.push(`<svg class="chord-diagram" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`);

  // Frets (horizontal) and strings (vertical).
  for (let r = 0; r <= DIAGRAM_ROWS; r++) {
    const y = top + r * fretGap;
    const cls = r === 0 && atNut ? 'chord-nut' : 'chord-fret';
    parts.push(`<line class="${cls}" x1="${left}" y1="${y}" x2="${left + stringGap * (numStrings - 1)}" y2="${y}" />`);
  }
  for (let s = 0; s < numStrings; s++) {
    const x = left + s * stringGap;
    parts.push(`<line class="chord-string" x1="${x}" y1="${top}" x2="${x}" y2="${gridBottom}" />`);
  }
  if (!atNut) {
    parts.push(`<text class="chord-basefret" x="${left - 13}" y="${top + fretGap / 2 + 4}" text-anchor="end">${startFret}</text>`);
  }

  // Barre: several strings at the lowest fretted fret, with nothing lower
  // (and no open strings) between them, drawn as one bar.
  const barre = barreAt(frets, minF);
  if (barre) {
    const { first, last } = barre;
    const y = top + (minF - startFret + 0.5) * fretGap;
    parts.push(`<rect class="chord-barre" x="${left + first * stringGap - 7}" y="${y - 7}" width="${(last - first) * stringGap + 14}" height="14" rx="7" />`);
  }

  frets.forEach((f, s) => {
    const x = left + s * stringGap;
    if (f == null) {
      parts.push(`<text class="chord-marker" x="${x}" y="${top - 8}" text-anchor="middle">×</text>`);
    } else if (f === 0) {
      parts.push(`<circle class="chord-open" cx="${x}" cy="${top - 12}" r="5" />`);
    } else {
      const y = top + (f - startFret + 0.5) * fretGap;
      parts.push(`<circle class="chord-dot" cx="${x}" cy="${y}" r="7.5" />`);
    }
  });

  if (toneLabels) {
    frets.forEach((f, s) => {
      if (f == null) return;
      const x = left + s * stringGap;
      const label = toneLabels[s] || '';
      parts.push(`<text class="chord-tone" x="${x}" y="${gridBottom + 18}" text-anchor="middle">${label}</text>`);
    });
  }

  parts.push('</svg>');
  return parts.join('');
}
