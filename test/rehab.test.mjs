import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REHAB_DEFAULTS, rehabOptions, rehabSchedule, rehabPlan, rehabCalendar, startingTarget, nextTarget, timeInBand,
  analyzeRehabSet, summarizeRehabSession, addDays, daysBetween, repWindow, recordsToCSV, CSV_HEADER,
} from '../site/js/core.js';
import { runSimulatedRehabSession } from '../tools/sim-rehab.mjs';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const P = REHAB_DEFAULTS.protocol;

test('REHAB_DEFAULTS is frozen and holds the book numbers', () => {
  assert.ok(Object.isFrozen(REHAB_DEFAULTS));
  assert.ok(Object.isFrozen(REHAB_DEFAULTS.protocol));
  assert.deepEqual({ ...P }, { reps: 6, work: 10, rest: 5 });
  assert.equal(REHAB_DEFAULTS.workSets * P.reps, 18);
  assert.equal(REHAB_DEFAULTS.sessions, 10);
  assert.equal(REHAB_DEFAULTS.spacingDays, 3);
  assert.equal(REHAB_DEFAULTS.setRest, 180);
  assert.equal(REHAB_DEFAULTS.baselinePct, 50);
});

test('rehabOptions overrides only Inferred values, clamped', () => {
  const o = rehabOptions({ step: 5, bandPct: 15, sessions: 99, painRaiseMax: 3, painDropMin: 3 });
  assert.equal(o.step, 2.5);
  assert.equal(o.bandPct, 15);
  assert.equal(o.sessions, 10);
  assert.ok(o.painDropMin > o.painRaiseMax);
});

test('dates: addDays / daysBetween across month and DST boundaries', () => {
  assert.equal(addDays('2026-12-30', 4), '2027-01-03');
  assert.equal(addDays('2026-03-27', 4), '2026-03-31');
  assert.equal(daysBetween('2026-10-23', '2026-10-27'), 4);
  assert.equal(daysBetween('2027-01-03', '2026-12-30'), -4);
});

test('rehabSchedule: 10 sessions, 3-day spacing, days 1, 4 … 28 inside 28 days', () => {
  const s = rehabSchedule('2026-12-01');
  assert.equal(s.length, 10);
  assert.deepEqual(s.map((x) => x.day), [1, 4, 7, 10, 13, 16, 19, 22, 25, 28]);
  assert.deepEqual(s.map((x) => x.date), ['2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10', '2026-12-13', '2026-12-16', '2026-12-19', '2026-12-22', '2026-12-25', '2026-12-28']);
  for (let i = 1; i < s.length; i++) assert.equal(daysBetween(s[i - 1].date, s[i].date), 3);
  assert.ok(s[9].day <= 28);
});

test('rehabPlan: next date, too soon, re-planning after a late session, missed days', () => {
  const start = '2026-12-01';
  const p0 = rehabPlan({ startDate: start, done: [], today: start });
  assert.equal(p0.nextIndex, 0);
  assert.equal(p0.nextDate, start);
  assert.equal(p0.tooSoon, false);

  const p1 = rehabPlan({ startDate: start, done: ['2026-12-01'], today: '2026-12-03' });
  assert.equal(p1.nextDate, '2026-12-04');
  assert.equal(p1.restDays, 1);
  assert.equal(p1.tooSoon, true, 'only 1 full rest day');
  assert.equal(rehabPlan({ startDate: start, done: ['2026-12-01'], today: '2026-12-04' }).tooSoon, false, '2 full rest days');

  // Session 2 done a day late: the rest is planned from it.
  const p2 = rehabPlan({ startDate: start, done: ['2026-12-01', '2026-12-05'], today: '2026-12-06' });
  assert.deepEqual(p2.sessions.slice(2).map((s) => s.date), ['2026-12-08', '2026-12-11', '2026-12-14', '2026-12-17', '2026-12-20', '2026-12-23', '2026-12-26', '2026-12-29']);

  // Planned day passed: it is missed and the next session moves to today.
  const p3 = rehabPlan({ startDate: start, done: ['2026-12-01'], today: '2026-12-08' });
  assert.deepEqual(p3.missed, ['2026-12-04']);
  assert.equal(p3.nextDate, '2026-12-08');
  assert.equal(p3.restDays, 6);
  assert.equal(p3.tooSoon, false);

  const cal = rehabCalendar(p3, start, '2026-12-08');
  assert.ok(cal.length >= 28);
  const st = (d) => cal.find((c) => c.date === d).state;
  assert.equal(st('2026-12-01'), 'done');
  assert.equal(st('2026-12-04'), 'missed');
  assert.equal(st('2026-12-08'), 'next');
  assert.equal(st('2026-12-11'), 'planned');
  assert.equal(st('2026-12-02'), 'rest');
  assert.ok(cal.find((c) => c.date === '2026-12-08').today);

  const done = rehabSchedule(start).map((s) => s.date);
  const p7 = rehabPlan({ startDate: start, done, today: '2026-12-28' });
  assert.equal(p7.complete, true);
  assert.equal(p7.nextDate, null);
});

test('startingTarget: 50 % of baseline first, else 20 % of healthy max, else none', () => {
  assert.deepEqual(startingTarget({ baseline: 15, healthyMax: 45 }), { target: 7.5, basis: 'baseline', pct: 50, from: 15 });
  assert.deepEqual(startingTarget({ healthyMax: 45 }), { target: 9, basis: 'healthy', pct: 20, from: 45 });
  assert.equal(startingTarget({ healthyMax: 43 }).target, 8.5, 'rounded down to 0.5 kg');
  assert.equal(startingTarget({ healthyMax: 1 }).target, 0.5, 'never below the minimum');
  assert.equal(startingTarget({}).target, null);
  assert.equal(startingTarget({ healthyMax: 40 }, { healthyMaxPct: 10 }).target, 4);
});

test('nextTarget: raise / repeat / drop / stop', () => {
  assert.deepEqual(nextTarget(8, { allHit: true, maxPain: 2 }).action, 'raise');
  assert.equal(nextTarget(8, { allHit: true, maxPain: 2 }).target, 9);
  assert.equal(nextTarget(8, { allHit: true, maxPain: 0 }, { step: 0.5 }).target, 8.5);
  // repeat: pain 3–4, or reps missed
  for (const r of [{ allHit: true, maxPain: 3 }, { allHit: true, maxPain: 4 }, { allHit: false, maxPain: 1 }, { allHit: false, maxPain: null }]) {
    const d = nextTarget(8, r);
    assert.equal(d.action, 'repeat', JSON.stringify(r));
    assert.equal(d.target, 8);
    assert.equal(d.drops, 0);
  }
  // no pain rating (sessions no longer ask): raise on all reps hit
  assert.equal(nextTarget(8, { allHit: true, maxPain: null }).action, 'raise');
  assert.equal(nextTarget(8, { allHit: true }).reason, 'All reps in the band.');
  // drop: pain ≥ 5 or sharp
  const d1 = nextTarget(8, { allHit: true, maxPain: 5 });
  assert.equal(d1.action, 'drop');
  assert.equal(d1.target, 7);
  assert.equal(d1.drops, 1);
  assert.equal(nextTarget(8, { allHit: true, maxPain: 0, sharp: true }).action, 'drop');
  assert.equal(nextTarget(0.8, { maxPain: 6 }).target, 0.5, 'floor at the minimum target');
  // two drops in a row → stop; a repeat in between resets the count
  const d2 = nextTarget(7, { allHit: false, maxPain: 6, prevDrops: 1 });
  assert.equal(d2.action, 'stop');
  assert.equal(d2.drops, 2);
  assert.equal(nextTarget(7, { maxPain: 3, prevDrops: 1 }).drops, 0);
});

test('timeInBand is exact for piecewise-linear force', () => {
  // ramp 0→20 kg over 10 s: band 8–12 is crossed for 2 s
  close(timeInBand([[0, 0], [10, 20]], 0, 10, 8, 12), 0.2, 1e-12);
  // flat inside, flat outside
  close(timeInBand([[0, 10], [10, 10]], 0, 10, 9, 11), 1, 1e-12);
  close(timeInBand([[0, 5], [10, 5]], 0, 10, 9, 11), 0, 1e-12);
  // clipped window
  close(timeInBand([[0, 0], [10, 20]], 5, 10, 8, 12), 0.2, 1e-12);
});

// Synthetic rehab set at `level` kg with 0.8 s ramps, irregular ~6 Hz.
function synthSet(levels, { step = 0.16, protocol = P } = {}) {
  const out = [];
  const T = protocol.reps * (protocol.work + protocol.rest);
  let k = 0;
  for (let t = -3; t < T; t += step * (0.6 + 0.8 * (((k++ * 7919) % 100) / 100))) {
    const i = Math.floor(t / (protocol.work + protocol.rest));
    const { start, end } = t >= 0 ? repWindow(i, protocol) : { start: 0, end: 0 };
    const F = levels[i] ?? 0;
    let f = 0.1;
    if (t >= 0 && t > start + 0.3 && t < end + 0.3) f = Math.min(1, (t - start - 0.3) / 0.8, (end + 0.3 - t) / 0.3) * F;
    out.push([t, f]);
  }
  return out;
}

test('analyzeRehabSet: hits, misses, overshoot, low targets', () => {
  const a = analyzeRehabSet(synthSet(Array(6).fill(8)), { target: 8 });
  assert.equal(a.completed, 6);
  assert.equal(a.hits, 6);
  assert.equal(a.allHit, true);
  assert.ok(a.reps.every((r) => r.timeInBand > 0.8 && r.mean > 7 && r.mean <= 8));
  close(a.band.lo, 7.2, 1e-9);
  close(a.band.hi, 8.8, 1e-9);

  const low = analyzeRehabSet(synthSet([8, 8, 6.5, 8, 8, 8]), { target: 8 });
  assert.equal(low.hits, 5);
  assert.ok(low.reps[2].flags.includes('low'));
  assert.equal(low.allHit, false);

  const s = synthSet(Array(6).fill(8)).map(([t, f]) => [t, t > 17 && t < 18 ? 11 : f]); // rep 2 spikes to 11 kg (> +20 %)
  const over = analyzeRehabSet(s, { target: 8 });
  assert.deepEqual(over.overshoots, [1]);
  assert.ok(over.reps[1].flags.includes('overshoot'));
  // a spike just after the rest cue (rep 2 pull ends at 25 s) is not an overshoot: same window as the live tone
  const late = analyzeRehabSet(synthSet(Array(6).fill(8)).concat([[25.4, 11]]), { target: 8 });
  assert.deepEqual(late.overshoots, []);

  // 1.5 kg target is below the CF 2 kg "active" floor but still analysed
  const tiny = analyzeRehabSet(synthSet(Array(6).fill(1.5)), { target: 1.5 });
  assert.equal(tiny.hits, 6);
  assert.ok(tiny.reps.every((r) => !r.flags.includes('no-pull')));

  // stopped early (sharp pain after 2 reps)
  const part = analyzeRehabSet(synthSet([8, 8]), { target: 8, repsCompleted: 2 });
  assert.equal(part.completed, 2);
  assert.equal(part.allHit, false);

  // warm-up protocol: 3 reps
  const wp = { ...P, reps: 3 };
  assert.equal(analyzeRehabSet(synthSet([4, 4, 4], { protocol: wp }), { target: 4, protocol: wp }).allHit, true);
});

test('summarizeRehabSession uses the per-set answers', () => {
  const work = (o) => ({ kind: 'work', repsCompleted: 6, repsHit: 6, allHit: true, pain: 1, ...o });
  const s = summarizeRehabSession([{ kind: 'warmup', repsCompleted: 3, allHit: true }, work(), work({ pain: 2 }), work()]);
  assert.deepEqual(s, { planned: 18, completed: 18, repsHit: 18, allHit: true, maxPain: 2, sharp: false, workSetsDone: 3 });
  const edited = summarizeRehabSession([work(), work({ allHit: false, repsHit: 5 }), work()]);
  assert.equal(edited.allHit, false);
  assert.equal(edited.repsHit, 17);
  const short = summarizeRehabSession([work(), work({ sharp: true, repsCompleted: 2, repsHit: 2, allHit: false, pain: 6 })]);
  assert.equal(short.workSetsDone, 2);
  assert.equal(short.sharp, true);
  assert.equal(short.maxPain, 6);
  // a working set aborted in its countdown (0 reps) is not a set done
  const aborted = summarizeRehabSession([{ kind: 'warmup', repsCompleted: 3, allHit: true }, work({ repsCompleted: 0, repsHit: 0, allHit: false, pain: 0 })]);
  assert.equal(aborted.workSetsDone, 0);
  assert.equal(summarizeRehabSession([work({ repsCompleted: 1, repsHit: 1, allHit: false })]).workSetsDone, 1);
});

test('simulated rehab sessions through the full pipeline', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const { sets, summary, decision } = runSimulatedRehabSession(seed, { target: 8, pains: [1, 2, 1] });
    assert.equal(sets.length, 4);
    assert.equal(sets[0].kind, 'warmup');
    assert.equal(sets[0].target, 4);
    assert.equal(sets[0].analysis.completed, 3);
    assert.equal(summary.planned, 18);
    assert.ok(summary.repsHit >= 16, `seed ${seed}: ${summary.repsHit}`);
    if (summary.allHit) assert.equal(decision.action, 'raise');
  }
  const over = runSimulatedRehabSession(2, { target: 10, overshoot: { set: 0, rep: 3 } });
  assert.deepEqual(over.sets[1].analysis.overshoots, [3]);

  const sharp = runSimulatedRehabSession(4, { target: 8, pains: [1, 6], sharpAt: { set: 1, rep: 2 } });
  assert.equal(sharp.sets.length, 3, 'remaining sets skipped');
  assert.equal(sharp.sets[2].repsCompleted, 2);
  assert.equal(sharp.decision.action, 'drop');
  assert.equal(sharp.decision.target, 7);
  assert.equal(runSimulatedRehabSession(4, { target: 8, pains: [1, 6], sharpAt: { set: 1, rep: 2 }, prevDrops: 1 }).decision.action, 'stop');
});

test('CSV has rehab rows', () => {
  const { sets } = runSimulatedRehabSession(1, { target: 6 });
  const rec = {
    id: 'r1', type: 'rehab-session', createdAt: 0, blockId: 'b1', sessionIndex: 2, meta: { name: 'A', hand: 'L' },
    sets: sets.map((s) => ({ kind: s.kind, target: s.target, protocol: s.protocol, samples: s.samples, repsCompleted: s.repsCompleted, pain: s.pain, sharp: s.sharp })),
  };
  const lines = recordsToCSV([rec, { id: 'b1', type: 'rehab-block', createdAt: 0 }]).trim().split('\n');
  assert.equal(lines.length, 1 + 3 + 18);
  const head = lines[0].split(',');
  assert.deepEqual(head, CSV_HEADER);
  const row = lines[1].split(',');
  assert.equal(row[head.indexOf('type')], 'rehab-rep');
  assert.equal(row[head.indexOf('set')], 'W');
  assert.equal(row[head.indexOf('session')], '3');
  assert.equal(lines[4].split(',')[head.indexOf('set')], '1');
});

test('otherHandNext: uninjured hand during rehab rests', async () => {
  const { otherHandNext, OTHER_HAND } = await import('../site/js/core.js');
  const P = OTHER_HAND.protocol;
  const set = (repsHit, repsCompleted = P.reps) => ({ kind: 'other', protocol: P, repsCompleted, repsHit });
  assert.equal(otherHandNext(20, [{ kind: 'work', repsCompleted: 6, repsHit: 6 }]).action, null, 'no other-hand sets');
  assert.equal(otherHandNext(20, [set(7, 0)]).action, null, 'a set aborted in its countdown does not count');
  const up = otherHandNext(20, [set(7), set(7), set(7)]);
  assert.deepEqual([up.action, up.target, up.hit, up.planned], ['raise', 21, 21, 21]);
  assert.equal(otherHandNext(20, [set(7), set(5)]).action, 'repeat');
  const down = otherHandNext(20, [set(2), set(3)]);
  assert.deepEqual([down.action, down.target], ['drop', 19]);
  assert.equal(otherHandNext(1, [set(0)]).target, 1, 'floor at minTarget');
  assert.equal(otherHandNext(20, [set(7)], { handRaise: 2.5 }).target, 21, 'own raise (OTHER_HAND), not a Max strength setting');
});
