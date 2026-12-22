// Sound, all synthesized live with WebAudio — the game ships no audio
// files and makes no network requests. A breezy island-synth loop, an
// engine hum that tracks the player's speed, and one-shot cues for
// items, hits and laps. Audio starts on the first user gesture.

let ctx = null;
let master = null;
let engineOsc = null;
let engineGain = null;
let muted = false;
let musicTimer = null;
let musicStep = 0;

export function initAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return;
  }
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return;
  ctx = new AudioCtor();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.5;
  master.connect(ctx.destination);

  // Engine: a sawtooth through a lowpass, pitch/gain driven by speed.
  engineOsc = ctx.createOscillator();
  engineOsc.type = 'sawtooth';
  engineOsc.frequency.value = 70;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 520;
  engineGain = ctx.createGain();
  engineGain.gain.value = 0;
  engineOsc.connect(filter).connect(engineGain).connect(master);
  engineOsc.start();
  startMusic();
}

export function setMuted(value) {
  muted = value;
  if (master) master.gain.value = muted ? 0 : 0.5;
  return muted;
}

// Engine pitch and volume follow speed; silent on the menus.
export function engine(speedRatio, racing) {
  if (!ctx || !engineOsc) return;
  const now = ctx.currentTime;
  engineOsc.frequency.setTargetAtTime(62 + speedRatio * 190, now, 0.06);
  engineGain.gain.setTargetAtTime(racing ? 0.028 + speedRatio * 0.035 : 0, now, 0.09);
}

// One enveloped oscillator note, optionally sliding in pitch.
function tone(freq, dur, { type = 'sine', gain = 0.16, slide = 0, delay = 0 } = {}) {
  if (!ctx) return;
  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (slide) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), start + dur);
  }
  env.gain.setValueAtTime(gain, start);
  env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(env).connect(master);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

// A short burst of filtered noise (boost whoosh, bumps, shaker).
function noise(dur, gain = 0.12, delay = 0) {
  if (!ctx) return;
  const start = ctx.currentTime + delay;
  const length = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const env = ctx.createGain();
  env.gain.value = gain;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 900;
  source.connect(filter).connect(env).connect(master);
  source.start(start);
}

const arpeggio = (notes, step, options) =>
  notes.forEach((freq, i) => tone(freq, 0.16, { ...options, delay: i * step }));

export const sfx = {
  count(final) {
    tone(final ? 880 : 440, final ? 0.5 : 0.22, { type: 'square', gain: 0.12 });
  },
  crate() {
    tone(660, 0.09, { type: 'triangle', gain: 0.14 });
    tone(990, 0.12, { type: 'triangle', gain: 0.14, delay: 0.07 });
  },
  itemReady() {
    arpeggio([523, 659, 784], 0.06, { type: 'triangle', gain: 0.13 });
  },
  boost() {
    noise(0.45, 0.1);
    tone(320, 0.45, { type: 'sawtooth', gain: 0.05, slide: 520 });
  },
  driftBoost() {
    noise(0.35, 0.09);
    tone(500, 0.35, { type: 'sawtooth', gain: 0.045, slide: 420 });
  },
  spin() {
    tone(700, 0.7, { type: 'square', gain: 0.07, slide: -520 });
  },
  bump() {
    noise(0.12, 0.14);
    tone(120, 0.14, { gain: 0.16, slide: -50 });
  },
  coconut() {
    tone(240, 0.3, { type: 'triangle', gain: 0.12, slide: 480 });
  },
  shield() {
    tone(392, 0.35, { gain: 0.13 });
    tone(587, 0.4, { gain: 0.1, delay: 0.08 });
  },
  lap(final) {
    arpeggio([659, 784, 988, final ? 1319 : 1047], 0.09,
      { type: 'triangle', gain: 0.14 });
  },
  finish(win) {
    const notes = win ? [523, 659, 784, 1047, 784, 1047] : [392, 370, 349, 330];
    notes.forEach((freq, i) =>
      tone(freq, 0.34, { type: 'triangle', gain: 0.15, delay: i * 0.16 }));
  },
};

// Cheerful pentatonic loop over a soft bass — original, generated live.
const MELODY = [523, 587, 659, 784, 659, 587, 523, 587, 440, 523, 587, 659, 587, 523, 440, 392];
const BASS = [131, 98, 110, 98];

function startMusic() {
  if (musicTimer) return;
  musicTimer = setInterval(() => {
    if (!ctx || muted) return;
    tone(MELODY[musicStep % MELODY.length], 0.24, { type: 'triangle', gain: 0.045 });
    if (musicStep % 4 === 0) {
      tone(BASS[Math.floor(musicStep / 4) % BASS.length], 0.8, { gain: 0.07 });
    }
    if (musicStep % 2 === 0) noise(0.03, 0.012);
    musicStep++;
  }, 215);
}
