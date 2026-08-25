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
import { staffStep, noteLabel } from './notes.js';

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
  const glyph = symbol === '#' ? '&#9839;' : symbol === 'b' ? '&#9837;' : '&#9838;';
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
    s += accidentalGlyph(acc.accidental, startX + i * KEY_SIG_STEP, bottomLineY - diff * HALF_SP);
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

function barWidth(barType) {
  if (barType === 'bar_thin') return 0.9 * SP;
  return 1.5 * SP;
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

function isFlexible(ev) {
  return ev.kind === 'note' || ev.kind === 'rest';
}

function naturalWidthOf(ev) {
  return ev.kind === 'bar' ? barWidth(ev.barType) : widthForDuration(ev.duration);
}

// Groups a flat event stream into whole measures (each ending at its
// closing bar line), then greedily packs whole measures into rows. Real
// notation always breaks at a barline, never mid-measure, so a measure that
// would overflow starts the next row instead of splitting. A single measure
// too wide for a row on its own still gets its own row rather than being
// clipped.
//
// Event streams with no bar lines at all - Scale Practice's exercises, which
// have no concept of a measure - fall back to breaking wherever fits.
// Treating the whole sequence as one indivisible "measure" (as this used to)
// meant a multi-octave scale could never wrap onto a second row at any width.
function packRows(events, availableWidth, firstRowStartX, laterRowStartX) {
  const hasBars = events.some((ev) => ev.kind === 'bar');
  const groups = [];

  if (hasBars) {
    let current = [];
    for (const ev of events) {
      current.push(ev);
      if (ev.kind === 'bar') {
        groups.push(current);
        current = [];
      }
    }
    if (current.length) groups.push(current);
  } else {
    for (const ev of events) groups.push([ev]);
  }

  const rows = [];
  let currentRow = [];
  let currentWidth = firstRowStartX;
  for (const group of groups) {
    const w = group.reduce((sum, ev) => sum + naturalWidthOf(ev), 0);
    if (currentWidth + w > availableWidth && currentRow.length) {
      rows.push(currentRow);
      currentRow = [];
      currentWidth = laterRowStartX;
    }
    currentRow.push(...group);
    currentWidth += w;
  }
  if (currentRow.length) rows.push(currentRow);
  return rows;
}

// Second layout pass: stretches a row's note/rest spacing so the row exactly
// fills `targetWidth`. Bar lines keep their natural width (stretching them
// would just spread the barline glyphs apart from their own measures), so
// only the flexible events absorb the difference.
//
// `justify` is false for the final system, which engravers leave at its
// natural width rather than stretching a half-empty line across the page.
// An underfull system is never stretched to the full width - engravers cap
// how far a line may be justified, because a single short measure spread
// across a whole page reads far worse than a short line that simply ends
// early. This matters most on a phone, where a header (clef, key, meter)
// can leave too little room for even one measure and the opening pickup
// ends up alone on the first system.
const MAX_JUSTIFY_STRETCH = 1.75;

function placeRow(rowEvents, startX, targetWidth, justify) {
  const lastIndex = rowEvents.length - 1;
  const widthAt = (ev, i) =>
    i === lastIndex && ev.kind === 'bar' ? barClosingWidth(ev.barType) : naturalWidthOf(ev);

  let flexTotal = 0;
  let fixedTotal = 0;
  rowEvents.forEach((ev, i) => {
    if (isFlexible(ev)) flexTotal += widthAt(ev, i);
    else fixedTotal += widthAt(ev, i);
  });

  let stretch = 1;
  let filled = false;
  if (justify && flexTotal > 0) {
    const room = targetWidth - startX - fixedTotal;
    if (room > 0) {
      const needed = room / flexTotal;
      stretch = Math.min(needed, MAX_JUSTIFY_STRETCH);
      filled = needed <= MAX_JUSTIFY_STRETCH;
    }
  }

  const placements = [];
  let x = startX;
  rowEvents.forEach((ev, i) => {
    const base = widthAt(ev, i);
    const w = isFlexible(ev) ? base * stretch : base;
    placements.push({ ev, x, width: w });
    x += w;
  });
  return { placements, endX: x, filled };
}

// ---------------------------------------------------------------------------
// Bar lines and endings (shared by both notation modes)
// ---------------------------------------------------------------------------

function renderBar(ev, x, topY, bottomY) {
  const midY = (topY + bottomY) / 2;
  if (ev.barType === 'bar_left_repeat') {
    let s = `<line x1="${x + 1}" y1="${topY}" x2="${x + 1}" y2="${bottomY}" class="bar-line-thick" />`;
    s += `<line x1="${x + 5}" y1="${topY}" x2="${x + 5}" y2="${bottomY}" class="bar-line-thin" />`;
    s += `<circle cx="${x + 10}" cy="${midY - 0.5 * SP}" r="2.2" class="repeat-dot" />`;
    s += `<circle cx="${x + 10}" cy="${midY + 0.5 * SP}" r="2.2" class="repeat-dot" />`;
    return s + endingLabel(ev, x + 14, topY);
  }
  if (ev.barType === 'bar_right_repeat') {
    let s = `<circle cx="${x + 3}" cy="${midY - 0.5 * SP}" r="2.2" class="repeat-dot" />`;
    s += `<circle cx="${x + 3}" cy="${midY + 0.5 * SP}" r="2.2" class="repeat-dot" />`;
    s += `<line x1="${x + 8}" y1="${topY}" x2="${x + 8}" y2="${bottomY}" class="bar-line-thin" />`;
    s += `<line x1="${x + 12}" y1="${topY}" x2="${x + 12}" y2="${bottomY}" class="bar-line-thick" />`;
    return s + endingLabel(ev, x, topY);
  }
  if (ev.barType === 'bar_thin_thin' || ev.barType === 'bar_thin_thick') {
    let s = `<line x1="${x + 4}" y1="${topY}" x2="${x + 4}" y2="${bottomY}" class="bar-line-thin" />`;
    s += `<line x1="${x + 9}" y1="${topY}" x2="${x + 9}" y2="${bottomY}" class="bar-line-thick" />`;
    return s + endingLabel(ev, x + 13, topY);
  }
  return `<line x1="${x + 4}" y1="${topY}" x2="${x + 4}" y2="${bottomY}" class="bar-line-thin" />` + endingLabel(ev, x + 8, topY);
}

function endingLabel(ev, x, topY) {
  if (!ev.startEnding) return '';
  return (
    `<line x1="${x}" y1="${topY - 1.1 * SP}" x2="${x + 2.4 * SP}" y2="${topY - 1.1 * SP}" class="ending-bracket" />` +
    `<line x1="${x}" y1="${topY - 1.1 * SP}" x2="${x}" y2="${topY - 0.45 * SP}" class="ending-bracket" />` +
    `<text x="${x + 0.35 * SP}" y="${topY - 0.35 * SP}" class="ending-label">${ev.startEnding}.</text>`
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

const TAB_SP = 15; // distance between adjacent tab string lines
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
  const { topLineY, numStrings, showRhythm, rowWidth, staffRight, beatLength } = ctx;
  const bottomLineY = topLineY + (numStrings - 1) * TAB_SP;

  let body = '';
  for (let i = 0; i < numStrings; i++) {
    const y = topLineY + i * TAB_SP;
    body += `<line x1="0" y1="${y}" x2="${staffRight}" y2="${y}" class="staff-line" />`;
  }
  body += renderTabClef(TAB_LEFT_PAD, topLineY, numStrings);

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
      timeline.push({ xStart: x, xEnd: x + width, beatStart: beat, beatEnd: beat + beatSpan, rowTop: ctx.rowTop, rowHeight: ctx.rowHeight });
      beat += beatSpan;
      continue;
    }

    const stringY = topLineY + (numStrings - 1 - ev.stringIndex) * TAB_SP;
    const label = String(ev.fret);
    const halfW = 3.6 + label.length * 3.4;
    // Knock a gap in the string line behind the number instead of boxing it.
    body += `<rect x="${cx - halfW}" y="${stringY - 6.5}" width="${halfW * 2}" height="13" class="fret-cutout" />`;
    const cls = ev.octaveShift ? 'fret-number fret-number-shifted' : 'fret-number';
    body += `<text x="${cx}" y="${stringY + 4.4}" class="${cls}">${label}</text>`;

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
  void rowWidth;
  return { body, timeline, endBeat: beat };
}

function tabRowMetrics(numStrings, showRhythm) {
  const topPad = 0.9 * TAB_SP;
  const staffSpan = (numStrings - 1) * TAB_SP;
  const bottomPad = tabRhythmHeight(showRhythm);
  return { topPad, staffSpan, bottomPad, rowHeight: topPad + staffSpan + bottomPad };
}

export function renderWrappedTabSVG(tabEvents, beatLength, maxRowWidth = 640, showRhythm = true, numStrings = 4) {
  const startX = TAB_CLEF_WIDTH + TAB_LEFT_PAD;
  const usable = maxRowWidth - TAB_RIGHT_PAD;
  const rows = packRows(tabEvents, usable, startX, startX);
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
      rowWidth: usable,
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
  const { topPad, rowHeight } = tabRowMetrics(numStrings, showRhythm);
  const { placements, endX } = placeRow(tabEvents, startX, 0, false);
  const staffRight = endX + TAB_RIGHT_PAD;

  const rendered = renderTabRow(placements, {
    topLineY: topPad,
    numStrings,
    showRhythm,
    rowWidth: staffRight,
    staffRight,
    beatLength,
    startBeat: 0,
    rowTop: 0,
    rowHeight,
  });

  const width = Math.ceil(staffRight);
  const height = Math.ceil(rowHeight);
  const svg = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">${rendered.body}</svg>`;
  return { svg, timeline: rendered.timeline, totalBeats: rendered.endBeat };
}

// ---------------------------------------------------------------------------
// Pitched staff
// ---------------------------------------------------------------------------

const STAFF_LEFT_PAD = 4;
const STAFF_RIGHT_PAD = 6;

// Tune Importer's "standard notation" view. Unlike a scale exercise, a real
// tune has varied rhythm, so every note gets its correct notehead, stem and
// beam at its actual pitch. Expects tabEvents shaped like core/abc.js's
// output with fretboard positions already resolved - the same shape the tab
// renderer takes, plus letter/accidental/octave for pitch placement.
export function renderWrappedPitchedStaffSVG(tabEvents, beatLength, maxRowWidth = 640, keySignature = [], timeSignature = null) {
  const noteEvents = tabEvents.filter((e) => e.kind === 'note');
  if (!noteEvents.length) return { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', timeline: [], totalBeats: 0 };

  const diffs = noteEvents.map((e) => diffFor(e.letter, e.octave));
  const maxDiff = Math.max(8, ...diffs);
  const minDiff = Math.min(0, ...diffs);

  // Headroom is measured from the actual pitch range plus whatever the
  // stems and beams need above/below the outermost noteheads.
  const aboveStaff = Math.max(0, (maxDiff - 8) * HALF_SP) + STEM_LENGTH + 0.8 * SP;
  const belowStaff = Math.max(0, -minDiff * HALF_SP) + STEM_LENGTH + 0.6 * SP;
  const topPad = Math.max(2.1 * SP, aboveStaff); // 2.1sp clears the clef's upper curl
  const bottomPad = Math.max(1.2 * SP, belowStaff);
  const rowHeight = topPad + STAFF_HEIGHT + bottomPad;
  const ROW_GAP = 1.1 * SP;
  const pitch = rowHeight + ROW_GAP;

  const keySigWidth = keySignatureWidth(keySignature);
  const firstStartX = STAFF_LEFT_PAD + CLEF_WIDTH + keySigWidth + (timeSignature ? TIME_SIG_WIDTH + 0.4 * SP : 0);
  const laterStartX = STAFF_LEFT_PAD + CLEF_WIDTH + keySigWidth + 0.3 * SP;
  const usable = maxRowWidth - STAFF_RIGHT_PAD;

  const rows = packRows(tabEvents, usable, firstStartX, laterStartX);

  let body = '';
  let timeline = [];
  let beat = 0;
  let maxRight = 0;

  // A pickup (anacrusis) isn't counted as a measure: if the music before the
  // first barline is short of a full bar, numbering starts at 0 so the first
  // *complete* measure becomes bar 1, which is how printed music numbers a
  // tune that starts mid-bar - as most of these do. Leading barlines are
  // skipped when measuring it, since an ABC tune very often opens with a
  // "|:" before any note has been played.
  let measureNumber = 1;
  if (timeSignature) {
    const barDuration = timeSignature.num / timeSignature.den;
    let pickup = 0;
    let started = false;
    for (const ev of tabEvents) {
      if (ev.kind === 'bar') {
        if (started) break;
        continue;
      }
      started = true;
      pickup += ev.duration || 0;
    }
    if (started && pickup < barDuration * 0.95) measureNumber = 0;
  }

  // Only a barline that actually closes a measure containing music advances
  // the count - an opening repeat sign shouldn't number a bar that hasn't
  // happened yet.
  let measureHasMusic = false;

  rows.forEach((rowEvents, rowIndex) => {
    const isLast = rowIndex === rows.length - 1;
    const startX = rowIndex === 0 ? firstStartX : laterStartX;
    const { placements, endX, filled } = placeRow(rowEvents, startX, usable, !isLast);
    const staffRight = filled ? usable : Math.max(endX, startX + 2 * SP);
    maxRight = Math.max(maxRight, staffRight);

    const rowTop = rowIndex * pitch;
    const topLineY = rowTop + topPad;
    const bottomLineY = topLineY + STAFF_HEIGHT;

    for (let i = 0; i <= 4; i++) {
      const y = topLineY + i * SP;
      body += `<line x1="0" y1="${y}" x2="${staffRight}" y2="${y}" class="staff-line" />`;
    }

    body += clefGlyph(STAFF_LEFT_PAD, bottomLineY);
    body += renderKeySignature(keySignature, STAFF_LEFT_PAD + CLEF_WIDTH, bottomLineY);
    if (rowIndex === 0 && timeSignature) {
      body += renderTimeSignature(timeSignature, STAFF_LEFT_PAD + CLEF_WIDTH + keySigWidth, topLineY);
    }
    if (rowIndex > 0) {
      body += `<text x="0" y="${topLineY - 0.5 * SP}" class="measure-number">${measureNumber}</text>`;
    }

    const rowNotes = [];
    for (const { ev, x, width } of placements) {
      if (ev.kind === 'bar') {
        body += renderBar(ev, x, topLineY, bottomLineY);
        if (measureHasMusic) {
          measureNumber++;
          measureHasMusic = false;
        }
        continue;
      }

      const beatSpan = ev.duration / beatLength;
      const cx = x + width / 2;
      measureHasMusic = true;

      if (ev.kind === 'rest') {
        const { type } = classifyDuration(ev.notatedDuration ?? ev.duration);
        body += renderRest(type, cx, topLineY);
        timeline.push({ xStart: x, xEnd: x + width, beatStart: beat, beatEnd: beat + beatSpan, rowTop, rowHeight });
        beat += beatSpan;
        continue;
      }

      const diff = diffFor(ev.letter, ev.octave);
      const y = bottomLineY - diff * HALF_SP;

      for (const ledgerDiff of ledgerDiffsFor(diff)) {
        const ly = bottomLineY - ledgerDiff * HALF_SP;
        body += `<line x1="${cx - LEDGER_EXTEND}" y1="${ly}" x2="${cx + LEDGER_EXTEND}" y2="${ly}" class="ledger-line" />`;
      }
      if (ev.accidental) body += accidentalGlyph(ev.accidental, cx - 1.55 * SP, y);

      const { type, dotted } = classifyDuration(ev.notatedDuration ?? ev.duration);
      body += renderNotehead(cx, y, type === 'whole' || type === 'half');
      if (dotted) {
        // The dot sits in a space, never on a line.
        const dotY = diff % 2 === 0 ? y - HALF_SP : y;
        body += `<circle cx="${cx + NOTEHEAD_RX + 0.4 * SP}" cy="${dotY}" r="2" class="note-dot" />`;
      }

      // Stems and beams are drawn after the whole row is placed: a beam has
      // to see every note in its group before it can pick a direction and
      // slant, and those notes haven't been positioned yet on this pass.
      rowNotes.push({ ev, cx, y, diff, type });

      timeline.push({ xStart: x, xEnd: x + width, beatStart: beat, beatEnd: beat + beatSpan, midi: ev.midi, rowTop, rowHeight });
      beat += beatSpan;
    }

    body += renderStemsAndBeams(rowNotes);
  });

  const width = Math.ceil(maxRight + STAFF_RIGHT_PAD);
  const height = Math.ceil((rows.length - 1) * pitch + rowHeight);
  const svg = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">${body}</svg>`;
  return { svg, timeline, totalBeats: beat };
}

// Scale Practice's staff view: a run of same-duration notes with no meter
// and no bar lines, so there's no rhythm to notate and nothing to beam -
// just correctly-placed noteheads with stems, justified to fill each row.
export function renderWrappedStaffSVG(notes, beatLength, maxRowWidth = 640) {
  if (!notes.length) return { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', timeline: [], totalBeats: 0 };

  const diffs = notes.map((n) => diffFor(n.letter, n.octave));
  const maxDiff = Math.max(8, ...diffs);
  const minDiff = Math.min(0, ...diffs);
  const aboveStaff = Math.max(0, (maxDiff - 8) * HALF_SP) + STEM_LENGTH + 0.8 * SP;
  const belowStaff = Math.max(0, -minDiff * HALF_SP) + STEM_LENGTH + 0.6 * SP;
  const topPad = Math.max(2.1 * SP, aboveStaff); // 2.1sp clears the clef's upper curl
  const bottomPad = Math.max(1.2 * SP, belowStaff);
  const rowHeight = topPad + STAFF_HEIGHT + bottomPad;
  const ROW_GAP = 1.1 * SP;
  const pitch = rowHeight + ROW_GAP;

  const startX = STAFF_LEFT_PAD + CLEF_WIDTH + 0.3 * SP;
  const usable = maxRowWidth - STAFF_RIGHT_PAD;
  const noteWidth = 2.4 * SP;
  const perRow = Math.max(1, Math.floor((usable - startX) / noteWidth));

  const rows = [];
  for (let i = 0; i < notes.length; i += perRow) rows.push(notes.slice(i, i + perRow));

  let body = '';
  const timeline = [];
  let beat = 0;
  let maxRight = 0;

  rows.forEach((rowNotes, rowIndex) => {
    const isLast = rowIndex === rows.length - 1;
    const natural = rowNotes.length * noteWidth;
    const stretch = !isLast && natural > 0 ? (usable - startX) / natural : 1;
    const step = noteWidth * stretch;
    const rowRight = isLast ? startX + natural : usable;
    maxRight = Math.max(maxRight, rowRight);

    const rowTop = rowIndex * pitch;
    const topLineY = rowTop + topPad;
    const bottomLineY = topLineY + STAFF_HEIGHT;

    for (let i = 0; i <= 4; i++) {
      const y = topLineY + i * SP;
      body += `<line x1="0" y1="${y}" x2="${rowRight}" y2="${y}" class="staff-line" />`;
    }
    body += clefGlyph(STAFF_LEFT_PAD, bottomLineY);

    rowNotes.forEach((note, i) => {
      const x = startX + i * step;
      const cx = x + step / 2;
      const diff = diffFor(note.letter, note.octave);
      const y = bottomLineY - diff * HALF_SP;

      for (const ledgerDiff of ledgerDiffsFor(diff)) {
        const ly = bottomLineY - ledgerDiff * HALF_SP;
        body += `<line x1="${cx - LEDGER_EXTEND}" y1="${ly}" x2="${cx + LEDGER_EXTEND}" y2="${ly}" class="ledger-line" />`;
      }
      if (note.accidental) body += accidentalGlyph(note.accidental, cx - 1.55 * SP, y);
      body += renderNotehead(cx, y, false);
      body += renderIndividualStem({ y, diff, cx, type: 'quarter' });

      const beatSpan = 0.25 / beatLength;
      timeline.push({ xStart: x, xEnd: x + step, beatStart: beat, beatEnd: beat + beatSpan, midi: note.midi, rowTop, rowHeight });
      beat += beatSpan;
    });
  });

  const width = Math.ceil(maxRight + STAFF_RIGHT_PAD);
  const height = Math.ceil((rows.length - 1) * pitch + rowHeight);
  const svg = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">${body}</svg>`;
  return { svg, timeline, totalBeats: beat };
}

// ---------------------------------------------------------------------------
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
  const halfW = 3.6 + label.length * 3.4;
  svg += `<rect x="${cx - halfW}" y="${stringY - 6.5}" width="${halfW * 2}" height="13" class="fret-cutout" />`;
  svg += `<text x="${cx}" y="${stringY + 4.4}" class="fret-number">${label}</text>`;
  svg += `</svg>`;
  return svg;
}

export function labelFor(note) {
  return noteLabel(note.letter, note.accidental);
}
