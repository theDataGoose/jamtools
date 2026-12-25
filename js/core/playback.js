import * as audio from './audio.js';

export function validTempo(value, fallback = 80) {
  const bpm = Number(value);
  return Number.isFinite(bpm) && bpm > 0 ? Math.max(20, Math.min(300, Math.round(bpm))) : fallback;
}

export function createPlaybackController({
  playBtn, restartBtn, bpmInput, soundToggle, scrubInput, loopToggle, countToggle,
  onPosition, onTempo, onError,
}) {
  let timeline = [];
  let bpm = validTempo(bpmInput.value);
  let length = 0;
  let countIn = 0;
  let beat = 0;
  let timer = null;
  let track = null;
  let resumeAfterScrub = false;

  function draw() {
    const index = timeline.findIndex(s => s.beatEnd > beat + 1e-8);
    const segment = timeline[index === -1 ? timeline.length - 1 : index];
    if (segment) onPosition?.(segment, beat, timer != null);
    if (scrubInput) scrubInput.value = length ? Math.round(Math.max(0, beat) / length * 1000) : 0;
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    track = null;
    audio.stopAll();
    playBtn.textContent = '▶ Play';
    playBtn.setAttribute('aria-label', 'Play');
  }

  function tick() {
    if (!track) return;
    track.fill();
    beat = track.clock();
    if (beat >= length) {
      if (loopToggle?.checked) beat %= length;
      else {
        stop();
        beat = length;
      }
    }
    draw();
  }

  function run() {
    if (!length) return;
    stop();
    if (soundToggle.checked) {
      try {
        track = audio.startTrack(timeline, beat, bpm, !!loopToggle?.checked);
      } catch {
        soundToggle.checked = false;
        onError?.('Audio unavailable. Following the score silently.');
      }
    }
    if (!track) {
      const start = performance.now();
      const from = beat;
      track = { clock: () => from + (performance.now() - start) * bpm / 60000, fill() {} };
    }
    timer = setInterval(tick, 30);
    playBtn.textContent = 'Ⅱ Pause';
    playBtn.setAttribute('aria-label', 'Pause');
    draw();
  }

  function pause() {
    tick();
    stop();
    if (beat < 0) beat = 0;
    draw();
  }

  function seek(target) {
    beat = Math.max(0, Math.min(length, target));
    if (timer != null) run();
    else draw();
  }

  function setTempo(value) {
    const next = validTempo(value, bpm);
    bpmInput.value = next;
    if (next === bpm) return;
    tick();
    bpm = next;
    if (timer != null) run();
    onTempo?.(bpm);
  }

  playBtn.addEventListener('click', () => {
    if (timer != null) return pause();
    if (beat >= length) beat = 0;
    if (!beat && countToggle?.checked) beat = -countIn;
    run();
  });

  restartBtn.addEventListener('click', () => { stop(); seek(0); });
  bpmInput.addEventListener('change', () => setTempo(bpmInput.value));
  bpmInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') bpmInput.blur();
  });
  for (const toggle of [soundToggle, loopToggle, countToggle]) {
    toggle?.addEventListener('change', () => {
      if (timer == null) return;
      tick();
      if (beat < 0 && !countToggle?.checked) beat = 0;
      if (timer != null) run();
    });
  }

  scrubInput?.addEventListener('input', () => {
    if (timer != null) {
      resumeAfterScrub = true;
      stop();
    }
    seek(Number(scrubInput.value) * length / 1000);
  });
  scrubInput?.addEventListener('change', () => {
    if (resumeAfterScrub) run();
    resumeAfterScrub = false;
  });

  return {
    pause, seek, setTempo,
    get tempo() { return bpm; },
    // Reflow swaps only the coordinates. The same performance beat, repeat
    // visit and clock survive resizing, including while paused.
    load(next, tempo, { preserve = false, count = 0, reschedule = false } = {}) {
      if (!preserve || !next.length) {
        stop();
        resumeAfterScrub = false;
        beat = 0;
        bpm = validTempo(tempo);
        bpmInput.value = bpm;
      }
      timeline = next;
      length = next.at(-1)?.beatEnd || 0;
      countIn = count;
      if (reschedule && timer != null) run();
      else draw();
    },
  };
}
