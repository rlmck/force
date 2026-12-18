import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TUNING, CRAGS, HOLD_TYPES, allRoutes, findRoute, routeGrade, routeSeconds, timeline, duration, phaseAt, targetAt, isHidden, accuracyOf, dynoAccuracy, newRun, step, result, calibrateMax, unlocked, record, pilot, holdForce, isoWeek, weekEndsIn, weeklyRoute, thisWeeksRoute } from '../site/game/rules.js';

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
    for (const h of r.holds) {
      assert.ok(!h.type || HOLD_TYPES[h.type], `${r.id} type ${h.type}`);
      const swing = (h.wave || 0) + (h.type === 'sloper' ? HOLD_TYPES.sloper.drift : 0);
      for (const v of [h.from, h.to ?? h.from]) assert.ok(v - swing > 0.07 && v + swing < 0.9, `${r.id} target ${v}`);
      if (h.type === 'match') assert.ok(h.ref < r.holds.indexOf(h) && r.holds[h.ref].type !== 'dyno');
    }
    const g = routeGrade(r);
    assert.ok(g >= 1 && g <= 5);
  }
  assert.ok(routeGrade(findRoute('q6')) > routeGrade(findRoute('q1')));
});

test('timeline: start jug, holds and rests in order, ending on the last hold', () => {
  const r = findRoute('q1');
  const tl = timeline(r);
  assert.deepEqual(tl.map((p) => p.kind), ['start', 'hold', 'rest', 'hold', 'rest', 'hold']);
  assert.equal(duration(tl), routeSeconds(r));
  for (let i = 1; i < tl.length; i++) assert.equal(tl[i].start, tl[i - 1].end);
  assert.equal(phaseAt(tl, TUNING.lead + 1).kind, 'hold');
});

test('every route lasts about a minute', () => {
  for (const r of allRoutes()) {
    const s = routeSeconds(r);
    assert.ok(s >= 55 && s <= 65, `${r.id} ${s} s`);
  }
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
  // a crimp's narrow band has a narrower perfect zone too
  assert.ok(accuracyOf(0.02, 0.035) < 1);
  assert.equal(accuracyOf(0.04, 0.035), 0);
  assert.ok(Math.abs(accuracyOf(0.06, 0.07) - 0.2) < 1e-9);
});

test('a laggy but careful climber tops every route with stars', () => {
  for (const r of allRoutes()) {
    const { res, events } = play(r, lagged(0.15, 0.01));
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

test('sloper: the target drifts but starts where it says', () => {
  const p = timeline(findRoute('g1'))[1];
  assert.ok(Math.abs(targetAt(p, p.start) - p.from) < 1e-9);
  let lo = 1, hi = 0;
  for (let t = p.start; t < p.end; t += 0.1) { const v = targetAt(p, t); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert.ok(hi - lo > 0.04 && hi - lo <= 2 * HOLD_TYPES.sloper.drift + 1e-9, `swing ${hi - lo}`);
});

test('blind: hidden after 2 s until the hold ends; being off never drains grip', () => {
  const r = findRoute('g2');
  const run = newRun(r);
  const p = run.tl.find((x) => x.type === 'blind');
  assert.equal(isHidden(p, p.start + 1), false);
  assert.equal(isHidden(p, p.start + 3), true);
  assert.equal(isHidden(p, p.end), false);
  const events = [];
  while (!run.done) events.push(...step(run, 1 / 30, phaseAt(run.tl, run.t).type === 'blind' ? 0.6 : pilot(run)));
  assert.equal(run.fell, false);
  assert.ok(result(run).holds[1] < 0.05, 'way off on the blind hold scores nothing');
  assert.ok(!events.some((e) => e.type === 'slip' && phaseAt(run.tl, 0).type === 'blind'));
});

test('match: the target is what you actually held on the earlier hold', () => {
  const r = findRoute('g4');
  const run = newRun(r);
  // hold 0 a little high (35 % instead of 30 %), then match it
  while (!run.done) {
    const p = phaseAt(run.tl, run.t);
    step(run, 1 / 30, p.kind !== 'hold' ? 0 : p.index === 0 ? 0.35 : p.type === 'match' ? targetAt(p, run.t, run) : pilot(run));
  }
  assert.ok(Math.abs(run.matchTargets[2] - 0.35) < 0.01, `target ${run.matchTargets[2]}`);
  assert.ok(Math.abs(holdForce(run.holds[0]) - 0.35) < 0.01);
  assert.ok(result(run).holds[2] > 0.95);
});

test('dyno: scores the best half-second against the mark; a miss costs grip', () => {
  assert.equal(dynoAccuracy(0.7, 0.7), 1);
  assert.equal(dynoAccuracy(0.77, 0.7), 1);
  assert.ok(dynoAccuracy(0.6, 0.7) < 0.5);
  assert.equal(dynoAccuracy(0.5, 0.7), 0);
  assert.ok(dynoAccuracy(0.9, 0.7) < 0.5);
  const r = findRoute('g3');
  const good = play(r, lagged(0.12)).res;
  assert.ok(good.holds[0] > 0.9 && good.holds[2] > 0.9, good.holds.join());
  // never pulling on the first dyno: no stick, grip drops by dynoMiss
  const run = newRun(r);
  const events = [];
  while (run.t < run.tl[2].start) events.push(...step(run, 1 / 30, 0));
  assert.ok(!events.some((e) => e.type === 'stick'));
  assert.ok(Math.abs(run.grip - (1 - TUNING.dynoMiss)) < 0.05, `grip ${run.grip}`);
});

test('isoWeek: Monday starts, year boundaries', () => {
  assert.deepEqual(isoWeek(new Date('2026-12-18T00:59:00Z')), { year: 2026, week: 51 });
  assert.deepEqual(isoWeek(new Date('2021-01-01T12:00:00Z')), { year: 2020, week: 53 });
  assert.deepEqual(isoWeek(new Date('2024-12-30T12:00:00Z')), { year: 2025, week: 1 });
  assert.deepEqual(isoWeek(new Date('2026-12-14T00:00:00Z')), { year: 2026, week: 51 });
  assert.deepEqual(isoWeek(new Date('2026-12-13T23:59:00Z')), { year: 2026, week: 50 });
  assert.equal(weekEndsIn(new Date('2026-12-20T23:00:00Z')), 3600000);
});

test('weekly route: same for everyone in a week, about a minute, mixed holds, climbable', () => {
  const a = weeklyRoute(2026, 51);
  assert.deepEqual(a, weeklyRoute(2026, 51));
  assert.deepEqual(thisWeeksRoute(new Date('2026-12-18T10:00:00Z')), a);
  assert.deepEqual(findRoute(a.id), a);
  const names = new Set();
  for (let w = 1; w <= 52; w++) {
    const r = weeklyRoute(2027, w);
    names.add(r.name);
    const s = routeSeconds(r);
    assert.ok(s >= 52 && s <= 68, `week ${w}: ${s} s`);
    assert.ok(new Set(r.holds.map((h) => h.type)).size >= 3, `week ${w} types`);
    r.holds.forEach((h, i) => {
      if (h.type === 'match') assert.ok(h.ref < i && ['edge', 'sloper'].includes(r.holds[h.ref].type));
      if (h.type === 'dyno' && i) assert.notEqual(r.holds[i - 1].type, 'dyno');
    });
    const { res } = play(r, lagged(0.12));
    assert.equal(res.fell, false, `week ${w}`);
  }
  assert.ok(names.size > 20);
});

test('progress: next route unlocks on a star; best result kept; falls never lower it', () => {
  const crag = CRAGS[0];
  let p = {};
  assert.deepEqual([...unlocked(p, crag)], ['q1']);
  p = record(p, { route: 'q1', stars: 2, accuracy: 0.8, score: 300, fell: false });
  assert.ok(unlocked(p, crag).has('q2'));
  p = record(p, { route: 'q1', stars: 0, accuracy: 0.1, score: 10, fell: true });
  assert.deepEqual(p.q1, { stars: 2, accuracy: 0.8, score: 300, climbs: 2 });
  // the second crag opens on a star on the first crag's last route
  assert.equal(unlocked(p, CRAGS[1]).size, 0);
  p = record(p, { route: 'q6', stars: 1, accuracy: 0.6, score: 100, fell: false });
  assert.deepEqual([...unlocked(p, CRAGS[1])], ['g1']);
});

test('portland: real crags, climbs made from grade, about a minute, harder grades pull harder, no blind or match', async () => {
  const { PORTLAND, climbFromGrade, gradeLevel, cragOf } = await import('../site/game/rules.js');
  assert.ok(PORTLAND.length >= 6);
  for (const c of PORTLAND) {
    assert.ok(c.lat > 50.5 && c.lat < 50.59 && c.lon > -2.48 && c.lon < -2.4, c.id);
    for (const r of c.routes) {
      const s = routeSeconds(r);
      assert.ok(s >= 52 && s <= 68, `${r.id}: ${s} s`);
      assert.ok(r.holds.every((h) => !['blind', 'match'].includes(h.type)), r.id);
      assert.equal(cragOf(r.id).id, c.id);
      const { res } = play(r, lagged(0.12));
      assert.equal(res.fell, false, `${r.id} pilot fell`);
    }
  }
  const mean = (r) => r.holds.reduce((a, h) => a + h.from, 0) / r.holds.length;
  assert.ok(mean({ holds: climbFromGrade('x', '7b', 'wall') }) > mean({ holds: climbFromGrade('x', '4c', 'wall') }) + 0.15);
  assert.ok(climbFromGrade('y', '7a', 'wall').some((h) => h.type === 'dyno'));
  assert.ok(!climbFromGrade('y', '4c', 'wall').some((h) => h.type === 'dyno'));
  assert.equal(gradeLevel('3'), 0);
  assert.deepEqual(climbFromGrade('same', '6a', 'slab'), climbFromGrade('same', '6a', 'slab'));
  // areas hold sectors; route ids are per sector
  const blacknor = PORTLAND.find((c) => c.id === 'blacknor');
  assert.ok(blacknor.sectors.length >= 2);
  const fs = blacknor.routes.find((r) => r.name === 'Fallen Slab Arête');
  assert.equal(fs.id, 'blacknor-beach-1');
  assert.equal(fs.sector, 'blacknor-beach');
  assert.equal(cragOf('blacknor-south-1').id, 'blacknor');
});
