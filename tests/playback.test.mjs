import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlaybackController } from '../js/core/playback.js';

// Exercise transport controls against the silent clock without waiting for
// wall time or depending on an AudioContext.
function transport(t, { count = 0, loop = false } = {}) {
  let now = 0, tick, state;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', fn => { tick = fn; return 1; });
  t.mock.method(globalThis, 'clearInterval', () => { tick = null; });
  function control(props = {}) {
    return Object.assign(new EventTarget(), { setAttribute() {} }, props);
  }
  const playBtn = control();
  const scrubInput = control();
  const player = createPlaybackController({
    playBtn, restartBtn: control(), scrubInput,
    bpmInput: control({ value: 60 }),
    soundToggle: control({ checked: false }),
    loopToggle: control({ checked: loop }),
    countToggle: control({ checked: count > 0 }),
    onPosition(segment, beat, playing) { state = { segment, beat, playing }; },
  });
  const timeline = [0,1,2,3].map(i => ({ bar: i % 2, beatStart: i, beatEnd: i+1 }));
  player.load(timeline, 60, { count });
  return {
    player, timeline, scrubInput,
    play() { playBtn.dispatchEvent(new Event('click')); },
    advance(ms) { now += ms; tick?.(); },
    get state() { return state; },
  };
}

test('a jig count-in plays once, then the loop returns to beat zero', t => {
  const p = transport(t, { count: 2, loop: true });
  p.play();
  assert.equal(p.state.beat, -2);
  p.advance(2000);
  assert.equal(p.state.beat, 0);
  p.advance(4250);
  assert.equal(p.state.beat, 0.25);
  assert.ok(p.state.playing);
});

test('Play after the last beat starts the selection again', t => {
  const p = transport(t);
  p.play();
  p.advance(4100);
  assert.equal(p.state.beat, 4);
  assert.equal(p.state.playing, false);
  p.play();
  assert.equal(p.state.beat, 0);
  assert.ok(p.state.playing);
});

test('rotation preserves the repeat visit and tempo, including while paused', t => {
  const p = transport(t);
  p.play();
  p.advance(2000);
  p.player.setTempo(120);
  p.advance(250);
  const rotated = p.timeline.map(seg => ({ ...seg, rowTop: 90 }));
  p.player.load(rotated, 180, { preserve: true });
  assert.equal(p.player.tempo, 120);
  assert.deepEqual(p.state, { segment: rotated[2], beat: 2.5, playing: true });
  p.player.pause();
  p.advance(500);
  p.player.load(p.timeline, 180, { preserve: true });
  assert.deepEqual(p.state, { segment: p.timeline[2], beat: 2.5, playing: false });
});

test('dragging the position slider resumes only if previously playing', t => {
  const p = transport(t);
  function scrub() {
    p.scrubInput.value = 750;
    p.scrubInput.dispatchEvent(new Event('input'));
    assert.equal(p.state.beat, 3);
    assert.equal(p.state.playing, false);
    p.scrubInput.dispatchEvent(new Event('change'));
  }
  scrub();
  assert.equal(p.state.playing, false);
  p.play();
  scrub();
  assert.ok(p.state.playing);
});
