// Simulated WH-C06: a fatiguing climber plus a lossy, irregular advertisement stream.
// Pure (seeded) so the same code drives the in-app simulator and the headless Node simulation.
import { encodeWHC06, CF_PROTOCOL, repWindow, totalDuration, phaseAt } from './core.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(rng) {
  const u = Math.max(1e-12, rng());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export class SimModel {
  constructor(seed = 1, opts = {}) {
    this.rng = mulberry32(seed);
    const r = this.rng;
    this.p0 = opts.p0 ?? 42 + r() * 14; // rep-1 mean force, kg
    this.cf = opts.cf ?? this.p0 * (0.4 + r() * 0.1); // asymptote of per-contraction mean force
    this.tau = opts.tau ?? 3.5 + r() * 2; // decay constant in reps
    this.offset = opts.offset ?? 0.35; // sling/hook weight the scale sees at rest (removed by tare)
    this.cfStart = null;
    this.quiet = false; // hands off (signal check before a test)
    this.reps = [];
    this.baseProtocol = opts.protocol || CF_PROTOCOL;
    this.protocol = this.baseProtocol;
    this.wobbleAmp = 1;
  }
  startCF(t0) {
    const r = this.rng;
    this.protocol = this.baseProtocol;
    this.wobbleAmp = 1;
    this.cfStart = t0;
    this.reps = [];
    for (let i = 0; i < this.protocol.reps; i++) {
      this.reps.push({
        plateau: (this.cf + (this.p0 - this.cf) * Math.exp(-i / this.tau)) * (1 + 0.03 * gauss(r)),
        delay: 0.15 + 0.3 * r(),
        release: 0.05 + 0.25 * r(),
        fade: 0.05 + 0.07 * r(),
      });
    }
  }
  /**
   * A rehab set: the climber loads slowly to `target` and holds it on each pull of `protocol`.
   * opts: { overshootReps: [rep indexes that spike ~30 % over], stopAfter: reps pulled before letting go,
   *         accuracy: SD of the per-rep plateau as a fraction of target, targets: per-rep targets (warm-up ramp) }
   */
  startSet(t0, protocol, target, { overshootReps = [], stopAfter = protocol.reps, accuracy = 0.025, targets = null, fade = 0 } = {}) {
    const r = this.rng;
    this.protocol = protocol;
    this.wobbleAmp = Math.min(1, 0.04 + (targets ? Math.max(...targets) : target) / 120);
    this.cfStart = t0;
    this.reps = [];
    for (let i = 0; i < protocol.reps; i++) {
      this.reps.push({
        plateau: i >= stopAfter ? 0 : (targets?.[i] ?? target) * (1 + accuracy * gauss(r)),
        spike: overshootReps.includes(i) ? 1.32 : 1,
        delay: 0.3 + 0.3 * r(),
        rise: 0.9, // slow load-in, no jerky moves (p. 115)
        release: 0.05 + 0.2 * r(),
        fade, // fraction lost over the pull (an all-out pull fades)
      });
    }
  }
  stopCF() {
    this.cfStart = null;
    this.quiet = false;
    this.protocol = this.baseProtocol;
    this.wobbleAmp = 1;
  }
  wobble(t) {
    return this.wobbleAmp * (0.45 * Math.sin(t * 7.3) + 0.3 * Math.sin(t * 2.1 + 1));
  }
  forceAt(t) {
    const p = this.protocol;
    if (this.cfStart != null) {
      const el = t - this.cfStart;
      if (el < 0 || el >= totalDuration(p)) return this.offset;
      const i = phaseAt(el, p).rep;
      const w = repWindow(i, p);
      const x = el - w.start;
      const r = this.reps[i];
      const on = r.delay;
      const off = w.end - w.start + r.release;
      if (x < on || x > off + 0.35 || !r.plateau) return this.offset;
      const rise = clamp((x - on) / (r.rise || 0.35), 0, 1);
      const fall = x > off ? clamp(1 - (x - off) / 0.35, 0, 1) : 1;
      let level = r.plateau * (1 + r.fade / 2 - (r.fade * (x - on)) / (off - on));
      if (r.spike > 1 && x > on + 1.2 && x < on + 2.4) level *= r.spike;
      return this.offset + Math.min(rise, fall) * (level + this.wobble(t));
    }
    if (this.quiet) return this.offset;
    // Free-pull demo: a pull roughly every 12 s with varied peaks
    const cycle = Math.floor(t / 12);
    const x = t - cycle * 12;
    const rr = mulberry32(cycle * 9973 + 7);
    const peak = 30 + rr() * 26;
    if (x < 3 || x > 7.5) return this.offset;
    const rise = clamp((x - 3) / 0.8, 0, 1);
    const fall = clamp((7.5 - x) / 0.5, 0, 1);
    const shape = Math.sin((Math.PI * (x - 3)) / 4.5) * 0.15 + 0.85;
    return this.offset + Math.min(rise, fall) * (peak * shape + this.wobble(t) * 0.5);
  }
}

/** Irregular, lossy advertisement stream with first-order sensor lag and duplicate packets. */
export class SimStream {
  constructor(model, seed = 2, opts = {}) {
    this.model = model;
    this.rng = mulberry32(seed);
    this.filtered = model.offset;
    this.lastT = null;
    this.lastBytes = null;
    this.dropoutRate = opts.dropoutRate ?? 0.004;
    this.lag = opts.lag ?? 0.12;
  }
  nextDelay() {
    const r = this.rng;
    if (r() < this.dropoutRate) return 0.8 + r() * 2.2; // dropout
    return Math.min(0.7, 0.07 + -Math.log(1 - r()) * 0.09); // ~6 Hz, irregular
  }
  sample(t) {
    const target = this.model.forceAt(t);
    const dt = this.lastT == null ? 0.1 : Math.max(0, t - this.lastT);
    this.lastT = t;
    this.filtered += (1 - Math.exp(-dt / this.lag)) * (target - this.filtered);
    if (this.lastBytes && this.rng() < 0.12) return this.lastBytes; // repeated identical advert
    const stable = Math.abs(target - this.filtered) < 0.3 ? 1 : 0;
    this.lastBytes = encodeWHC06(Math.max(0, this.filtered + 0.06 * gauss(this.rng)), { stable });
    return this.lastBytes;
  }
}

/** Generate packets over [from, to) seconds: [{t, bytes}] */
export function simulatePackets(model, from, to, seed = 3, opts) {
  const s = new SimStream(model, seed, opts);
  const out = [];
  let t = from;
  while (t < to) {
    out.push({ t, bytes: s.sample(t) });
    t += s.nextDelay();
  }
  return out;
}
