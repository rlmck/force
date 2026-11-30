import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSimulatedTest } from '../tools/sim-cf.mjs';
import { rateStats } from '../site/js/core.js';

test('full simulated 24-rep CF test produces sane numbers across seeds', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const { model, packets, analysis: a } = runSimulatedTest(seed);
    const st = rateStats(packets.map((p) => p.t), 242, 254);
    assert.ok(st.rate > 4 && st.rate < 10, `rate ${st.rate}`);
    assert.equal(a.reps.length, 24);
    assert.notEqual(a.quality.rating, 'Poor', `seed ${seed}: ${a.quality.reasons}`);
    assert.ok(a.cf != null, `seed ${seed}`);
    // Contraction means sit slightly under the model plateau (ramps + sensor lag); allow ±10 %.
    assert.ok(Math.abs(a.cf - model.cf) / model.cf < 0.1, `seed ${seed}: CF ${a.cf} vs model ${model.cf}`);
    assert.ok(a.ref > a.cf * 1.4, 'rep 1 clearly above CF');
    assert.ok(a.wPrime > 300 && a.wPrime < 3000, `W′ ${a.wPrime}`);
    assert.ok(a.cfPctRep1 > 30 && a.cfPctRep1 < 70);
    assert.ok(!a.warnings.some((w) => ['pacing', 'not-resting', 'incomplete'].includes(w.code)), JSON.stringify(a.warnings));
  }
});

test('heavy dropouts degrade quality without crashing', () => {
  const { analysis: a } = runSimulatedTest(3, { stream: { dropoutRate: 0.05 } });
  assert.equal(a.reps.length, 24);
  assert.ok(['Fair', 'Poor'].includes(a.quality.rating));
  if (a.cf == null) assert.match(a.cfReason, /usable/);
});
