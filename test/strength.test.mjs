import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STRENGTH_DEFAULTS, strengthOptions, strengthSessions, strengthWeek, ladderProtocol, strengthPlan, strengthSessionLength, strengthStart,
  strengthBand, analyzeStrengthSet, strengthSummary, strengthTestPlan, analyzeLoadTest, STRENGTH_TEST, planSessions, recordsToCSV, repWindow, totalDuration, phaseAt, CF_PROTOCOL,
} from '../site/js/core.js';
import { runSimulatedStrengthSession } from '../tools/sim-strength.mjs';

/** Square-wave samples at 10 Hz: `level(i)` kg during each hang (after a 0.3 s load-in), 0 in rests. */
function squareSet(protocol, level) {
  const out = [];
  const end = repWindow(protocol.reps - 1, protocol).end + 1;
  for (let t = -1; t <= end + 1e-9; t += 0.1) {
    const tt = Math.round(t * 1000) / 1000;
    let f = 0;
    for (let i = 0; i < protocol.reps; i++) {
      const w = repWindow(i, protocol);
      if (tt >= w.start + 0.3 && tt <= w.end - 0.1) f = level(i);
    }
    out.push([tt, f]);
  }
  return out;
}

test('ladder protocol: 3, 6, 9 s hangs, 30 s apart', () => {
  assert.deepEqual([...STRENGTH_DEFAULTS.hangs], [3, 6, 9]);
  assert.deepEqual([...STRENGTH_DEFAULTS.laddersByWeek], [3, 4, 5, 3]);
  assert.equal(STRENGTH_DEFAULTS.ladderRest, 180);
  assert.ok(Object.isFrozen(STRENGTH_DEFAULTS));
  const p = ladderProtocol([3, 6, 9]);
  assert.deepEqual(repWindow(0, p), { start: 0, end: 3, restEnd: 33 });
  assert.deepEqual(repWindow(1, p), { start: 33, end: 39, restEnd: 69 });
  assert.deepEqual(repWindow(2, p), { start: 69, end: 78, restEnd: 108 });
  assert.equal(totalDuration(p), 108);
  assert.deepEqual(phaseAt(40, p).phase, 'rest');
  assert.equal(phaseAt(40, p).rep, 1);
  assert.equal(phaseAt(70, p).phase, 'pull');
  assert.equal(phaseAt(70, p).rep, 2);
  assert.ok(Math.abs(phaseAt(70, p).remaining - 8) < 1e-9);
  // Fixed-length protocols are unchanged
  assert.deepEqual(repWindow(3, CF_PROTOCOL), { start: 30, end: 37, restEnd: 40 });
  assert.equal(phaseAt(38, CF_PROTOCOL).phase, 'rest');
});

test('weeks: 3, 4, 5 ladders, then 3 with a 12 s hang; twice a week', () => {
  assert.equal(strengthSessions(), 8);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((i) => strengthWeek(i).ladders), [3, 3, 4, 4, 5, 5, 3, 3]);
  assert.deepEqual(strengthWeek(5).hangs, [3, 6, 9]);
  assert.deepEqual(strengthWeek(6).hangs, [3, 6, 9, 12]);
  assert.equal(strengthWeek(6).testWeek, true);
  assert.equal(strengthOptions({ hangRest: 999 }).hangRest, 60);
  assert.equal(strengthOptions({ hitPct: 'x' }).hitPct, STRENGTH_DEFAULTS.hitPct);
});

test('schedule: twice a week, 3 and 4 days apart', () => {
  const o = { sessions: 8, spacingDays: STRENGTH_DEFAULTS.spacingDays };
  const plan = planSessions({ startDate: '2026-12-01', done: [], today: '2026-12-01' }, o);
  assert.deepEqual(plan.sessions.map((s) => s.date), ['2026-12-01', '2026-12-04', '2026-12-08', '2026-12-11', '2026-12-15', '2026-12-18', '2026-12-22', '2026-12-25']);
  const after2 = planSessions({ startDate: '2026-12-01', done: ['2026-12-01', '2026-12-04'], today: '2026-12-05' }, o);
  assert.equal(after2.nextDate, '2026-12-08');
  assert.equal(after2.tooSoon, true);
});

test('plan: left then right, all ladders of a grip before the next', () => {
  const plan = strengthPlan({ index: 0, hands: 'LR', grips: [{ name: 'Open', targets: { L: 30, R: 32 } }, { name: 'Half', targets: { L: 25, R: 26 } }] });
  assert.deepEqual(plan.map((p) => `${p.grip}${p.hand}${p.set}:${p.target}`), ['0L0:30', '0R0:32', '0L1:30', '0R1:32', '0L2:30', '0R2:32', '1L0:25', '1R0:26', '1L1:25', '1R1:26', '1L2:25', '1R2:26']);
  assert.equal(plan.at(-1).restAfter, 0);
  // Each hand gets about 3 min between its own ladders: rest + other hand's ladder + rest
  const ownRest = plan[0].restAfter + 78 + plan[1].restAfter;
  assert.ok(Math.abs(ownRest - 180) <= 10, `own rest ${ownRest}`);
  const both = strengthPlan({ index: 4, hands: 'B', grips: [{ name: 'Open', targets: { B: 50 } }] });
  assert.equal(both.length, 5);
  assert.deepEqual(both.map((p) => p.restAfter), [180, 180, 180, 180, 0]);
  assert.ok(strengthSessionLength(both) > 10 * 60);
});

test('suggested load from Pull max (Inferred %)', () => {
  assert.equal(strengthStart(40), 30);
  assert.equal(strengthStart(41.7), 31); // floor to 0.5 kg
  assert.equal(strengthStart(null), null);
  assert.equal(strengthStart(40, { startPct: 50 }), 20);
});

test('analyze: holding the target is done, over is fine, short is a miss', () => {
  const protocol = ladderProtocol([3, 6, 9, 12]);
  const a = analyzeStrengthSet(squareSet(protocol, (i) => (i === 3 ? 18 : i === 1 ? 30 : 20)), { target: 20, protocol });
  assert.deepEqual(a.reps.map((r) => r.hit), [true, true, true, false]);
  assert.deepEqual(a.reps.map((r) => r.work), [3, 6, 9, 12]);
  assert.ok(a.reps[3].flags.includes('low'));
  assert.ok(Math.abs(strengthBand(20).lo - 19) < 1e-9);
  assert.equal(analyzeStrengthSet(squareSet(protocol, () => 19.2), { target: 20, protocol }).hits, 4); // within 5 % under
  const stopped = analyzeStrengthSet(squareSet(protocol, () => 20), { target: 20, protocol, repsCompleted: 2 });
  assert.equal(stopped.completed, 2);
  assert.equal(stopped.allHit, false);
});

test('summary per grip and hand', () => {
  const plan = strengthPlan({ index: 0, hands: 'LR', grips: [{ name: 'A', targets: { L: 20, R: 20 } }] });
  const sets = plan.filter((p) => p.hand === 'L').map((p) => ({ grip: p.grip, hand: p.hand, set: p.set, repsCompleted: 3, repsHit: 3 }));
  const sum = strengthSummary({ plan, sets });
  assert.deepEqual(sum.map((g) => [g.hand, g.repsHit, g.planned, g.started]), [['L', 9, 9, true], ['R', 0, 9, false]]);
});

test('simulated session end to end, and CSV rows', () => {
  const { plan, sets, summary } = runSimulatedStrengthSession(3, { index: 6, hands: 'LR' });
  assert.equal(sets.length, 6);
  for (const s of sets) assert.equal(s.analysis.hits, 4, `${s.hand} ladder ${s.set}`);
  assert.deepEqual(summary.map((g) => g.repsHit), [12, 12]);
  const faded = runSimulatedStrengthSession(3, { index: 0, hands: 'B', grips: [{ name: 'A', targets: { B: 40 } }], fail: { item: 2, from: 2 } });
  assert.equal(faded.sets[2].analysis.hits, 2);
  const rec = { id: 'strengths-x', type: 'strength-session', createdAt: 0, blockId: 'b', sessionIndex: 0, options: {}, plan, sets };
  const csv = recordsToCSV([rec]).trim().split('\n');
  assert.equal(csv.length, 1 + plan.reduce((n, p) => n + p.reps, 0));
  assert.match(csv[1], /strength-rep/);
});

test('load test plan: one 12 s pull per grip and hand, rests between', () => {
  const plan = strengthTestPlan({ hands: 'LR', grips: [{ name: '20 mm' }, { name: 'Pinch' }] });
  assert.deepEqual(plan.map((p) => `${p.gripName}/${p.hand}`), ['20 mm/L', '20 mm/R', 'Pinch/L', 'Pinch/R']);
  assert.ok(plan.every((p) => p.test && p.target == null && p.protocol.work === STRENGTH_TEST.work && p.reps === 1));
  assert.equal(plan.at(-1).restAfter, 0);
  assert.ok(plan.slice(0, -1).every((p) => p.restAfter > 0));
  assert.equal(strengthTestPlan({ hands: 'B', grips: [{ name: '20 mm' }] }).length, 1);
});

test('load test: hold = mean of the last 3 s, load rounded down to 0.5 kg', () => {
  const protocol = { reps: 1, work: 12, rest: 3 };
  const w = repWindow(0, protocol);
  // Fades linearly from 50 kg to 35 kg over the pull: last 3 s average 36.875 kg.
  const samples = [];
  for (let t = w.start - 1; t <= w.end + 1 + 1e-9; t += 0.05) {
    const tt = Math.round(t * 1000) / 1000;
    samples.push([tt, tt >= w.start && tt <= w.end ? 50 - (15 * (tt - w.start)) / 12 : 0]);
  }
  const a = analyzeLoadTest(samples, { protocol });
  assert.ok(a.valid);
  assert.ok(Math.abs(a.hold - 36.875) < 0.2, `hold ${a.hold}`);
  assert.ok(Math.abs(a.peak - 50) < 0.01);
  assert.equal(a.load, 36.5);
  assert.equal(analyzeLoadTest(samples, { protocol, testPct: 90 }).load, 33);
  // No signal in the last 3 s: not valid, no load.
  const cut = samples.filter(([t]) => t < w.end - 3);
  const b = analyzeLoadTest(cut, { protocol });
  assert.equal(b.valid, false);
  assert.equal(b.load, null);
});

test('load test CSV rows', () => {
  const protocol = { reps: 1, work: 12, rest: 3 };
  const samples = [];
  for (let t = -1; t <= 14; t += 0.1) samples.push([Math.round(t * 10) / 10, t >= 0 && t <= 12 ? 40 : 0]);
  const rec = { id: 'strengtht-1', type: 'strength-test', createdAt: Date.now(), sets: [{ grip: 0, gripName: '20 mm', hand: 'L', protocol, samples }] };
  const csv = recordsToCSV([rec]).trim().split('\n');
  assert.equal(csv.length, 2);
  assert.match(csv[1], /strength-test/);
  assert.match(csv[1], /20 mm/);
});
