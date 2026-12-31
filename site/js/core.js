// Force — pure analysis functions. No DOM, no browser APIs: everything here runs in Node tests too.
// Times are in seconds, forces in kg. Sample arrays are [[t, f], ...] sorted by t.

export const APP_VERSION = '1.26.0';
export const KG_TO_N = 9.80665;

// ---------------------------------------------------------------------------------------------
// WH-C06 advertisement parsing (see PROTOCOL.md for sources)
// ---------------------------------------------------------------------------------------------
export const WHC06 = Object.freeze({
  companyId: 0x0100, // 256. Bluetooth SIG lists 0x0100 as TomTom; Weiheng reuses it.
  weightOffset: 10, // uint16 big-endian, 0.01 units
  statusOffset: 14, // high nibble = stable flag, low nibble = unit code
});
const UNIT_CODES = { 1: 'kg', 2: 'lb', 3: 'st', 4: 'jin' };
const TO_KG = { kg: 1, lb: 0.45359237, st: 6.35029318, jin: 0.5 };

/** Parse the manufacturer-data payload (company ID already stripped, as Web Bluetooth and Android give it). */
export function parseWHC06(bytes) {
  if (!bytes || bytes.length < WHC06.weightOffset + 2) return null;
  const raw = (bytes[WHC06.weightOffset] << 8) | bytes[WHC06.weightOffset + 1];
  let stable = null;
  let unitCode = null;
  if (bytes.length > WHC06.statusOffset) {
    stable = (bytes[WHC06.statusOffset] & 0xf0) >> 4;
    unitCode = bytes[WHC06.statusOffset] & 0x0f;
  }
  const unit = UNIT_CODES[unitCode] || 'kg';
  const value = raw / 100;
  return { raw, value, unit, unitCode, stable, kg: value * TO_KG[unit] };
}

/** Build a payload in the same layout (used by the simulator and tests). */
export function encodeWHC06(kg, { stable = 0, unitCode = 1, length = 16, id = 0x2a } = {}) {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < 10; i++) bytes[i] = (id * (i + 7)) & 0xff; // filler resembling device-id bytes
  const raw = Math.max(0, Math.min(65535, Math.round(kg * 100)));
  bytes[WHC06.weightOffset] = raw >> 8;
  bytes[WHC06.weightOffset + 1] = raw & 0xff;
  if (length > WHC06.statusOffset) bytes[WHC06.statusOffset] = ((stable & 0x0f) << 4) | (unitCode & 0x0f);
  return bytes;
}

export function toHex(bytes) {
  if (!bytes) return '';
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

// ---------------------------------------------------------------------------------------------
// Packet timing statistics
// ---------------------------------------------------------------------------------------------
/** Rate / jitter over the trailing window. `times` ascending seconds. */
export function rateStats(times, now, windowS = 10) {
  let i = times.length;
  while (i > 0 && times[i - 1] >= now - windowS) i--;
  const ts = times.slice(i);
  const sinceLast = ts.length ? now - ts[ts.length - 1] : Infinity;
  if (ts.length < 2) {
    return { count: ts.length, rate: ts.length / windowS, meanInterval: null, jitter: null, maxGap: Math.min(windowS, sinceLast), sinceLast };
  }
  const iv = [];
  for (let k = 1; k < ts.length; k++) iv.push(ts[k] - ts[k - 1]);
  const m = mean(iv);
  const sd = Math.sqrt(mean(iv.map((x) => (x - m) ** 2)));
  return {
    count: ts.length,
    rate: (ts.length - 1) / (ts[ts.length - 1] - ts[0] || 1e-9),
    meanInterval: m,
    jitter: sd,
    maxGap: Math.max(Math.max(...iv), sinceLast),
    sinceLast,
  };
}

/** Seconds since the last gap larger than `gapLimit` (how long the signal has been steady). */
export function steadyFor(times, now, gapLimit = 1.5) {
  if (!times.length || now - times[times.length - 1] > gapLimit) return 0;
  for (let k = times.length - 1; k > 0; k--) {
    if (times[k] - times[k - 1] > gapLimit) return now - times[k];
  }
  return now - times[0];
}

// ---------------------------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------------------------
export function mean(a) {
  return a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
}
export function median(a) {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}
export function sd(a) {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
}

/** Linear interpolation of the sample series at time t (clamped at the ends). */
export function valueAt(samples, t) {
  const n = samples.length;
  if (!n) return NaN;
  if (t <= samples[0][0]) return samples[0][1];
  if (t >= samples[n - 1][0]) return samples[n - 1][1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const [t0, f0] = samples[lo];
  const [t1, f1] = samples[hi];
  return t1 === t0 ? f1 : f0 + ((f1 - f0) * (t - t0)) / (t1 - t0);
}

// Area of max(g, 0) over a straight segment from g0 to g1 lasting dt.
function positiveArea(g0, g1, dt) {
  if (g0 >= 0 && g1 >= 0) return ((g0 + g1) / 2) * dt;
  if (g0 <= 0 && g1 <= 0) return 0;
  const p = Math.max(g0, g1);
  const q = Math.min(g0, g1);
  return ((p * p) / (p - q)) * (dt / 2);
}

/**
 * ∫ max(F(t) − level, 0) dt over [lo, hi], treating F as piecewise linear between real timestamps
 * (trapezoidal rule, with exact handling of segments that cross the level). Irregular spacing is fine.
 */
export function integrateAbove(samples, lo, hi, level) {
  let area = 0;
  for (let i = 0; i < samples.length - 1; i++) {
    const [ta, fa] = samples[i];
    const [tb, fb] = samples[i + 1];
    if (tb <= lo || ta >= hi || tb <= ta) continue;
    const t0 = Math.max(ta, lo);
    const t1 = Math.min(tb, hi);
    const f0 = fa + ((fb - fa) * (t0 - ta)) / (tb - ta);
    const f1 = fa + ((fb - fa) * (t1 - ta)) / (tb - ta);
    area += positiveArea(f0 - level, f1 - level, t1 - t0);
  }
  return area;
}

/** Plain trapezoidal integral of F over [lo, hi]. */
export function trapz(samples, lo, hi) {
  let area = 0;
  for (let i = 0; i < samples.length - 1; i++) {
    const [ta, fa] = samples[i];
    const [tb, fb] = samples[i + 1];
    if (tb <= lo || ta >= hi || tb <= ta) continue;
    const t0 = Math.max(ta, lo);
    const t1 = Math.min(tb, hi);
    const f0 = fa + ((fb - fa) * (t0 - ta)) / (tb - ta);
    const f1 = fa + ((fb - fa) * (t1 - ta)) / (tb - ta);
    area += ((f0 + f1) / 2) * (t1 - t0);
  }
  return area;
}

// ---------------------------------------------------------------------------------------------
// Data quality
// ---------------------------------------------------------------------------------------------
export const QUALITY_RULES = Object.freeze({
  pairGap: 0.4, // two consecutive samples closer than this "cover" the time between them
  minCoverage: 0.6, // a rep needs ≥60 % of its 7 s pull window covered
  slowFactor: 2.5, // if the scale's typical interval is slow, pairGap widens to 2.5× the median interval
  maxGap: 1.5, // …and no hole longer than 1.5 s
  minSamples: 3,
});

/** Fraction of [lo, hi] covered by consecutive-sample pairs no more than `pairGap` apart. */
export function coverage(samples, lo, hi, pairGap = QUALITY_RULES.pairGap) {
  if (hi <= lo) return 0;
  let covered = 0;
  for (let i = 0; i < samples.length - 1; i++) {
    const ta = samples[i][0];
    const tb = samples[i + 1][0];
    if (tb <= lo || ta >= hi) continue;
    if (tb - ta > pairGap) continue;
    covered += Math.min(tb, hi) - Math.max(ta, lo);
  }
  return Math.max(0, Math.min(1, covered / (hi - lo)));
}

/** Longest time inside [lo, hi] without a sample (window edges count as boundaries). */
export function maxGapIn(samples, lo, hi) {
  let prev = lo;
  let best = 0;
  for (const [t] of samples) {
    if (t < lo) continue;
    if (t > hi) break;
    best = Math.max(best, t - prev);
    prev = t;
  }
  return Math.max(best, hi - prev);
}

/** Median spacing between consecutive samples (null if too few). */
export function typicalInterval(samples) {
  if (samples.length < 5) return null;
  const iv = [];
  for (let i = 1; i < samples.length; i++) iv.push(samples[i][0] - samples[i - 1][0]);
  return median(iv);
}

function samplesIn(samples, lo, hi) {
  return samples.filter(([t]) => t >= lo && t <= hi);
}

// ---------------------------------------------------------------------------------------------
// Quick-pull detection (Pull screen) — streaming state machine
// ---------------------------------------------------------------------------------------------
export function createPullDetector({ threshold = 5, releaseFraction = 0.35, minDuration = 0.25 } = {}) {
  const release = Math.max(1, threshold * releaseFraction);
  let cur = null;
  return {
    get active() {
      return !!cur;
    },
    get current() {
      return cur;
    },
    reset() {
      cur = null;
    },
    /** Feed one tared sample. Returns a completed pull {start, end, peak, peakT} or null. */
    push(t, f) {
      if (!cur) {
        if (f >= threshold) cur = { start: t, peak: f, peakT: t };
        return null;
      }
      if (f > cur.peak) {
        cur.peak = f;
        cur.peakT = t;
      }
      if (f <= release) {
        const done = { ...cur, end: t };
        cur = null;
        return done.end - done.start >= minDuration ? done : null;
      }
      return null;
    },
  };
}

export function asymmetry(left, right) {
  if (!(left > 0) || !(right > 0)) return null;
  const hi = Math.max(left, right);
  return { pct: ((hi - Math.min(left, right)) / hi) * 100, weaker: left < right ? 'L' : right < left ? 'R' : null };
}

// ---------------------------------------------------------------------------------------------
// Critical-force test analysis
// ---------------------------------------------------------------------------------------------
export const CF_PROTOCOL = Object.freeze({ reps: 24, work: 7, rest: 3 });
export const CF_DEFAULTS = Object.freeze({ endReps: 6, correction: 100, metric: 'mean' });

// A protocol is { reps, work, rest }, with an optional `works` array of per-rep pull lengths (strength ladders: 3, 6, 9 s).
const workOf = (i, p) => (p.works ? p.works[i] : p.work);
export function repWindow(i, p = CF_PROTOCOL) {
  let start = i * (p.work + p.rest);
  if (p.works) {
    start = 0;
    for (let k = 0; k < i; k++) start += p.works[k] + p.rest;
  }
  const end = start + workOf(i, p);
  return { start, end, restEnd: end + p.rest };
}
export function totalDuration(p = CF_PROTOCOL) {
  return p.works ? p.works.reduce((a, w) => a + w, 0) + p.reps * p.rest : p.reps * (p.work + p.rest);
}

/** Phase at elapsed time `el` (s since test start). */
export function phaseAt(el, p = CF_PROTOCOL) {
  const total = totalDuration(p);
  if (el < 0) return { phase: 'countdown', rep: 0, remaining: -el, progress: 0 };
  if (el >= total) return { phase: 'done', rep: p.reps - 1, remaining: 0, progress: 1 };
  let rep = Math.floor(el / (p.work + p.rest));
  if (p.works) {
    rep = 0;
    while (rep < p.reps - 1 && el >= repWindow(rep, p).restEnd) rep++;
  }
  const w = repWindow(rep, p);
  if (el < w.end) return { phase: 'pull', rep, remaining: w.end - el, progress: (el - w.start) / (w.end - w.start) };
  return { phase: 'rest', rep, remaining: w.restEnd - el, progress: (el - w.end) / p.rest };
}

// Tolerances around the cue windows (the scale and the human both lag).
const LEAD = 0.5; // contraction may begin up to 0.5 s before the cue
const LAG = 1.0; // …and its tail may run 1 s past the cue
const ACTIVE_MIN = 2; // kg — below this nobody is really pulling

export function analyzeRep(samples, i, { restLimit = 3, protocol = CF_PROTOCOL, pairGap = QUALITY_RULES.pairGap, activeMin = ACTIVE_MIN } = {}) {
  const w = repWindow(i, protocol);
  const lo = w.start - LEAD;
  const hi = w.end + LAG;
  const ext = samplesIn(samples, lo, hi);
  const inWin = samplesIn(samples, w.start, w.end);

  const cov = coverage(samples, w.start, w.end, pairGap);
  const gap = maxGapIn(samples, w.start, w.end);
  const valid = inWin.length >= QUALITY_RULES.minSamples && cov >= QUALITY_RULES.minCoverage && gap <= Math.max(QUALITY_RULES.maxGap, pairGap * 2);

  const peak = ext.length ? Math.max(...ext.map((s) => s[1])) : 0;
  const rep = {
    index: i,
    start: w.start,
    end: w.end,
    peak,
    mean: 0,
    onset: null,
    offset: null,
    duration: 0,
    impulse: integrateAbove(samples, lo, hi, 0),
    samples: inWin.length,
    rate: inWin.length / (w.end - w.start),
    coverage: cov,
    maxGap: gap,
    valid,
    flags: [],
  };
  if (!valid) rep.flags.push('patchy');

  if (peak >= activeMin) {
    const thr = Math.max(activeMin, 0.25 * peak);
    const all = samples;
    let a = all.findIndex(([t, f]) => t >= lo && t <= hi && f >= thr);
    let b = -1;
    for (let k = all.length - 1; k >= 0; k--) {
      const [t, f] = all[k];
      if (t >= lo && t <= hi && f >= thr) {
        b = k;
        break;
      }
    }
    // Interpolate the threshold crossings for sub-sample onset/offset times.
    const cross = (p, q) => {
      const [t0, f0] = all[p];
      const [t1, f1] = all[q];
      return f1 === f0 ? t1 : t0 + ((thr - f0) * (t1 - t0)) / (f1 - f0);
    };
    let onset = all[a][0];
    if (a > 0 && all[a - 1][1] < thr && all[a - 1][0] >= lo - 1) onset = Math.max(lo, cross(a - 1, a));
    let offset = all[b][0];
    if (b < all.length - 1 && all[b + 1][1] < thr) offset = Math.min(hi, cross(b, b + 1));
    rep.onset = onset;
    rep.offset = offset;
    rep.duration = Math.max(0, offset - onset);
    rep.mean = rep.duration > 0.2 ? trapz(samples, onset, offset) / rep.duration : peak;
    // Timing checks only mean something when the rep's signal is complete.
    if (valid && onset > w.start + 1.5) rep.flags.push('late');
    if (valid && offset < w.end - 1.0) rep.flags.push('early');
  } else {
    rep.flags.push('no-pull');
  }

  // Rest check: after the release tail, force should be near zero.
  const restS = samplesIn(samples, w.end + LAG, w.restEnd - 0.1).map((s) => s[1]);
  rep.restForce = restS.length ? median(restS) : null;
  if (rep.restForce != null && rep.restForce > restLimit) rep.flags.push('not-resting');
  return rep;
}

/**
 * Full CF analysis.
 * opts: { endReps, correction (%), metric: 'mean'|'peak', bodyweight (kg), repsCompleted, protocol }
 */
export function analyzeCF(samples, opts = {}) {
  const protocol = opts.protocol || CF_PROTOCOL;
  const N = Math.max(2, Math.min(protocol.reps, Math.round(opts.endReps ?? CF_DEFAULTS.endReps)));
  const correction = opts.correction ?? CF_DEFAULTS.correction;
  const metric = opts.metric === 'peak' ? 'peak' : 'mean';
  const repsCompleted = Math.max(0, Math.min(protocol.reps, opts.repsCompleted ?? protocol.reps));
  const sorted = [...samples].sort((a, b) => a[0] - b[0]);

  // Adapt the coverage rule to the scale's own typical packet interval (never stricter than 0.4 s).
  const typical = typicalInterval(sorted.filter(([t]) => t >= 0 && t <= totalDuration(protocol)));
  const pairGap = Math.max(QUALITY_RULES.pairGap, typical ? typical * QUALITY_RULES.slowFactor : 0);
  // First pass for the rest limit (needs rep 1's peak).
  const first = repsCompleted ? analyzeRep(sorted, 0, { protocol, pairGap }) : null;
  const ref = first ? first.peak : null;
  const restLimit = Math.max(3, 0.12 * (ref || 0));
  const reps = [];
  for (let i = 0; i < repsCompleted; i++) reps.push(analyzeRep(sorted, i, { restLimit, protocol, pairGap }));
  const val = (r) => r[metric];

  const warnings = [];
  const complete = repsCompleted >= protocol.reps;
  let cf = null;
  let endTestForce = null;
  let cfMin = null;
  let included = [];
  let excluded = [];
  let cfReason = null;
  const endIdx = [];
  for (let i = protocol.reps - N; i < protocol.reps; i++) endIdx.push(i);

  if (!complete) {
    cfReason = `The test stopped at rep ${repsCompleted} of ${protocol.reps}. CF needs the final ${N} reps, so no CF is reported.`;
    warnings.push({ code: 'incomplete', text: `Test ended early (${repsCompleted} of ${protocol.reps} reps).` });
  } else {
    const candidates = endIdx.map((i) => reps[i]).filter((r) => r.valid && !r.flags.includes('no-pull'));
    // Outlier guard (after Giles et al.'s 1 SD inclusion rule, made robust): drop a rep only when it is
    // more than 1 SD from the mean AND more than 15 % from the median — i.e. a slip or regrip, not normal scatter.
    if (candidates.length >= 4) {
      const xs = candidates.map(val);
      const m = mean(xs);
      const s = sd(xs);
      const md = median(xs);
      for (const r of candidates) {
        const x = val(r);
        if (Math.abs(x - m) > s && Math.abs(x - md) / md > 0.15) excluded.push(r.index);
        else included.push(r.index);
      }
    } else {
      included = candidates.map((r) => r.index);
    }
    const need = Math.max(2, Math.ceil(N / 2));
    if (included.length < need) {
      cfReason = `Only ${included.length} of the last ${N} reps had usable data (at least ${need} needed). Everything is saved, but a CF from this test would be misleading.`;
    } else {
      const xs = included.map((i) => val(reps[i]));
      endTestForce = mean(xs);
      cfMin = Math.min(...xs);
      cf = (endTestForce * correction) / 100;
    }
  }

  let wPrime = null;
  if (cf != null) {
    wPrime = 0;
    for (const r of reps) {
      const w = repWindow(r.index, protocol);
      r.wPrime = integrateAbove(sorted, w.start - LEAD, w.end + LAG, cf);
      wPrime += r.wPrime;
    }
  }

  // Protocol checks (warnings, never blocking)
  const list = (arr) => arr.map((r) => r.index + 1).join(', ');
  const notResting = reps.filter((r) => r.flags.includes('not-resting'));
  if (notResting.length)
    warnings.push({ code: 'not-resting', text: `Force stayed above ${restLimit.toFixed(1)} kg during the rest after rep ${list(notResting)}. Let go fully between pulls.` });
  const late = reps.filter((r) => r.flags.includes('late'));
  if (late.length) warnings.push({ code: 'late', text: `Pull started late on rep ${list(late)}.` });
  const early = reps.filter((r) => r.flags.includes('early'));
  if (early.length) warnings.push({ code: 'early', text: `Pull ended before the rest cue on rep ${list(early)}.` });
  const none = reps.filter((r) => r.flags.includes('no-pull') && r.valid);
  if (none.length) warnings.push({ code: 'no-pull', text: `No pull detected on rep ${list(none)}.` });
  const patchy = reps.filter((r) => !r.valid);
  if (patchy.length) warnings.push({ code: 'patchy', text: `Patchy signal on rep ${list(patchy)} (excluded from CF).` });

  let pacingDrop = null;
  if (complete && reps.length >= protocol.reps) {
    const firstThree = mean(reps.slice(0, 3).map(val));
    const endMean = endTestForce ?? mean(endIdx.map((i) => val(reps[i])));
    pacingDrop = firstThree > 0 ? 1 - endMean / firstThree : null;
    if (pacingDrop != null && pacingDrop < 0.15)
      warnings.push({ code: 'pacing', text: `Force only fell ${(pacingDrop * 100).toFixed(0)} % from the first 3 reps to the end. The test may not have been all-out from the start.` });
  }

  // Overall quality rating
  const covAll = reps.length ? mean(reps.map((r) => r.coverage)) : 0;
  const endInvalid = complete ? endIdx.filter((i) => !reps[i].valid).length : 0;
  let rating;
  const reasons = [];
  if (!complete) {
    rating = 'Poor';
    reasons.push('Test incomplete.');
  } else if (cf == null) {
    rating = 'Poor';
    reasons.push(cfReason);
  } else if (endInvalid === 0 && patchy.length <= 2 && covAll >= 0.85) {
    rating = 'Good';
    reasons.push(`Steady signal: ${(covAll * 100).toFixed(0)} % coverage, all ${N} end reps usable.`);
  } else {
    rating = 'Fair';
    if (endInvalid) reasons.push(`${endInvalid} of the last ${N} reps had patchy signal and were left out.`);
    if (patchy.length > 2) reasons.push(`${patchy.length} reps had patchy signal.`);
    if (covAll < 0.85) reasons.push(`Average coverage ${(covAll * 100).toFixed(0)} %.`);
  }
  if (excluded.length) reasons.push(`Rep ${excluded.map((i) => i + 1).join(', ')} excluded as an outlier.`);

  const span = sorted.length > 1 ? Math.min(sorted[sorted.length - 1][0], totalDuration(protocol)) - Math.max(sorted[0][0], 0) : 0;
  const inTest = sorted.filter(([t]) => t >= 0 && t <= totalDuration(protocol));
  const bw = opts.bodyweight > 0 ? opts.bodyweight : null;

  return {
    protocol,
    reps,
    repsCompleted,
    complete,
    ref,
    endReps: N,
    endIdx,
    included,
    excluded,
    metric,
    correction,
    endTestForce,
    cf,
    cfMin,
    cfReason,
    wPrime,
    peakForce: reps.length ? Math.max(...reps.map((r) => r.peak)) : null,
    cfPctBW: cf != null && bw ? (cf / bw) * 100 : null,
    cfPctRep1: cf != null && ref ? (cf / ref) * 100 : null,
    pacingDrop,
    warnings,
    quality: { rating, reasons, coverage: covAll, pairGap, typicalInterval: typical, rate: span > 0 ? inTest.length / span : 0, maxGap: reps.length ? Math.max(...reps.map((r) => r.maxGap)) : null },
    definition: cfDefinition({ endReps: N, correction, metric }),
  };
}

export function cfDefinition({ endReps, correction, metric }) {
  const corr = Math.abs(correction - 100) < 1e-9 ? '' : `${correction} % × `;
  return `CF = ${corr}the average of each contraction's ${metric === 'peak' ? 'peak' : 'mean'} force over the last ${endReps} reps (end-test force).`;
}

// ---------------------------------------------------------------------------------------------
// Finger pulley rehab (stage 4 "progressive rehab", The Rock Climber's Training Manual, Anderson)
// Page numbers are the book's. Values marked Inferred are judgement calls, editable in Settings.
// ---------------------------------------------------------------------------------------------
export const REHAB_DEFAULTS = Object.freeze({
  // Schedule
  sessions: 10, // 10 sessions over 28 days (day 1, 4 … 28)
  spacingDays: 3, // one session every 3rd day = 2 full rest days (user's choice; the book's A2 example adds a 3rd rest day, p. 182; normal hangboard rule is 2, p. 126)
  blockDays: 28, // 4 weeks of progressive hangboarding (p. 182)
  minRestWeeks: 1, // at least 1, generally no more than 4 weeks of rest first (p. 181)
  // Session structure
  protocol: Object.freeze({ reps: 6, work: 10, rest: 5 }), // 10 s on / 5 s off, 6 reps (p. 118–119)
  workSets: 3, // 3 × 6 = 18 reps, inside the 15–20 range (p. 111); rehab uses more reps (p. 182)
  setRest: 180, // 3 min between sets (s)
  warmupReps: 3, // first grip is a warm-up at similar loads (p. 118)
  countdown: 5, // s before each set
  // Loads
  baselinePct: 50, // half the normal starting load (p. 182)
  minTarget: 0.5, // kg: never prescribe less than this
  // Inferred (editable in Settings)
  warmupPct: 50, // warm-up set at 50 % of today's target
  warmupRest: 60, // s after the warm-up set
  bandPct: 10, // target band ± %
  overshootPct: 20, // warning above target + %
  hitPct: 60, // a rep hits the target when force is in the band for ≥ this % of the 10 s pull
  healthyMaxPct: 20, // starting target as % of the uninjured hand's max (book: "extremely low load", p. 182)
  step: 1, // kg per raise (book's training step is 2.5 kg, p. 115; rehab uses vastly reduced loads, p. 180)
  painRaiseMax: 2, // raise only if max pain ≤ this (mild discomfort is the aim, p. 182)
  painDropMin: 5, // drop if max pain ≥ this
  dropsToStop: 2, // drops in a row → stop message
});
export const REHAB_INFERRED = Object.freeze({
  step: { min: 0.5, max: 2.5, step: 0.5 },
  warmupPct: { min: 30, max: 70, step: 5 },
  warmupRest: { min: 30, max: 180, step: 15 },
  bandPct: { min: 5, max: 20, step: 1 },
  overshootPct: { min: 10, max: 40, step: 5 },
  hitPct: { min: 40, max: 90, step: 10 },
  healthyMaxPct: { min: 10, max: 30, step: 5 },
  painRaiseMax: { min: 0, max: 3, step: 1 },
  painDropMin: { min: 4, max: 8, step: 1 },
});

/** REHAB_DEFAULTS with the user's overrides for the Inferred values (clamped to their ranges). */
export function rehabOptions(over = {}) {
  const o = { ...REHAB_DEFAULTS };
  for (const [k, r] of Object.entries(REHAB_INFERRED)) {
    const v = Number(over?.[k]);
    if (over?.[k] != null && Number.isFinite(v)) o[k] = Math.min(r.max, Math.max(r.min, v));
  }
  if (o.painDropMin <= o.painRaiseMax) o.painDropMin = o.painRaiseMax + 1;
  return o;
}

const round1 = (x) => Math.round(x * 10) / 10;
const floorHalf = (x) => Math.floor(x * 2 + 1e-9) / 2;

// ---- dates (local calendar days as 'YYYY-MM-DD') ----
const dayMs = 86400000;
function isoToUTC(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
const utcToIso = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso, n) => utcToIso(isoToUTC(iso) + n * dayMs);
export const daysBetween = (a, b) => Math.round((isoToUTC(b) - isoToUTC(a)) / dayMs);
export function localISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The planned block: 10 sessions, one every 3rd day from the start date (day 1, 4, 7 … 28). */
export function rehabSchedule(startDate, opts = {}) {
  const o = rehabOptions(opts);
  return Array.from({ length: o.sessions }, (_, i) => ({ index: i, day: i * o.spacingDays + 1, date: addDays(startDate, i * o.spacingDays) }));
}

/**
 * Where the block stands today. `done` = dates of the sessions that count, in order.
 * Pending sessions are re-planned from the last one done (rehab "adjusts from there", p. 182).
 * A planned day that has passed is 'missed' and the next session moves to today.
 */
export function rehabPlan({ startDate, done = [], today }, opts = {}) {
  return planSessions({ startDate, done, today }, rehabOptions(opts));
}

/** The re-planning rule behind rehabPlan, for any session count and spacing (also used by the strength block). */
export function planSessions({ startDate, done = [], today }, o) {
  const sessions = [];
  const missed = [];
  const last = done.length ? done[done.length - 1] : null;
  // spacingDays is a number, or a repeating pattern of gaps after each session ([3, 4] = twice a week)
  const gap = (i) => (Array.isArray(o.spacingDays) ? o.spacingDays[i % o.spacingDays.length] : o.spacingDays);
  const earliest = last ? addDays(last, gap(done.length - 1)) : startDate;
  let anchor = earliest;
  if (done.length < o.sessions && anchor < today) {
    missed.push(anchor);
    anchor = today;
  }
  let date = anchor;
  for (let i = 0; i < o.sessions; i++) {
    if (i < done.length) sessions.push({ index: i, date: done[i], state: 'done' });
    else {
      if (i > done.length) date = addDays(date, gap(i - 1));
      sessions.push({ index: i, date, state: i === done.length ? 'next' : 'planned' });
    }
  }
  const complete = done.length >= o.sessions;
  const restDays = last ? Math.max(0, daysBetween(last, today) - 1) : null; // full rest days since the last session
  return {
    sessions,
    missed,
    complete,
    nextIndex: complete ? null : done.length,
    nextDate: complete ? null : sessions[done.length].date,
    earliest,
    restDays,
    tooSoon: !complete && today < earliest, // fewer full rest days than the plan (or before the start date)
  };
}

/** Day cells for the calendar strip: start date to the later of day 28 and the last planned session. */
export function rehabCalendar(plan, startDate, today, opts = {}) {
  return sessionCalendar(plan, startDate, today, rehabOptions(opts).blockDays);
}

/** Calendar cells for any plan from planSessions: start date to the later of `minDays` and the last planned session. */
export function sessionCalendar(plan, startDate, today, minDays = 0) {
  const lastPlanned = plan.sessions[plan.sessions.length - 1]?.date || startDate;
  const n = Math.max(minDays, daysBetween(startDate, lastPlanned) + 1);
  const byDate = new Map();
  for (const s of plan.sessions) if (!byDate.has(s.date) || s.state === 'done') byDate.set(s.date, s);
  return Array.from({ length: n }, (_, k) => {
    const date = addDays(startDate, k);
    const s = byDate.get(date);
    let state = s ? s.state : 'rest';
    if (!s && plan.missed.includes(date)) state = 'missed';
    return { date, day: k + 1, state, session: s ? s.index : null, today: date === today };
  });
}

/**
 * Starting target: 50 % of the pre-injury baseline for this grip and hand (p. 182), otherwise
 * 20 % (Inferred) of the uninjured hand's max. Rounded down to 0.5 kg. null when neither is known.
 */
export function startingTarget({ baseline, healthyMax } = {}, opts = {}) {
  const o = rehabOptions(opts);
  const pick = (from, pct, basis) => ({ target: Math.max(o.minTarget, floorHalf((from * pct) / 100)), basis, pct, from });
  if (baseline > 0) return pick(baseline, o.baselinePct, 'baseline');
  if (healthyMax > 0) return pick(healthyMax, o.healthyMaxPct, 'healthy');
  return { target: null, basis: null, pct: null, from: null };
}

/**
 * Progression after a session (Inferred, built on the book's rules).
 * result: { allHit, maxPain, sharp, prevDrops }
 *  - all reps in band (and, for older sessions with a pain rating, pain ≤ painRaiseMax) → raise by `step`
 *  - sharp pain (or a rated pain ≥ painDropMin) → drop one step; `dropsToStop` drops in a row → stop
 *  - otherwise (reps missed, or a rated pain in between) → repeat
 * Sessions no longer ask for a 0–10 pain rating (maxPain null); "Sharp pain: stop" is the pain signal.
 */
export function nextTarget(prev, result = {}, opts = {}) {
  const o = rehabOptions(opts);
  const pain = Number.isFinite(result.maxPain) ? result.maxPain : null;
  const prevDrops = result.prevDrops || 0;
  if (result.sharp || (pain != null && pain >= o.painDropMin)) {
    const drops = prevDrops + 1;
    const target = Math.max(o.minTarget, round1(prev - o.step));
    const why = result.sharp ? 'Sharp pain' : `Pain ${pain}/10`;
    if (drops >= o.dropsToStop) return { action: 'stop', target, drops, reason: `${why}, and the second drop in a row.` };
    return { action: 'drop', target, drops, reason: `${why}: dropping one step.` };
  }
  if (result.allHit && (pain == null || pain <= o.painRaiseMax)) return { action: 'raise', target: round1(prev + o.step), drops: 0, reason: pain == null ? 'All reps in the band.' : `All reps in the band with pain ${pain}/10.` };
  const reason = !result.allHit ? 'Some reps missed the target band: repeat the same target.' : `Pain ${pain}/10: repeat the same target.`;
  return { action: 'repeat', target: round1(prev), drops: 0, reason };
}

/**
 * Fraction of [lo, hi] for which F was inside [fLo, fHi], treating F as piecewise linear
 * between real timestamps (exact for each straight segment).
 */
export function timeInBand(samples, lo, hi, fLo, fHi) {
  if (hi <= lo) return 0;
  let inside = 0;
  for (let i = 0; i < samples.length - 1; i++) {
    const [ta, fa] = samples[i];
    const [tb, fb] = samples[i + 1];
    if (tb <= lo || ta >= hi || tb <= ta) continue;
    const t0 = Math.max(ta, lo);
    const t1 = Math.min(tb, hi);
    const f0 = fa + ((fb - fa) * (t0 - ta)) / (tb - ta);
    const f1 = fa + ((fb - fa) * (t1 - ta)) / (tb - ta);
    const dt = t1 - t0;
    if (Math.abs(f1 - f0) < 1e-12) {
      if (f0 >= fLo && f0 <= fHi) inside += dt;
      continue;
    }
    const a = Math.min(f0, f1);
    const b = Math.max(f0, f1);
    const overlap = Math.max(0, Math.min(b, fHi) - Math.max(a, fLo));
    inside += (dt * overlap) / (b - a);
  }
  return Math.max(0, Math.min(1, inside / (hi - lo)));
}

/** Band limits around a target. */
export function rehabBand(target, opts = {}) {
  const o = rehabOptions(opts);
  return { lo: target * (1 - o.bandPct / 100), hi: target * (1 + o.bandPct / 100), over: target * (1 + o.overshootPct / 100) };
}

/**
 * One rehab set through the CF rep analysis, with the rehab protocol.
 * A rep "hits" when force was inside the band for at least `hitPct` % of the pull window. (Time in band rather
 * than contraction mean, because the slow load-in the book asks for, p. 115, pulls the mean down.)
 */
export function analyzeRehabSet(samples, { target, protocol = REHAB_DEFAULTS.protocol, repsCompleted, ...opts } = {}) {
  const o = rehabOptions(opts);
  const sorted = [...samples].sort((a, b) => a[0] - b[0]);
  const total = totalDuration(protocol);
  const typical = typicalInterval(sorted.filter(([t]) => t >= 0 && t <= total));
  const pairGap = Math.max(QUALITY_RULES.pairGap, typical ? typical * QUALITY_RULES.slowFactor : 0);
  const band = rehabBand(target, o);
  const activeMin = Math.min(ACTIVE_MIN, Math.max(0.3, 0.4 * target));
  const restLimit = Math.max(1, 0.3 * target);
  const n = Math.max(0, Math.min(protocol.reps, repsCompleted ?? protocol.reps));
  const reps = [];
  for (let i = 0; i < n; i++) {
    const r = analyzeRep(sorted, i, { protocol, pairGap, activeMin, restLimit });
    const w = repWindow(i, protocol);
    r.timeInBand = timeInBand(sorted, w.start, w.end, band.lo, band.hi);
    // Same window as the live tone: the pull phase only, so a spike after the rest cue is not an overshoot.
    r.overshoot = samplesIn(sorted, w.start, w.end).some(([, f]) => f > band.over);
    if (r.overshoot) r.flags.push('overshoot');
    r.hit = !r.flags.includes('no-pull') && r.timeInBand >= o.hitPct / 100;
    if (!r.hit && !r.flags.includes('no-pull')) {
      const mid = median(samplesIn(sorted, w.start + 1, w.end).map((x) => x[1]));
      r.flags.push(mid < band.lo ? 'low' : mid > band.hi ? 'high' : 'unsteady');
    }
    reps.push(r);
  }
  const hits = reps.filter((r) => r.hit).length;
  return {
    target,
    protocol,
    band,
    reps,
    planned: protocol.reps,
    completed: n,
    hits,
    allHit: n === protocol.reps && hits === protocol.reps,
    overshoots: reps.filter((r) => r.overshoot).map((r) => r.index),
    meanForce: reps.length ? mean(reps.map((r) => r.mean)) : null,
    timeInBand: reps.length ? mean(reps.map((r) => r.timeInBand)) : null,
    patchy: reps.filter((r) => !r.valid).length,
    pairGap,
  };
}

/**
 * Session totals for the progression rule. sets: [{kind: 'warmup'|'work', repsCompleted, allHit, pain, sharp}]
 * `allHit` per set is the user's (auto-filled, editable) answer.
 * `workSetsDone` counts working sets with at least one rep done (a set aborted in its countdown is not done).
 */
export function summarizeRehabSession(sets, opts = {}) {
  const o = rehabOptions(opts);
  const work = sets.filter((s) => s.kind === 'work');
  const planned = o.workSets * o.protocol.reps;
  const completed = work.reduce((n, s) => n + (s.repsCompleted || 0), 0);
  const repsHit = work.reduce((n, s) => n + (Number.isFinite(s.repsHit) ? s.repsHit : s.allHit ? s.repsCompleted || 0 : 0), 0);
  const pains = sets.map((s) => s.pain).filter((p) => Number.isFinite(p));
  const allHit = work.length === o.workSets && work.every((s) => s.allHit === true && s.repsCompleted >= o.protocol.reps);
  return { planned, completed, repsHit, allHit, maxPain: pains.length ? Math.max(...pains) : null, sharp: sets.some((s) => s.sharp), workSetsDone: work.filter((s) => s.repsCompleted > 0).length };
}

// ---------------------------------------------------------------------------------------------
// Max strength: Steve Bechtel's 3-6-9 ladders, as described at strengthclimbing.com/steve-bechtels-3-6-9-ladders/.
// A ladder is a 3 s, 6 s and 9 s hang with a short rest between. Values marked Inferred are judgement calls,
// mostly where hangs on a hangboard had to be adapted to pulling on a scale.
// ---------------------------------------------------------------------------------------------
export const STRENGTH_HANDS = Object.freeze({ LR: 'Left then right', B: 'Both hands' });
export const STRENGTH_SOURCE = "Steve Bechtel's 3-6-9 ladders";

export const STRENGTH_DEFAULTS = Object.freeze({
  hangs: Object.freeze([3, 6, 9]), // one ladder: 3 s, 6 s, 9 s
  testHang: 12, // week 4: a 12 s hang after the 9 s
  laddersByWeek: Object.freeze([3, 4, 5, 3]), // ladders per grip in weeks 1 to 4
  sessionsPerWeek: 2, // twice a week
  spacingDays: Object.freeze([3, 4]), // twice a week: sessions alternate 3 and 4 days apart
  ladderRest: 180, // s between ladders (3–5 min)
  countdown: 5, // s before each ladder
  maxGrips: 4,
  minTarget: 1, // kg
  // Editable in Settings
  hangRest: 30, // s between hangs (the source allows 10–60 s; 30 s in its example)
  // Inferred (editable in Settings)
  switchRest: 45, // s: the shortest rest between the left and right ladders
  startPct: 75, // load as % of the latest Pull max for that hand (the source: a load you can hold for about 10–12 s)
  testPct: 100, // ladder load as % of the force held over the last 3 s of the 12 s load test
  tolPct: 5, // a hang is "at target" while force ≥ target − this %
  loadIn: 1, // s at the start of each hang to load up, not checked
  hitPct: 70, // a hang is done when force was at target for ≥ this % of the rest of it
});
export const STRENGTH_INFERRED = Object.freeze({
  hangRest: { min: 10, max: 60, step: 5 },
  switchRest: { min: 30, max: 120, step: 15 },
  startPct: { min: 50, max: 90, step: 5 },
  testPct: { min: 80, max: 100, step: 5 },
  tolPct: { min: 0, max: 10, step: 1 },
  hitPct: { min: 40, max: 90, step: 10 },
});

/** STRENGTH_DEFAULTS with the user's overrides for the editable values (clamped to their ranges). */
export function strengthOptions(over = {}) {
  const o = { ...STRENGTH_DEFAULTS };
  for (const [k, r] of Object.entries(STRENGTH_INFERRED)) {
    const v = Number(over?.[k]);
    if (over?.[k] != null && Number.isFinite(v)) o[k] = Math.min(r.max, Math.max(r.min, v));
  }
  return o;
}

/** Sessions in a block: twice a week for 4 weeks. */
export const strengthSessions = (opts = {}) => {
  const o = strengthOptions(opts);
  return o.sessionsPerWeek * o.laddersByWeek.length;
};

/** Week (0-based), ladders per grip and the hangs of one ladder, for session `index` (0-based). */
export function strengthWeek(index, opts = {}) {
  const o = strengthOptions(opts);
  const week = Math.min(o.laddersByWeek.length - 1, Math.floor(Math.max(0, index) / o.sessionsPerWeek));
  const last = week === o.laddersByWeek.length - 1;
  return { week, ladders: o.laddersByWeek[week], hangs: last ? [...o.hangs, o.testHang] : [...o.hangs], testWeek: last };
}

/** A ladder as a timed protocol: per-hang lengths in `works`, `work` is the longest. */
export function ladderProtocol(hangs, opts = {}) {
  const o = strengthOptions(opts);
  return { reps: hangs.length, works: [...hangs], work: Math.max(...hangs), rest: o.hangRest };
}

const ladderLength = (p) => totalDuration(p) - p.rest;
const roundHalf = (x) => Math.round(x * 2) / 2;

/**
 * The timed ladders of one session, in order. grips: [{ name, targets: { L, R } or { B } }] (load per hand).
 * For each grip, all its ladders before the next grip; with 'LR', left then right back to back.
 * restAfter: 3 min with both hands. With left then right, half of what is left of 3 min once the other hand's
 * ladder is taken off (at least switchRest), so each hand gets about 3 min between its own ladders.
 */
export function strengthPlan({ index = 0, hands = 'LR', grips = [] } = {}, opts = {}) {
  const o = strengthOptions(opts);
  const wk = strengthWeek(index, o);
  const protocol = ladderProtocol(wk.hangs, o);
  const handList = hands === 'B' ? ['B'] : ['L', 'R'];
  const items = [];
  grips.forEach((g, gi) => {
    for (let k = 0; k < wk.ladders; k++) {
      for (const hand of handList) {
        const target = Number(g.targets?.[hand]);
        if (!(target > 0)) continue;
        items.push({ grip: gi, gripName: g.name, set: k, sets: wk.ladders, hand, reps: protocol.reps, target: Math.max(o.minTarget, target), protocol: { ...protocol, works: [...protocol.works] } });
      }
    }
  });
  return withRests(items, hands, o);
}

/** Rest after each item: 3 min with both hands; with left then right, shared so each hand gets about 3 min between its own. */
function withRests(items, hands, o) {
  items.forEach((it, i) => {
    const next = items[i + 1];
    if (!next) return (it.restAfter = 0);
    // The same hand again (one hand alone, or the other hand has finished its ladders) needs the full rest.
    it.restAfter = hands === 'B' || next.hand === it.hand ? o.ladderRest : Math.max(o.switchRest, Math.round((o.ladderRest - ladderLength(next.protocol)) / 2 / 5) * 5);
  });
  return items;
}

// ---- Load test (Inferred): one all-out 12 s pull per grip and hand --------------------------------
// The method wants a load you can hold for about 10–12 s. A short max pull overstates that, so the test asks for
// 12 s all out and takes the force still being held over the last 3 s: roughly what you could hang for 12 s.
export const STRENGTH_TEST = Object.freeze({ work: 12, tail: 3 });

/** The load test as plan items (target null = all out), same order and rests as a session. */
export function strengthTestPlan({ hands = 'LR', grips = [] } = {}, opts = {}) {
  const o = strengthOptions(opts);
  const protocol = { reps: 1, work: STRENGTH_TEST.work, rest: 3 };
  const items = [];
  grips.forEach((g, gi) => {
    for (const hand of hands === 'B' ? ['B'] : ['L', 'R']) items.push({ test: true, grip: gi, gripName: g.name, set: 0, sets: 1, hand, reps: 1, target: null, protocol: { ...protocol } });
  });
  return withRests(items, hands, o);
}

/**
 * One load-test pull. hold = mean force over the last `tail` s of the pull window (trapezoid on real timestamps);
 * load = testPct % of it, rounded down to 0.5 kg. valid needs ≥ 60 % coverage of that window and a real pull.
 */
export function analyzeLoadTest(samples, { protocol = { reps: 1, work: STRENGTH_TEST.work, rest: 3 }, ...opts } = {}) {
  const o = strengthOptions(opts);
  const sorted = [...samples].sort((a, b) => a[0] - b[0]);
  const w = repWindow(0, protocol);
  const lo = Math.max(w.start, w.end - STRENGTH_TEST.tail);
  const inWin = samplesIn(sorted, w.start - 0.5, w.end + 0.5);
  const peak = inWin.length ? Math.max(...inWin.map((x) => x[1])) : 0;
  const cov = coverage(sorted, lo, w.end);
  const hold = cov > 0 ? trapz(sorted, lo, w.end) / (w.end - lo) : null;
  const valid = hold != null && cov >= QUALITY_RULES.minCoverage && hold >= o.minTarget;
  return { peak, hold, coverage: cov, valid, load: valid ? Math.max(o.minTarget, floorHalf((hold * o.testPct) / 100)) : null, fade: valid && peak > 0 ? 1 - hold / peak : null };
}

/** Rough length of a session in seconds (ladders, rests and countdowns). */
export function strengthSessionLength(plan, opts = {}) {
  const o = strengthOptions(opts);
  return plan.reduce((t, it) => t + o.countdown + ladderLength(it.protocol) + it.restAfter, 0);
}

/** Suggested load for a grip and hand: startPct (Inferred) of the latest Pull max, rounded down to 0.5 kg. */
export function strengthStart(max, opts = {}) {
  const o = strengthOptions(opts);
  if (!(max > 0)) return null;
  return Math.max(o.minTarget, floorHalf((max * o.startPct) / 100));
}

/** Band for the gauge: at target from target − tolPct; the upper edge is for display only (going over is fine). */
export function strengthBand(target, opts = {}) {
  const o = strengthOptions(opts);
  return { lo: target * (1 - o.tolPct / 100), hi: target * 1.1, over: Infinity };
}

/**
 * One ladder (or any timed set). A hang is done when force was at or above target − tolPct for at least hitPct % of it,
 * not counting the first loadIn seconds (time above, not the mean, so a smooth load-in is not punished). Pulling harder than the target is fine.
 * A patchy hang (signal gaps) is done if the median reading from 1 s in (or the second half, for short hangs) is at target.
 */
export function analyzeStrengthSet(samples, { target, protocol, repsCompleted, ...opts } = {}) {
  const o = strengthOptions(opts);
  const sorted = [...samples].sort((a, b) => a[0] - b[0]);
  const total = totalDuration(protocol);
  const typical = typicalInterval(sorted.filter(([t]) => t >= 0 && t <= total));
  const pairGap = Math.max(QUALITY_RULES.pairGap, typical ? typical * QUALITY_RULES.slowFactor : 0);
  const band = strengthBand(target, o);
  const restLimit = Math.max(1, 0.3 * target);
  const n = Math.max(0, Math.min(protocol.reps, repsCompleted ?? protocol.reps));
  const reps = [];
  for (let i = 0; i < n; i++) {
    const r = analyzeRep(sorted, i, { protocol, pairGap, restLimit });
    const w = repWindow(i, protocol);
    r.work = w.end - w.start;
    r.timeAtTarget = timeInBand(sorted, w.start + Math.min(o.loadIn, r.work / 3), w.end, band.lo, Infinity);
    r.hit = !r.flags.includes('no-pull') && r.timeAtTarget >= o.hitPct / 100;
    if (!r.hit && !r.valid && !r.flags.includes('no-pull')) r.hit = median(samplesIn(sorted, w.start + Math.min(1, r.work / 2), w.end).map((x) => x[1])) >= band.lo;
    if (!r.hit && !r.flags.includes('no-pull')) r.flags.push('low');
    reps.push(r);
  }
  const hits = reps.filter((r) => r.hit).length;
  return {
    target, protocol, band, reps, planned: protocol.reps, completed: n, hits,
    allHit: n === protocol.reps && hits === protocol.reps,
    meanForce: reps.length ? mean(reps.map((r) => r.mean)) : null,
    bestPeak: reps.length ? Math.max(...reps.map((r) => r.peak)) : null,
    patchy: reps.filter((r) => !r.valid).length,
    pairGap,
  };
}

// ---- Rehab: training the uninjured hand during the 3 min rests (Inferred) -------------------------
// One strength set on the other hand after each working set: 7 × 7 s on / 3 s off, the first set of the book's
// intermediate and advanced routines (p. 120–122), about 70 s, so it fits inside the 3 min rest. Alternating
// hands with the rest shared is the book's one-arm pattern (p. 148). Target, raise and drop rules are Max strength's.
// Rehab's optional uninjured-hand set (see METHODS.md → Rehab, 5a). Its own numbers, so changes to Max strength don't move it.
export const OTHER_HAND = Object.freeze({ protocol: Object.freeze({ reps: 7, work: 7, rest: 3 }), fallback: 10, startPct: 60, raise: 1, dropPct: 50 });

/**
 * Next other-hand target after a rehab session. sets: the session's sets; only kind 'other' with reps started count.
 *  - every rep at target → raise by OTHER_HAND.raise
 *  - fewer than OTHER_HAND.dropPct % of the planned reps → drop by OTHER_HAND.raise
 *  - otherwise repeat. No other-hand sets → action null, target unchanged.
 */
export function otherHandNext(target, sets = [], opts = {}) {
  const o = strengthOptions(opts);
  const done = sets.filter((s) => s.kind === 'other' && s.repsCompleted > 0);
  if (!done.length || !(target > 0)) return { action: null, target, hit: 0, planned: 0, sets: 0 };
  const planned = done.reduce((n, s) => n + (s.protocol?.reps || 0), 0);
  const hit = done.reduce((n, s) => n + (s.repsHit || 0), 0);
  const base = { hit, planned, sets: done.length };
  if (hit >= planned) return { action: 'raise', target: roundHalf(target + OTHER_HAND.raise), ...base };
  if (hit < (planned * OTHER_HAND.dropPct) / 100) return { action: 'drop', target: Math.max(o.minTarget, roundHalf(target - OTHER_HAND.raise)), ...base };
  return { action: 'repeat', target, ...base };
}

// ---- Train, hand by hand: each hand gets strength, rehab or rest, in one session (see METHODS.md → Hand by hand) ----
// Everything here is Inferred: it only combines the two protocols, it changes neither.
export const HAND_JOBS = Object.freeze({ strength: 'Strength', rehab: 'Rehab', rest: 'Rest' });
export const HAND_GRIPS = Object.freeze(['Half crimp', 'Open hand', 'Full crimp']);
export const HANDS_DEFAULTS = Object.freeze({
  minLadders: 3, // week 1 of the strength block, and one per rehab set
  maxLadders: 5, // week 3, the most in the strength block
  load: 10, // kg: first ladder load when there is no Pull max or load test to go by
  rehab: 2, // kg: first rehab target when the other hand has no recent max ("extremely low load", p. 182)
});
const HAND_NAME = { L: 'Left', R: 'Right' };


/** The saved choices per hand, made safe: { L, R } of { job, load, ladders, grip, rehab, plan }. load, rehab, plan: null = not set yet. */
export function handsSetup(raw) {
  const kg = (x, min) => (Number.isFinite(x) && x >= min ? Math.min(300, x) : null);
  const one = (h = {}) => ({
    job: HAND_JOBS[h?.job] ? h.job : 'rest',
    load: kg(h?.load, STRENGTH_DEFAULTS.minTarget),
    ladders: Math.min(HANDS_DEFAULTS.maxLadders, Math.max(HANDS_DEFAULTS.minLadders, Math.round(h?.ladders) || HANDS_DEFAULTS.minLadders)),
    grip: HAND_GRIPS.includes(h?.grip) ? h.grip : HAND_GRIPS[0],
    rehab: kg(h?.rehab, REHAB_DEFAULTS.minTarget),
    plan: typeof h?.plan === 'boolean' ? h.plan : null,
  });
  const out = { L: one(raw?.L), R: one(raw?.R) };
  if (out.L.job === 'rehab' && out.R.job === 'rehab') out.R.job = 'rest'; // rehab is one hand at a time
  return out;
}

/**
 * One session from what each hand does. setup: handsSetup() output with load / rehab filled in.
 * Returns { mode: 'rehab' | 'strength' | null, hand (injured), other (hand doing ladders beside it), items, seconds }.
 *  - rehab: the usual warm-up set and working sets. With strength on the other hand, one ladder follows each working set,
 *    inside that hand's 3 min rest; ladders left over come at the end. `ownRest` is the rest that hand needs after the item,
 *    so each hand keeps its own full rest whatever the other one does.
 *  - strength only: ladders, left then right, with `restAfter` as in strengthPlan.
 */
export function handsPlan(setup, { rehab: rOver = {}, strength: sOver = {} } = {}) {
  const ro = rehabOptions(rOver);
  const so = strengthOptions(sOver);
  const hand = ['L', 'R'].find((x) => setup[x].job === 'rehab') || null;
  const strong = ['L', 'R'].filter((x) => setup[x].job === 'strength');
  const ladder = (x, k, grip = 0) => {
    const s = setup[x];
    const protocol = ladderProtocol(so.hangs, so);
    return { grip, gripName: s.grip, set: k, sets: s.ladders, hand: x, reps: protocol.reps, target: Math.max(so.minTarget, s.load), protocol };
  };
  if (hand) {
    const other = strong[0] || null;
    const target = Math.max(ro.minTarget, setup[hand].rehab);
    const rehabItem = (kind, reps, kg, label, ownRest) => ({ kind, hand, reps, target: kg, protocol: { ...ro.protocol, reps }, label: `${HAND_NAME[hand]} · ${label}`, ownRest });
    const items = [rehabItem('warmup', ro.warmupReps, Math.max(ro.minTarget / 2, Math.round(target * ro.warmupPct * 10) / 1000), 'warm-up set', ro.warmupRest)];
    const ladders = other ? setup[other].ladders : 0;
    for (let k = 0; k < Math.max(ro.workSets, ladders); k++) {
      if (k < ro.workSets) items.push(rehabItem('work', ro.protocol.reps, target, `set ${k + 1} of ${ro.workSets}`, ro.setRest));
      if (k < ladders) items.push({ ...ladder(other, k), kind: 'other', label: `${HAND_NAME[other]} · ladder ${k + 1} of ${ladders}`, ownRest: so.ladderRest });
    }
    let t = 0;
    const ready = { L: 0, R: 0 };
    for (const it of items) {
      t = Math.max(t, ready[it.hand]) + ro.countdown + ladderLength(it.protocol);
      ready[it.hand] = t + it.ownRest;
    }
    return { mode: 'rehab', hand, other, items, seconds: t };
  }
  if (!strong.length) return { mode: null, hand: null, other: null, items: [], seconds: 0 };
  const names = [...new Set(strong.map((x) => setup[x].grip))];
  const items = [];
  for (let k = 0; k < Math.max(...strong.map((x) => setup[x].ladders)); k++) for (const x of strong) if (k < setup[x].ladders) items.push(ladder(x, k, names.indexOf(setup[x].grip)));
  withRests(items, strong.join(''), so);
  return { mode: 'strength', hand: null, other: null, items, seconds: strengthSessionLength(items, so) };
}

/** 'Left rehab + right strength', from the injured hand and the hand doing ladders (or null). */
export const handsTitle = (hand, other = null) => `${HAND_NAME[hand]} rehab${other ? ` + ${HAND_NAME[other].toLowerCase()} strength` : ''}`;


/**
 * Per grip and hand: hangs done out of hangs planned. The load stays the same through the block (add ladders before
 * adding weight); it is retested after week 4. Returns [{ grip, hand, target, repsHit, planned, started }].
 */
export function strengthSummary({ plan = [], sets = [] } = {}) {
  const keys = [];
  for (const it of plan) if (!keys.some((k) => k.grip === it.grip && k.hand === it.hand)) keys.push({ grip: it.grip, hand: it.hand, target: it.target });
  return keys.map(({ grip, hand, target }) => {
    const done = sets.filter((s) => s.grip === grip && s.hand === hand);
    return {
      grip, hand, target,
      planned: plan.filter((it) => it.grip === grip && it.hand === hand).reduce((n, it) => n + it.reps, 0),
      repsHit: done.reduce((n, s) => n + (s.repsHit || 0), 0),
      started: done.some((s) => s.repsCompleted > 0),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Finger warm-up (no known max needed; see METHODS.md → Warm-up). Every number here is Inferred.
// ---------------------------------------------------------------------------------------------
export const WARMUP_DEFAULTS = Object.freeze({
  countdown: 5,
  work: 5, // s per pull
  rest: 30, // s between pulls
  // Effort per pull as % of today's max (≈ effort out of 10). The last pull gives the rough max.
  efforts: Object.freeze([40, 50, 60, 70, 80, 85, 90]),
  guideFrom: 2, // a target is shown from the 3rd pull, once two pulls have been measured
  bandPct: 10, // ± band around the target on the gauge
  overPct: 15, // "ease off" above target + this
  activeMin: 1, // kg: a pull below this doesn't count (light first pulls on small hands)
  edge: 20, // mm
});
export const WARMUP_INFERRED = Object.freeze({
  work: { min: 3, max: 7, step: 1 },
  rest: { min: 15, max: 60, step: 5 },
});
export const WARMUP_GRIPS = Object.freeze({ half: 'Half crimp', drag: '3 finger drag' });

/** WARMUP_DEFAULTS with the user's overrides (clamped). */
export function warmupOptions(over = {}) {
  const o = { ...WARMUP_DEFAULTS };
  for (const [k, r] of Object.entries(WARMUP_INFERRED)) {
    const v = Number(over?.[k]);
    if (over?.[k] != null && Number.isFinite(v)) o[k] = Math.min(r.max, Math.max(r.min, v));
  }
  o.protocol = { reps: o.efforts.length, work: o.work, rest: o.rest };
  return o;
}

/** Plain-words effort for a % of today's max. */
export function effortWord(pct) {
  if (pct <= 45) return 'Easy';
  if (pct <= 65) return 'Moderate';
  if (pct <= 80) return 'Firm';
  return 'Strong, controlled';
}

/**
 * Today's max implied by each measured pull: peak ÷ effort. null where nobody pulled.
 * peaks: [kg | null] in pull order.
 */
export function warmupEstimates(peaks, opts = {}) {
  const o = warmupOptions(opts);
  return peaks.map((p, i) => (Number.isFinite(p) && p >= o.activeMin && o.efforts[i] ? p / (o.efforts[i] / 100) : null));
}

/**
 * Target for pull `j` from the pulls before it: effort_j × median of the earlier estimates.
 * null for the first `guideFrom` pulls (go by feel) or when nothing was measured yet.
 */
export function warmupTarget(j, peaks, opts = {}) {
  const o = warmupOptions(opts);
  if (j < o.guideFrom || j >= o.efforts.length) return null;
  const est = warmupEstimates(peaks.slice(0, j), o).filter((x) => x != null);
  if (!est.length) return null;
  return round1((o.efforts[j] / 100) * median(est));
}

/** Gauge band around a warm-up target. */
export function warmupBand(target, opts = {}) {
  const o = warmupOptions(opts);
  return { lo: target * (1 - o.bandPct / 100), hi: target * (1 + o.bandPct / 100), over: target * (1 + o.overPct / 100) };
}

/**
 * Analyse a warm-up from raw [t, kg] samples (t = 0 at the first pull cue).
 * Each pull goes through analyzeRep. `roughMax` = last pull's peak ÷ its effort (null if it wasn't pulled).
 */
export function analyzeWarmup(samples, { pullsDone, ...opts } = {}) {
  const o = warmupOptions(opts);
  const P = o.protocol;
  const n = Math.min(P.reps, pullsDone ?? P.reps);
  const pulls = [];
  const peaks = [];
  for (let i = 0; i < n; i++) {
    const r = analyzeRep(samples, i, { protocol: P, activeMin: o.activeMin });
    const pulled = r.peak >= o.activeMin;
    const target = warmupTarget(i, peaks, o);
    peaks.push(pulled ? r.peak : null);
    pulls.push({
      index: i,
      effort: o.efforts[i],
      word: effortWord(o.efforts[i]),
      target,
      peak: pulled ? r.peak : null,
      over: pulled && target != null && r.peak > warmupBand(target, o).over,
      valid: r.valid,
    });
  }
  const est = warmupEstimates(peaks, o);
  const last = P.reps - 1;
  const measured = peaks.filter((p) => p != null);
  return {
    pulls,
    best: measured.length ? Math.max(...measured) : null,
    roughMax: n > last && est[last] != null ? round1(est[last]) : null,
    complete: n >= P.reps,
  };
}

// ---------------------------------------------------------------------------------------------
// ARC: long, easy repeaters for local endurance (screens/arc.js). See METHODS.md → ARC.
// Every number is the user's choice or Inferred. Missing a pull is fine: a run of misses only pauses the session.
// ---------------------------------------------------------------------------------------------
export const ARC_HANDS = Object.freeze({ LR: 'Left, then right', ALT: 'Swap each pull', B: 'Both together' });
export const ARC_DEFAULTS = Object.freeze({
  target: 5, // kg
  minutes: 20, // per set, last rest included (per hand when hands = 'LR')
  work: 7, // s pull
  rest: 3, // s between pulls
  sets: 1, // per hand when hands = 'LR'
  setRest: 180, // s between sets, both hands together only: otherwise one hand rests while the other works
  hands: 'LR', // key of ARC_HANDS
  swapRest: 10, // s from one hand's last pull to the other's first, for 'LR' (Ross)
  countdown: 5,
  countPct: 60, // force counts from this % of the target (3 kg on a 5 kg target)
  holdPct: 50, // a pull counts when force was there for at least this % of it
  heavyPct: 130, // "ease off" above this % of the target
  missWarn: 3, // missed pulls in a row before the screen counts down to a pause (Ross)
  missLimit: 5, // missed pulls in a row that pause the session (Ross)
});
export const ARC_LIMITS = Object.freeze({
  target: { min: 0.5, max: 80, step: 0.1 },
  minutes: { min: 1, max: 60, step: 1 },
  work: { min: 3, max: 30, step: 1 },
  rest: { min: 2, max: 30, step: 1 },
  sets: { min: 1, max: 6, step: 1 },
  setRest: { min: 30, max: 600, step: 30 },
});

/** ARC_DEFAULTS with the user's choices (clamped, target to 0.1 kg). */
export function arcOptions(over = {}) {
  const o = { ...ARC_DEFAULTS };
  for (const [k, r] of Object.entries(ARC_LIMITS)) {
    const v = Number(over?.[k]);
    if (over?.[k] != null && Number.isFinite(v)) o[k] = Math.min(r.max, Math.max(r.min, k === 'target' ? round1(v) : Math.round(v)));
  }
  if (Object.hasOwn(ARC_HANDS, over?.hands ?? '')) o.hands = over.hands;
  if (over?.swapRest != null) o.swapRest = Number(over.swapRest);
  else if (over?.countPct != null) o.swapRest = 0; // a record from before 1.22.2 (it has every option but this one): straight over
  if (over?.switchRest > 0) o.switchRest = Number(over.switchRest); // a record from 1.21.0: arcPlan keeps its old timing
  return o;
}

/**
 * The whole session on one timeline (t = 0 at the first pull cue). A block is one set on one hand (or both), and lasts
 * exactly the chosen time: its last rest is stretched to fill it. For 'LR' the hands follow each other after `swapRest`,
 * counted from the last pull, so the last rest is part of it.
 * → { blocks: [{ index, set, hand ('B' | 'L' | 'R' | 'ALT'), start, end, flip }], protocol, pulls, total }
 */
export function arcPlan(opts = {}) {
  const o = arcOptions(opts);
  const old = o.switchRest != null; // 1.21.0: no last rest, and 30 s to change hands
  const reps = Math.max(1, Math[old ? 'round' : 'floor']((o.minutes * 60) / (o.work + o.rest)));
  const protocol = { reps, work: o.work, rest: o.rest };
  const length = old ? totalDuration(protocol) - o.rest : o.minutes * 60;
  const hands = o.hands === 'LR' ? ['L', 'R'] : [o.hands];
  const blocks = [];
  let t = 0;
  for (let set = 0; set < o.sets; set++) {
    hands.forEach((hand, k) => {
      if (blocks.length && old) t += k ? o.switchRest : o.setRest;
      else if (blocks.length && hand === 'B') t += o.setRest;
      else if (blocks.length && o.hands === 'LR') t += Math.max(0, o.swapRest - (length - reps * (o.work + o.rest) + o.rest));
      const index = blocks.length;
      blocks.push({ index, set, hand, start: t, end: t + length, flip: old ? 0 : (index * reps) % 2 }); // flip: keep swapping hands across sets
      t += length;
    });
  }
  return { blocks, protocol, pulls: reps * blocks.length, total: t };
}

// Training block: the same session, with the target going up a little each week.
export const ARC_BLOCK = Object.freeze({
  weeks: 4,
  weekChoices: Object.freeze([3, 4]),
  stepPct: 5, // suggested weekly step, % of the first week's target, rounded down to 0.1 kg
  weekDays: 7,
  donePct: 50, // a session moves the block on when at least this % of its planned pulls counted
});
export const ARC_STEP = Object.freeze({ min: 0.1, max: 5, step: 0.1 }); // kg a week

export const arcBlockStep = (target) => Math.min(ARC_STEP.max, Math.max(ARC_STEP.min, Math.floor((target * ARC_BLOCK.stepPct) / 10 + 1e-9) / 10));

/** Target of each week, kg. */
export const arcBlockTargets = ({ base, step, weeks }) => Array.from({ length: weeks }, (_, i) => Math.min(ARC_LIMITS.target.max, round1(base + i * step)));

/**
 * Where a training block is today. block: { startDate, weeks, base, step, done: [ISO dates of sessions that count] }.
 * A week lasts 7 days from its first day, and only ends once it has a session: after a missed week the target waits, and
 * the 7 days start again from the next session.
 * → { week (0-based), targets, target, done (sessions this week), next (date the target goes up, null until this week has a session), complete }
 */
export function arcBlockAt(block, today) {
  const targets = arcBlockTargets(block);
  const days = [...(block.done || [])].sort();
  let from = block.startDate;
  let week = 0;
  let next = null;
  while (week < block.weeks) {
    const first = days.find((d) => d >= from);
    if (!first) { next = null; break; }
    if (daysBetween(from, first) >= ARC_BLOCK.weekDays) from = first;
    next = addDays(from, ARC_BLOCK.weekDays);
    if (today < next) break;
    from = next;
    week++;
  }
  const complete = week >= block.weeks;
  const w = Math.min(week, block.weeks - 1);
  return { week: w, targets, target: targets[w], done: complete ? 0 : days.filter((d) => d >= from).length, next: complete ? null : next, complete };
}

/** Did this session do enough to move its block on? */
export const arcBlockCounts = (analysis) => analysis.counted >= (analysis.planned * ARC_BLOCK.donePct) / 100;

/** Hand for pull `rep` of a block. */
export const arcHand = (block, rep) => (block.hand === 'ALT' ? ((rep + block.flip) % 2 ? 'R' : 'L') : block.hand);

/** Phase at `el`: countdown | pull | rest | break | done. `swap`: the hand changes after this rest. `pull` counts pulls over the whole session; `hand` is the current or next one. */
export function arcPhaseAt(el, plan) {
  const { blocks, protocol } = plan;
  if (el < 0) return { phase: 'countdown', block: 0, rep: 0, pull: 0, hand: arcHand(blocks[0], 0), remaining: -el, progress: 0 };
  if (el >= plan.total) return { phase: 'done', block: blocks.length - 1, rep: protocol.reps - 1, pull: plan.pulls - 1, hand: null, remaining: 0, progress: 1 };
  const { reps, work, rest } = protocol;
  const lastPull = (x) => x.start + reps * (work + rest) - rest; // when the block's last pull ends
  const waiting = blocks.find((x, i) => i && el < x.start && el >= lastPull(blocks[i - 1]));
  if (waiting && waiting.start > blocks[waiting.index - 1].end) {
    // A long rest starts as soon as the last pull ends.
    const from = lastPull(blocks[waiting.index - 1]);
    return { phase: 'break', block: waiting.index, rep: 0, pull: waiting.index * reps, hand: arcHand(waiting, 0), swap: waiting.hand !== blocks[waiting.index - 1].hand, remaining: waiting.start - el, progress: (el - from) / (waiting.start - from) };
  }
  const b = blocks.find((x) => el < x.end);
  if (el >= lastPull(b)) {
    // The block's last rest, stretched to fill the chosen time. The next hand is up after it.
    const from = lastPull(b);
    const next = blocks[b.index + 1];
    const hand = next ? arcHand(next, 0) : arcHand(b, reps - 1);
    return { phase: 'rest', block: b.index, rep: reps - 1, pull: b.index * reps + reps - 1, hand, swap: !!next && next.hand !== b.hand, last: !next, remaining: b.end - el, progress: (el - from) / (b.end - from) };
  }
  const p = phaseAt(el - b.start, protocol);
  return { phase: p.phase, block: b.index, rep: p.rep, pull: b.index * protocol.reps + p.rep, hand: arcHand(b, p.rep + (p.phase === 'rest' ? 1 : 0)), remaining: p.remaining, progress: p.progress };
}

/** Sound cues in time order: [{ t, kind }]. Only a rise and a fall per pull, so 20 minutes stays calm. */
export function arcCues(plan) {
  const out = [];
  for (const b of plan.blocks) {
    const free = b.index && b.start === plan.blocks[b.index - 1].end ? b.start - out.at(-1).t : Infinity; // rest before this set
    for (let s = 3; s >= 1; s--) if (s < free) out.push({ t: b.start - s, kind: 'pip' });
    for (let i = 0; i < plan.protocol.reps; i++) {
      const w = repWindow(i, plan.protocol);
      out.push({ t: b.start + w.start, kind: 'rise' }, { t: b.start + w.end, kind: 'fall' });
    }
  }
  out.push({ t: plan.total + 0.6, kind: 'done' });
  return out;
}

// ---- the flight (flight/): the bird's height follows the live force --------------------------------
const SETTLE = 4.74; // ωt at which a critically damped step is 95 % settled
/** Speeds (ω) for the flight: a pull's length to climb, a rest's length to come down. */
export const arcSpeeds = (p) => ({ up: SETTLE / Math.max(4, p.work), down: SETTLE / Math.max(2.5, p.rest) });
/** One exact step of a critically damped glide toward `goal`, so the path is smooth at any frame rate. */
export function glideStep({ h, v }, goal, w, dt) {
  const a = h - goal;
  const b = v + w * a;
  const e = Math.exp(-w * dt);
  return { h: goal + (a + b * dt) * e, v: (b - w * (a + b * dt)) * e };
}
/**
 * Live force for moving things on screen: readings come about 6 times a second, so follow them as a soft spring instead of
 * stepping. About 0.2 s behind, and never jumps in speed. Only for show: counting uses the raw readings.
 */
export function followForce({ h, v }, force, dt) {
  const s = glideStep({ h, v }, Math.max(0, force || 0), 10, dt);
  return s.h < 0 ? { h: 0, v: 0 } : s;
}
/** Height the flight heads for at `force`: in proportion up to 1 at the target, then flattening off (never past 1.6), so pulling too hard shows without leaving the screen. */
export const arcLift = (force, target) => {
  const r = Math.max(0, (force || 0) / target);
  return r <= 1 ? r : 1 + 0.6 * (1 - Math.exp(-(r - 1) / 0.6));
};
/** Advance the flight: slow up while pulling, quicker down once released. */
export function arcFlight(state, force, target, protocol, dt) {
  const goal = arcLift(force, target);
  const w = arcSpeeds(protocol);
  return glideStep(state, goal, goal > 0.3 ? w.up : w.down, dt);
}

/**
 * The wave to ride: the flight of someone on target every pull, reacting `lag` s after each cue.
 * Returns height(el), 0–1, interpolated from a 0.1 s table.
 */
export function arcWave(plan, lag = 0.4) {
  const dt = 0.1;
  const n = Math.ceil(plan.total / dt) + 100;
  const table = new Float32Array(n);
  let s = { h: 0, v: 0 };
  let b = 0;
  for (let i = 1; i < n; i++) {
    const t = i * dt - lag;
    while (b < plan.blocks.length - 1 && t >= plan.blocks[b].end) b++;
    const x = t - plan.blocks[b].start;
    const on = t < plan.blocks[b].end && x >= 0 && phaseAt(x, plan.protocol).phase === 'pull';
    s = arcFlight(s, on ? 1 : 0, 1, plan.protocol, dt);
    table[i] = s.h;
  }
  return (el) => {
    const x = Math.max(0, Math.min(n - 1.001, el / dt));
    const i = Math.floor(x);
    return table[i] + (table[i + 1] - table[i]) * (x - i);
  };
}

/** Does this pull count? samples: [t, kg]; the pull window is [start, end]. Pulling harder than the target is fine. */
export function arcCounts(samples, start, end, opts) {
  return timeInBand(samples, start, end, (opts.target * opts.countPct) / 100, Infinity) >= opts.holdPct / 100;
}

/**
 * Missed pulls in a row up to now. marks: per pull, true (counted), false (missed) or null (lost to the signal: skipped over).
 * `from`: pulls before this one are forgiven, because the session was paused and resumed since.
 */
export function arcMisses(marks, from = 0) {
  let n = 0;
  for (let i = marks.length - 1; i >= from && marks[i] !== true; i--) if (marks[i] === false) n++;
  return n;
}

/** Was most of this pull lost to a gap in the signal? Then it says nothing about the pull, so it is not a miss. */
export function arcSilent(samples, start, end) {
  let lost = 0;
  let last = start - 1;
  for (const [t] of [...samples.filter(([t]) => t > start - 1 && t < end), [end]]) {
    if (t - last > 1) lost += Math.max(0, t - Math.max(start, last));
    last = t;
  }
  return lost > (end - start) / 2;
}

/**
 * Analyse a session from raw samples, up to `el` seconds in (default: all of it). A pull counts as offered once its window has ended.
 * Each pull goes through analyzeRep on its own slice, so an hour of samples stays quick.
 */
export function analyzeArc(samples, opts = {}, el = Infinity) {
  const o = arcOptions(opts);
  const plan = arcPlan(o);
  const { work, rest, reps } = plan.protocol;
  const one = { reps: 1, work, rest };
  const sorted = [...samples].sort((a, b) => a[0] - b[0]);
  const typical = typicalInterval(sorted);
  const pairGap = Math.max(QUALITY_RULES.pairGap, typical ? typical * QUALITY_RULES.slowFactor : 0);
  const activeMin = Math.min(ACTIVE_MIN, Math.max(0.3, 0.4 * o.target));
  const pulls = [];
  let from = 0;
  for (const b of plan.blocks) {
    for (let i = 0; i < reps; i++) {
      const start = b.start + i * (work + rest);
      if (start + work > el + 1e-6) break;
      while (from < sorted.length && sorted[from][0] < start - 2) from++;
      const slice = [];
      for (let k = from; k < sorted.length && sorted[k][0] <= start + work + 2; k++) slice.push([sorted[k][0] - start, sorted[k][1]]);
      const r = analyzeRep(slice, 0, { protocol: one, pairGap, activeMin, restLimit: Math.max(1, 0.3 * o.target) });
      const pulled = !r.flags.includes('no-pull');
      pulls.push({ ...r, index: b.index * reps + i, set: b.set, hand: arcHand(b, i), start, end: start + work, pulled, counted: pulled && arcCounts(slice, 0, work, o) });
    }
  }
  const done = pulls.filter((p) => p.pulled);
  const time = done.reduce((s, p) => s + p.duration, 0);
  return {
    plan, pulls, target: o.target, planned: plan.pulls, offered: pulls.length,
    pulled: done.length,
    counted: pulls.filter((p) => p.counted).length,
    time, // s under tension
    meanForce: time > 0 ? done.reduce((s, p) => s + p.mean * p.duration, 0) / time : null,
    complete: pulls.length >= plan.pulls,
  };
}

// ---- the full recording: every reading on real time, pauses and lost signal included ---------------
export const ARC_ANALYSIS = Object.freeze({
  gap: 1, // s without a reading that counts as lost signal (the same second the app calls "stale")
  onPct: 20, // you are pulling from this % of the target…
  onMin: 0.5, // …but at least this many kg (or half of a very light target)
  minPull: 0.5, // s: shorter than this is a knock, not a pull
  bridge: 3, // s: a dropout shorter than this (and than the rest) with a loaded reading either side is one pull
  zones: Object.freeze([60, 90, 110, 130]), // % of the target
});

// Time a straight segment from g0 to g1 lasting dt spends above zero.
const positiveTime = (g0, g1, dt) => (g0 >= 0 && g1 >= 0 ? dt : g0 < 0 && g1 < 0 ? 0 : (Math.max(g0, g1) / Math.abs(g1 - g0)) * dt);
const firstAfter = (readings, t) => {
  let lo = 0;
  let hi = readings.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (readings[mid][0] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

/** Session time at real time `t`, from the recorded pauses, or null while paused. Both start at the first pull cue. */
export function arcSessionTime(t, events = []) {
  let el = t;
  for (const e of events) {
    if (e.t > t) break;
    if (e.kind === 'pause') el = null;
    else if (e.kind === 'resume' || e.kind === 'skip') el = e.el + t - e.t;
  }
  return el;
}

/** Stretches of [start, end] with no reading for more than `gap` seconds. */
export function signalGaps(readings, start, end, gap = ARC_ANALYSIS.gap) {
  const out = [];
  let prev = start;
  for (const t of [...readings.map((r) => r[0]), end]) {
    if (t - prev > gap) out.push({ start: prev, end: t, seconds: t - prev });
    prev = Math.max(prev, t);
  }
  return out;
}

/**
 * What was pulled between two moments, from every reading in between: `load` (∫F dt, kg·s), `time` spent pulling (above `on` kg),
 * `mean` force while pulling, `peak`, `lost` seconds and the number of `readings`. Nothing is made up for lost signal: it adds no load and no time.
 */
export function forceBetween(readings, lo, hi, { on = 0, gap = ARC_ANALYSIS.gap } = {}) {
  let load = 0;
  let time = 0;
  let onLoad = 0;
  let lost = 0;
  let peak = null;
  let peakAt = null;
  let n = 0;
  for (let i = Math.max(0, firstAfter(readings, lo) - 1); i < readings.length; i++) {
    const [ta, fa] = readings[i];
    if (ta > hi) break;
    if (ta >= lo) {
      n++;
      if (peak == null || fa > peak) [peak, peakAt] = [fa, ta];
    }
    const next = readings[i + 1];
    if (!next || next[0] <= lo || next[0] <= ta) continue;
    const [tb, fb] = next;
    const t0 = Math.max(ta, lo);
    const t1 = Math.min(tb, hi);
    if (tb - ta > gap) {
      lost += t1 - t0;
      continue;
    }
    const f0 = fa + ((fb - fa) * (t0 - ta)) / (tb - ta);
    const f1 = fa + ((fb - fa) * (t1 - ta)) / (tb - ta);
    const above = positiveTime(f0 - on, f1 - on, t1 - t0);
    load += positiveArea(f0, f1, t1 - t0);
    time += above;
    onLoad += positiveArea(f0 - on, f1 - on, t1 - t0) + on * above;
  }
  const first = readings[0]?.[0] ?? hi;
  const last = readings.at(-1)?.[0] ?? hi;
  if (Math.min(first, hi) - lo > gap) lost += Math.min(first, hi) - lo;
  if (readings.length && hi - Math.max(last, lo) > gap) lost += hi - Math.max(last, lo);
  return { seconds: hi - lo, load, time, mean: time > 0 ? onLoad / time : null, peak, peakAt, lost, readings: n };
}

/** Every actual pull in the readings, whenever it happened: from the force rising through `on` kg to it falling back. */
export function findPulls(readings, { on, gap = ARC_ANALYSIS.gap, bridge = ARC_ANALYSIS.bridge, minPull = ARC_ANALYSIS.minPull }) {
  const out = [];
  let p = null;
  const close = (end, cut) => {
    if (cut) p.cut = true;
    p.end = end;
    out.push(p);
    p = null;
  };
  readings.forEach(([t, f], i) => {
    const [t0, f0] = readings[i - 1] ?? [t, 0];
    const quiet = t - t0 > gap;
    if (p && quiet && !(f >= on && t - t0 < bridge)) close(t0, true); // we can't know when it ended
    const cross = f === f0 ? t : t0 + ((t - t0) * (on - f0)) / (f - f0);
    if (!p && f >= on) p = { start: quiet || i === 0 ? t : cross, cut: quiet };
    else if (p && f < on) close(cross, false);
  });
  if (p) close(readings.at(-1)[0], true);
  return out.filter((x) => x.end - x.start >= minPull).map((x) => {
    const s = forceBetween(readings, x.start, x.end, { gap });
    const seen = x.end - x.start - s.lost;
    const mid = readings.slice(firstAfter(readings, x.start + 1), firstAfter(readings, x.end - 0.5)).map((r) => r[1]); // without the load-in and the letting go
    return { ...x, seconds: x.end - x.start, load: s.load, mean: seen > 0 ? s.load / seen : null, peak: s.peak, peakAt: s.peakAt, lost: s.lost, readings: s.readings, wobble: mid.length >= 5 && mean(mid) > 0 ? (sd(mid) / mean(mid)) * 100 : null };
  });
}

/**
 * The detailed analysis of an ARC record. It works on real time from every reading, not on the planned 7 s windows.
 * Records from before 1.24.0 have no `readings`: they fall back to `samples` (session time, pauses cut out) with `full: false`.
 */
export function analyzeArcRecording(rec) {
  const o = arcOptions(rec.options);
  const plan = arcPlan(o);
  const { reps, work, rest } = plan.protocol;
  const full = Array.isArray(rec.readings);
  const readings = [...(full ? rec.readings : rec.samples || [])].sort((a, b) => a[0] - b[0]);
  const events = full ? rec.events || [] : [];
  const start = Math.min(full ? -o.countdown : 0, readings[0]?.[0] ?? 0);
  const end = Math.max((full ? rec.recorded : rec.elapsed) ?? 0, readings.at(-1)?.[0] ?? 0);
  const on = Math.max(Math.min(ARC_ANALYSIS.onMin, o.target / 2), (o.target * ARC_ANALYSIS.onPct) / 100);
  const gaps = signalGaps(readings, start, end);

  // Stretches where the session clock ran, and the pull cues that fell in them, on real time.
  const runs = [];
  let open = { start, shift: 0 };
  for (const e of events) {
    if (open && ['pause', 'skip'].includes(e.kind)) {
      runs.push({ ...open, end: e.t });
      open = null;
    }
    if (['resume', 'skip'].includes(e.kind)) open = { start: e.t, shift: e.t - e.el };
  }
  if (open) runs.push({ ...open, end });
  const cueStart = (i) => plan.blocks[Math.floor(i / reps)].start + (i % reps) * (work + rest);
  const cueHand = (i) => arcHand(plan.blocks[Math.floor(i / reps)], i % reps);
  const cues = [];
  for (const r of runs) {
    for (let i = 0; i < plan.pulls; i++) {
      const a = Math.max(r.start, cueStart(i) + r.shift);
      const b = Math.min(r.end, cueStart(i) + work + r.shift);
      if (b > a) cues.push({ start: a, end: b, pull: i, hand: cueHand(i) });
    }
  }

  let prev = null;
  const pulls = findPulls(readings, { on, bridge: Math.min(ARC_ANALYSIS.bridge, rest) }).map((p, index) => {
    const el = arcSessionTime((p.start + p.end) / 2, events);
    let cue = null; // the planned pull it belongs to: the one whose middle is nearest, if it is near enough
    if (el != null) {
      const near = arcPhaseAt(el, plan).pull;
      for (const i of [near - 1, near, near + 1]) {
        const off = i >= 0 && i < plan.pulls ? Math.abs(cueStart(i) + work / 2 - el) : Infinity;
        if (off <= (work + rest) / 2 && (cue == null || off < cue.off)) cue = { i, off };
      }
    }
    const out = { ...p, index, cue: cue?.i ?? null, hand: cue ? cueHand(cue.i) : o.hands === 'B' ? 'B' : null, paused: el == null, restBefore: prev ? p.start - prev.end : null };
    prev = p;
    return out;
  });

  const total = forceBetween(readings, start, end, { on });
  const pauses = [];
  for (const e of events) {
    if (e.kind === 'pause') pauses.push({ kind: 'pause', start: e.t, end, why: e.why });
    else if (e.kind === 'resume' && pauses.length) pauses.at(-1).end = e.t;
  }
  // One line for a dropout and the pause it caused; anything else keeps its own.
  const during = (g) => pauses.find((p) => p.why !== 'user' && p.why !== 'missed' && g.start < p.end && g.end > p.start);
  const moments = [
    ...pauses.map((p) => {
      const g = gaps.filter((x) => during(x) === p);
      return { ...p, start: Math.min(p.start, ...g.map((x) => x.start)), lost: g.reduce((s, x) => s + x.seconds, 0) };
    }),
    ...gaps.filter((g) => !during(g)).map((g) => ({ kind: 'lost', start: g.start, end: g.end, lost: g.seconds })),
    ...events.filter((e) => e.kind === 'tare' || e.kind === 'skip').map((e) => ({ kind: e.kind, start: e.t, end: e.t, lost: 0 })),
  ].map((m) => ({ ...m, seconds: m.end - m.start })).sort((a, b) => a.start - b.start);

  const above = (kg) => forceBetween(readings, start, end, { on: kg }).time;
  const levels = [on, ...ARC_ANALYSIS.zones.map((z) => (o.target * z) / 100)];
  const times = levels.map(above);
  const zones = levels.map((from, i) => ({ from, to: levels[i + 1] ?? null, seconds: times[i] - (times[i + 1] ?? 0) }));

  const sum = (list, k) => list.reduce((s, p) => s + p[k], 0);
  const avg = (list) => { const s = sum(list, 'seconds') - sum(list, 'lost'); return s > 0 ? sum(list, 'load') / s : null; };
  const hands = ['L', 'R', 'B'].map((hand) => {
    const list = pulls.filter((p) => p.hand === hand);
    const third = Math.floor(list.length / 3);
    const wobbles = list.map((p) => p.wobble).filter((x) => x != null);
    return {
      hand, pulls: list.length, time: sum(list, 'seconds') - sum(list, 'lost'), load: sum(list, 'load'), mean: avg(list),
      peak: list.length ? Math.max(...list.map((p) => p.peak)) : null,
      length: list.length ? median(list.map((p) => p.seconds)) : null,
      wobble: wobbles.length ? median(wobbles) : null,
      first: third >= 2 ? avg(list.slice(0, third)) : null, // average force in the first and last third of the pulls
      last: third >= 2 ? avg(list.slice(-third)) : null,
    };
  }).filter((x) => x.pulls);

  const minutes = [];
  for (let m = 0; m * 60 < end; m++) {
    const [a, b] = [m ? m * 60 : start, Math.min(end, m * 60 + 60)]; // the countdown goes with the first minute, so the rows add up
    minutes.push({ start: m * 60, ...forceBetween(readings, a, b, { on }), pulls: pulls.filter((p) => p.start >= a && p.start < b).length });
  }
  const seen = end - start - gaps.reduce((s, g) => s + g.seconds, 0);
  return {
    full, readings, events, start, end, on, target: o.target, plan, cues, pulls, gaps, pauses, moments, zones, hands, minutes, total,
    signal: { readings: readings.length, rate: seen > 0 ? readings.length / seen : null, lost: end - start - seen, gaps: gaps.length, longest: Math.max(0, ...gaps.map((g) => g.seconds)) },
  };
}

/** Every reading of a session as CSV, one row each, with pauses, tares and lost signal as rows of their own. */
export function arcReadingsCSV(rec) {
  const a = analyzeArcRecording(rec);
  const rows = a.readings.map(([t, kg]) => {
    const el = arcSessionTime(t, a.events);
    const ph = el == null ? null : arcPhaseAt(el, a.plan);
    const pull = a.pulls.find((p) => t >= p.start && t <= p.end);
    return [t, el, kg, ph ? ph.phase : 'paused', pull ? pull.hand : null, pull ? pull.index + 1 : null, null, null];
  });
  for (const e of a.events) rows.push([e.t, e.el ?? null, null, null, null, null, e.kind === 'pause' ? `pause (${e.why})` : e.kind, null]);
  for (const g of a.gaps) rows.push([g.start, null, null, null, null, null, 'signal lost', g.seconds]);
  rows.sort((x, y) => x[0] - y[0]);
  return ['time_s,session_time_s,force_kg,phase,hand,pull,event,event_seconds', ...rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------
// Export helpers
// ---------------------------------------------------------------------------------------------
const csvCell = (v) => {
  if (v == null) return '';
  const s = typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : '') : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const CSV_HEADER = [
  'record_id', 'type', 'date', 'name', 'hand', 'index', 'start_s', 'peak_kg', 'mean_kg', 'impulse_kgs', 'wprime_kgs', 'coverage_pct', 'max_gap_s', 'samples', 'valid', 'in_cf', 'flags', 'cf_kg', 'end_test_force_kg',
  'block_id', 'session', 'set', 'target_kg', 'time_in_band_pct', 'hit', 'pain', 'sharp_pain',
];

/**
 * One row per pull, per CF rep, per rehab rep, per ARC pull and per strength rep (name = grip, set = grip.set, time_in_band = time at target). `analyze(record)` must return analyzeCF output for CF records.
 * Rehab rows use the protocol and band stored with each session.
 */
export function recordsToCSV(records, analyze) {
  const rows = [CSV_HEADER.join(',')];
  const push = (o) => rows.push(CSV_HEADER.map((k) => csvCell(o[k])).join(','));
  for (const rec of records) {
    const date = new Date(rec.createdAt).toISOString();
    if (rec.type === 'pulls') {
      rec.pulls.forEach((p, k) => push({ record_id: rec.id, type: 'pull', date, name: p.name || '', hand: p.hand, index: k + 1, start_s: p.start, peak_kg: p.peak }));
    } else if (rec.type === 'cf') {
      const a = analyze(rec);
      for (const r of a.reps) {
        push({
          record_id: rec.id, type: 'cf-rep', date, name: rec.meta?.name || '', hand: rec.meta?.hand || '', index: r.index + 1, start_s: r.start, peak_kg: r.peak, mean_kg: r.mean,
          impulse_kgs: r.impulse, wprime_kgs: r.wPrime, coverage_pct: r.coverage * 100, max_gap_s: r.maxGap, samples: r.samples, valid: r.valid ? 1 : 0,
          in_cf: a.included.includes(r.index) ? 1 : 0, flags: r.flags.join(' '), cf_kg: a.cf, end_test_force_kg: a.endTestForce,
        });
      }
    } else if (rec.type === 'rehab-session') {
      let w = 0;
      for (const set of rec.sets || []) {
        const other = set.kind === 'other'; // uninjured hand, analysed as a strength set
        const label = set.kind === 'warmup' ? 'W' : other ? `O${set.hand || ''}` : String(++w);
        const a = other
          ? analyzeStrengthSet(set.samples || [], { ...(rec.strengthOptions || {}), target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted })
          : analyzeRehabSet(set.samples || [], { ...(rec.options || {}), target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
        for (const r of a.reps) {
          push({
            record_id: rec.id, type: 'rehab-rep', date, name: rec.meta?.name || '', hand: (other ? set.hand : rec.meta?.hand) || '', index: r.index + 1, start_s: r.start, peak_kg: r.peak, mean_kg: r.mean,
            impulse_kgs: r.impulse, coverage_pct: r.coverage * 100, max_gap_s: r.maxGap, samples: r.samples, valid: r.valid ? 1 : 0, flags: r.flags.join(' '),
            block_id: rec.blockId, session: (rec.sessionIndex ?? 0) + 1, set: label, target_kg: set.target, time_in_band_pct: (r.timeInBand ?? r.timeAtTarget) * 100, hit: r.hit ? 1 : 0,
            pain: set.pain, sharp_pain: set.sharp ? 1 : 0,
          });
        }
      }
    } else if (rec.type === 'arc') {
      const a = analyzeArc(rec.samples || [], rec.options, rec.elapsed);
      for (const r of a.pulls) {
        push({
          record_id: rec.id, type: 'arc-pull', date, hand: r.hand, index: r.index + 1, start_s: r.start, peak_kg: r.peak, mean_kg: r.mean, impulse_kgs: r.impulse, coverage_pct: r.coverage * 100, max_gap_s: r.maxGap,
          samples: r.samples, valid: r.valid ? 1 : 0, flags: r.flags.join(' '), set: r.set + 1, target_kg: a.target, hit: r.counted ? 1 : 0,
        });
      }
    } else if (rec.type === 'strength-test') {
      for (const set of rec.sets || []) {
        const a = analyzeLoadTest(set.samples || [], { ...(rec.options || {}), protocol: set.protocol });
        push({ record_id: rec.id, type: 'strength-test', date, name: set.gripName || '', hand: set.hand, index: (set.grip ?? 0) + 1, peak_kg: a.peak, mean_kg: a.hold, coverage_pct: a.coverage * 100, valid: a.valid ? 1 : 0, target_kg: a.load });
      }
    } else if (rec.type === 'strength-session') {
      for (const set of rec.sets || []) {
        const a = analyzeStrengthSet(set.samples || [], { ...(rec.options || {}), target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
        for (const r of a.reps) {
          push({
            record_id: rec.id, type: 'strength-rep', date, name: set.gripName || '', hand: set.hand, index: r.index + 1, start_s: r.start, peak_kg: r.peak, mean_kg: r.mean,
            impulse_kgs: r.impulse, coverage_pct: r.coverage * 100, max_gap_s: r.maxGap, samples: r.samples, valid: r.valid ? 1 : 0, flags: r.flags.join(' '),
            block_id: rec.blockId, session: (rec.sessionIndex ?? 0) + 1, set: `${(set.grip ?? 0) + 1}.${(set.set ?? 0) + 1}`, target_kg: set.target, time_in_band_pct: r.timeAtTarget * 100, hit: r.hit ? 1 : 0,
          });
        }
      }
    }
  }
  return rows.join('\n') + '\n';
}
