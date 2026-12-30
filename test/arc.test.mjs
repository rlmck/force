import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARC_DEFAULTS, arcOptions, arcPlan, arcPhaseAt, arcCues, arcCounts, analyzeArc, recordsToCSV } from '../site/js/core.js';
import { runSimulatedArc } from '../tools/sim-arc.mjs';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);

test('defaults: 20 min of 7:3 at 5 kg is 120 pulls', () => {
  assert.ok(Object.isFrozen(ARC_DEFAULTS));
  const p = arcPlan();
  assert.equal(p.pulls, 120);
  assert.equal(p.blocks.length, 1);
  assert.equal(p.total, 1197); // no rest after the last pull
});

test('arcOptions clamps, keeps 0.1 kg steps and ignores unknown hands', () => {
  assert.equal(arcOptions({ target: 5.1 + 0.1 + 0.1 }).target, 5.3);
  assert.equal(arcOptions({ target: 0 }).target, 0.5);
  assert.equal(arcOptions({ minutes: 999 }).minutes, 60);
  assert.equal(arcOptions({ hands: 'toString' }).hands, 'B');
  assert.equal(arcOptions({ hands: 'ALT' }).hands, 'ALT');
});

test('left then right: hands change with the short switch, sets with the set rest', () => {
  const p = arcPlan({ minutes: 1, hands: 'LR', sets: 2, setRest: 60 });
  assert.deepEqual(p.blocks.map((b) => [b.set, b.hand, b.start]), [[0, 'L', 0], [0, 'R', 87], [1, 'L', 204], [1, 'R', 291]]);
  const brk = arcPhaseAt(60, p);
  assert.equal(brk.phase, 'break');
  assert.equal(brk.hand, 'R');
  assert.equal(brk.remaining, 27);
  assert.equal(arcPhaseAt(88, p).pull, 6);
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
  const p = arcPlan({ minutes: 2, hands: 'LR', sets: 2 });
  const c = arcCues(p);
  assert.ok(c.every((x, i) => !i || x.t >= c[i - 1].t));
  assert.equal(c.filter((x) => x.kind === 'rise').length, p.pulls);
  assert.equal(c.filter((x) => x.kind === 'fall').length, p.pulls);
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
  const csv = recordsToCSV([{ id: 'arc-1', type: 'arc', createdAt: 0, options: { minutes: 1 }, elapsed: 60, samples }]);
  assert.equal(csv.trim().split('\n').length, 7);
});
