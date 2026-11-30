// Force — pure analysis functions. No DOM, no browser APIs: everything here runs in Node tests too.
// Times are in seconds, forces in kg. Sample arrays are [[t, f], ...] sorted by t.

export const APP_VERSION = '1.0.0';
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

export function repWindow(i, p = CF_PROTOCOL) {
  const start = i * (p.work + p.rest);
  return { start, end: start + p.work, restEnd: start + p.work + p.rest };
}
export function totalDuration(p = CF_PROTOCOL) {
  return p.reps * (p.work + p.rest);
}

/** Phase at elapsed time `el` (s since test start). */
export function phaseAt(el, p = CF_PROTOCOL) {
  const period = p.work + p.rest;
  const total = totalDuration(p);
  if (el < 0) return { phase: 'countdown', rep: 0, remaining: -el, progress: 0 };
  if (el >= total) return { phase: 'done', rep: p.reps - 1, remaining: 0, progress: 1 };
  const rep = Math.floor(el / period);
  const inRep = el - rep * period;
  if (inRep < p.work) return { phase: 'pull', rep, remaining: p.work - inRep, progress: inRep / p.work };
  return { phase: 'rest', rep, remaining: period - inRep, progress: (inRep - p.work) / p.rest };
}

// Tolerances around the cue windows (the scale and the human both lag).
const LEAD = 0.5; // contraction may begin up to 0.5 s before the cue
const LAG = 1.0; // …and its tail may run 1 s past the cue
const ACTIVE_MIN = 2; // kg — below this nobody is really pulling

export function analyzeRep(samples, i, { restLimit = 3, protocol = CF_PROTOCOL, pairGap = QUALITY_RULES.pairGap } = {}) {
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

  if (peak >= ACTIVE_MIN) {
    const thr = Math.max(ACTIVE_MIN, 0.25 * peak);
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
// Export helpers
// ---------------------------------------------------------------------------------------------
const csvCell = (v) => {
  if (v == null) return '';
  const s = typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : '') : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const CSV_HEADER = ['record_id', 'type', 'date', 'name', 'hand', 'index', 'start_s', 'peak_kg', 'mean_kg', 'impulse_kgs', 'wprime_kgs', 'coverage_pct', 'max_gap_s', 'samples', 'valid', 'in_cf', 'flags', 'cf_kg', 'end_test_force_kg'];

/** One row per pull or per rep. `analyze(record)` must return analyzeCF output for CF records. */
export function recordsToCSV(records, analyze) {
  const rows = [CSV_HEADER.join(',')];
  for (const rec of records) {
    const date = new Date(rec.createdAt).toISOString();
    if (rec.type === 'pulls') {
      rec.pulls.forEach((p, k) => {
        rows.push([rec.id, 'pull', date, p.name || '', p.hand, k + 1, p.start, p.peak, '', '', '', '', '', '', '', '', '', '', ''].map(csvCell).join(','));
      });
    } else if (rec.type === 'cf') {
      const a = analyze(rec);
      for (const r of a.reps) {
        rows.push(
          [rec.id, 'cf-rep', date, rec.meta?.name || '', rec.meta?.hand || '', r.index + 1, r.start, r.peak, r.mean, r.impulse, r.wPrime ?? '', r.coverage * 100, r.maxGap, r.samples, r.valid ? 1 : 0, a.included.includes(r.index) ? 1 : 0, r.flags.join(' '), a.cf ?? '', a.endTestForce ?? '']
            .map(csvCell)
            .join(','),
        );
      }
    }
  }
  return rows.join('\n') + '\n';
}
