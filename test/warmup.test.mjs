import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WARMUP_DEFAULTS, warmupOptions, warmupEstimates, warmupTarget, warmupBand, analyzeWarmup, effortWord, repWindow } from '../site/js/core.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);

// Square pulls at the given plateaus, sampled at 10 Hz from the countdown to the end.
function pulls(plateaus, o = warmupOptions()) {
  const P = o.protocol;
  const out = [];
  const end = repWindow(P.reps - 1, P).end + 2;
  for (let t = -o.countdown; t <= end; t = Math.round((t + 0.1) * 10) / 10) {
    let f = 0;
    for (let i = 0; i < plateaus.length; i++) {
      const w = repWindow(i, P);
      if (t >= w.start + 0.3 && t <= w.end - 0.2) f = plateaus[i] ?? 0;
    }
    out.push([t, f]);
  }
  return out;
}

test('WARMUP_DEFAULTS: 6 ramp pulls plus a final pull, 5 s on, 30 s off, no all-out effort', () => {
  assert.ok(Object.isFrozen(WARMUP_DEFAULTS));
  assert.equal(WARMUP_DEFAULTS.efforts.length, 7);
  assert.equal(WARMUP_DEFAULTS.work, 5);
  assert.equal(WARMUP_DEFAULTS.rest, 30);
  assert.ok(WARMUP_DEFAULTS.efforts.every((e, i, a) => i === 0 || e > a[i - 1]), 'efforts ramp up');
  assert.ok(Math.max(...WARMUP_DEFAULTS.efforts) < 100, 'never all-out');
});

test('warmupOptions clamps overrides and builds the protocol', () => {
  const o = warmupOptions({ work: 99, rest: 1, efforts: [100] });
  assert.equal(o.work, 7);
  assert.equal(o.rest, 15);
  assert.deepEqual(o.efforts, WARMUP_DEFAULTS.efforts, 'efforts are not user-settable');
  assert.deepEqual(o.protocol, { reps: 7, work: 7, rest: 15 });
});

test('effortWord ramps from easy to strong', () => {
  assert.deepEqual(WARMUP_DEFAULTS.efforts.map(effortWord), ['Easy', 'Moderate', 'Moderate', 'Firm', 'Firm', 'Strong, controlled', 'Strong, controlled']);
});

test('warmupTarget: none for the first two pulls, then effort × median estimate', () => {
  assert.equal(warmupTarget(0, []), null);
  assert.equal(warmupTarget(1, [20]), null);
  // 20 kg at 40 % and 25 kg at 50 % both imply 50 kg
  assert.equal(warmupTarget(2, [20, 25]), 30);
  assert.equal(warmupTarget(3, [20, 25, 30]), 35);
  // one wild pull doesn't drag the median far
  assert.equal(warmupTarget(4, [20, 25, 30, 70]), 40);
  // nothing measured yet: no target
  assert.equal(warmupTarget(2, [null, null]), null);
  assert.equal(warmupTarget(7, [20, 25, 30, 35, 40, 42.5, 45]), null);
});

test('warmupEstimates ignores pulls under the active floor', () => {
  assert.deepEqual(warmupEstimates([0.5, 25, null]), [null, 50, null]);
});

test('warmupBand: ± band and an ease-off line', () => {
  const b = warmupBand(40);
  close(b.lo, 36, 1e-9);
  close(b.hi, 44, 1e-9);
  close(b.over, 46, 1e-9);
});

test('analyzeWarmup: a climber who follows the ramp gets a rough max from the last pull', () => {
  const max = 50;
  const plateaus = WARMUP_DEFAULTS.efforts.map((e) => (max * e) / 100);
  const a = analyzeWarmup(pulls(plateaus));
  assert.equal(a.pulls.length, 7);
  assert.ok(a.complete);
  assert.equal(a.pulls[0].target, null);
  assert.equal(a.pulls[1].target, null);
  close(a.pulls[2].target, 30, 0.05);
  close(a.pulls[6].target, 45, 0.05);
  close(a.best, 45, 1e-9);
  close(a.roughMax, 50, 0.05);
  assert.ok(a.pulls.every((p) => !p.over));
});

test('analyzeWarmup: overshoot flagged, missed pulls are null, no rough max without the last pull', () => {
  const a = analyzeWarmup(pulls([20, 25, 45, null, 35]), { pullsDone: 5 });
  assert.equal(a.pulls.length, 5);
  assert.ok(!a.complete);
  assert.ok(a.pulls[2].over, '45 kg against a 30 kg target');
  assert.equal(a.pulls[3].peak, null);
  assert.equal(a.roughMax, null);
  close(a.best, 45, 1e-9);
});

test('simulated warm-up: rough max lands near the simulated max over many seeds', async () => {
  const { runSimulatedWarmup } = await import('../tools/sim-warmup.mjs');
  for (let seed = 1; seed <= 10; seed++) {
    const { analysis: a } = runSimulatedWarmup(seed, { max: 40 + seed * 3 });
    assert.ok(a.complete);
    assert.ok(a.pulls.every((p) => p.peak != null), `seed ${seed}: every pull measured`);
    close(a.roughMax, 40 + seed * 3, (40 + seed * 3) * 0.15, `seed ${seed}`);
  }
});
