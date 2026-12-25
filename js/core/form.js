// Written bars have stable indices. Repeat visits, staff/tab layout and
// custom loops all refer to those same indices, even after a screen rotation.
export function measureForm(events, meter) {
  const bars = [];
  let current;
  let startRepeat = false;
  let ending = '';
  for (const ev of events) {
    if (ev.kind === 'bar') {
      const left = ev.barType === 'bar_left_repeat' || ev.barType === 'bar_dbl_repeat';
      const right = ev.barType === 'bar_right_repeat' || ev.barType === 'bar_dbl_repeat';
      if (current) {
        current.close = right ? 'bar_right_repeat' : left ? 'bar_thin' : ev.barType;
        current.endRepeat = right;
        current = null;
      }
      if (left) startRepeat = true;
      if (ev.startEnding) ending = String(ev.startEnding);
      continue;
    }
    if (!current || ev.part) {
      current = { index: bars.length, events: [], startRepeat, ending, label: ev.part,
        signature: ev.keySignature, duration: 0, close: 'bar_thin' };
      bars.push(current);
      startRepeat = false;
      ending = '';
    }
    current.events.push(ev);
    current.duration += ev.duration;
  }
  if (!bars.length) return { bars, parts: [], order: [] };
  const pickup = meter && bars[0].duration < meter.num / meter.den - 0.00001 && bars.length > 1;
  bars.forEach((bar, i) => { bar.number = i + (pickup ? 0 : 1); });

  // A closing repeat without an opening sign goes back to the most recent
  // section boundary. Never jump to another repeat while expanding a pass.
  const order = [];
  const boundaries = new Set([0]);
  let start = 0;
  let firstEnding = null;
  for (const bar of bars) {
    const i = bar.index;
    if (bar.startRepeat || bar.label) {
      start = i;
      firstEnding = null;
      if (!(pickup && i === 1)) boundaries.add(i);
    }
    if (/^1\b/.test(bar.ending)) firstEnding = i;
    order.push(i);
    if (!bar.endRepeat) continue;
    for (let j = start; j < (firstEnding ?? i + 1); j++) order.push(j);
    start = i + 1;
    // A second ending belongs with its first ending. Prefer an explicit
    // divider, otherwise use the first ending's length as the estimate.
    if (/^2\b/.test(bars[start]?.ending)) {
      const length = firstEnding == null ? 1 : i - firstEnding + 1;
      let stop = Math.min(start + length, bars.length);
      for (let j = start; j < bars.length; j++) {
        const next = bars[j];
        if (next.startRepeat || next.label) {
          stop = j;
          break;
        }
        if (next.endRepeat) break;
        if (next.close === 'bar_thin_thin' || next.close === 'bar_thin_thick') {
          stop = j + 1;
          break;
        }
      }
      start = stop;
    }
    if (start < bars.length) boundaries.add(start);
    firstEnding = null;
  }
  // Explicit P: markers take precedence over repeat-derived partitions.
  const marked = bars.filter(b => b.label);
  let starts = [...boundaries].sort((a, b) => a - b);
  let source = 'repeat';
  if (marked.length) {
    source = 'label';
    starts = marked.map(b => b.index);
    if (pickup && starts[0] === 1) starts[0] = 0;
    if (starts[0] !== 0) starts.unshift(0);
  } else if (starts.length === 1) {
    source = 'suggested';
    // An internal double bar often separates strains of unequal lengths.
    // Neither a divider nor a count-based guess should add a repeat.
    for (const bar of bars.slice(0, -1)) {
      if (bar.close === 'bar_thin_thin' && (bar.index || !pickup)) starts.push(bar.index + 1);
    }
    if (starts.length === 1) {
      const n = bars.length - (pickup ? 1 : 0);
      if (n < 16 || n % 8 !== 0) return { bars, order, parts: [] };
      for (let i = 8; i < n; i += 8) starts.push(i + (pickup ? 1 : 0));
    }
  }

  const parts = starts.map((from, i) => ({
    from, to: (starts[i + 1] ?? bars.length) - 1, source,
    label: bars[from].label || (pickup && !from && bars[1].label) ||
      (source === 'label' ? 'Intro' : i < 26 ? String.fromCharCode(65 + i) : String(i + 1)),
  }));
  return { bars, parts, order };
}

// Use a fresh clock for each selection. Absolute drawing coordinates stay
// attached to their written notes, so the marker jumps back on repeats.
export function performanceTimeline(written, order) {
  const groups = new Map();
  for (const s of written) {
    if (!groups.has(s.bar)) groups.set(s.bar, []);
    groups.get(s.bar).push(s);
  }
  let beat = 0;
  const timeline = [];
  for (const index of order) {
    for (const s of groups.get(index) || []) {
      const length = s.beatEnd - s.beatStart;
      timeline.push({ ...s, beatStart: beat, beatEnd: beat + length });
      beat += length;
    }
  }
  return timeline;
}

export function selectedTimeline(score, range) {
  if (!range) return score.timeline;
  const order = range.custom ? score.bars.map(b => b.index) : score.order;
  return performanceTimeline(score.written, order.filter(i => i >= range.from && i <= range.to));
}
