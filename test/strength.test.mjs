import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STRENGTH_ROUTINES, STRENGTH_DEFAULTS, strengthOptions, strengthSteps, strengthPlan, strengthSessionLength, strengthStart,
  strengthBand, analyzeStrengthSet, strengthProgress, planSessions, recordsToCSV, repWindow,
} from '../site/js/core.js';
import { runSimulatedStrengthSession } from '../tools/sim-strength.mjs';

/** Square-wave samples at 10 Hz: `level(i)` kg during each pull, 0 in rests. */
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

test('routines match the book (p. 118–122)', () => {
  assert.deepEqual(STRENGTH_ROUTINES.beginner.sets.map((s) => s.reps), [6]);
  assert.equal(STRENGTH_ROUTINES.beginner.work, 10);
  assert.equal(STRENGTH_ROUTINES.beginner.rest, 5);
  assert.deepEqual(STRENGTH_ROUTINES.intermediate.sets.map((s) => [s.reps, s.steps]), [[7, 0], [6, 1]]);
  assert.deepEqual(STRENGTH_ROUTINES.advanced.sets.map((s) => [s.reps, s.steps]), [[7, 0], [6, 1], [5, 2]]);
  assert.equal(STRENGTH_ROUTINES.advanced.work, 7);
  assert.equal(STRENGTH_ROUTINES.advanced.rest, 3);
  assert.equal(STRENGTH_DEFAULTS.setRest, 180);
  assert.equal(STRENGTH_DEFAULTS.spacingDays, 3);
  assert.ok(Object.isFrozen(STRENGTH_DEFAULTS));
});

test('steps: book values for both hands, Inferred per hand, overrides clamped', () => {
  assert.deepEqual(strengthSteps('B'), { step: 4.5, raise: 2.5 });
  assert.deepEqual(strengthSteps('LR'), { step: 2, raise: 1 });
  assert.equal(strengthOptions({ handStep: 99 }).handStep, 4.5);
  assert.equal(strengthOptions({ hitPct: 'x' }).hitPct, STRENGTH_DEFAULTS.hitPct);
  assert.deepEqual(strengthSteps('B', { handStep: 3 }), { step: 4.5, raise: 2.5 }); // both-hands steps are the book's, not a setting
});

test('plan: advanced, left then right, targets step up per set', () => {
  const plan = strengthPlan({ level: 'advanced', hands: 'LR', grips: [{ name: 'Edge', targets: { L: 30, R: 32 } }] });
  assert.deepEqual(plan.map((p) => `${p.hand}${p.set}:${p.target}`), ['L0:30', 'R0:32', 'L1:32', 'R1:34', 'L2:34', 'R2:36']);
  assert.deepEqual(plan.map((p) => p.reps), [7, 7, 6, 6, 5, 5]);
  assert.equal(plan.at(-1).restAfter, 0);
  // Each hand gets about 3 min between its own sets: rest + other hand's set + rest ≈ 180 s (p. 148)
  const dur = (p) => p.reps * p.protocol.work + (p.reps - 1) * p.protocol.rest;
  const ownRest = plan[0].restAfter + dur(plan[1]) + plan[1].restAfter;
  assert.ok(Math.abs(ownRest - 180) <= 10, `own rest ${ownRest}`);
});

test('plan: both hands, two grips, 3 min rests and + 4.5 kg steps', () => {
  const plan = strengthPlan({ level: 'intermediate', hands: 'B', grips: [{ name: 'A', targets: { B: 40 } }, { name: 'B', targets: { B: 30 } }] });
  assert.deepEqual(plan.map((p) => `${p.grip}.${p.set}:${p.target}`), ['0.0:40', '0.1:44.5', '1.0:30', '1.1:34.5']);
  assert.deepEqual(plan.map((p) => p.restAfter), [180, 180, 180, 0]);
  assert.ok(strengthSessionLength(plan) > 4 * 60);
});

test('starting baseline from Pull max (Inferred %)', () => {
  assert.equal(strengthStart(50), 30);
  assert.equal(strengthStart(41.7), 25); // floor to 0.5 kg
  assert.equal(strengthStart(null), null);
  assert.equal(strengthStart(50, { startPct: 50 }), 25);
});

test('analyze: holding the target is done, over is fine, short is a miss', () => {
  const protocol = { reps: 5, work: 7, rest: 3 };
  const a = analyzeStrengthSet(squareSet(protocol, (i) => (i === 3 ? 18 : i === 1 ? 30 : 20)), { target: 20, protocol });
  assert.deepEqual(a.reps.map((r) => r.hit), [true, true, true, false, true]);
  assert.equal(a.hits, 4);
  assert.equal(a.allHit, false);
  assert.ok(a.reps[3].flags.includes('low'));
  assert.ok(Math.abs(strengthBand(20).lo - 19) < 1e-9);
  assert.equal(analyzeStrengthSet(squareSet(protocol, () => 19.2), { target: 20, protocol }).hits, 5); // within 5 % under
});

test('analyze: a stopped set only counts reps done', () => {
  const protocol = { reps: 6, work: 10, rest: 5 };
  const a = analyzeStrengthSet(squareSet(protocol, () => 15), { target: 15, protocol, repsCompleted: 2 });
  assert.equal(a.completed, 2);
  assert.equal(a.hits, 2);
  assert.equal(a.allHit, false);
});

test('progress: raise when every rep done (p. 115), repeat, drop, skip', () => {
  const plan = strengthPlan({ level: 'intermediate', hands: 'LR', grips: [{ name: 'A', targets: { L: 20, R: 20 } }] });
  const grips = [{ name: 'A', targets: { L: 20, R: 20 } }];
  const sets = plan.map((p) => ({ grip: p.grip, hand: p.hand, set: p.set, repsCompleted: p.reps, repsHit: p.hand === 'L' ? p.reps : p.set === 0 ? 7 : 4 }));
  const out = strengthProgress({ plan, sets, grips, hands: 'LR' });
  assert.deepEqual(out.map((p) => [p.hand, p.action, p.next]), [['L', 'raise', 21], ['R', 'repeat', 20]]);
  const bad = strengthProgress({ plan, sets: sets.map((s) => ({ ...s, repsHit: 2 })), grips, hands: 'LR' });
  assert.deepEqual(bad.map((p) => [p.action, p.next]), [['drop', 19], ['drop', 19]]);
  const half = strengthProgress({ plan, sets: sets.filter((s) => s.hand === 'L'), grips, hands: 'LR' });
  assert.equal(half[1].action, 'skip');
  assert.equal(half[1].next, 20);
  const both = strengthProgress({ plan: strengthPlan({ level: 'beginner', hands: 'B', grips: [{ name: 'A', targets: { B: 40 } }] }), sets: [{ grip: 0, hand: 'B', set: 0, repsCompleted: 6, repsHit: 6 }], grips: [{ targets: { B: 40 } }], hands: 'B' });
  assert.equal(both[0].next, 42.5);
});

test('schedule: one session every 3rd day, block length from the block', () => {
  const plan = planSessions({ startDate: '2026-12-01', done: [], today: '2026-12-01' }, { sessions: 8, spacingDays: 3 });
  assert.equal(plan.sessions.length, 8);
  assert.equal(plan.sessions[7].date, '2026-12-22');
  const later = planSessions({ startDate: '2026-12-01', done: ['2026-12-01'], today: '2026-12-02' }, { sessions: 8, spacingDays: 3 });
  assert.equal(later.tooSoon, true);
  assert.equal(later.nextDate, '2026-12-04');
});

test('simulated session end to end, and CSV rows', () => {
  const { plan, sets, progress } = runSimulatedStrengthSession(3, { level: 'advanced', hands: 'LR' });
  assert.equal(sets.length, 6);
  for (const s of sets) assert.equal(s.analysis.hits, s.protocol.reps, `${s.hand} set ${s.set}`);
  assert.deepEqual(progress.map((p) => p.action), ['raise', 'raise']);
  const faded = runSimulatedStrengthSession(3, { level: 'advanced', hands: 'LR', fail: { item: 5, from: 3 } });
  assert.equal(faded.sets[5].analysis.hits, 3);
  assert.deepEqual(faded.progress.map((p) => p.action), ['raise', 'repeat']);
  const rec = { id: 'strengths-x', type: 'strength-session', createdAt: 0, blockId: 'b', sessionIndex: 0, options: {}, plan, sets };
  const csv = recordsToCSV([rec]).trim().split('\n');
  assert.equal(csv.length, 1 + plan.reduce((n, p) => n + p.reps, 0));
  assert.match(csv[1], /strength-rep/);
});
