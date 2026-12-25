// Hand-rolled SVG music engraving: treble-clef staff notation and
// instrument tab. Kept dependency-free so the whole toolkit runs with no
// build step and no network access.
//
// Proportions follow standard engraving practice, expressed in "staff
// spaces" (SP - the distance between two adjacent staff lines), which is
// how real notation software sizes everything. Stems are ~3.25 spaces,
// beams ~0.4 of a space thick, noteheads ~1.15 x 0.9 spaces, and so on;
// deriving them all from one unit is what keeps the result looking like
// music rather than like a chart that happens to have blobs on it.
//
// Layout is two-pass, also mirroring real engraving: a system (row) is
// first measured at its natural widths, then *justified* - the note
// spacing inside it is stretched so the row exactly fills the available
// width. Without that second pass, rows end wherever the last measure
// happens to land and leave a ragged gap with staff lines running out to
// nowhere, which is the single biggest thing that makes hand-rolled
// notation read as "not real notation". The final system is deliberately
// left unjustified (its staff lines stop at the last barline), which is
// also what engravers do - stretching a half-empty last line looks worse
// than ending it honestly.
import { measureForm, performanceTimeline } from './form.js';
import { staffStep, noteLabel, midiNumber } from './notes.js';

// ---------------------------------------------------------------------------
// Shared geometry
// ---------------------------------------------------------------------------

const SP = 16; // staff space: distance between adjacent staff lines
const HALF_SP = SP / 2; // one diatonic step (line -> adjacent space)
const STAFF_HEIGHT = 4 * SP;

const STEM_LENGTH = 3.25 * SP;
const BEAM_THICKNESS = 0.34 * SP;
const BEAM_GAP = 0.3 * SP;
const NOTEHEAD_RX = 0.58 * SP;
const NOTEHEAD_RY = 0.45 * SP;
const NOTEHEAD_ANGLE = -20;
const STEM_DX = NOTEHEAD_RX - 0.75; // stems attach at the notehead's edge, not its centre
const LEDGER_EXTEND = NOTEHEAD_RX + 0.3 * SP;

const STAFF_STEP_E4 = staffStep('E', 4); // bottom line of the treble staff

// All vertical position math works in "diff" units: staffStep(note) minus
// STAFF_STEP_E4. diff 0/2/4/6/8 are the five staff lines (E4 G4 B4 D5 F5);
// odd diffs are the spaces between them.
function diffFor(letter, octave) {
  return staffStep(letter, octave) - STAFF_STEP_E4;
}

function ledgerDiffsFor(diff) {
  const diffs = [];
  if (diff < 0) {
    for (let l = -2; l >= diff; l -= 2) diffs.push(l);
  } else if (diff > 8) {
    for (let l = 10; l <= diff; l += 2) diffs.push(l);
  }
  return diffs;
}

// ---------------------------------------------------------------------------
// Glyphs
// ---------------------------------------------------------------------------

// The clef and accidentals use Unicode musical symbols, which render
// reliably from ordinary system serif fonts at these sizes. Rests do not -
// their code points sit in a sparsely-supported block - so they're drawn as
// explicit shapes below.
// A treble clef is anchored by its spiral, which sits on the G line (the
// second line up). The baseline offset below is derived from the actual
// rendered metrics of the Unicode glyph at .clef-glyph's font size, whose
// ink sits ~0.92em above its baseline and ~0.22em below, putting the spiral
// about 0.1em above the baseline. Sized so the clef spans well past the
// staff in both directions, the way an engraved one does - the glyph's own
// em box is much taller than its ink, so a font-size matched to the staff
// height alone comes out far too small.
const CLEF_FONT_SIZE = 92;
const CLEF_WIDTH = 2.5 * SP;

function clefGlyph(x, bottomLineY) {
  const gLineY = bottomLineY - SP;
  return `<text x="${x}" y="${gLineY + 0.101 * CLEF_FONT_SIZE}" class="clef-glyph">&#x1D11E;</text>`;
}

function accidentalGlyph(symbol, x, y) {
  const glyph = ({ '#': '♯', 'b': '♭', '##': '𝄪', 'bb': '𝄫' })[symbol] || '♮';
  return `<text x="${x}" y="${y + 0.42 * SP}" class="accidental-glyph">${glyph}</text>`;
}

// Fixed treble-clef staff positions for key-signature accidentals. These
// follow the standard engraving zigzag and are NOT wherever that letter's
// notes happen to sit in the melody - a key signature is always drawn in
// one canonical octave per accidental.
const SHARP_KEY_DIFFS = { F: 8, C: 5, G: 9, D: 6, A: 3, E: 7, B: 4 };
const FLAT_KEY_DIFFS = { B: 4, E: 7, A: 3, D: 6, G: 2, C: 5, F: 1 };
const KEY_SIG_STEP = 0.62 * SP;

function keySignatureWidth(keySignature) {
  return keySignature.length ? keySignature.length * KEY_SIG_STEP + 0.5 * SP : 0;
}

function renderKeySignature(keySignature, startX, bottomLineY) {
  let s = '';
  keySignature.forEach((acc, i) => {
    const diffs = acc.accidental === '#' ? SHARP_KEY_DIFFS : FLAT_KEY_DIFFS;
    const diff = diffs[acc.letter];
    if (diff == null) return;
    s += accidentalGlyph(acc.cancel ? 'natural' : acc.accidental, startX + i * KEY_SIG_STEP, bottomLineY - diff * HALF_SP);
  });
  return s;
}

const TIME_SIG_WIDTH = 1.6 * SP;

// Numerator on the top half of the staff, denominator on the bottom, both
// centred on the middle line - the standard placement.
function renderTimeSignature(timeSignature, x, topLineY) {
  if (!timeSignature) return '';
  const cx = x + TIME_SIG_WIDTH / 2;
  const numY = topLineY + SP + 0.35 * SP;
  const denY = topLineY + 3 * SP + 0.35 * SP;
  return (
    `<text x="${cx}" y="${numY}" class="time-sig">${timeSignature.num}</text>` +
    `<text x="${cx}" y="${denY}" class="time-sig">${timeSignature.den}</text>`
  );
}

function renderNotehead(cx, cy, hollow) {
  const cls = hollow ? 'notehead notehead-hollow' : 'notehead';
  return `<ellipse cx="${cx}" cy="${cy}" rx="${NOTEHEAD_RX}" ry="${NOTEHEAD_RY}" class="${cls}" transform="rotate(${NOTEHEAD_ANGLE} ${cx} ${cy})" />`;
}

// A flag curls away from the notehead - down from an up-stem's tip, up from
// a down-stem's tip - so only its vertical component mirrors with stem
// direction, never its horizontal one.
function renderFlag(stemX, tipY, stemUp) {
  const dir = stemUp ? 1 : -1;
  return `<path d="M${stemX} ${tipY} c ${0.5 * SP} ${0.28 * SP * dir} ${0.72 * SP} ${0.6 * SP * dir} ${0.42 * SP} ${1.15 * SP * dir}" class="note-flag" />`;
}

// Rests are drawn rather than typed: their Unicode code points live in a
// block most system fonts don't cover, so a text glyph would silently come
// out as a blank or a tofu box on many devices.
function renderRest(type, cx, topLineY) {
  const middleY = topLineY + 2 * SP;
  if (type === 'whole') {
    // Hangs below the second line from the top.
    const y = topLineY + SP;
    return `<rect x="${cx - 0.6 * SP}" y="${y}" width="${1.2 * SP}" height="${0.42 * SP}" class="rest-mark" />`;
  }
  if (type === 'half') {
    // Sits on top of the middle line.
    return `<rect x="${cx - 0.6 * SP}" y="${middleY - 0.42 * SP}" width="${1.2 * SP}" height="${0.42 * SP}" class="rest-mark" />`;
  }
  if (type === 'quarter') {
    const top = middleY - 1.15 * SP;
    return (
      `<path d="M${cx - 0.28 * SP} ${top} L${cx + 0.3 * SP} ${top + 0.62 * SP} L${cx - 0.26 * SP} ${top + 1.2 * SP} L${cx + 0.34 * SP} ${top + 1.95 * SP}" class="rest-stroke" />` +
      `<path d="M${cx + 0.34 * SP} ${top + 1.95 * SP} q ${-0.62 * SP} ${-0.3 * SP} ${-0.46 * SP} ${0.42 * SP} q ${0.3 * SP} ${-0.28 * SP} ${0.5 * SP} ${-0.06 * SP} z" class="rest-mark" />`
    );
  }
  // Eighth and shorter: a diagonal stroke with one blob per flag.
  const flags = type === 'sixteenth' ? 2 : 1;
  const top = middleY - 0.85 * SP;
  let s = `<path d="M${cx + 0.42 * SP} ${top} L${cx - 0.2 * SP} ${top + 1.7 * SP}" class="rest-stroke" />`;
  for (let i = 0; i < flags; i++) {
    s += `<circle cx="${cx + 0.12 * SP}" cy="${top + 0.12 * SP + i * 0.62 * SP}" r="${0.24 * SP}" class="rest-mark" />`;
  }
  return s;
}

// ---------------------------------------------------------------------------
// Durations
// ---------------------------------------------------------------------------

// Nearest-match note-value classifier. Deliberately approximate rather than
// exact: it has to cope with the values abcjs hands back for triplets and
// odd meters, which don't land on a standard fraction, and an approximate
// glyph beats none.
const BASE_DURATIONS = [
  { frac: 1, type: 'whole' },
  { frac: 0.5, type: 'half' },
  { frac: 0.25, type: 'quarter' },
  { frac: 0.125, type: 'eighth' },
  { frac: 0.0625, type: 'sixteenth' },
];

export function classifyDuration(duration) {
  let best = BASE_DURATIONS[BASE_DURATIONS.length - 1];
  let bestDiff = Infinity;
  let bestDotted = false;
  for (const base of BASE_DURATIONS) {
    const plainDiff = Math.abs(duration - base.frac);
    if (plainDiff < bestDiff) {
      bestDiff = plainDiff;
      best = base;
      bestDotted = false;
    }
    const dottedDiff = Math.abs(duration - base.frac * 1.5);
    if (dottedDiff < bestDiff) {
      bestDiff = dottedDiff;
      best = base;
      bestDotted = true;
    }
  }
  return { type: best.type, dotted: bestDotted };
}

function beamCountFor(type) {
  if (type === 'sixteenth') return 2;
  if (type === 'eighth') return 1;
  return 0;
}

// ---------------------------------------------------------------------------
// Horizontal spacing and row layout
// ---------------------------------------------------------------------------

// Engravers space notes by duration but sub-linearly - a note twice as long
// gets noticeably more room, but nowhere near twice as much, or long notes
// would leave absurd gaps. The square-root curve here is the usual
// approximation of that.
const BASE_NOTE_WIDTH = 2.1 * SP;
const MIN_NOTE_WIDTH = 1.5 * SP;

function widthForDuration(duration) {
  const ratio = Math.max(duration, 0.03125) / 0.125;
  return Math.max(MIN_NOTE_WIDTH, BASE_NOTE_WIDTH * Math.sqrt(ratio));
}

// How much room a bar line's own glyph actually occupies, as opposed to the
// spacing allotted around it mid-measure. A system has to *end* on its
// closing bar line - leaving the usual trailing gap there would run the
// staff lines past the barline out to nowhere, which is exactly the ragged
// look this layout exists to avoid.
function barClosingWidth(barType) {
  if (barType === 'bar_left_repeat') return 0.95 * SP;
  if (barType === 'bar_right_repeat') return 1.05 * SP;
  if (barType === 'bar_thin_thin' || barType === 'bar_thin_thick') return 0.85 * SP;
  return 0.42 * SP;
}

// Scales and short ear-training excerpts have no written bar lines.
function packRows(events, availableWidth, startX) {
  const rows = [];
  let row = [];
  let used = startX;
  for (const ev of events) {
    const w = widthForDuration(ev.duration);
    if (used + w > availableWidth && row.length) {
      rows.push(row);
      row = [];
      used = startX;
    }
    row.push(ev);
    used += w;
  }
  if (row.length) rows.push(row);
  return rows;
}

const MAX_JUSTIFY_STRETCH = 1.75;

function placeRow(events, startX, targetWidth, justify) {
  const natural = events.reduce((sum, ev) => sum + widthForDuration(ev.duration), 0);
  const ratio = justify ? (targetWidth - startX) / natural : 1;
  let x = startX;
  const placements = events.map(ev => {
    const width = widthForDuration(ev.duration) * Math.min(ratio, MAX_JUSTIFY_STRETCH);
    const placement = { ev, x, width };
    x += width;
    return placement;
  });
  return { placements, endX: x, filled: justify && ratio <= MAX_JUSTIFY_STRETCH };
}

// Bar lines and endings (shared by both notation modes)
// ---------------------------------------------------------------------------

function renderBar(ev, x, topY, bottomY) {
  const midY = (topY + bottomY) / 2;
  if (ev.barType === 'bar_left_repeat') {
    let s = `<line x1="${x + 1}" y1="${topY}" x2="${x + 1}" y2="${bottomY}" class="bar-line-thick" />`;
    s += `<line x1="${x + 5}" y1="${topY}" x2="${x + 5}" y2="${bottomY}" class="bar-line-thin" />`;
    s += `<circle cx="${x + 10}" cy="${midY - 0.5 * SP}" r="2.2" class="repeat-dot" />`;
    s += `<circle cx="${x + 10}" cy="${midY + 0.5 * SP}" r="2.2" class="repeat-dot" />`;
    return s;
  }
  if (ev.barType === 'bar_right_repeat') {
    let s = `<circle cx="${x + 3}" cy="${midY - 0.5 * SP}" r="2.2" class="repeat-dot" />`;
    s += `<circle cx="${x + 3}" cy="${midY + 0.5 * SP}" r="2.2" class="repeat-dot" />`;
    s += `<line x1="${x + 8}" y1="${topY}" x2="${x + 8}" y2="${bottomY}" class="bar-line-thin" />`;
    s += `<line x1="${x + 12}" y1="${topY}" x2="${x + 12}" y2="${bottomY}" class="bar-line-thick" />`;
    return s;
  }
  if (ev.barType === 'bar_thin_thin' || ev.barType === 'bar_thin_thick') {
    let s = `<line x1="${x + 4}" y1="${topY}" x2="${x + 4}" y2="${bottomY}" class="bar-line-thin" />`;
    s += `<line x1="${x + 9}" y1="${topY}" x2="${x + 9}" y2="${bottomY}" class="bar-line-thick" />`;
    return s;
  }
  return `<line x1="${x + 4}" y1="${topY}" x2="${x + 4}" y2="${bottomY}" class="bar-line-thin" />`;
}

function endingLabel(ev, x, topY) {
  const number = String(ev.ending || '').replace(/[^0-9,.-]/g, '').slice(0, 6);
  if (!number) return '';
  return (
    `<line x1="${x}" y1="${topY - 1.1 * SP}" x2="${x + 2.4 * SP}" y2="${topY - 1.1 * SP}" class="ending-bracket" />` +
    `<line x1="${x}" y1="${topY - 1.1 * SP}" x2="${x}" y2="${topY - 0.45 * SP}" class="ending-bracket" />` +
    `<text x="${x + 0.35 * SP}" y="${topY - 0.35 * SP}" class="ending-label">${number}.</text>`
  );
}

// ---------------------------------------------------------------------------
// Stems and beams (pitched staff)
// ---------------------------------------------------------------------------

function renderIndividualStem(n) {
  const { y, diff, cx, type } = n;
  if (type === 'whole') return '';
  const stemUp = diff <= 4;
  const stemX = stemUp ? cx + STEM_DX : cx - STEM_DX;
  const tipY = stemUp ? y - STEM_LENGTH : y + STEM_LENGTH;
  let s = `<line x1="${stemX}" y1="${y}" x2="${stemX}" y2="${tipY}" class="note-stem" />`;
  const flags = beamCountFor(type);
  for (let i = 0; i < flags; i++) {
    s += renderFlag(stemX, tipY + (stemUp ? 1 : -1) * i * 0.62 * SP, stemUp);
  }
  return s;
}

// One beamed group: every stem shares a direction (chosen by the group's
// average pitch, since a real beam never mixes stem-up and stem-down) and
// they all reach a common beam line, angled to follow the group's melodic
// contour the way an engraver would slant it. The slant is capped so a wide
// leap doesn't produce a beam sloping off at an implausible angle.
const MAX_BEAM_SLOPE = 0.18;
const MAX_BEAM_RISE = SP; // a beam never climbs more than one staff space overall

function renderBeamGroup(group) {
  // Stem direction is set by the note furthest from the middle line, not by
  // the group's average - that's the actual engraving rule, and it's what
  // stops a group sitting low on the staff from sprouting absurdly long
  // up-stems just because its mean happened to land below the middle.
  const furthest = group.reduce((a, b) => (Math.abs(b.diff - 4) > Math.abs(a.diff - 4) ? b : a));
  const stemUp = furthest.diff <= 4;
  const dir = stemUp ? -1 : 1;

  const first = group[0];
  const last = group[group.length - 1];
  const span = last.cx - first.cx;

  // Slant follows the group's overall pitch direction, but heavily damped
  // and capped: engraved beams only hint at the contour, and a literal
  // first-to-last slope would tilt wildly on any wide leap.
  let slope = 0;
  if (span > 0) {
    const damped = (last.y - first.y) * 0.25;
    const rise = Math.max(-MAX_BEAM_RISE, Math.min(MAX_BEAM_RISE, damped));
    slope = Math.max(-MAX_BEAM_SLOPE, Math.min(MAX_BEAM_SLOPE, rise / span));
  }

  // Anchor the beam so no stem in the group ends up shorter than its
  // minimum: project every note's natural stem tip back to the group's
  // start, then take the most extreme one. For up-stems "most extreme" is
  // the smallest y (highest on screen); for down-stems it's the largest.
  const anchors = group.map((n) => n.y + dir * STEM_LENGTH - slope * (n.cx - first.cx));
  const beamAtFirst = stemUp ? Math.min(...anchors) : Math.max(...anchors);

  const beamYAt = (x) => beamAtFirst + slope * (x - first.cx);

  let s = '';
  const stemXs = group.map((n) => (stemUp ? n.cx + STEM_DX : n.cx - STEM_DX));
  group.forEach((n, i) => {
    s += `<line x1="${stemXs[i]}" y1="${n.y}" x2="${stemXs[i]}" y2="${beamYAt(stemXs[i])}" class="note-stem" />`;
  });

  // Primary beam spans the whole group; each additional beam level only
  // spans the runs of notes that are actually short enough to need it, with
  // a stub pointing inward for a lone short note (standard practice).
  const maxLevel = Math.max(...group.map((n) => beamCountFor(n.type)));
  for (let level = 0; level < maxLevel; level++) {
    // Extra beam levels stack inward, toward the noteheads.
    const levelOffset = -dir * level * (BEAM_THICKNESS + BEAM_GAP);
    let runStart = -1;
    for (let i = 0; i <= group.length; i++) {
      const needs = i < group.length && beamCountFor(group[i].type) > level;
      if (needs && runStart === -1) runStart = i;
      if (!needs && runStart !== -1) {
        const runEnd = i - 1;
        let x1 = stemXs[runStart];
        let x2 = stemXs[runEnd];
        if (runStart === runEnd) {
          // Lone short note: stub toward its neighbour inside the group.
          const stubDir = runStart === 0 ? 1 : -1;
          x2 = x1 + stubDir * 0.75 * SP;
          if (x2 < x1) [x1, x2] = [x2, x1];
        }
        const y1 = beamYAt(x1) + levelOffset;
        const y2 = beamYAt(x2) + levelOffset;
        // Thickness runs inward from the stem tips, so the beam's outer
        // edge stays flush with where the stems end.
        const t = -dir * BEAM_THICKNESS;
        s += `<path d="M${x1} ${y1} L${x2} ${y2} L${x2} ${y2 + t} L${x1} ${y1 + t} Z" class="note-beam" />`;
        runStart = -1;
      }
    }
  }

  return s;
}

// Walks a row's notes, grouping consecutive beamable ones (eighth or
// shorter) that the ABC source beamed together - abcjs works that grouping
// out from the source's own note spacing (see core/abc.js), so reusing it
// means beams always match what the transcriber intended rather than a
// meter rule we'd have to re-derive. Anything left over gets its own flag.
function renderStemsAndBeams(rowNotes) {
  let s = '';
  let i = 0;
  while (i < rowNotes.length) {
    const n = rowNotes[i];
    if (beamCountFor(n.type) > 0 && n.ev.startBeam) {
      const group = [n];
      let j = i + 1;
      while (j < rowNotes.length) {
        group.push(rowNotes[j]);
        if (rowNotes[j].ev.endBeam) break;
        j++;
      }
      if (group.length >= 2) {
        s += renderBeamGroup(group);
        i = j + 1;
        continue;
      }
    }
    s += renderIndividualStem(n);
    i++;
  }
  return s;
}

// ---------------------------------------------------------------------------
// Tab
// ---------------------------------------------------------------------------

const TAB_SP = 19; // distance between adjacent tab string lines
const TAB_CLEF_WIDTH = 1.7 * TAB_SP;
const TAB_LEFT_PAD = 4;
const TAB_RIGHT_PAD = 6;

// Rhythm is drawn the way tab software does it: stems hang *below* the tab
// staff with the fret number itself acting as the notehead, rather than as
// a separate row of free-floating noteheads above. A detached rhythm row
// forces the reader to match up two vertically distant things by eye; this
// keeps the rhythm attached to the notes it describes.
const TAB_STEM_GAP = 0.3 * TAB_SP; // clearance below the bottom string line
const TAB_STEM_LENGTH = 1.6 * TAB_SP;
const TAB_BEAM_THICKNESS = 2.4;
const TAB_BEAM_GAP = 2.4;

function tabRhythmHeight(showRhythm) {
  return showRhythm ? TAB_STEM_GAP + TAB_STEM_LENGTH + 0.5 * TAB_SP : 1.1 * TAB_SP;
}

function renderTabClef(x, topLineY, numStrings) {
  // "TAB" stacked vertically, the standard tab-clef marking, repeated on
  // every system exactly as a treble clef would be. Each letter knocks a
  // gap in the string lines behind it, the same trick the fret numbers use -
  // otherwise the lines run straight through the letterforms and the whole
  // marking turns to mush.
  const span = (numStrings - 1) * TAB_SP;
  const centre = topLineY + span / 2;
  const step = Math.min(0.95 * TAB_SP, span / 2.6);
  return ['T', 'A', 'B']
    .map((ch, i) => {
      const y = centre + (i - 1) * step;
      return (
        `<rect x="${x - 1}" y="${y - 5.5}" width="11" height="11" class="fret-cutout" />` +
        `<text x="${x}" y="${y + 4}" class="tab-clef">${ch}</text>`
      );
    })
    .join('');
}

function renderTabStemsAndBeams(rowNotes, baseY) {
  const stemTop = baseY + TAB_STEM_GAP;
  const stemBottom = stemTop + TAB_STEM_LENGTH;
  let s = '';
  let i = 0;

  const stemFor = (n) => {
    let out = `<line x1="${n.cx}" y1="${stemTop}" x2="${n.cx}" y2="${stemBottom}" class="tab-stem" />`;
    // Half and whole notes carry a hollow head at the stem end to tell them
    // apart from a quarter; whole notes have no stem at all.
    if (n.type === 'half') {
      out += `<ellipse cx="${n.cx}" cy="${stemBottom}" rx="3.6" ry="2.8" class="tab-rhythm-head-hollow" />`;
    } else if (n.type === 'whole') {
      out = `<ellipse cx="${n.cx}" cy="${stemTop + 3}" rx="3.6" ry="2.8" class="tab-rhythm-head-hollow" />`;
    }
    if (n.dotted) out += `<circle cx="${n.cx + 6}" cy="${stemBottom}" r="1.5" class="tab-rhythm-dot" />`;
    return out;
  };

  while (i < rowNotes.length) {
    const n = rowNotes[i];
    if (beamCountFor(n.type) > 0 && n.ev.startBeam) {
      const group = [n];
      let j = i + 1;
      while (j < rowNotes.length) {
        group.push(rowNotes[j]);
        if (rowNotes[j].ev.endBeam) break;
        j++;
      }
      if (group.length >= 2) {
        for (const g of group) s += stemFor(g);
        const maxLevel = Math.max(...group.map((g) => beamCountFor(g.type)));
        for (let level = 0; level < maxLevel; level++) {
          const y = stemBottom - level * (TAB_BEAM_THICKNESS + TAB_BEAM_GAP);
          let runStart = -1;
          for (let k = 0; k <= group.length; k++) {
            const needs = k < group.length && beamCountFor(group[k].type) > level;
            if (needs && runStart === -1) runStart = k;
            if (!needs && runStart !== -1) {
              const runEnd = k - 1;
              let x1 = group[runStart].cx;
              let x2 = group[runEnd].cx;
              if (runStart === runEnd) {
                const stubDir = runStart === 0 ? 1 : -1;
                x2 = x1 + stubDir * 6;
                if (x2 < x1) [x1, x2] = [x2, x1];
              }
              s += `<rect x="${x1}" y="${y - TAB_BEAM_THICKNESS}" width="${x2 - x1}" height="${TAB_BEAM_THICKNESS}" class="tab-beam" />`;
              runStart = -1;
            }
          }
        }
        i = j + 1;
        continue;
      }
    }

    s += stemFor(n);
    const flags = beamCountFor(n.type);
    for (let f = 0; f < flags; f++) {
      const y = stemBottom - f * (TAB_BEAM_THICKNESS + TAB_BEAM_GAP);
      s += `<path d="M${n.cx} ${y} c 5 -1.5 7 -4 4.5 -7" class="tab-flag" />`;
    }
    i++;
  }
  return s;
}

// Draws one tab system: the string lines, the tab clef, fret numbers (each
// sitting in a gap knocked out of its string line, the way printed tab does
// it - a boxed number reads as a diagram, not as notation), bar lines, and
// the attached rhythm stems.
function renderTabRow(placements, ctx) {
  const { topLineY, numStrings, showRhythm, staffRight, beatLength } = ctx;
  const bottomLineY = topLineY + (numStrings - 1) * TAB_SP;

  let body = '';
  for (let i = 0; i < numStrings; i++) {
    const y = topLineY + i * TAB_SP;
    body += `<line x1="0" y1="${y}" x2="${staffRight}" y2="${y}" class="staff-line" />`;
  }
  if (ctx.practice) {
    for (const [i, name] of [...(numStrings === 4 ? 'EADG' : 'EBGDAE')].entries()) {
      const y = topLineY + i * TAB_SP;
      body += `<rect x="0" y="${y - 7}" width="34" height="14" class="fret-cutout"/><text class="tab-clef" x="22" y="${y + 4}">${name}</text>`;
    }
  } else body += renderTabClef(TAB_LEFT_PAD, topLineY, numStrings);

  const timeline = [];
  const rowNotes = [];
  let beat = ctx.startBeat;

  for (const { ev, x, width } of placements) {
    if (ev.kind === 'bar') {
      body += renderBar(ev, x, topLineY, bottomLineY);
      continue;
    }

    const beatSpan = ev.duration / beatLength;
    const cx = x + width / 2;

    if (ev.kind === 'rest') {
      if (showRhythm) {
        const { type, dotted } = classifyDuration(ev.notatedDuration ?? ev.duration);
        body += renderRest(type, cx, bottomLineY - 17);
        if (dotted) body += `<circle cx="${cx+10}" cy="${bottomLineY+15}" r="2" class="note-dot"/>`;
      }
      timeline.push({ xStart: x, xEnd: x + width, beatStart: beat, beatEnd: beat + beatSpan, rowTop: ctx.rowTop, rowHeight: ctx.rowHeight });
      beat += beatSpan;
      continue;
    }

    const stringY = topLineY + (numStrings - 1 - ev.stringIndex) * TAB_SP;
    const label = String(ev.fret);
    const halfW = 3.5 + label.length * 5;
    // Knock a gap in the string line behind the number instead of boxing it.
    body += `<rect x="${cx - halfW}" y="${stringY - 8}" width="${halfW * 2}" height="16" class="fret-cutout" />`;
    const cls = ev.octaveShift ? 'fret-number fret-number-shifted' : 'fret-number';
    body += `<text x="${cx}" y="${stringY + 5.8}" class="${cls}">${label}</text>`;

    if (showRhythm) {
      const { type, dotted } = classifyDuration(ev.notatedDuration ?? ev.duration);
      rowNotes.push({ ev, cx, type, dotted });
    }

    timeline.push({
      xStart: x,
      xEnd: x + width,
      beatStart: beat,
      beatEnd: beat + beatSpan,
      midi: ev.soundingMidi ?? ev.midi,
      rowTop: ctx.rowTop,
      rowHeight: ctx.rowHeight,
    });
    beat += beatSpan;
  }

  if (showRhythm && rowNotes.length) body += renderTabStemsAndBeams(rowNotes, bottomLineY);
  return { body, timeline, endBeat: beat };
}

function tabRowMetrics(numStrings, showRhythm) {
  const topPad = 0.9 * TAB_SP;
  const staffSpan = (numStrings - 1) * TAB_SP;
  const bottomPad = tabRhythmHeight(showRhythm);
  return { topPad, staffSpan, bottomPad, rowHeight: topPad + staffSpan + bottomPad };
}

export function renderWrappedTabSVG(tabEvents, beatLength, maxRowWidth = 640, showRhythm = true, numStrings = 4) {
  if (tabEvents.some(e => e.kind === 'bar')) return renderScore(tabEvents, beatLength, maxRowWidth, { numStrings });
  const startX = TAB_CLEF_WIDTH + TAB_LEFT_PAD;
  const usable = maxRowWidth - TAB_RIGHT_PAD;
  const rows = packRows(tabEvents, usable, startX);
  if (!rows.length) return { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', timeline: [], totalBeats: 0 };

  const { topPad, staffSpan, rowHeight } = tabRowMetrics(numStrings, showRhythm);
  const ROW_GAP = 0.7 * TAB_SP;
  const pitch = rowHeight + ROW_GAP;

  let body = '';
  let timeline = [];
  let beat = 0;
  let maxRight = 0;

  rows.forEach((rowEvents, i) => {
    const isLast = i === rows.length - 1;
    const { placements, endX, filled } = placeRow(rowEvents, startX, usable, !isLast);
    // A system only runs the full width when it was actually justified to
    // fit it; otherwise its lines stop where the music does.
    const staffRight = filled ? usable : Math.max(endX, startX + 2 * TAB_SP);
    maxRight = Math.max(maxRight, staffRight);

    const rowTop = i * pitch;
    const rendered = renderTabRow(placements, {
      topLineY: rowTop + topPad,
      numStrings,
      showRhythm,
      staffRight,
      beatLength,
      startBeat: beat,
      rowTop,
      rowHeight,
    });
    body += rendered.body;
    timeline = timeline.concat(rendered.timeline);
    beat = rendered.endBeat;
  });

  const width = Math.ceil(maxRight + TAB_RIGHT_PAD);
  const height = Math.ceil((rows.length - 1) * pitch + rowHeight);
  const svg = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">${body}</svg>`;
  return { svg, timeline, totalBeats: beat };
}

// Single-row tab for a short excerpt (Ear Training's snippets): no wrapping
// and no justification, since the whole point is a handful of notes shown
// at their natural spacing.
export function renderTuneTabSVG(tabEvents, beatLength, showRhythm = true, numStrings = 4) {
  const startX = TAB_CLEF_WIDTH + TAB_LEFT_PAD;
  const { topPad, rowHeight: baseHeight } = tabRowMetrics(numStrings, showRhythm);
  const rowHeight = baseHeight + 12;
  const { placements, endX } = placeRow(tabEvents, startX, 0, false);
  const staffRight = endX + TAB_RIGHT_PAD;

  const rendered = renderTabRow(placements, {
    topLineY: topPad,
    numStrings,
    showRhythm,
    staffRight,
    beatLength,
    startBeat: 0,
    rowTop: 0,
    rowHeight,
  });

  rendered.timeline.forEach((s,i) => {
    const ev = tabEvents[i];
    s.tieStart = ev.tieStart;
    s.tieEnd = ev.tieEnd;
  });
  rendered.body += groupMarks(placements, { rowTop: 0, rowHeight, topLineY: topPad, numStrings,
    staffRight, row: { start: startX }, lastEvent: tabEvents.at(-1) }, false);
  const width = Math.ceil(staffRight);
  const height = Math.ceil(rowHeight);
  const svg = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">${rendered.body}</svg>`;
  return { svg, timeline: rendered.timeline, totalBeats: rendered.endBeat };
}

// ---------------------------------------------------------------------------
// Pitched staff
// ---------------------------------------------------------------------------

// Header, course names, repeat signs and ending labels occupy space in
// their own system. Never pack a repeat or a first ending on a row alone.
function rowLayout(form, width, staff, initialKey, meter) {
  const rows = [];
  let row;
  let previous = initialKey;
  for (const bar of form.bars) {
    const key = bar.signature || initialKey;
    const keyChange = JSON.stringify(key) !== JSON.stringify(previous);
    const left = bar.startRepeat ? 15 : 0;
    const right = barClosingWidth(bar.close);
    const natural = bar.events.reduce((sum, ev) => sum + widthForDuration(ev.duration), 0);
    const size = left + natural + right;
    if (!row || row.used + size > width - 6 || (staff && keyChange) || bar.label) {
      const cancellations = previous.filter(a => !key.some(b =>
        b.letter === a.letter && b.accidental === a.accidental))
        .map(a => ({ ...a, cancel: true }));
      const signature = [...cancellations, ...key];
      const time = bar.index === 0 ? meter : null;
      const start = staff ? 46 + keySignatureWidth(signature) + (time ? TIME_SIG_WIDTH + 5 : 0) : 39;
      row = { bars: [], signature, time, start, used: start };
      rows.push(row);
    }
    row.bars.push({ bar, left, right });
    row.used += size;
    previous = key;
  }
  return rows;
}

function staffGeometry(placements) {
  const diffs = placements.filter(p => p.ev.kind === 'note').map(p => diffFor(p.ev.letter, p.ev.octave));
  // Allow for a beam over a wide leap, but don't apply the highest note
  // in the entire tune to every line.
  const above = Math.max(0, Math.max(8, ...diffs) - 8) * HALF_SP;
  const below = Math.max(0, -Math.min(0, ...diffs)) * HALF_SP;
  const spread = Math.max(0, ...diffs) - Math.min(8, ...diffs);
  const pad = spread > 7 ? STEM_LENGTH + 8 : 34;
  return { topPad: above + pad, rowHeight: above + below + 2 * pad + STAFF_HEIGHT };
}

function renderStaffRow(placements, ctx) {
  const { topLineY, rowTop, rowHeight, beatLength, staffRight, row } = ctx;
  const bottom = topLineY + STAFF_HEIGHT;
  let body = '';
  for (let i = 0; i <= 4; i++) {
    const y = topLineY + i * SP;
    body += `<line x1="0" y1="${y}" x2="${staffRight}" y2="${y}" class="staff-line" />`;
  }
  body += clefGlyph(4, bottom);
  body += renderKeySignature(row.signature, 44, bottom);
  body += renderTimeSignature(row.time, 44 + keySignatureWidth(row.signature), topLineY);
  const signature = new Map(row.signature.filter(a => !a.cancel).map(a => [a.letter, a.accidental]));
  const accidentals = new Map();
  const timeline = [], stems = [];
  let beat = ctx.startBeat;
  for (const { ev, x, width } of placements) {
    if (ev.kind === 'bar') {
      accidentals.clear();
      body += renderBar(ev, x, topLineY, bottom);
      continue;
    }
    const cx = x + width / 2;
    const { type, dotted } = classifyDuration(ev.notatedDuration ?? ev.duration);
    const beatEnd = beat + ev.duration / beatLength;
    timeline.push({ xStart: x, xEnd: x + width, beatStart: beat, beatEnd, midi: ev.midi, rowTop, rowHeight });
    beat = beatEnd;
    if (ev.kind === 'rest') {
      body += renderRest(type, cx, topLineY);
      if (dotted) body += `<circle cx="${cx+12}" cy="${topLineY+24}" r="2" class="note-dot" />`;
      continue;
    }
    const diff = diffFor(ev.letter, ev.octave);
    const y = bottom - diff * HALF_SP;
    for (const d of ledgerDiffsFor(diff)) {
      const ly = bottom - d * HALF_SP;
      body += `<line x1="${cx-LEDGER_EXTEND}" y1="${ly}" x2="${cx+LEDGER_EXTEND}" y2="${ly}" class="ledger-line" />`;
    }
    // A change of key inside a measure takes effect immediately. Show the
    // affected accidentals until the next printed key signature.
    let symbol = ev.accidental;
    if (!symbol && !ev.tieEnd && ev.keySignature) {
      const expected = accidentals.get(diff) ?? signature.get(ev.letter);
      if (midiNumber(ev.letter, expected, ev.octave) !== ev.midi) {
        symbol = ev.keySignature.find(a => a.letter === ev.letter)?.accidental || 'natural';
      }
    }
    if (symbol) {
      accidentals.set(diff, symbol);
      body += accidentalGlyph(symbol, cx - 1.45 * SP, y);
    }
    body += renderNotehead(cx, y, type === 'whole' || type === 'half');
    if (dotted) body += `<circle cx="${cx+NOTEHEAD_RX+6}" cy="${diff % 2 ? y : y-HALF_SP}" r="2" class="note-dot" />`;
    stems.push({ ev, cx, y, diff, type });
  }
  return { body: body + renderStemsAndBeams(stems), timeline, endBeat: beat };
}

function groupMarks(placements, ctx, staff) {
  let body = '', tuplet, tie;
  for (const { ev, x, width } of placements) {
    if (ev.kind === 'bar') continue;
    const cx = x + width / 2;
    if (ev.tuplet) tuplet = { x: cx, n: Number(ev.tuplet) };
    if (ev.endTuplet && tuplet) {
      const ty = staff ? ctx.rowTop + 14 : ctx.rowTop + ctx.rowHeight - 3;
      body += `<text class="tuplet" x="${(tuplet.x+cx)/2}" y="${ty}">${tuplet.n}</text>`;
      tuplet = null;
    }
    if (ev.kind !== 'note') continue;
    const y = staff ? ctx.topLineY + STAFF_HEIGHT - diffFor(ev.letter, ev.octave) * HALF_SP
      : ctx.topLineY + (ctx.numStrings - 1 - ev.stringIndex) * TAB_SP;
    const arc = (a,b) => `<path class="tie" d="M${a} ${y+6} Q${(a+b)/2} ${y+18} ${b} ${y+6}" />`;
    if (ev.tieEnd) body += arc(tie ?? ctx.row.start, cx - 6);
    tie = ev.tieStart ? cx + 6 : null;
    if (tie && ev === ctx.lastEvent) body += arc(tie, ctx.staffRight);
  }
  return body;
}

export function renderScore(events, beatLength, width, { staff = false, numStrings = 4, key = [], meter = null } = {}) {
  const form = measureForm(events, meter);
  const rows = rowLayout(form, width, staff, key, meter);
  const written = [];
  let rowTop = 0, beat = 0, body = '';
  for (const row of rows) {
    const fixed = row.bars.reduce((s, b) => s + b.left + b.right, row.start);
    const scale = Math.min(MAX_JUSTIFY_STRETCH, (width - 6 - fixed) / (row.used - fixed));
    let x = row.start;
    const placements = [];
    for (const { bar, left, right } of row.bars) {
      const startX = x;
      if (left) {
        placements.push({ ev: { kind: 'bar', barType: 'bar_left_repeat' }, x, width: left });
        x += left;
      }
      for (const ev of bar.events) {
        const w = widthForDuration(ev.duration) * scale;
        placements.push({ ev, x, width: w, bar: bar.index });
        x += w;
      }
      placements.push({ ev: { kind: 'bar', barType: bar.close }, x, width: right });
      x += right;
      bar.left = startX;
      bar.right = x;
    }
    const hasEnding = row.bars.some(b => b.bar.ending);
    const geometry = staff ? staffGeometry(placements) : tabRowMetrics(numStrings, true);
    const extra = (hasEnding ? 19 : 0) + (!staff && row.bars.length > 1 ? 11 : 0);
    const rowHeight = geometry.rowHeight + extra + (staff ? 0 : 10);
    const topLineY = rowTop + geometry.topPad + extra;
    const ctx = { row, topLineY, numStrings, showRhythm: true, staffRight: x, beatLength,
      startBeat: beat, rowTop, rowHeight, lastEvent: row.bars.at(-1).bar.events.at(-1), practice: true };
    const rendered = staff ? renderStaffRow(placements, ctx) : renderTabRow(placements, ctx);
    body += rendered.body + groupMarks(placements, ctx, staff);
    for (const { bar } of row.bars) {
      const first = bar === row.bars[0].bar;
      const nx = first ? 6 : bar.left + 6;
      const ny = first && !staff ? topLineY + 1.7 * TAB_SP : rowTop + 12;
      body += `<text class="measure-number" x="${nx}" y="${ny}">${bar.number}</text>`;
      if (bar.ending) body += endingLabel(bar, Math.min(width - 42, bar.left + 27), rowTop + 20);
      bar.bounds = { x: first ? 0 : bar.left, y: rowTop, width: bar.right - (first ? 0 : bar.left), height: rowHeight };
    }
    let i = 0;
    for (const place of placements) {
      if (place.ev.kind === 'bar') continue;
      const { tieStart, tieEnd } = place.ev;
      written.push({ ...rendered.timeline[i++], tieStart, tieEnd, bar: place.bar });
    }
    beat = rendered.endBeat;
    rowTop += rowHeight + 6;
  }
  const height = Math.max(1, Math.ceil(rowTop - 6));
  const svg = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">${body}</svg>`;
  const timeline = performanceTimeline(written, form.order);
  return { ...form, written, timeline, totalBeats: timeline.at(-1)?.beatEnd ?? 0, svg, width, height };
}

export function renderWrappedPitchedStaffSVG(events, beatLength, width = 640, key = [], meter = null) {
  return renderScore(events, beatLength, width, { staff: true, key, meter });
}

// Scale Practice's staff view: a run of same-duration notes with no meter
// and no bar lines, so there's no rhythm to notate and nothing to beam -
// just correctly-placed noteheads with stems, justified to fill each row.
export function renderWrappedStaffSVG(notes, beatLength, maxRowWidth = 640) {
  if (!notes.length) return { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', timeline: [], totalBeats: 0 };

  const startX = 4 + CLEF_WIDTH + 0.3 * SP;
  const usable = maxRowWidth - 6;
  const noteWidth = 2.4 * SP;
  const perRow = Math.max(1, Math.floor((usable - startX) / noteWidth));
  let rowTop = 0, beat = 0, body = '';
  const timeline = [];
  for (let i = 0; i < notes.length; i += perRow) {
    const chunk = notes.slice(i, i + perRow);
    const width = i + perRow < notes.length ? (usable - startX) / perRow : noteWidth;
    const placements = chunk.map((note, j) => ({
      ev: { ...note, kind: 'note', duration: 0.25 }, x: startX + j * width, width,
    }));
    const { topPad, rowHeight } = staffGeometry(placements);
    const rendered = renderStaffRow(placements, {
      row: { signature: [] }, topLineY: rowTop + topPad, rowTop, rowHeight,
      staffRight: startX + chunk.length * width, beatLength, startBeat: beat,
    });
    timeline.push(...rendered.timeline);
    body += rendered.body;
    beat = rendered.endBeat;
    rowTop += rowHeight + SP;
  }
  const height = Math.ceil(rowTop - SP);
  const svg = `<svg viewBox="0 0 ${maxRowWidth} ${height}" width="${maxRowWidth}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">${body}</svg>`;
  return { svg, timeline, totalBeats: beat };
}

// Single-note renderers (Note Flashcards, Ear Training)
// ---------------------------------------------------------------------------

// Sizes its canvas to the note's own ledger-line needs rather than assuming
// a fixed height: a guitar's open low E sits two octaves below the staff,
// far outside any fixed box, and would otherwise render off-canvas.
export function renderStaffSVG(note) {
  const width = 210;
  const staffLeft = 0;
  const staffRight = width;

  const diff = diffFor(note.letter, note.octave);
  const ledgerAbove = diff > 8 ? Math.ceil((diff - 8) / 2) : 0;
  const ledgerBelow = diff < 0 ? Math.ceil(-diff / 2) : 0;

  const topPad = Math.max(2 * SP, ledgerAbove * SP + STEM_LENGTH * 0.7 + 0.5 * SP);
  const bottomPad = Math.max(1.6 * SP, ledgerBelow * SP + STEM_LENGTH * 0.7 + 0.5 * SP);
  const height = topPad + STAFF_HEIGHT + bottomPad;
  const topLineY = topPad;
  const bottomLineY = topLineY + STAFF_HEIGHT;

  let svg = `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg">`;
  for (let i = 0; i <= 4; i++) {
    const y = topLineY + i * SP;
    svg += `<line x1="${staffLeft}" y1="${y}" x2="${staffRight}" y2="${y}" class="staff-line" />`;
  }
  svg += clefGlyph(6, bottomLineY);

  const cx = width * 0.62;
  const y = bottomLineY - diff * HALF_SP;
  for (const ledgerDiff of ledgerDiffsFor(diff)) {
    const ly = bottomLineY - ledgerDiff * HALF_SP;
    svg += `<line x1="${cx - LEDGER_EXTEND}" y1="${ly}" x2="${cx + LEDGER_EXTEND}" y2="${ly}" class="ledger-line" />`;
  }
  if (note.accidental) svg += accidentalGlyph(note.accidental, cx - 1.6 * SP, y);
  svg += renderNotehead(cx, y, false);
  svg += renderIndividualStem({ y, diff, cx, type: 'quarter' });
  svg += `</svg>`;
  return svg;
}

export function renderTabSVG(note, numStrings = 4) {
  const width = 210;
  const topLineY = 0.9 * TAB_SP;
  const span = (numStrings - 1) * TAB_SP;
  const height = topLineY * 2 + span;

  let svg = `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg">`;
  for (let i = 0; i < numStrings; i++) {
    const y = topLineY + i * TAB_SP;
    svg += `<line x1="0" y1="${y}" x2="${width}" y2="${y}" class="staff-line" />`;
  }
  svg += renderTabClef(TAB_LEFT_PAD, topLineY, numStrings);

  // Tab string 0 is the lowest-pitched string; tab is drawn highest-first.
  const stringY = topLineY + (numStrings - 1 - note.stringIndex) * TAB_SP;
  const cx = width * 0.62;
  const label = String(note.fret);
  const halfW = 3.5 + label.length * 5;
  svg += `<rect x="${cx - halfW}" y="${stringY - 8}" width="${halfW * 2}" height="16" class="fret-cutout" />`;
  svg += `<text x="${cx}" y="${stringY + 5.8}" class="fret-number">${label}</text>`;
  svg += `</svg>`;
  return svg;
}

export function labelFor(note) {
  return noteLabel(note.letter, note.accidental);
}
