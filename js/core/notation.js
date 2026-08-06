// Hand-rolled SVG rendering for a single treble-clef note and a mandolin
// tab position. Kept dependency-free so the whole toolkit runs with no
// build step and no network access.
import { staffStep, noteLabel } from './notes.js';

const LINE_GAP = 16; // px between adjacent staff lines
const HALF_GAP = LINE_GAP / 2;
const STAFF_STEP_E4 = staffStep('E', 4); // bottom line of the treble staff, in absolute staff-step units

// All position math below works in "diff" units: staffStep(note) - STAFF_STEP_E4.
// diff 0/2/4/6/8 are the 5 staff lines (E4 G4 B4 D5 F5); odd diffs are the spaces between them.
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

// A guitar's open low E (E2) sits two full octaves below the staff - far
// more ledger lines than the fixed-height canvas this used to have room
// for, so that note's head (and its ledger lines) rendered below the
// visible viewBox and simply didn't show up ("dropped off the card").
// Sizing topMargin/bottomMargin/height from the actual note's ledger needs
// (the same technique renderWrappedStaffSVG already uses for a whole
// sequence of notes) means any note - however far above or below the
// staff - always has room to be seen in full.
export function renderStaffSVG(note) {
  const width = 220;
  const staffLeft = 60;
  const staffRight = width - 20;

  const diff = diffFor(note.letter, note.octave);
  const ledgerAbove = diff > 8 ? Math.ceil((diff - 8) / 2) : 0;
  const ledgerBelow = diff < 0 ? Math.ceil(-diff / 2) : 0;

  const topMargin = 40 + ledgerAbove * LINE_GAP; // room for the clef glyph + any ledger lines above
  const staffHeight = 4 * LINE_GAP;
  const bottomMargin = 40 + ledgerBelow * LINE_GAP; // room for any ledger lines below + stem tail
  const height = topMargin + staffHeight + bottomMargin;

  const topLineY = topMargin;
  const bottomLineY = topLineY + staffHeight;

  let svg = `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg">`;

  for (let i = 0; i <= 4; i++) {
    const y = topLineY + i * LINE_GAP;
    svg += `<line x1="${staffLeft}" y1="${y}" x2="${staffRight}" y2="${y}" class="staff-line" />`;
  }

  svg += `<text x="${staffLeft - 38}" y="${topLineY + LINE_GAP * 3 + 6}" class="clef-glyph">&#x1D11E;</text>`;

  const noteX = staffLeft + 90;
  const noteY = bottomLineY - diff * HALF_GAP;

  for (const ledgerDiff of ledgerDiffsFor(diff)) {
    const y = bottomLineY - ledgerDiff * HALF_GAP;
    svg += `<line x1="${noteX - 14}" y1="${y}" x2="${noteX + 14}" y2="${y}" class="ledger-line" />`;
  }

  if (note.accidental) {
    const glyph = note.accidental === '#' ? '&#9839;' : '&#9837;';
    svg += `<text x="${noteX - 26}" y="${noteY + 6}" class="accidental-glyph">${glyph}</text>`;
  }

  svg += `<ellipse cx="${noteX}" cy="${noteY}" rx="7.5" ry="6" class="notehead" transform="rotate(-18 ${noteX} ${noteY})" />`;

  const stemUp = diff <= 4; // B4 and below get an up-stem, per convention
  const stemX = stemUp ? noteX + 7 : noteX - 7;
  const stemY2 = stemUp ? noteY - 34 : noteY + 34;
  svg += `<line x1="${stemX}" y1="${noteY}" x2="${stemX}" y2="${stemY2}" class="note-stem" />`;

  svg += `</svg>`;
  return svg;
}

export function renderTabSVG(note, numStrings = 4) {
  const width = 220;
  const height = 200;
  const staffLeft = 40;
  const staffRight = width - 20;
  const topLineY = 60;
  const lineGap = 22;

  let svg = `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg">`;
  svg += `<text x="4" y="${topLineY + lineGap * 1.5 + 5}" class="tab-label">TAB</text>`;

  for (let i = 0; i < numStrings; i++) {
    const y = topLineY + i * lineGap;
    svg += `<line x1="${staffLeft}" y1="${y}" x2="${staffRight}" y2="${y}" class="staff-line" />`;
  }

  // Tab string index 0 (top line) is the highest-pitched string (E); our
  // fretboard model numbers strings low-to-high, so flip for display.
  const displayRow = numStrings - 1 - note.stringIndex;
  const y = topLineY + displayRow * lineGap;
  const x = staffLeft + 90;

  svg += `<rect x="${x - 12}" y="${y - 11}" width="24" height="22" class="fret-box" />`;
  svg += `<text x="${x}" y="${y + 6}" class="fret-number">${note.fret}</text>`;

  svg += `</svg>`;
  return svg;
}

export function labelFor(note) {
  return noteLabel(note.letter, note.accidental);
}

// Renders a full tune as one long horizontally-scrolling tab strip, with a
// row of rhythm glyphs (notehead + stem + flags, no staff/pitch placement)
// above it showing note values. Expects "tab events" already resolved to
// fret positions (see core/abc.js + fretboard.pickTabPositions - kept out of
// this module so it stays a plain renderer): { kind: 'note', stringIndex,
// fret, duration, notatedDuration, octaveShift } | { kind: 'rest', duration }
// | { kind: 'bar', barType, startEnding }.
//
// Also returns a "timeline": for each note/rest, its pixel span, its pitch
// (for notes - lets a caller schedule audio from the same data used to lay
// out the SVG, so sound and scroll position can never drift apart), and its
// position in BEATS (duration / beatLength) rather than milliseconds, so a
// caller can convert beats -> ms at whatever tempo the user picks, live,
// without re-rendering the SVG.
const RHYTHM_ROW_HEIGHT = 42;
const RHYTHM_BASELINE_Y = RHYTHM_ROW_HEIGHT - 8;
const TUNE_LINE_GAP = 24;

// Top padding above the tab lines: room for the rhythm row when it's shown,
// or just a small margin when it's not (Scale Practice can turn it off).
function topPadFor(showRhythm) {
  return showRhythm ? 46 + RHYTHM_ROW_HEIGHT : 20;
}
const TUNE_LEFT_PAD = 16;
const TUNE_RIGHT_PAD = 24;

function widthForDuration(duration) {
  return Math.max(30, (duration / 0.125) * 24);
}

function widthOfEvent(ev) {
  return ev.kind === 'bar' ? (ev.barType === 'bar_thin' ? 14 : 22) : widthForDuration(ev.duration);
}

// Falls back to plain per-event wrapping (no measure awareness) for event
// streams with no bar lines at all - e.g. Scale Practice's note sequences,
// which have no concept of a measure at all. Measure-aware wrapping (below)
// only makes sense when there are measures to respect; without any bars,
// treating the whole sequence as "one measure" (as it used to) meant it could
// never wrap onto more than one row, at any width - breaking wherever fits,
// like this, is both the old pre-measure-aware behavior and exactly correct
// here.
function wrapByEvent(tabEvents, maxRowWidth, rowStartWidth) {
  const rows = [];
  let currentRow = [];
  let currentWidth = rowStartWidth;
  for (const ev of tabEvents) {
    const w = widthOfEvent(ev);
    if (currentWidth + w > maxRowWidth && currentRow.length) {
      rows.push(currentRow);
      currentRow = [];
      currentWidth = rowStartWidth;
    }
    currentRow.push(ev);
    currentWidth += w;
  }
  if (currentRow.length) rows.push(currentRow);
  return rows;
}

// Groups a flat event stream into whole measures (each ending at its closing
// bar line), then greedily packs whole measures into rows - real notation
// always wraps at a barline, never mid-measure, so a measure that would
// overflow the row just starts the next row instead of splitting. A single
// measure wider than maxRowWidth on its own (an implausibly busy bar) still
// gets its own row rather than being clipped or split.
function wrapByMeasure(tabEvents, maxRowWidth, rowStartWidth) {
  if (!tabEvents.some((ev) => ev.kind === 'bar')) {
    return wrapByEvent(tabEvents, maxRowWidth, rowStartWidth);
  }

  const measures = [];
  let currentMeasure = [];
  for (const ev of tabEvents) {
    currentMeasure.push(ev);
    if (ev.kind === 'bar') {
      measures.push(currentMeasure);
      currentMeasure = [];
    }
  }
  if (currentMeasure.length) measures.push(currentMeasure);

  const rows = [];
  let currentRow = [];
  let currentWidth = rowStartWidth;
  for (const measure of measures) {
    const w = measure.reduce((sum, ev) => sum + widthOfEvent(ev), 0);
    if (currentWidth + w > maxRowWidth && currentRow.length) {
      rows.push(currentRow);
      currentRow = [];
      currentWidth = rowStartWidth;
    }
    currentRow.push(...measure);
    currentWidth += w;
  }
  if (currentRow.length) rows.push(currentRow);
  return rows;
}

// Nearest-match note-value classifier (whole/half/quarter/eighth/sixteenth,
// dotted or not). Deliberately approximate rather than exact: it has to cope
// with values abcjs hands back for triplets/odd meters that don't land
// exactly on a standard fraction, and an approximate glyph beats none.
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

// Draws just the notehead (+ dot) for the rhythm row - the stem/flag/beam is
// deferred to renderRhythmStemsAndBeams below, once every note in the row has
// a known x position (a beam has to look ahead to its group's other notes).
// Returns the glyph's type/cx/cy alongside the SVG so the caller can collect
// beamable notes without re-classifying the duration a second time.
function renderRhythmNotehead(duration, x, yOffset) {
  const { type, dotted } = classifyDuration(duration);
  const cx = x;
  const cy = RHYTHM_BASELINE_Y + yOffset;
  const hollow = type === 'whole' || type === 'half';
  const headClass = hollow ? 'rhythm-notehead rhythm-notehead-hollow' : 'rhythm-notehead';
  let s = `<ellipse cx="${cx}" cy="${cy}" rx="5.5" ry="4.5" class="${headClass}" transform="rotate(-18 ${cx} ${cy})" />`;
  if (dotted) s += `<circle cx="${cx + 10}" cy="${cy}" r="1.6" class="rhythm-dot" />`;
  return { svg: s, type, cx, cy };
}

function renderRhythmIndividualStem(n) {
  const { cx, cy, type } = n;
  if (type === 'whole') return '';
  const stemX = cx + 5;
  const stemTopY = cy - 24;
  let s = `<line x1="${stemX}" y1="${cy}" x2="${stemX}" y2="${stemTopY}" class="rhythm-stem" />`;
  if (type === 'eighth' || type === 'sixteenth') {
    s += `<path d="M${stemX} ${stemTopY} q 7 3 6 10" class="rhythm-flag" />`;
  }
  if (type === 'sixteenth') {
    s += `<path d="M${stemX} ${stemTopY + 7} q 7 3 6 10" class="rhythm-flag" />`;
  }
  return s;
}

// Rhythm-row equivalent of renderBeamGroup - every stem in the row shares the
// same fixed baseline (unlike the pitched staff, there's no note-to-note
// height variation), so the beam is just a flat line at the common stem tip.
function renderRhythmBeamGroup(group) {
  const beamY = Math.min(...group.map((n) => n.cy - 24));
  let s = '';
  const stemXs = group.map((n) => n.cx + 5);
  group.forEach((n, i) => {
    s += `<line x1="${stemXs[i]}" y1="${n.cy}" x2="${stemXs[i]}" y2="${beamY}" class="rhythm-stem" />`;
  });
  s += `<line x1="${stemXs[0]}" y1="${beamY}" x2="${stemXs[stemXs.length - 1]}" y2="${beamY}" class="rhythm-beam" />`;

  group.forEach((n, i) => {
    if (n.type !== 'sixteenth') return;
    const stemX = stemXs[i];
    const targetX = i < stemXs.length - 1 ? stemXs[i + 1] : i > 0 ? stemXs[i - 1] : stemX + 14;
    const dir = targetX >= stemX ? 1 : -1;
    const dist = Math.min(Math.abs(targetX - stemX), 14);
    const endX = stemX + dir * dist;
    s += `<line x1="${stemX}" y1="${beamY + 4}" x2="${endX}" y2="${beamY + 4}" class="rhythm-beam" />`;
  });

  return s;
}

// Rhythm-row equivalent of renderStemsAndBeams: groups consecutive beamable
// notes by the same startBeam/endBeam flags the pitched staff view uses (see
// core/abc.js), falling back to an individual stem/flag otherwise.
function renderRhythmStemsAndBeams(rowNotes) {
  let s = '';
  let i = 0;
  while (i < rowNotes.length) {
    const n = rowNotes[i];
    const beamable = n.type === 'eighth' || n.type === 'sixteenth';

    if (beamable && n.ev.startBeam) {
      const group = [n];
      let j = i + 1;
      while (j < rowNotes.length) {
        group.push(rowNotes[j]);
        if (rowNotes[j].ev.endBeam) break;
        j++;
      }
      if (group.length >= 2) {
        s += renderRhythmBeamGroup(group);
        i = j + 1;
        continue;
      }
    }

    s += renderRhythmIndividualStem(n);
    i++;
  }
  return s;
}

// Renders one row's worth of events (rhythm glyphs + fret boxes + bar
// lines), offset vertically by `yOffset`, continuing the running beat
// count from `startBeat`. Returns the row's own content (not the tab's
// horizontal staff lines - callers draw those separately, since a wrapped
// multi-row layout wants every row's lines spanning the same full width
// rather than each row only as wide as its own content).
function renderRow(rowEvents, beatLength, startBeat, yOffset, showRhythm, rowHeight, numStrings) {
  let x = TUNE_LEFT_PAD;
  let beat = startBeat;
  const top = topPadFor(showRhythm) + yOffset;
  const bottomY = top + (numStrings - 1) * TUNE_LINE_GAP;
  const midY = top + ((numStrings - 1) * TUNE_LINE_GAP) / 2;
  let body = '';
  const timeline = [];
  const rhythmNotes = []; // collected for the stem/beam pass below, drawn once every note's x position in this row is known

  for (const ev of rowEvents) {
    if (ev.kind === 'bar') {
      body += renderBar(ev, x, midY, bottomY);
      x += ev.barType === 'bar_thin' ? 14 : 22;
    } else if (ev.kind === 'rest') {
      const w = widthForDuration(ev.duration);
      const beatSpan = ev.duration / beatLength;
      timeline.push({ xStart: x, xEnd: x + w, beatStart: beat, beatEnd: beat + beatSpan, rowTop: yOffset, rowHeight });
      x += w;
      beat += beatSpan;
    } else if (ev.kind === 'note') {
      const w = widthForDuration(ev.duration);
      const beatSpan = ev.duration / beatLength;
      const displayRow = numStrings - 1 - ev.stringIndex;
      const y = top + displayRow * TUNE_LINE_GAP;
      const boxX = x + w / 2;
      const cls = ev.octaveShift ? 'fret-box fret-box-shifted' : 'fret-box';
      if (showRhythm) {
        const glyph = renderRhythmNotehead(ev.notatedDuration ?? ev.duration, boxX, yOffset);
        body += glyph.svg;
        rhythmNotes.push({ ev, cx: glyph.cx, cy: glyph.cy, type: glyph.type });
      }
      body += `<rect x="${boxX - 11}" y="${y - 10}" width="22" height="20" class="${cls}" />`;
      body += `<text x="${boxX}" y="${y + 5}" class="fret-number">${ev.fret}</text>`;
      // soundingMidi (when present - see tune-importer/importer.js) is the
      // pitch this fret position actually plays, which can differ from the
      // tune's canonical ev.midi by a whole-tune octave shift chosen to keep
      // the tab in a comfortable range - audio should follow whichever the
      // fret is actually fretted to, not the as-published pitch.
      timeline.push({ xStart: x, xEnd: x + w, beatStart: beat, beatEnd: beat + beatSpan, midi: ev.soundingMidi ?? ev.midi, rowTop: yOffset, rowHeight });
      x += w;
      beat += beatSpan;
    }
  }

  if (showRhythm) body += renderRhythmStemsAndBeams(rhythmNotes);

  return { body, timeline, endX: x, endBeat: beat };
}

function tabLinesSvg(top, width, numStrings) {
  let s = '';
  for (let i = 0; i < numStrings; i++) {
    const y = top + i * TUNE_LINE_GAP;
    s += `<line x1="0" y1="${y}" x2="${width}" y2="${y}" class="staff-line" />`;
  }
  return s;
}

export function renderTuneTabSVG(tabEvents, beatLength, showRhythm = true, numStrings = 4) {
  const topPad = topPadFor(showRhythm);
  const height = topPad + (numStrings - 1) * TUNE_LINE_GAP + 24;
  const row = renderRow(tabEvents, beatLength, 0, 0, showRhythm, height, numStrings);
  const width = row.endX + TUNE_RIGHT_PAD;

  let svg = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">`;
  svg += tabLinesSvg(topPad, width, numStrings);
  svg += row.body;
  svg += `</svg>`;
  return { svg, timeline: row.timeline, totalBeats: row.endBeat };
}

const ROW_GAP = 40; // vertical gap between wrapped rows

// Like renderTuneTabSVG, but wraps onto as many rows as needed to keep each
// row within maxRowWidth - for exercises meant to be seen in full at a
// glance (Scale Practice) rather than followed via horizontal scroll (Tune
// Importer). Bars/rests/notes are greedily packed row by row; a row breaks
// before whichever event would overflow it.
export function renderWrappedTabSVG(tabEvents, beatLength, maxRowWidth = 640, showRhythm = true, numStrings = 4) {
  const rows = wrapByMeasure(tabEvents, maxRowWidth, TUNE_LEFT_PAD);

  // rowHeight is the FULL vertical span one row consumes, including its own
  // leading topPad - not just the tab-lines span plus a gap. Missing that
  // leading space here previously undercounted each row's height by however
  // much room the rhythm row needs, so consecutive rows crept into each
  // other: row N's rhythm glyphs would land on top of row N-1's tab lines.
  const topPad = topPadFor(showRhythm);
  const rowHeight = topPad + (numStrings - 1) * TUNE_LINE_GAP + ROW_GAP;

  // First pass: render each row's content and find the true overall width
  // (normally maxRowWidth, but a single event wider than maxRowWidth - an
  // implausibly slow whole note - would overflow it, so take whichever is
  // larger rather than clipping).
  let beat = 0;
  let maxWidth = maxRowWidth;
  const renderedRows = rows.map((rowEvents, i) => {
    const rendered = renderRow(rowEvents, beatLength, beat, i * rowHeight, showRhythm, rowHeight, numStrings);
    beat = rendered.endBeat;
    maxWidth = Math.max(maxWidth, rendered.endX + TUNE_RIGHT_PAD);
    return rendered;
  });

  // Second pass: now that the final width is known, every row's staff
  // lines can span it consistently, including any row that's shorter than
  // the widest one (typically the last).
  let body = '';
  let timeline = [];
  renderedRows.forEach((rendered, i) => {
    body += tabLinesSvg(topPad + i * rowHeight, maxWidth, numStrings);
    body += rendered.body;
    timeline = timeline.concat(rendered.timeline);
  });

  const height = topPad + (rows.length - 1) * rowHeight + (numStrings - 1) * TUNE_LINE_GAP + 24;

  let svg = `<svg viewBox="0 0 ${maxWidth} ${height}" width="${maxWidth}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">`;
  svg += body;
  svg += `</svg>`;
  return { svg, timeline, totalBeats: beat };
}

const STAFF_ROW_LEFT_PAD = 60; // room for the clef glyph
const STAFF_NOTE_SPACING = 40; // fixed width per note - Scale Practice's notes are all uniform quarter notes
const STAFF_ROW_RIGHT_PAD = 24;
const STAFF_ROW_GAP = 30;

// Multi-row pitched staff notation for a sequence of same-duration notes
// (Scale Practice's use case - a scale has no rhythmic variety to notate,
// so unlike the tab renderer there's no per-note duration to classify or
// beam). Wraps into rows like renderWrappedTabSVG, and sizes ledger-line
// headroom dynamically from the actual pitch range of `notes` rather than
// assuming a fixed range, since a 3-octave scale can run well outside the
// single flashcard note's usual span.
export function renderWrappedStaffSVG(notes, beatLength, maxRowWidth = 640) {
  if (!notes.length) {
    return { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', timeline: [], totalBeats: 0 };
  }

  const diffs = notes.map((n) => diffFor(n.letter, n.octave));
  const maxDiff = Math.max(8, ...diffs);
  const minDiff = Math.min(0, ...diffs);
  const ledgerAbove = maxDiff > 8 ? Math.ceil((maxDiff - 8) / 2) : 0;
  const ledgerBelow = minDiff < 0 ? Math.ceil(-minDiff / 2) : 0;

  const topMargin = 50 + ledgerAbove * LINE_GAP; // 50 leaves room for the clef glyph itself
  const staffHeight = 4 * LINE_GAP;
  const bottomMargin = 20 + ledgerBelow * LINE_GAP;
  const rowHeight = topMargin + staffHeight + bottomMargin + STAFF_ROW_GAP;

  const notesPerRow = Math.max(1, Math.floor((maxRowWidth - STAFF_ROW_LEFT_PAD - STAFF_ROW_RIGHT_PAD) / STAFF_NOTE_SPACING));
  const rows = [];
  for (let i = 0; i < notes.length; i += notesPerRow) rows.push(notes.slice(i, i + notesPerRow));

  let body = '';
  let beat = 0;
  const timeline = [];

  rows.forEach((rowNotes, rowIndex) => {
    const rowTop = rowIndex * rowHeight;
    const topLineY = rowTop + topMargin;
    const bottomLineY = topLineY + staffHeight;

    for (let i = 0; i <= 4; i++) {
      const y = topLineY + i * LINE_GAP;
      body += `<line x1="${STAFF_ROW_LEFT_PAD - 20}" y1="${y}" x2="${maxRowWidth}" y2="${y}" class="staff-line" />`;
    }
    body += `<text x="4" y="${bottomLineY - LINE_GAP}" class="clef-glyph">&#x1D11E;</text>`;

    rowNotes.forEach((note, i) => {
      const x = STAFF_ROW_LEFT_PAD + i * STAFF_NOTE_SPACING;
      const diff = diffFor(note.letter, note.octave);
      const y = bottomLineY - diff * HALF_GAP;

      for (const ledgerDiff of ledgerDiffsFor(diff)) {
        const ly = bottomLineY - ledgerDiff * HALF_GAP;
        body += `<line x1="${x - 14}" y1="${ly}" x2="${x + 14}" y2="${ly}" class="ledger-line" />`;
      }

      if (note.accidental) {
        const glyph = note.accidental === '#' ? '&#9839;' : '&#9837;';
        body += `<text x="${x - 22}" y="${y + 6}" class="accidental-glyph">${glyph}</text>`;
      }

      body += `<ellipse cx="${x}" cy="${y}" rx="7.5" ry="6" class="notehead" transform="rotate(-18 ${x} ${y})" />`;

      const stemUp = diff <= 4;
      const stemX = stemUp ? x + 7 : x - 7;
      const stemY2 = stemUp ? y - 34 : y + 34;
      body += `<line x1="${stemX}" y1="${y}" x2="${stemX}" y2="${stemY2}" class="note-stem" />`;

      const beatSpan = 0.25 / beatLength;
      timeline.push({
        xStart: x,
        xEnd: x + STAFF_NOTE_SPACING,
        beatStart: beat,
        beatEnd: beat + beatSpan,
        midi: note.midi,
        rowTop,
        rowHeight,
      });
      beat += beatSpan;
    });
  });

  const width = maxRowWidth;
  const height = rows.length * rowHeight - STAFF_ROW_GAP + 20;

  const svg = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">${body}</svg>`;
  return { svg, timeline, totalBeats: beat };
}

function renderIndividualStem(n) {
  const { y, diff, boxX, type } = n;
  const stemUp = diff <= 4;
  const stemX = stemUp ? boxX + 7 : boxX - 7;
  const stemY2 = stemUp ? y - 34 : y + 34;
  let s = `<line x1="${stemX}" y1="${y}" x2="${stemX}" y2="${stemY2}" class="note-stem" />`;

  // Flags always curl away from the notehead (down from an up-stem's tip,
  // up from a down-stem's tip) - only the vertical component of the curve
  // mirrors with stem direction, not the horizontal one.
  const flagYDir = stemUp ? 1 : -1;
  if (type === 'eighth' || type === 'sixteenth') {
    s += `<path d="M${stemX} ${stemY2} q 7 ${3 * flagYDir} 6 ${10 * flagYDir}" class="note-flag" />`;
  }
  if (type === 'sixteenth') {
    const y2 = stemY2 + 7 * flagYDir;
    s += `<path d="M${stemX} ${y2} q 7 ${3 * flagYDir} 6 ${10 * flagYDir}" class="note-flag" />`;
  }
  return s;
}

// Draws one beamed group: all stems share a single direction (by the
// group's average pitch, since real beams never mix stem-up and stem-down)
// and reach a common flat beam line - set level with whichever note in the
// group needs the longest stem, so no stem is ever shorter than its own
// unbeamed minimum. Sixteenths get an approximate secondary (partial) beam
// stubbed toward whichever neighbor exists; this doesn't try to resolve
// exact hook-direction rules for groups mixing eighths and sixteenths, but
// reads correctly for the common case of a group that's uniformly one or
// the other.
function renderBeamGroup(group) {
  const avgDiff = group.reduce((sum, n) => sum + n.diff, 0) / group.length;
  const stemUp = avgDiff <= 4;

  const naturalTips = group.map((n) => (stemUp ? n.y - 34 : n.y + 34));
  const beamY = stemUp ? Math.min(...naturalTips) : Math.max(...naturalTips);

  let s = '';
  const stemXs = group.map((n) => (stemUp ? n.boxX + 7 : n.boxX - 7));
  group.forEach((n, i) => {
    s += `<line x1="${stemXs[i]}" y1="${n.y}" x2="${stemXs[i]}" y2="${beamY}" class="note-stem" />`;
  });

  s += `<line x1="${stemXs[0]}" y1="${beamY}" x2="${stemXs[stemXs.length - 1]}" y2="${beamY}" class="note-beam" />`;

  const secondaryOffset = stemUp ? 4 : -4;
  group.forEach((n, i) => {
    if (n.type !== 'sixteenth') return;
    const stemX = stemXs[i];
    const targetX = i < stemXs.length - 1 ? stemXs[i + 1] : i > 0 ? stemXs[i - 1] : stemX + 14;
    const dir = targetX >= stemX ? 1 : -1;
    const dist = Math.min(Math.abs(targetX - stemX), 14);
    const endX = stemX + dir * dist;
    s += `<line x1="${stemX}" y1="${beamY + secondaryOffset}" x2="${endX}" y2="${beamY + secondaryOffset}" class="note-beam" />`;
  });

  return s;
}

// Walks a row's notes (whole notes already excluded by the caller, since
// they never take a stem), grouping consecutive beamable notes
// (eighth/sixteenth) whose ABC source beamed them together (abcjs's
// startBeam/endBeam - see core/abc.js) into shared beams, and falling back
// to an individual flag for anything left over: quarter/half notes, or an
// eighth/sixteenth that isn't part of any group.
function renderStemsAndBeams(rowNotes) {
  let s = '';
  let i = 0;
  while (i < rowNotes.length) {
    const n = rowNotes[i];
    const beamable = n.type === 'eighth' || n.type === 'sixteenth';

    if (beamable && n.ev.startBeam) {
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

// Fixed treble-clef positions for a key signature's sharps/flats - these
// follow the standard engraving zigzag and are NOT the same as wherever a
// given letter's notes happen to sit in the actual melody (a key signature
// is drawn in one canonical octave per accidental, regardless of which
// octave the notes appear in). Expressed in the same "diff" units as
// everything else here (diffFor(letter, octave) - see top of file).
const SHARP_KEY_DIFFS = { F: 8, C: 5, G: 9, D: 6, A: 3, E: 7, B: 4 };
const FLAT_KEY_DIFFS = { B: 4, E: 7, A: 3, D: 6, G: 2, C: 5, F: 1 };
const KEY_SIG_SPACING = 11;

function keySignatureWidth(keySignature) {
  return keySignature.length ? keySignature.length * KEY_SIG_SPACING + 10 : 0;
}

function renderKeySignatureGlyphs(keySignature, startX, bottomLineY) {
  let s = '';
  keySignature.forEach((accNote, i) => {
    const diffs = accNote.accidental === '#' ? SHARP_KEY_DIFFS : FLAT_KEY_DIFFS;
    const diff = diffs[accNote.letter];
    if (diff == null) return;
    const y = bottomLineY - diff * HALF_GAP;
    const x = startX + i * KEY_SIG_SPACING;
    const glyph = accNote.accidental === '#' ? '&#9839;' : '&#9837;';
    s += `<text x="${x}" y="${y + 6}" class="accidental-glyph">${glyph}</text>`;
  });
  return s;
}

// Tune Importer's "standard notation" view: unlike Scale Practice's uniform
// quarter notes, a real tune has variable rhythms, so each note gets its
// correct notehead/stem per classifyDuration (reusing the same classifier
// the tab view's rhythm row uses) placed at its actual pitch height, rather
// than a fixed rhythm-row baseline. Consecutive eighths/sixteenths are
// beamed together using abcjs's own startBeam/endBeam grouping (see
// core/abc.js) rather than re-deriving meter-aware beat groups ourselves -
// isolated notes fall back to individual flags. Expects tabEvents shaped
// like core/abc.js's output but with fretboard positions already resolved
// (see core/fretboard.pickTabPositions) - same shape the tab renderer takes,
// just also needs letter/accidental/octave per note (for pitch placement)
// alongside the midi/duration fields it already carries.
export function renderWrappedPitchedStaffSVG(tabEvents, beatLength, maxRowWidth = 640, keySignature = []) {
  const noteEvents = tabEvents.filter((e) => e.kind === 'note');
  if (!noteEvents.length) {
    return { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', timeline: [], totalBeats: 0 };
  }

  const diffs = noteEvents.map((e) => diffFor(e.letter, e.octave));
  const maxDiff = Math.max(8, ...diffs);
  const minDiff = Math.min(0, ...diffs);
  const ledgerAbove = maxDiff > 8 ? Math.ceil((maxDiff - 8) / 2) : 0;
  const ledgerBelow = minDiff < 0 ? Math.ceil(-minDiff / 2) : 0;

  const topMargin = 50 + ledgerAbove * LINE_GAP;
  const staffHeight = 4 * LINE_GAP;
  const bottomMargin = 20 + ledgerBelow * LINE_GAP;
  const rowHeight = topMargin + staffHeight + bottomMargin + STAFF_ROW_GAP;

  // The key signature is redrawn at the start of every row (like the clef),
  // so notes need to start further right to make room for it - same as
  // STAFF_ROW_LEFT_PAD already reserves room for the clef itself.
  const rowStartX = STAFF_ROW_LEFT_PAD + keySignatureWidth(keySignature);

  // Same measure-aware wrapping as the tab view (see wrapByMeasure) - a
  // passage's horizontal spacing (and hence the playhead's speed through it)
  // reads the same in either display mode, and a bar never splits mid-row.
  const rows = wrapByMeasure(tabEvents, maxRowWidth, rowStartX);

  let body = '';
  let beat = 0;
  const timeline = [];

  rows.forEach((rowEvents, rowIndex) => {
    const rowTop = rowIndex * rowHeight;
    const topLineY = rowTop + topMargin;
    const bottomLineY = topLineY + staffHeight;
    const midY = topLineY + 2 * LINE_GAP;

    for (let i = 0; i <= 4; i++) {
      const y = topLineY + i * LINE_GAP;
      body += `<line x1="${STAFF_ROW_LEFT_PAD - 20}" y1="${y}" x2="${maxRowWidth}" y2="${y}" class="staff-line" />`;
    }
    body += `<text x="4" y="${bottomLineY - LINE_GAP}" class="clef-glyph">&#x1D11E;</text>`;
    body += renderKeySignatureGlyphs(keySignature, STAFF_ROW_LEFT_PAD, bottomLineY);

    let x = rowStartX;
    const rowNotes = []; // collected for the stem/beam pass below, once every note's position is known

    for (const ev of rowEvents) {
      if (ev.kind === 'bar') {
        body += renderBar(ev, x, midY, bottomLineY);
        x += ev.barType === 'bar_thin' ? 14 : 22;
        continue;
      }

      const w = widthForDuration(ev.duration);
      const beatSpan = ev.duration / beatLength;

      if (ev.kind === 'rest') {
        // No rest glyph - same "silence is blank space" simplification the
        // tab view already uses, kept consistent between the two.
        timeline.push({ xStart: x, xEnd: x + w, beatStart: beat, beatEnd: beat + beatSpan, rowTop, rowHeight });
        x += w;
        beat += beatSpan;
        continue;
      }

      const boxX = x + w / 2;
      const diff = diffFor(ev.letter, ev.octave);
      const y = bottomLineY - diff * HALF_GAP;

      for (const ledgerDiff of ledgerDiffsFor(diff)) {
        const ly = bottomLineY - ledgerDiff * HALF_GAP;
        body += `<line x1="${boxX - 14}" y1="${ly}" x2="${boxX + 14}" y2="${ly}" class="ledger-line" />`;
      }
      if (ev.accidental) {
        const glyph = ev.accidental === '#' ? '&#9839;' : '&#9837;';
        body += `<text x="${boxX - 22}" y="${y + 6}" class="accidental-glyph">${glyph}</text>`;
      }

      const { type, dotted } = classifyDuration(ev.notatedDuration ?? ev.duration);
      const hollow = type === 'whole' || type === 'half';
      const headClass = hollow ? 'notehead notehead-hollow' : 'notehead';
      body += `<ellipse cx="${boxX}" cy="${y}" rx="7.5" ry="6" class="${headClass}" transform="rotate(-18 ${boxX} ${y})" />`;
      if (dotted) body += `<circle cx="${boxX + 10}" cy="${y}" r="1.6" class="note-dot" />`;

      // Stem/flag/beam is drawn after this loop, once every note in the row
      // has a known position - a beam has to look ahead to its group's
      // other notes, which haven't been placed yet on the first pass through.
      if (type !== 'whole') rowNotes.push({ ev, boxX, y, diff, type });

      timeline.push({ xStart: x, xEnd: x + w, beatStart: beat, beatEnd: beat + beatSpan, midi: ev.midi, rowTop, rowHeight });
      x += w;
      beat += beatSpan;
    }

    body += renderStemsAndBeams(rowNotes);
  });

  const width = maxRowWidth;
  const height = rows.length * rowHeight - STAFF_ROW_GAP + 20;

  const svg = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="notation-svg tune-tab-svg">${body}</svg>`;
  return { svg, timeline, totalBeats: beat };
}

function renderBar(ev, x, midY, bottomY) {
  const topY = midY - (bottomY - midY);
  if (ev.barType === 'bar_left_repeat') {
    let s = `<line x1="${x}" y1="${topY}" x2="${x}" y2="${bottomY}" class="bar-line-thin" />`;
    s += `<line x1="${x + 4}" y1="${topY}" x2="${x + 4}" y2="${bottomY}" class="bar-line-thick" />`;
    s += `<circle cx="${x + 10}" cy="${midY - 6}" r="2.5" class="repeat-dot" />`;
    s += `<circle cx="${x + 10}" cy="${midY + 6}" r="2.5" class="repeat-dot" />`;
    return s + endingLabel(ev, x + 14, topY);
  }
  if (ev.barType === 'bar_right_repeat') {
    let s = `<circle cx="${x + 4}" cy="${midY - 6}" r="2.5" class="repeat-dot" />`;
    s += `<circle cx="${x + 4}" cy="${midY + 6}" r="2.5" class="repeat-dot" />`;
    s += `<line x1="${x + 10}" y1="${topY}" x2="${x + 10}" y2="${bottomY}" class="bar-line-thick" />`;
    s += `<line x1="${x + 14}" y1="${topY}" x2="${x + 14}" y2="${bottomY}" class="bar-line-thin" />`;
    return s + endingLabel(ev, x, topY);
  }
  if (ev.barType === 'bar_thin_thin') {
    let s = `<line x1="${x}" y1="${topY}" x2="${x}" y2="${bottomY}" class="bar-line-thin" />`;
    s += `<line x1="${x + 5}" y1="${topY}" x2="${x + 5}" y2="${bottomY}" class="bar-line-thick" />`;
    return s + endingLabel(ev, x + 9, topY);
  }
  return `<line x1="${x}" y1="${topY}" x2="${x}" y2="${bottomY}" class="bar-line-thin" />` + endingLabel(ev, x + 4, topY);
}

function endingLabel(ev, x, topY) {
  if (!ev.startEnding) return '';
  return `<text x="${x}" y="${topY - 4}" class="ending-label">${ev.startEnding}.</text>`;
}
