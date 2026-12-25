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

// Position relative to the same box as the SVG. Use the center of the
// sounding note, since engraving spacing is not linear in time.
export function positionMarker(marker, segment) {
  const width = Math.min(28, segment.xEnd - segment.xStart);
  const left = (segment.xStart + segment.xEnd - width) / 2;
  marker.style.left = left + 'px';
  marker.style.top = segment.rowTop + 'px';
  marker.style.width = width + 'px';
  marker.style.height = segment.rowHeight + 'px';
}
