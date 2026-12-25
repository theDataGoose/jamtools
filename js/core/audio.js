// Lightweight Web Audio "reference tone" player - not a soundfont/sample
// player, just synthesized oscillators per note. Not aiming for a perfect
// mandolin recording, but shaped to read as *plucked* rather than a synth
// pad: a short noise-burst pick attack (see scheduleNote) plus a lowpass
// filter that starts bright and darkens over the note's life, since a
// plucked string's high harmonics die out much faster than its fundamental
// - that filter sweep sells "plucked instrument" far more than the
// oscillator waveform choice does.
//
// Web Audio notes are scheduled at fixed future timestamps and can't be
// retimed once started, so a tempo change or a seek means: cancel every
// still-pending note and reschedule the remainder from the new position.
// The playback controller starts a fresh short scheduling window after edits.

let audioCtx = null;
let masterOut = null;
let noiseBuffer = null;
const scheduledOscillators = new Set();

function track(node) {
  scheduledOscillators.add(node);
  node.onended = () => scheduledOscillators.delete(node);
}

function ensureContext() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new Ctx();
    // A fast run's notes overlap in their release tails, and each note is
    // now two oscillators (see COURSE_DETUNE_CENTS below) - without some
    // headroom management, summing all of that straight into the hardware
    // output clips (sounds like harsh distortion on busy passages). A
    // limiter-ish compressor as the single shared output catches that
    // without needing to guess a safe fixed gain per note.
    const compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 12;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.15;
    compressor.connect(audioCtx.destination);
    masterOut = compressor;
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function midiToFrequency(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

// A short burst of noise for the pick-attack transient (see scheduleNote) -
// generated once and reused for every note, since its content doesn't
// depend on pitch or duration.
function ensureNoiseBuffer(ctx) {
  if (!noiseBuffer) {
    const length = Math.floor(ctx.sampleRate * 0.02);
    noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

export function stopAll() {
  for (const osc of scheduledOscillators) {
    try {
      osc.stop();
    } catch {
      // Already stopped/ended - fine to ignore.
    }
  }
  scheduledOscillators.clear();
}

// Two oscillators a few cents apart, not one - a mandolin note is actually a
// *course* of two strings struck together, and it's the tiny tuning gap
// between them that gives the instrument its characteristic bright shimmer.
// Per-oscillator peak is kept well under a single-oscillator level since two
// near-unison oscillators sum to roughly double the amplitude.
const COURSE_DETUNE_CENTS = 5;
const NOTE_PEAK = 0.13;
const SUSTAIN_LEVEL = NOTE_PEAK * 0.45;

function scheduleNote(ctx, midi, when, dur) {
  const freq = midiToFrequency(midi);

  // Pick "chik": most of a mandolin pluck's attack character is actually a
  // brief burst of broadband noise from the plectrum striking the string,
  // not the pitched tone itself - a pure oscillator has none of that, which
  // is why it read as a synth blip rather than a plucked instrument. Kept
  // separate from the tone body below and routed straight to masterOut.
  const pick = ctx.createBufferSource();
  pick.buffer = ensureNoiseBuffer(ctx);
  const pickFilter = ctx.createBiquadFilter();
  pickFilter.type = 'highpass';
  pickFilter.frequency.value = 1800;
  const pickGain = ctx.createGain();
  pickGain.gain.setValueAtTime(0.16, when);
  pickGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.018);
  pick.connect(pickFilter).connect(pickGain).connect(masterOut);
  pick.start(when);
  pick.stop(when + 0.03);
  track(pick);

  // Tone body: sawtooth (richer harmonics than a triangle for the filter
  // below to actually shape) through a lowpass filter that starts bright
  // and sweeps down over the note's life - see the sweep comment at the
  // top of this file for why that reads as "plucked" rather than "held".
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 0.7;
  filter.frequency.setValueAtTime(Math.min(freq * 9, 9000), when);
  filter.frequency.exponentialRampToValueAtTime(Math.max(freq * 1.8, 200), when + dur);

  const gain = ctx.createGain();
  // Quick pluck attack, settling into an audible sustained body for most of
  // the note rather than decaying to near-silence across its whole span -
  // that made fast runs sound like a series of disconnected "plunks"
  // instead of a legato tune. Only the last moment gets a real release, for
  // separation between notes.
  //
  // All four times below are fractions of `dur` (capped by a fixed ceiling
  // for long notes), not fixed offsets - a fixed 0.05s release on a note
  // shorter than that would land *before* the attack/sustain stage even
  // finished, giving AudioParam a schedule that runs backwards. Web Audio
  // throws on that, which aborted every note scheduled after the bad one -
  // the actual cause of the tune cutting off after a "plunk".
  const attackTime = Math.min(0.008, dur * 0.2);
  const sustainDelay = Math.max(attackTime + 0.003, Math.min(0.05, dur * 0.4));
  const releaseTime = Math.min(0.05, dur * 0.4);
  const sustainStart = when + sustainDelay;
  const releaseStart = when + dur - releaseTime;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(NOTE_PEAK, when + attackTime);
  gain.gain.exponentialRampToValueAtTime(SUSTAIN_LEVEL, sustainStart);
  gain.gain.setValueAtTime(SUSTAIN_LEVEL, Math.max(sustainStart, releaseStart));
  gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);

  filter.connect(gain);
  gain.connect(masterOut);

  for (const cents of [-COURSE_DETUNE_CENTS, COURSE_DETUNE_CENTS]) {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = freq;
    osc.detune.value = cents;
    osc.connect(filter);
    osc.start(when);
    osc.stop(when + dur + 0.02);
    track(osc);
  }
}

// Keep the written timeline intact for the cursor. Only the sound stream
// joins tied notes, including ties across a bar line.
export function audioEvents(timeline) {
  const notes = [];
  for (const seg of timeline) {
    const prev = notes.at(-1);
    if (seg.midi == null) continue;
    if (seg.tieEnd && prev?.tieStart && seg.midi === prev.midi && seg.beatStart === prev.beatEnd) {
      prev.beatEnd = seg.beatEnd;
      prev.tieStart = seg.tieStart;
    } else notes.push({ ...seg });
  }
  return notes;
}

// Return a clock tied to the actual output. Schedule a short distance ahead
// so long tunes don't allocate thousands of nodes at once. The next loop
// uses the same clock as this one, with no extra delay at the seam.
export function startTrack(timeline, fromBeat, bpm, loop) {
  stopAll();
  const ctx = ensureContext();
  const origin = ctx.currentTime + 0.04;
  const seconds = 60 / bpm;
  const length = timeline.at(-1).beatEnd;
  const notes = audioEvents(timeline);
  const clock = () => fromBeat + Math.max(0, ctx.currentTime - origin) / seconds;
  const at = beat => origin + (beat - fromBeat) * seconds;
  let count = Math.ceil(fromBeat);
  let offset = 0;
  let index = 0;
  function fill() {
    const now = clock();
    const limit = now + 0.45 / seconds;
    while (count < 0 && count < limit) {
      if (count >= now - 0.05) scheduleNote(ctx, count === fromBeat ? 84 : 76, Math.max(ctx.currentTime, at(count)), 0.075);
      count++;
    }
    if (!notes.length || !(length > 0)) return;
    if (loop && now >= offset + length) {
      offset = Math.floor(now / length) * length;
      index = 0;
    }
    while (true) {
      if (index >= notes.length) {
        if (!loop) return;
        offset += length;
        index = 0;
      }
      const note = notes[index];
      const start = Math.max(note.beatStart + offset, now);
      if (start > limit) return;
      index++;
      const remaining = note.beatEnd + offset - start;
      if (remaining > 0.001) {
        scheduleNote(ctx, note.midi, at(start), Math.max(0.012, remaining * seconds * 0.92));
      }
    }
  }
  fill();
  return { clock, fill };
}

// Ear-training snippets are short enough to schedule in one go.
export function scheduleFrom(timeline, fromBeat, bpm) {
  stopAll();
  const ctx = ensureContext();
  const origin = ctx.currentTime + 0.04;
  for (const note of audioEvents(timeline)) {
    if (note.beatEnd <= fromBeat) continue;
    const start = Math.max(fromBeat, note.beatStart);
    scheduleNote(ctx, note.midi, origin + (start - fromBeat) * 60 / bpm,
      Math.max(0.012, (note.beatEnd - start) * 60 / bpm * 0.92));
  }
}

// One-shot single note, for ear training's "just play a pitch" mode - no
// timeline/tempo bookkeeping needed, just hear it.
export function playNote(midi, seconds = 1.2) {
  stopAll();
  const ctx = ensureContext();
  scheduleNote(ctx, midi, ctx.currentTime + 0.03, seconds);
}

// One-shot strummed chord for the Chord Book: each string a few
// milliseconds after the last (low to high, like a downstroke), all
// ringing together rather than cutting each other off.
export function playChord(midis, { strumGap = 0.035, seconds = 1.8 } = {}) {
  stopAll();
  const ctx = ensureContext();
  const start = ctx.currentTime + 0.03;
  midis
    .filter((m) => m != null)
    .forEach((midi, i) => scheduleNote(ctx, midi, start + i * strumGap, seconds - i * strumGap));
}
