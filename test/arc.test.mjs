import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARC_DEFAULTS, arcOptions, arcPlan, arcPhaseAt, arcCues, arcCounts, arcMisses, arcSilent, analyzeArc, arcBlockAt, arcBlockCounts, arcBlockStep, arcBlockTargets, recordsToCSV } from '../site/js/core.js';
import { runSimulatedArc } from '../tools/sim-arc.mjs';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);

test('defaults: 20 min of 7:3 on the left hand, 10 s to swap, then the right', () => {
  assert.ok(Object.isFrozen(ARC_DEFAULTS));
  const p = arcPlan();
  assert.equal(p.pulls, 240);
  assert.deepEqual(p.blocks.map((b) => [b.hand, b.start, b.end]), [['L', 0, 1200], ['R', 1207, 2407]]);
  assert.equal(p.total, 2407); // the 3 s rest is part of the 10 s
});

test('the total is the chosen time, last rest included', () => {
  for (const hands of ['B', 'ALT']) assert.deepEqual([arcPlan({ minutes: 10, hands }).total, arcPlan({ minutes: 10, hands }).pulls], [600, 60]);
  const odd = arcPlan({ minutes: 10, hands: 'B', work: 8, rest: 3 }); // 54 pulls take 594 s, so the last rest is 6 s longer
  assert.deepEqual([odd.pulls, odd.total], [54, 600]);
  const end = arcPhaseAt(592, odd);
  assert.deepEqual([end.phase, end.remaining, end.last], ['rest', 8, true]);
  assert.equal(arcPlan({ minutes: 10, hands: 'B', sets: 2, setRest: 60 }).total, 1260);
});

test('arcOptions clamps, keeps 0.1 kg steps and ignores unknown hands', () => {
  assert.equal(arcOptions({ target: 5.1 + 0.1 + 0.1 }).target, 5.3);
  assert.equal(arcOptions({ target: 0 }).target, 0.5);
  assert.equal(arcOptions({ minutes: 999 }).minutes, 60);
  assert.equal(arcOptions({ hands: 'toString' }).hands, 'LR');
  assert.equal(arcOptions({ hands: 'ALT' }).hands, 'ALT');
});

test('left then right: 10 s from the last pull on one hand to the first on the other', () => {
  const p = arcPlan({ minutes: 1, hands: 'LR', sets: 2, setRest: 60 });
  assert.deepEqual(p.blocks.map((b) => [b.set, b.hand, b.start]), [[0, 'L', 0], [0, 'R', 67], [1, 'L', 134], [1, 'R', 201]]);
  const change = arcPhaseAt(58, p);
  assert.deepEqual([change.phase, change.swap, change.hand, change.remaining], ['break', true, 'R', 9]);
  assert.deepEqual([arcPhaseAt(68, p).phase, arcPhaseAt(68, p).pull], ['pull', 6]);
  const long = arcPlan({ minutes: 1, work: 5, rest: 15 }); // the normal rest is already longer than the swap
  assert.equal(long.blocks[1].start, 60);
  assert.deepEqual([arcPhaseAt(50, long).phase, arcPhaseAt(50, long).swap], ['rest', true]);
});

test('a session saved before the 10 s swap keeps going straight over', () => {
  const { swapRest, ...before } = arcOptions({ minutes: 1 });
  assert.equal(swapRest, 10);
  assert.equal(arcPlan(before).blocks[1].start, 60);
  assert.equal(arcPlan(arcOptions({ minutes: 1 })).blocks[1].start, 67);
});

test('both together: the rest between sets starts when the last pull ends', () => {
  const p = arcPlan({ minutes: 1, hands: 'B', sets: 2, setRest: 60 });
  assert.equal(p.blocks[1].start, 120);
  assert.deepEqual([arcPhaseAt(57.5, p).phase, arcPhaseAt(57.5, p).remaining], ['break', 62.5]);
  assert.equal(arcPhaseAt(121, p).phase, 'pull');
});

test('swapping each pull keeps swapping across sets', () => {
  const p = arcPlan({ minutes: 1, hands: 'ALT', sets: 2, work: 8, rest: 4 }); // 5 pulls a set
  assert.deepEqual([arcPhaseAt(49, p).hand, arcPhaseAt(61, p).hand], ['L', 'R']);
});

test('a session saved by 1.21.0 keeps its old timing', () => {
  const p = arcPlan({ minutes: 1, hands: 'LR', switchRest: 30 });
  assert.deepEqual(p.blocks.map((b) => [b.start, b.end]), [[0, 57], [87, 144]]);
  assert.equal(arcPhaseAt(60, p).phase, 'break');
  assert.equal(arcPhaseAt(56, p).phase, 'pull');
});

test('phases: countdown, pull, rest, done; swapping announces the next hand while resting', () => {
  const p = arcPlan({ minutes: 1, hands: 'ALT' });
  assert.equal(arcPhaseAt(-2, p).phase, 'countdown');
  assert.deepEqual([arcPhaseAt(3, p).phase, arcPhaseAt(3, p).hand], ['pull', 'L']);
  assert.deepEqual([arcPhaseAt(8, p).phase, arcPhaseAt(8, p).hand], ['rest', 'R']);
  assert.equal(arcPhaseAt(12, p).hand, 'R');
  assert.equal(arcPhaseAt(p.total, p).phase, 'done');
});

test('cues are in time order, one rise and one fall per pull', () => {
  for (const [hands, rest] of [['LR', 3], ['LR', 2], ['B', 3], ['ALT', 5]]) {
    const p = arcPlan({ minutes: 2, hands, rest, sets: 2 });
    const c = arcCues(p);
    assert.ok(c.every((x, i) => !i || x.t >= c[i - 1].t), `${hands} ${rest}`);
    assert.equal(c.filter((x) => x.kind === 'rise').length, p.pulls);
    assert.equal(c.filter((x) => x.kind === 'fall').length, p.pulls);
  }
});

test('a pull counts from 60 % of the target held for half of it', () => {
  const o = arcOptions();
  const hold = (kg, s = 7) => [[-0.1, 0], [0, kg], [s, kg], [s + 0.01, 0], [8, 0]];
  assert.ok(arcCounts(hold(3), 0, 7, o), '3 kg on a 5 kg target');
  assert.ok(!arcCounts(hold(2.9), 0, 7, o));
  assert.ok(arcCounts(hold(5, 3.6), 0, 7, o));
  assert.ok(!arcCounts(hold(5, 3.4), 0, 7, o));
  assert.ok(arcCounts(hold(20), 0, 7, o), 'too hard still counts');
  assert.ok(!arcCounts([], 0, 7, o));
});

test('a dropout during a pull is not a miss', () => {
  const o = arcOptions();
  const read = (from, to, kg) => Array.from({ length: Math.round((to - from) * 6) }, (_, i) => [from + i / 6, kg]);
  // Lost for 5 s mid-pull, still pulling when it comes back: the pull counts.
  assert.ok(arcCounts([[-0.1, 0], ...read(0.2, 1, 5), ...read(6, 7, 5), [7.1, 0]], 0, 7, o));
  // Lost for the whole pull: it doesn't count, but it isn't a miss either.
  const gone = [...read(-1, 0, 0), ...read(7.2, 8, 0)];
  assert.ok(!arcCounts(gone, 0, 7, o) && arcSilent(gone, 0, 7));
  assert.ok(arcSilent([], 0, 7));
  // Really not pulling, with a normal signal or a short gap: a miss.
  assert.ok(!arcSilent(read(-1, 8, 0), 0, 7));
  assert.ok(!arcSilent([...read(-1, 2, 0), ...read(5, 8, 0)], 0, 7));
});

test('missed pulls in a row: a counted pull or a resume clears them, a lost signal does not', () => {
  assert.equal(arcMisses([]), 0);
  assert.equal(arcMisses([true, false, false, false]), 3);
  assert.equal(arcMisses([false, false, true]), 0);
  assert.equal(arcMisses([true, false, null, false]), 2, 'lost pulls are skipped over, not counted');
  assert.equal(arcMisses([false, false, false, false, false], 5), 0, 'forgiven on resume');
  assert.equal(arcMisses([false, false, false, false, false, false], 5), 1);
  assert.deepEqual([arcOptions().missWarn, arcOptions().missLimit], [3, 5]);
});

test('simulated session: skipped pulls are missed, the rest count, for each hand mode', () => {
  for (const hands of ['B', 'LR', 'ALT']) {
    const { analysis: a } = runSimulatedArc(3, { options: { minutes: 3, hands, target: 5 }, miss: [2] });
    assert.ok(a.complete);
    assert.equal(a.pulls[2].pulled, false);
    assert.ok(a.counted >= a.planned * 0.85, `${hands}: ${a.counted}/${a.planned}`);
    close(a.meanForce, 5, 0.6);
  }
});

test('counting holds up at 5.5 readings a second', () => {
  const { samples, analysis } = runSimulatedArc(4, { options: { minutes: 5 } });
  let last = -9;
  const thin = samples.filter(([t]) => t - last >= 0.17 && ((last = t), true));
  const span = thin.at(-1)[0] - thin[0][0];
  assert.ok(thin.length / span < 5.5, `${(thin.length / span).toFixed(1)} Hz`);
  assert.equal(analyzeArc(thin, { minutes: 5 }).counted, analysis.counted);
});

test('stopping early only counts pulls that had finished', () => {
  const { samples } = runSimulatedArc(1, { options: { minutes: 2 } });
  const a = analyzeArc(samples, { minutes: 2 }, 25);
  assert.equal(a.offered, 2);
  assert.equal(a.complete, false);
  assert.equal(analyzeArc([], {}, 0).meanForce, null);
});

test('CSV has one row per ARC pull', () => {
  const { samples } = runSimulatedArc(1, { options: { minutes: 1 } });
  const csv = recordsToCSV([{ id: 'arc-1', type: 'arc', createdAt: 0, options: { minutes: 1 }, elapsed: 127, samples }]);
  assert.equal(csv.trim().split('\n').length, 13);
});

test('training block: the suggested step is 5 %, rounded down to 0.1 kg', () => {
  assert.deepEqual([5, 6, 1, 20].map(arcBlockStep), [0.2, 0.3, 0.1, 1]);
  assert.deepEqual(arcBlockTargets({ base: 5, step: 0.2, weeks: 4 }), [5, 5.2, 5.4, 5.6]);
});

test('training block: the target goes up weekly, and waits when a week is missed', () => {
  const b = { startDate: '2026-12-30', weeks: 3, base: 5, step: 0.2, done: [] };
  const at = (today, done) => { const x = arcBlockAt({ ...b, done }, today); return [x.week, x.target, x.next, x.complete]; };
  assert.deepEqual(at('2026-12-30', []), [0, 5, null, false]);
  assert.deepEqual(at('2027-01-20', []), [0, 5, null, false], 'nothing done: still week 1');
  assert.deepEqual(at('2027-01-05', ['2026-12-31']), [0, 5, '2027-01-06', false]);
  assert.deepEqual(at('2027-01-06', ['2026-12-31', '2027-01-02']), [1, 5.2, null, false]);
  assert.deepEqual(at('2027-01-25', ['2026-12-31']), [1, 5.2, null, false], 'week 2 missed: it waits');
  assert.deepEqual(at('2027-01-26', ['2026-12-31', '2027-01-25']), [1, 5.2, '2027-02-01', false], 'its 7 days start again');
  assert.deepEqual(at('2027-01-20', ['2026-12-30', '2027-01-06', '2027-01-13']), [2, 5.4, null, true]);
});

test('training block: half the planned pulls make a session count', () => {
  assert.ok(arcBlockCounts({ counted: 60, planned: 120 }));
  assert.ok(!arcBlockCounts({ counted: 59, planned: 120 }));
});
