// WebAudio cues, scheduled on the audio clock so they stay on time even if the UI thread stutters.
import { CF_PROTOCOL, repWindow, totalDuration } from './core.js';

let ctx = null;
export function unlockAudio() {
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {}
  return ctx;
}

function tone(at, { freq = 880, to = null, dur = 0.2, type = 'sine', gain = 0.35 }) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (to) o.frequency.exponentialRampToValueAtTime(to, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(ctx.destination);
  o.start(at);
  o.stop(at + dur + 0.05);
  return o;
}

export const cues = {
  pull: (at) => [tone(at, { freq: 988, dur: 0.32, type: 'square', gain: 0.22 }), tone(at, { freq: 1480, dur: 0.32, gain: 0.18 })],
  rest: (at) => [tone(at, { freq: 660, to: 330, dur: 0.45, type: 'triangle', gain: 0.4 })],
  pip: (at) => [tone(at, { freq: 1320, dur: 0.07, gain: 0.25 })],
  warn: (at) => [tone(at, { freq: 220, dur: 0.18, type: 'sawtooth', gain: 0.3 }), tone(at + 0.22, { freq: 220, dur: 0.18, type: 'sawtooth', gain: 0.3 })],
  // Soft pair for long sessions (ARC): two notes up to pull, two down to let go.
  rise: (at) => [tone(at, { freq: 523, dur: 0.3, gain: 0.2 }), tone(at + 0.12, { freq: 784, dur: 0.5, gain: 0.22 })],
  fall: (at) => [tone(at, { freq: 659, dur: 0.3, gain: 0.18 }), tone(at + 0.12, { freq: 440, dur: 0.55, gain: 0.2 })],
  done: (at) => [0, 0.14, 0.28].map((d, i) => tone(at + d, { freq: [784, 988, 1319][i], dur: 0.35, type: 'triangle', gain: 0.35 })),
};

export function beep(kind) {
  if (!unlockAudio()) return;
  cues[kind](ctx.currentTime + 0.01);
}

/**
 * Schedule every cue of the CF test. t0 is the test start in performance.now() seconds.
 * Countdown pips at −3, −2, −1; pull beep at each pull; rest tone at each rest (it doubles as the "3");
 * pips at 2 s and 1 s before the next pull. Returns cancel().
 */
export function scheduleCF(t0, p = CF_PROTOCOL) {
  if (!unlockAudio()) return () => {};
  const offset = ctx.currentTime - performance.now() / 1000;
  const at = (t) => t0 + t + offset;
  const nodes = [];
  const add = (kind, t) => {
    if (at(t) > ctx.currentTime) nodes.push(...cues[kind](at(t)));
  };
  add('pip', -3); add('pip', -2); add('pip', -1);
  for (let i = 0; i < p.reps; i++) {
    const w = repWindow(i, p);
    add('pull', w.start);
    if (i < p.reps - 1) {
      add('rest', w.end);
      add('pip', w.restEnd - 2);
      add('pip', w.restEnd - 1);
    }
  }
  add('done', totalDuration(p) - p.rest);
  return () => nodes.forEach((n) => { try { n.stop(); } catch {} });
}

/**
 * Cues for a session that can be paused: queues only what is due in the next moments, so nothing has to be cancelled.
 * cues: [{ t, kind }] in time order. Call tick(el) several times a second, and seek(el) after a jump.
 */
export function cuePlayer(cues, ahead = 0.35) {
  let i = 0;
  return {
    seek(el) { i = cues.findIndex((c) => c.t > el); if (i < 0) i = cues.length; },
    tick(el) {
      while (i < cues.length && cues[i].t <= el + ahead) {
        const c = cues[i++];
        if (c.t > el - 0.2 && unlockAudio()) cueAt(c.kind, Math.max(0, c.t - el));
      }
    },
  };
}
const cueAt = (kind, delay) => cues[kind](ctx.currentTime + delay + 0.01);
