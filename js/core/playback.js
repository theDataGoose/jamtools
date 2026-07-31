// Shared "walk through a beat-positioned timeline over time" controller:
// play/pause/restart, a tempo-adjustable clock, a scrubber, and Web Audio
// playback kept in sync with a scrolling tab display. Used by any tool that
// needs this (tune importer, scale practice); ear training's one-shot
// replay needs are simple enough to just call core/audio.js directly.
import * as audio from './audio.js';

const TICK_MS = 50; // 20fps - smooth enough for scroll-following, and unlike
                     // requestAnimationFrame, setInterval keeps firing when
                     // the tab loses visibility (e.g. the user alt-tabs
                     // briefly mid-practice), so playback doesn't just freeze.

export function createPlaybackController({ playBtn, restartBtn, bpmInput, soundToggle, scrubInput, playheadOffset = 48 }) {
  let scrollDiv = null;
  let playheadEl = null;
  let timeline = [];
  let totalBeats = 0;
  let isPlaying = false;
  let currentBeat = 0;
  let lastTickMs = null;
  let intervalId = null;
  let scrubbing = false;
  let wasPlayingBeforeScrub = false;

  function currentBpm() {
    return Number(bpmInput.value) || 120;
  }

  // Interpolates x within whichever timeline segment contains `beat`, and
  // carries along that segment's row position - rowTop/rowHeight are only
  // present when the timeline came from a wrapped (multi-row) renderer, so
  // a caller using plain horizontal scrolling instead of a moving playhead
  // just won't see them.
  function positionForBeat(beat) {
    for (const seg of timeline) {
      if (beat >= seg.beatStart && beat <= seg.beatEnd) {
        const span = seg.beatEnd - seg.beatStart;
        const frac = span > 0 ? (beat - seg.beatStart) / span : 0;
        return { x: seg.xStart + frac * (seg.xEnd - seg.xStart), rowTop: seg.rowTop, rowHeight: seg.rowHeight };
      }
    }
    const last = timeline[timeline.length - 1];
    return last ? { x: last.xEnd, rowTop: last.rowTop, rowHeight: last.rowHeight } : { x: 0 };
  }

  function moveToBeat(beat) {
    currentBeat = beat;
    const pos = positionForBeat(beat);
    if (scrollDiv) scrollDiv.scrollLeft = Math.max(0, pos.x - playheadOffset);
    if (playheadEl && pos.rowTop != null) {
      playheadEl.style.left = `${pos.x}px`;
      playheadEl.style.top = `${pos.rowTop}px`;
      playheadEl.style.height = `${pos.rowHeight}px`;
    }
    if (scrubInput && totalBeats > 0) scrubInput.value = String(Math.round((beat / totalBeats) * 1000));
  }

  function tick() {
    const now = Date.now();
    if (lastTickMs != null) {
      const deltaMs = now - lastTickMs;
      currentBeat += (deltaMs / 60000) * currentBpm();
    }
    lastTickMs = now;

    if (currentBeat >= totalBeats) {
      pausePlayback();
      moveToBeat(totalBeats);
      return;
    }
    moveToBeat(currentBeat);
  }

  function pausePlayback() {
    isPlaying = false;
    lastTickMs = null;
    if (intervalId) clearInterval(intervalId);
    intervalId = null;
    audio.stopAll();
    playBtn.innerHTML = '&#9654; Play';
  }

  function resetPlayback() {
    pausePlayback();
    moveToBeat(0);
  }

  function startPlayback() {
    if (!timeline.length) return;
    isPlaying = true;
    lastTickMs = null;
    playBtn.innerHTML = '&#10074;&#10074; Pause';
    intervalId = setInterval(tick, TICK_MS);
    if (soundToggle.checked) audio.scheduleFrom(timeline, currentBeat, currentBpm());
  }

  playBtn.addEventListener('click', () => {
    if (!timeline.length) return;
    if (isPlaying) pausePlayback();
    else startPlayback();
  });

  restartBtn.addEventListener('click', resetPlayback);

  soundToggle.addEventListener('change', () => {
    if (!isPlaying) return;
    if (soundToggle.checked) audio.scheduleFrom(timeline, currentBeat, currentBpm());
    else audio.stopAll();
  });

  bpmInput.addEventListener('input', () => {
    if (isPlaying && !scrubbing && soundToggle.checked) {
      audio.scheduleFrom(timeline, currentBeat, currentBpm());
    }
  });

  // Scrubbing pauses the timer/audio without changing the Play/Pause state,
  // then resumes both from the new spot on release - dragging while notes
  // keep firing would just sound (and look) like garbage. Scale Practice's
  // wrapped, always-fully-visible view has no scrubber, so this is optional.
  if (scrubInput) {
    scrubInput.addEventListener('input', () => {
      if (!timeline.length) return;
      if (!scrubbing) {
        scrubbing = true;
        wasPlayingBeforeScrub = isPlaying;
        if (isPlaying) {
          clearInterval(intervalId);
          intervalId = null;
          audio.stopAll();
        }
      }
      moveToBeat((Number(scrubInput.value) / 1000) * totalBeats);
    });

    scrubInput.addEventListener('change', () => {
      if (!timeline.length) return;
      scrubbing = false;
      if (wasPlayingBeforeScrub) {
        lastTickMs = null;
        intervalId = setInterval(tick, TICK_MS);
        if (soundToggle.checked) audio.scheduleFrom(timeline, currentBeat, currentBpm());
      }
    });
  }

  return {
    // Loads a new timeline (from renderTuneTabSVG) into the controller,
    // pausing any current playback first. `scrollElement` is the freshly
    // rendered .tab-scroll div this timeline's x-positions refer to, and/or
    // `playheadElement` (the moving marker for a wrapped/static layout) -
    // callers replace these via innerHTML on every load, so whichever one
    // applies must be handed in fresh each time rather than looked up once.
    // Pass null for whichever mode isn't in use.
    load(newTimeline, newTotalBeats, suggestedBpm, scrollElement, playheadElement = null) {
      pausePlayback();
      scrollDiv = scrollElement;
      playheadEl = playheadElement;
      timeline = newTimeline;
      totalBeats = newTotalBeats;
      bpmInput.value = suggestedBpm;
      moveToBeat(0);
    },
  };
}
