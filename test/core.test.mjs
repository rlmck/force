import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseWHC06, encodeWHC06, toHex, integrateAbove, trapz, coverage, maxGapIn, analyzeCF, analyzeRep,
  createPullDetector, rateStats, steadyFor, phaseAt, asymmetry, recordsToCSV, repWindow,
} from '../site/js/core.js';
import { mulberry32 } from '../site/js/sim.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);

// Irregular timestamps between lo and hi, mean spacing ~step.
function irregularTimes(lo, hi, step, seed = 1) {
  const r = mulberry32(seed);
  const ts = [];
  for (let t = lo; t < hi; t += step * (0.4 + 1.2 * r())) ts.push(t);
  ts.push(hi);
  return ts;
}

test('parseWHC06 reads big-endian weight at offset 10, /100, with stable+unit nibbles at 14', () => {
  const b = new Uint8Array(16);
  b[10] = 0x13; b[11] = 0x88; // 5000 → 50.00
  b[14] = 0x11; // stable=1, unit=kg
  const p = parseWHC06(b);
  assert.equal(p.raw, 5000);
  assert.equal(p.kg, 50);
  assert.equal(p.stable, 1);
  assert.equal(p.unit, 'kg');
  b[14] = 0x02; // lb
  close(parseWHC06(b).kg, 50 * 0.45359237, 1e-9);
  assert.equal(parseWHC06(new Uint8Array(11)), null);
  assert.equal(parseWHC06(null), null);
  // 12-byte payload: weight readable, no status byte
  const short = new Uint8Array(12); short[10] = 0x01; short[11] = 0x00;
  assert.equal(parseWHC06(short).kg, 2.56);
  assert.equal(parseWHC06(short).stable, null);
});

test('encode/parse round trip and hex', () => {
  for (const kg of [0, 0.01, 12.34, 99.99, 300]) close(parseWHC06(encodeWHC06(kg)).kg, kg, 0.005);
  assert.equal(parseWHC06(encodeWHC06(-5)).kg, 0); // unsigned on the wire
  assert.equal(toHex(new Uint8Array([0, 15, 255])), '00 0f ff');
});

test('W′ analytic: ramp F=10t over [0,2] above 5 = 11.25 kg·s, irregular timestamps', () => {
  const s = irregularTimes(0, 2, 0.13, 4).map((t) => [t, 10 * t]);
  close(integrateAbove(s, 0, 2, 5), 11.25, 1e-9, 'ramp');
  close(trapz(s, 0, 2), 20, 1e-9, 'trapz');
  close(integrateAbove(s, 0.5, 1.5, 5), 5, 1e-9, 'clipped window'); // ∫0.5..1.5 (10t−5)
});

test('W′ analytic: sine 20+10 sin t over one period above 20 = 20 kg·s', () => {
  const s = irregularTimes(0, 2 * Math.PI, 0.02, 9).map((t) => [t, 20 + 10 * Math.sin(t)]);
  close(integrateAbove(s, 0, 2 * Math.PI, 20), 20, 0.02);
});

test('W′ analytic: square wave 24×7 s at 30 kg above CF 20 = 1680 kg·s', () => {
  const s = [];
  for (let i = 0; i < 24; i++) {
    const { start, end } = repWindow(i);
    s.push([start - 0.001, 0], [start, 30], [start + 3.3, 30], [end, 30], [end + 0.001, 0], [end + 1.7, 0]);
  }
  close(integrateAbove(s, 0, 240, 20), 1680, 0.2);
});

test('coverage and max gap respect real timestamps', () => {
  const ts = irregularTimes(0, 7, 0.15, 3);
  const full = ts.map((t) => [t, 10]);
  assert.ok(coverage(full, 0, 7) > 0.97);
  const gappy = full.filter(([t]) => t < 2 || t > 4.5);
  const c = coverage(gappy, 0, 7);
  assert.ok(c < 0.68 && c > 0.55, `coverage ${c}`);
  assert.ok(maxGapIn(gappy, 0, 7) >= 2.5);
  // Sparse (2.5 Hz) but regular data counts as uncovered: 0.4 s rule
  const sparse = irregularTimes(0, 7, 0.5, 1).map((t) => [t, 10]);
  assert.ok(coverage(sparse, 0, 7) < 0.8);
});

// Build a synthetic test: rep i plateaus at force[i], linear 0.3 s ramps, irregular ~6 Hz sampling.
function synthTest(forces, { seed = 5, step = 0.16, restLevel = 0.2, drop = null } = {}) {
  const shape = (t) => {
    if (t < 0 || t >= 240) return restLevel;
    const i = Math.floor(t / 10);
    const x = t - i * 10;
    const F = forces[i] ?? 0;
    if (x < 0.2 || x > 7.3) return restLevel;
    const k = Math.min(1, (x - 0.2) / 0.3, (7.3 - x) / 0.3);
    return restLevel + k * (F - restLevel);
  };
  let s = irregularTimes(-3, 242, step, seed).map((t) => [t, shape(t)]);
  if (drop) s = s.filter(([t]) => !drop(t));
  return s;
}

test('CF = mean of last 6 contraction means; W′ ≈ analytic; Good quality', () => {
  const forces = Array.from({ length: 24 }, (_, i) => 20 + 25 * Math.exp(-i / 4));
  const a = analyzeCF(synthTest(forces), { endReps: 6, correction: 100, metric: 'mean', bodyweight: 70 });
  const expected = forces.slice(18).reduce((x, y) => x + y) / 6;
  // contraction mean includes ramp shoulders above 25 % of peak → slightly below plateau
  close(a.cf, expected, expected * 0.04);
  assert.equal(a.quality.rating, 'Good');
  assert.equal(a.included.length, 6);
  close(a.cfPctBW, (a.cf / 70) * 100, 1e-9);
  // W′ analytic for the plateau model: Σ (F_i − CF) × (6.5 s plateau + ramp triangles)
  let w = 0;
  for (const F of forces) {
    const g = F - a.cf;
    if (g <= 0) continue;
    const rampUp = 0.3 * (g / (F - 0.2)); // time above CF on each ramp
    w += g * (6.5 + rampUp); // plateau 0.5–7.0 s rectangle + two triangles (2 × ½ g × rampUp)
  }
  close(a.wPrime, w, w * 0.03);
  assert.ok(!a.warnings.some((x) => x.code === 'pacing'));
});

test('correction factor and peak metric', () => {
  const forces = Array.from({ length: 24 }, (_, i) => 20 + 25 * Math.exp(-i / 4));
  const s = synthTest(forces);
  const a = analyzeCF(s, { endReps: 3, correction: 80, metric: 'peak' });
  const endPeak = (forces[21] + forces[22] + forces[23]) / 3;
  close(a.endTestForce, endPeak, 0.15);
  close(a.cf, endPeak * 0.8, 0.15);
  assert.match(a.definition, /80 %/);
  assert.match(a.definition, /peak/);
});

test('gappy end reps are excluded; too many → no CF, Poor, plain reason', () => {
  const forces = Array.from({ length: 24 }, (_, i) => 18 + 25 * Math.exp(-i / 4));
  const twoBad = analyzeCF(synthTest(forces, { drop: (t) => (t > 201 && t < 205) || (t > 221 && t < 225) }), { endReps: 6 });
  assert.equal(twoBad.included.length, 4);
  assert.equal(twoBad.quality.rating, 'Fair');
  assert.ok(twoBad.cf > 17 && twoBad.cf < 20);
  const fourBad = analyzeCF(synthTest(forces, { drop: (t) => t > 181 && t < 240 && t % 10 > 1 && t % 10 < 4.5 }), { endReps: 6 });
  assert.equal(fourBad.cf, null);
  assert.equal(fourBad.wPrime, null);
  assert.equal(fourBad.quality.rating, 'Poor');
  assert.match(fourBad.cfReason, /usable data/);
});

test('incomplete test → no CF, incomplete warning', () => {
  const forces = Array.from({ length: 24 }, (_, i) => 20 + 25 * Math.exp(-i / 4));
  const a = analyzeCF(synthTest(forces).filter(([t]) => t < 140), { repsCompleted: 14 });
  assert.equal(a.cf, null);
  assert.equal(a.reps.length, 14);
  assert.ok(a.warnings.some((w) => w.code === 'incomplete'));
  assert.equal(a.quality.rating, 'Poor');
});

test('flat curve → pacing warning; no rest → not-resting warning', () => {
  const flat = analyzeCF(synthTest(Array(24).fill(30)));
  assert.ok(flat.warnings.some((w) => w.code === 'pacing'));
  const noRest = analyzeCF(synthTest(Array.from({ length: 24 }, (_, i) => 20 + 20 * Math.exp(-i / 4)), { restLevel: 9 }));
  assert.ok(noRest.warnings.some((w) => w.code === 'not-resting'));
});

test('late start / early end flagged', () => {
  const s = synthTest(Array(24).fill(30)).map(([t, f]) => {
    if (t >= 50 && t < 52.5) return [t, 0.2]; // rep 6 starts 2.5 s late
    if (t >= 64.5 && t < 68) return [t, 0.2]; // rep 7 ends 2.5 s early
    return [t, f];
  });
  const r6 = analyzeRep(s, 5);
  const r7 = analyzeRep(s, 6);
  assert.ok(r6.flags.includes('late'), r6.flags.join());
  assert.ok(r7.flags.includes('early'), r7.flags.join());
});

test('outlier guard drops a slipped rep', () => {
  const forces = Array.from({ length: 24 }, (_, i) => 20 + 25 * Math.exp(-i / 4));
  forces[20] = 9; // slip
  const a = analyzeCF(synthTest(forces));
  assert.deepEqual(a.excluded, [20]);
  assert.equal(a.included.length, 5);
});

test('pull detector: rise above threshold then near zero = one pull with its peak', () => {
  const d = createPullDetector({ threshold: 5 });
  const out = [];
  const series = [0, 1, 3, 6, 20, 45.2, 44, 30, 10, 3, 1, 0.5, 0, 6, 7, 0];
  series.forEach((f, k) => { const p = d.push(k * 0.2, f); if (p) out.push(p); });
  assert.equal(out.length, 2);
  assert.equal(out[0].peak, 45.2);
  close(out[0].start, 0.6, 1e-9);
});

test('rate stats and steady time use real timestamps', () => {
  const ts = irregularTimes(0, 10, 0.15, 2);
  const st = rateStats(ts, 10.05);
  assert.ok(st.rate > 5 && st.rate < 9, `rate ${st.rate}`);
  assert.ok(st.jitter > 0);
  const gapped = [...ts.filter((t) => t < 3), ...ts.filter((t) => t > 5)];
  close(steadyFor(gapped, 10), 10 - gapped.find((t) => t > 5), 1e-9);
  assert.equal(steadyFor(ts, 13), 0);
});

test('phaseAt timeline', () => {
  assert.equal(phaseAt(-2).phase, 'countdown');
  assert.deepEqual([phaseAt(3).phase, phaseAt(3).rep], ['pull', 0]);
  assert.deepEqual([phaseAt(8).phase, phaseAt(8).rep], ['rest', 0]);
  assert.equal(phaseAt(239.9).rep, 23);
  assert.equal(phaseAt(240).phase, 'done');
});

test('asymmetry and CSV', () => {
  close(asymmetry(50.2, 40.1).pct, 20.12, 0.01);
  assert.equal(asymmetry(50.2, 40.1).weaker, 'R');
  assert.equal(asymmetry(0, 40), null);
  const forces = Array.from({ length: 24 }, (_, i) => 20 + 25 * Math.exp(-i / 4));
  const rec = { id: 'x', type: 'cf', createdAt: 0, meta: { name: 'A, B', hand: 'L' }, samples: synthTest(forces), repsCompleted: 24 };
  const csv = recordsToCSV([rec, { id: 'p', type: 'pulls', createdAt: 0, pulls: [{ hand: 'R', peak: 40, start: 1 }] }], (r) => analyzeCF(r.samples));
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 1 + 24 + 1);
  assert.match(lines[1], /"A, B"/);
});
