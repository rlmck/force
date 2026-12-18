import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TUNING, CRAGS, allRoutes, findRoute, routeGrade, timeline, duration, phaseAt, targetAt, accuracyOf, newRun, step, result, calibrateMax, unlocked, record, pilot } from '../site/game/rules.js';

const play = (route, forceAt, dt = 1 / 30) => {
  const run = newRun(route);
  const events = [];
  while (!run.done) events.push(...step(run, dt, forceAt(run)));
  return { run, events, res: result(run) };
};
// a hand plus the scale's filter: first-order lag towards the pilot's aim
const lagged = (tau = 0.2, noise = 0) => {
  let y = 0;
  return (run) => (y += (1 - Math.exp(-(1 / 30) / tau)) * (pilot(run) - y)) + noise * Math.sin(run.t * 13.7);
};

test('routes: unique ids, targets within 0–100 % of max, grades 1–5', () => {
  const ids = allRoutes().map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const r of allRoutes()) {
    for (const h of r.holds) for (const v of [h.from, h.to ?? h.from]) assert.ok(v - (h.wave || 0) > TUNING.bandHalf && v + (h.wave || 0) < 0.9, `${r.id} target ${v}`);
    const g = routeGrade(r);
    assert.ok(g >= 1 && g <= 5);
  }
  assert.ok(routeGrade(findRoute('q6')) > routeGrade(findRoute('q1')));
});

test('timeline: start jug, holds and rests in order, ending on the last hold', () => {
  const r = findRoute('q1');
  const tl = timeline(r);
  assert.deepEqual(tl.map((p) => p.kind), ['start', 'hold', 'rest', 'hold', 'rest', 'hold']);
  assert.equal(duration(tl), TUNING.lead + 30 + 16);
  for (let i = 1; i < tl.length; i++) assert.equal(tl[i].start, tl[i - 1].end);
  assert.equal(phaseAt(tl, TUNING.lead + 1).kind, 'hold');
});

test('targetAt: ramps linearly and sways with a wave', () => {
  const p = { start: 0, end: 10, from: 0.2, to: 0.4, wave: 0, period: 5 };
  assert.ok(Math.abs(targetAt(p, 5) - 0.3) < 1e-9);
  const w = { ...p, to: 0.2, wave: 0.1 };
  assert.ok(Math.abs(targetAt(w, 1.25) - 0.3) < 1e-9);
});

test('accuracyOf: full marks near the target, zero outside the band', () => {
  assert.equal(accuracyOf(0.01), 1);
  assert.equal(accuracyOf(-0.02), 1);
  assert.ok(Math.abs(accuracyOf(0.035) - 0.5) < 1e-9);
  assert.equal(accuracyOf(0.051), 0);
});

test('a laggy but careful climber tops every route with stars', () => {
  for (const r of allRoutes()) {
    const { res, events } = play(r, lagged(0.2, 0.01));
    assert.equal(res.fell, false, r.id);
    assert.equal(res.reached, r.holds.length);
    assert.ok(res.stars >= 2, `${r.id} accuracy ${res.accuracy.toFixed(3)}`);
    assert.equal(events.filter((e) => e.type === 'holdDone').length, r.holds.length, r.id);
    assert.equal(events.at(-1).type, 'top');
  }
});

test('letting go mid-route is a fall with no stars; the clock never runs past the route', () => {
  const r = findRoute('q3');
  const { run, res, events } = play(r, (run) => (run.t < 30 ? pilot(run) : 0));
  assert.ok(res.fell);
  assert.equal(res.stars, 0);
  assert.ok(events.some((e) => e.type === 'fell'));
  assert.ok(run.t < duration(run.tl));
  assert.ok(res.reached < r.holds.length);
});

test('over-gripping is as bad as under: pulling 15 % too hard also falls', () => {
  const { res } = play(findRoute('q1'), (run) => pilot(run) + 0.15);
  assert.ok(res.fell);
});

test('pump builds on hard holds, recovers on jugs, and stays within 0–1', () => {
  const r = findRoute('q6');
  const run = newRun(r);
  let peak = 0;
  let afterRest = null;
  while (!run.done) {
    step(run, 1 / 30, pilot(run, 0));
    peak = Math.max(peak, run.pump);
    if (phaseAt(run.tl, run.t).kind === 'rest' && run.pump < peak) afterRest = run.pump;
    assert.ok(run.pump >= 0 && run.pump <= 1);
  }
  assert.ok(peak > 0.2, `peak pump ${peak}`);
  assert.ok(afterRest != null && afterRest < peak);
});

test('settle time: the first 0.8 s of a hold is never scored', () => {
  const r = findRoute('q1');
  const run = newRun(r);
  while (run.t < TUNING.lead + TUNING.settle - 0.05) step(run, 0.02, 0);
  assert.equal(run.holds[0].scored, 0);
  assert.equal(run.grip, 1);
});

test('holding above 100 % for a second flags a new max once', () => {
  const { events, res } = play(findRoute('q1'), (run) => (run.t > 5 && run.t < 7 ? 1.1 : pilot(run)));
  assert.equal(events.filter((e) => e.type === 'newMax').length, 1);
  assert.ok(res.newMax && res.peak > 1);
});

test('calibrateMax: best 1 s mean, ignores a single spike', () => {
  const s = [];
  for (let t = 0; t < 4; t += 0.125) s.push([t, t > 1 && t < 3 ? 40 : 2]);
  s.push([4.1, 95]);
  const m = calibrateMax(s);
  assert.ok(m > 39 && m < 41, `max ${m}`);
  assert.equal(calibrateMax([]), 0);
});

test('progress: next route unlocks on a star; best result kept; falls never lower it', () => {
  const crag = CRAGS[0];
  let p = {};
  assert.deepEqual([...unlocked(p, crag)], ['q1']);
  p = record(p, { route: 'q1', stars: 2, accuracy: 0.8, score: 300, fell: false });
  assert.ok(unlocked(p, crag).has('q2'));
  p = record(p, { route: 'q1', stars: 0, accuracy: 0.1, score: 10, fell: true });
  assert.deepEqual(p.q1, { stars: 2, accuracy: 0.8, score: 300, climbs: 2 });
});
