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
export const setMuted = (m) => { muted = m; };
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
  ui: (at) => tone(at, { freq: 1200, dur: 0.04, gain: 0.08 }),
};

export function play(name, arg) {
  if (muted || !unlock() || !SOUNDS[name]) return;
  SOUNDS[name](ctx.currentTime + 0.01, arg);
}
