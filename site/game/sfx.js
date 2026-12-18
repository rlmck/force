// Game sound. The climber can't look at or touch the phone mid-route, so sound carries most of the feedback.
let ctx = null;
let master = null;
let muted = false;

export function unlock() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = 0.9;
      // gentle compression so stacked effects don't clip on phone speakers
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      master.connect(comp).connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch {}
  return ctx;
}
export const setMuted = (m) => { muted = m; if (m) stopAmbience(); };
export const isMuted = () => muted;

function tone(at, { freq = 880, to = null, dur = 0.2, type = 'sine', gain = 0.3, attack = 0.008 }) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (to) o.frequency.exponentialRampToValueAtTime(to, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(master);
  o.start(at);
  o.stop(at + dur + 0.05);
}
// a soft bell: fundamental plus an inharmonic partial
const bell = (at, f, gain = 0.22, dur = 0.9) => {
  tone(at, { freq: f, dur, gain, type: 'sine', attack: 0.004 });
  tone(at, { freq: f * 2.76, dur: dur * 0.5, gain: gain * 0.35, type: 'sine', attack: 0.002 });
};
const NOTES = { C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, A5: 880, C6: 1046.5, E6: 1318.5, G6: 1568 };

const SOUNDS = {
  tick: (at, n) => tone(at, { freq: n === 1 ? 1320 : 990, dur: 0.08, gain: 0.25 }),
  hold: (at) => { tone(at, { freq: 660, dur: 0.14, type: 'square', gain: 0.12 }); tone(at + 0.1, { freq: 990, dur: 0.3, type: 'square', gain: 0.14 }); },
  rest: (at) => tone(at, { freq: 700, to: 350, dur: 0.5, type: 'triangle', gain: 0.3 }),
  lock: (at) => bell(at, NOTES.E6, 0.12, 0.35),
  slip: (at) => { tone(at, { freq: 180, dur: 0.16, type: 'sawtooth', gain: 0.18 }); tone(at + 0.18, { freq: 160, dur: 0.16, type: 'sawtooth', gain: 0.18 }); },
  warn: (at) => tone(at, { freq: 150, dur: 0.12, type: 'sawtooth', gain: 0.14 }),
  holdDone: (at, acc = 1) => {
    const seq = acc >= 0.88 ? [NOTES.C6, NOTES.E6, NOTES.G6] : acc >= 0.75 ? [NOTES.C6, NOTES.E6] : [NOTES.C6];
    seq.forEach((f, i) => bell(at + i * 0.09, f, 0.16, 0.6));
  },
  top: (at) => [NOTES.C5, NOTES.E5, NOTES.G5, NOTES.C6, NOTES.E6].forEach((f, i) => bell(at + i * 0.11, f, 0.2, 1.2)),
  star: (at, i = 0) => bell(at, [NOTES.G5, NOTES.C6, NOTES.E6][i] || NOTES.E6, 0.25, 1.1),
  fell: (at) => { tone(at, { freq: 520, to: 90, dur: 0.9, type: 'triangle', gain: 0.3 }); tone(at + 0.05, { freq: 260, to: 60, dur: 0.9, type: 'sine', gain: 0.25 }); },
  go: (at) => { bell(at, NOTES.C6, 0.2, 0.5); bell(at + 0.08, NOTES.G6, 0.15, 0.6); },
  newMax: (at) => [NOTES.G5, NOTES.C6, NOTES.G6].forEach((f, i) => tone(at + i * 0.07, { freq: f, dur: 0.25, type: 'square', gain: 0.1 })),
  stick: (at) => { tone(at, { freq: 440, to: 1760, dur: 0.18, type: 'square', gain: 0.1 }); bell(at + 0.12, NOTES.G6, 0.2, 0.7); },
  flow: (at, n = 1) => [0, 0.07, 0.14].forEach((d, i) => bell(at + d, [NOTES.E6, NOTES.G6, NOTES.C6 * 2][i] * Math.pow(2, (n - 1) / 12 * 2), 0.12, 0.6)),
  clip: (at) => { tone(at, { freq: 2400, dur: 0.03, type: 'square', gain: 0.06 }); tone(at + 0.05, { freq: 3100, dur: 0.04, type: 'square', gain: 0.07 }); },
  ui: (at) => tone(at, { freq: 1200, dur: 0.04, gain: 0.08 }),
  // a hand slapping onto a hold: a low thud and a dry tick of chalk
  latch: (at) => { tone(at, { freq: 140, to: 60, dur: 0.12, type: 'sine', gain: 0.32, attack: 0.002 }); tone(at, { freq: 3200, to: 1800, dur: 0.035, type: 'triangle', gain: 0.03, attack: 0.001 }); },
};

export function play(name, arg) {
  if (muted || !unlock() || !SOUNDS[name]) return;
  SOUNDS[name](ctx.currentTime + 0.01, arg);
}

// ---- ambience and music ------------------------------------------------------------------------
// Wind is filtered noise with a slow gust LFO. The pad is a soft detuned chord. A heartbeat thump
// speeds up and gets louder as pump rises, and a quiet tone fades in while you're in the band
// (never on blind or match holds, where it would give the answer away).
const PADS = {
  quarry: [220, 277.18, 329.63, 415.3], // A major 7, warm
  gully: [196, 233.08, 293.66, 349.23], // G minor 7, cool
  night: [174.61, 220, 261.63, 329.63], // F major 7, open
};
let amb = null;

function noiseBuffer() {
  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b = 0;
  for (let i = 0; i < len; i++) { b = 0.98 * b + 0.02 * (Math.random() * 2 - 1); d[i] = b * 6; } // brown-ish
  return buf;
}

export function startAmbience(theme = 'quarry') {
  if (!unlock() || amb) return;
  const now = ctx.currentTime;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, now);
  out.gain.exponentialRampToValueAtTime(muted ? 0.0001 : 1, now + 2.5);
  out.connect(master);
  // wind
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer();
  src.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = theme === 'gully' ? 520 : 380;
  bp.Q.value = 0.7;
  const windGain = ctx.createGain();
  windGain.gain.value = theme === 'gully' ? 0.16 : 0.1;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.07;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 0.06;
  lfo.connect(lfoGain).connect(windGain.gain);
  const lfo2 = ctx.createOscillator();
  lfo2.frequency.value = 0.11;
  const lfo2Gain = ctx.createGain();
  lfo2Gain.gain.value = 180;
  lfo2.connect(lfo2Gain).connect(bp.frequency);
  src.connect(bp).connect(windGain).connect(out);
  src.start(); lfo.start(); lfo2.start();
  // pad
  const padGain = ctx.createGain();
  padGain.gain.value = 0.035;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 900;
  lp.connect(padGain).connect(out);
  const oscs = [];
  (PADS[theme] || PADS.quarry).forEach((f, i) => {
    for (const det of [-6, 6]) {
      const o = ctx.createOscillator();
      o.type = i === 0 ? 'triangle' : 'sine';
      o.frequency.value = f / (i === 0 ? 2 : 1);
      o.detune.value = det;
      o.connect(lp);
      o.start();
      oscs.push(o);
    }
  });
  // in-band tone: a fifth above the pad's root
  const lockOsc = ctx.createOscillator();
  lockOsc.type = 'sine';
  lockOsc.frequency.value = (PADS[theme] || PADS.quarry)[0] * 3;
  const lockGain = ctx.createGain();
  lockGain.gain.value = 0;
  lockOsc.connect(lockGain).connect(out);
  lockOsc.start();
  amb = { out, nodes: [src, lfo, lfo2, lockOsc, ...oscs], lockGain, padGain, lp, nextBeat: now + 1, nextBird: now + 4, theme };
}

/** Called every frame while climbing. */
export function ambienceTick({ pump = 0, inBand = false, hidden = false, holding = false }) {
  if (!amb || !ctx) return;
  const now = ctx.currentTime;
  amb.lockGain.gain.setTargetAtTime(inBand && holding && !hidden && !muted ? 0.018 : 0, now, 0.15);
  amb.lp.frequency.setTargetAtTime(700 + pump * 1600, now, 0.5); // the pad brightens with pump
  amb.padGain.gain.setTargetAtTime(muted ? 0 : 0.03 + pump * 0.03, now, 0.5);
  // heartbeat: from about 60 to 130 bpm as pump rises, only once pump is noticeable
  if (pump > 0.15 && now >= amb.nextBeat && !muted) {
    const g = 0.12 + pump * 0.25;
    tone(now + 0.01, { freq: 70, to: 40, dur: 0.16, type: 'sine', gain: g });
    tone(now + 0.2, { freq: 60, to: 38, dur: 0.14, type: 'sine', gain: g * 0.6 });
    amb.nextBeat = now + 60 / (60 + pump * 70);
  } else if (pump <= 0.15) amb.nextBeat = Math.max(amb.nextBeat, now + 0.5);
  // birds by day, a cricket-ish chirp at night
  if (now >= amb.nextBird && !muted && amb.theme !== 'gully') {
    const base = amb.theme === 'night' ? 4200 : 2400 + Math.random() * 1400;
    const n = amb.theme === 'night' ? 3 : 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) tone(now + i * (amb.theme === 'night' ? 0.06 : 0.11), { freq: base, to: base * (amb.theme === 'night' ? 1 : 1.35), dur: 0.07, type: 'sine', gain: 0.025 });
    amb.nextBird = now + 5 + Math.random() * 9;
  }
}

export function stopAmbience() {
  if (!amb || !ctx) return;
  const a = amb;
  amb = null;
  const now = ctx.currentTime;
  a.out.gain.cancelScheduledValues(now);
  a.out.gain.setValueAtTime(Math.max(0.0001, a.out.gain.value), now);
  a.out.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);
  setTimeout(() => { a.nodes.forEach((n) => { try { n.stop(); } catch {} }); a.out.disconnect(); }, 1400);
}
