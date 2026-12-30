import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeArcRecording, arcOptions, arcReadingsCSV, arcSessionTime, findPulls, forceBetween, signalGaps } from '../site/js/core.js';
import { runSimulatedArc } from '../tools/sim-arc.mjs';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
/** Readings every 0.1 s from `from` to `to`, force from f(t), leaving out the [a, b] stretches in `lost`. */
const make = (from, to, f, lost = []) => {
  const out = [];
  for (let i = Math.round(from * 10); i <= Math.round(to * 10); i++) if (!lost.some(([a, b]) => i / 10 > a && i / 10 < b)) out.push([i / 10, f(i / 10)]);
  return out;
};
const hold = (kg, ...windows) => (t) => (windows.some(([a, b]) => t >= a && t <= b) ? kg : 0);

test('load between two moments: 5 kg for 10 s is 50 kg·s, any window you like', () => {
  const r = make(0, 20, () => 5);
  const f = forceBetween(r, 3.25, 13.25, { on: 1 });
  close(f.load, 50, 1e-6);
  close(f.time, 10, 1e-6);
  close(f.mean, 5, 1e-6);
  assert.equal(f.lost, 0);
  close(forceBetween(r, 2, 7).load + forceBetween(r, 7, 11).load, forceBetween(r, 2, 11).load, 1e-6);
});

test('lost signal adds no load and no time, and is reported', () => {
  const f = forceBetween(make(0, 20, () => 5, [[5, 9]]), 0, 20, { on: 1 });
  close(f.lost, 4, 1e-6);
  close(f.load, 80, 1e-6);
  close(f.time, 16, 1e-6);
  close(f.mean, 5, 1e-6);
  close(forceBetween(make(0, 20, () => 5, [[5, 9]]), 6, 8, { on: 1 }).lost, 2, 1e-6); // wholly inside the gap
  assert.deepEqual(signalGaps([[2, 0], [2.5, 0]], 0, 10).map((g) => [g.start, g.end]), [[0, 2], [2.5, 10]]);
  close(forceBetween([[2, 0], [2.5, 0]], 0, 10).lost, 9.5, 1e-6);
  assert.equal(forceBetween([], 0, 10).load, 0);
});

test('pulls are found from the force itself, however long they are', () => {
  const p = findPulls(make(0, 60, hold(5, [3, 6.5], [20, 41], [50, 50.2])), { on: 1 });
  assert.equal(p.length, 2, 'the knock is not a pull');
  close(p[0].seconds, 3.5, 0.2);
  close(p[1].seconds, 21, 0.2);
  close(p[1].load, 105, 1);
  close(p[1].peak, 5, 1e-9);
});

test('a short dropout inside a pull keeps it whole; a long one cuts it', () => {
  const [one, ...none] = findPulls(make(0, 12, hold(5, [2, 9]), [[4, 6]]), { on: 1 });
  assert.equal(none.length, 0);
  close(one.lost, 2, 1e-6);
  close(one.mean, 5, 0.1);
  close(one.load, 25, 0.6);
  const two = findPulls(make(0, 20, hold(5, [2, 18]), [[6, 11]]), { on: 1 });
  assert.deepEqual(two.map((p) => [p.end, p.cut]).at(0), [6, true]);
  assert.equal(two[1].start, 11);
});

// 1 min of 7:3 with both hands. Real time: 20 s of session, paused by hand for 15 s, then on.
const paused = () => {
  const windows = [[0, 7], [10, 17], [24, 28], [35, 42], [45, 52], [55, 62], [65, 72]];
  return {
    id: 'arc-1', type: 'arc', createdAt: 0, options: arcOptions({ minutes: 1, hands: 'B', target: 5 }), elapsed: 60, recorded: 76,
    readings: make(-5, 76, hold(5, ...windows), [[46, 48]]), samples: [],
    events: [{ t: 20, kind: 'pause', el: 20, why: 'user' }, { t: 30, kind: 'tare', tare: 0.1 }, { t: 35, kind: 'resume', el: 20 }],
  };
};

test('session time stops while paused', () => {
  const { events } = paused();
  assert.deepEqual([10, 25, 36, 76].map((t) => arcSessionTime(t, events)), [10, null, 21, 61]);
  assert.equal(arcSessionTime(50, [{ t: 40, kind: 'skip', el: 100 }]), 110);
  assert.equal(arcSessionTime(12), 12);
});

test('the recording keeps what happened during a pause, and matches pulls to their cues around it', () => {
  const a = analyzeArcRecording(paused());
  assert.ok(a.full);
  assert.deepEqual(a.pulls.map((p) => p.cue), [0, 1, null, 2, 3, 4, 5]);
  assert.equal(a.pulls[2].paused, true);
  close(a.pulls[4].lost, 2, 1e-6);
  assert.deepEqual(a.moments.map((m) => [m.kind, m.start, Math.round(m.seconds)]), [['pause', 20, 15], ['tare', 30, 0], ['lost', 46, 2]]);
  assert.deepEqual(a.cues.map((c) => c.start), [0, 10, 35, 45, 55, 65]);
  close(a.zones.reduce((s, z) => s + z.seconds, 0), a.total.time, 1e-6);
  close(a.minutes.reduce((s, m) => s + m.load, 0), a.total.load, 1e-6);
  assert.equal(a.minutes.reduce((s, m) => s + m.pulls, 0), a.pulls.length);
});

test('a pause caused by lost signal is one line, not two', () => {
  const rec = paused();
  rec.readings = rec.readings.filter(([t]) => t <= 13 || t >= 32);
  rec.events = [{ t: 18, kind: 'pause', el: 13, why: 'signal' }, { t: 35, kind: 'resume', el: 13 }];
  const lost = analyzeArcRecording(rec).moments;
  assert.deepEqual(lost.map((m) => [m.kind, m.why, m.start, m.end]).at(0), ['pause', 'signal', 13, 35]);
  close(lost[0].lost, 19, 1e-6);
  assert.equal(lost.length, 2); // and the later 2 s dropout
});

test('an older session without a full recording still gets the analysis', () => {
  const options = arcOptions({ minutes: 2, target: 5 });
  const { samples, analysis } = runSimulatedArc(2, { options });
  const a = analyzeArcRecording({ options, elapsed: analysis.plan.total, samples });
  assert.equal(a.full, false);
  close(a.pulls.length, analysis.pulled, 1);
  assert.deepEqual(a.hands.map((x) => x.hand), ['L', 'R']);
  close(a.total.mean, 5, 0.5);
  close(a.total.time / a.pulls.length, 6.5, 0.8);
  assert.equal(analyzeArcRecording({ options, samples: [] }).pulls.length, 0);
});

test('readings CSV has every reading, plus pauses and lost signal', () => {
  const rec = paused();
  const rows = arcReadingsCSV(rec).trim().split('\n');
  assert.equal(rows.length, 1 + rec.readings.length + 3 + 1);
  assert.ok(rows.some((r) => r.includes('pause (user)')));
  assert.ok(rows.some((r) => r.startsWith('46,') && r.includes('signal lost,2')));
  assert.ok(rows.some((r) => r.startsWith('25,,5,paused')));
});
