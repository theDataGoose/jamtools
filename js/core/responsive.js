// Helpers for keeping the wrapped tab/staff renderers (core/notation.js)
// legible on any screen width, phones included - a tune importer or scale
// exercise laid out at a fixed desktop width (640px) simply doesn't fit a
// ~375px phone screen: rows built assuming that much horizontal room run
// off the edge of the container instead of wrapping to fit it.

// Derives a maxRowWidth for the wrapped renderers from a container's
// actual available width, rather than assuming a fixed desktop size.
// Clamped to a sensible minimum (very narrow screens still need enough
// room for a handful of notes per row to be worth wrapping at all) and a
// maximum (no benefit to spreading rows wider than useful on a big desktop
// window, and it keeps existing layouts unchanged there).
const MIN_ROW_WIDTH = 280;
const MAX_ROW_WIDTH = 640;
const CONTAINER_PADDING_ALLOWANCE = 16; // room for the tab-scroll container's own padding

// Below this container width, the whole rendered notation is shown at
// COMPACT_SCALE (via CSS zoom - see callers) so more of a tune's rows fit
// on one phone screen without scrolling. Wrapping packs *more* logical
// content into each row at the same time (see computeMaxRowWidth below),
// rather than just shrinking the same row count - a phone showing 8
// one-measure-per-row lines at full size gains little from just rendering
// those same 8 rows smaller; the real win is fewer, denser rows that also
// happen to be drawn smaller.
const COMPACT_BREAKPOINT = 480;
const COMPACT_SCALE = 0.82;

export function computeDisplayScale(containerEl) {
  return containerEl.clientWidth < COMPACT_BREAKPOINT ? COMPACT_SCALE : 1;
}

export function computeMaxRowWidth(containerEl) {
  const scale = computeDisplayScale(containerEl);
  const available = (containerEl.clientWidth - CONTAINER_PADDING_ALLOWANCE) / scale;
  return Math.max(MIN_ROW_WIDTH, Math.min(MAX_ROW_WIDTH, Math.floor(available)));
}

// Re-runs `callback` after the window finishes resizing (debounced, since
// a phone rotating or a window being dragged fires `resize` continuously)
// so a wrapped view re-flows to the new width instead of staying stuck at
// whatever width it first rendered at.
export function onResize(callback, delayMs = 200) {
  let timer = null;
  window.addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(callback, delayMs);
  });
}
