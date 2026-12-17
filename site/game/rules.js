// Route game rules. Pure: no DOM or browser APIs, so Node can test it (test/game.test.mjs).
// Force is a fraction of the climber's max (0 = hands off, 1 = max). Times are seconds of route
// clock, which the screen only advances while the scale's signal is live.
//
// Grip and pump are game fiction, tuned for feel. They are not a physiological model.

export const TUNING = Object.freeze({
  bandHalf: 0.05, // the band is target ± 5 % of max
  perfectHalf: 0.02, // within ± 2 % of target scores full marks
  settle: 0.8, // s at the start of each hold that isn't scored: reaction time plus scale lag
  lead: 4, // s of countdown on the start jug before the first hold
  gripDrain: 0.3, // grip lost per s outside the band (about 3 s off and you fall)
  gripRegen: 0.12, // grip back per s in the band or on a jug
  pumpFrom: 0.35, // pump builds while pulling above this fraction of max
  pumpRate: 0.35, // pump per s per unit of force above pumpFrom (65 % for 5 s ≈ half pumped)
  pumpRecover: 0.1, // pump shed per s on a jug
  pumpDrain: 1.5, // when fully pumped, grip drains (1 + this) × faster
  stars: Object.freeze([0.6, 0.75, 0.88]), // route accuracy for 1, 2, 3 stars
  maxWindow: 1, // s: max is the best 1 s mean, so a single spiky packet can't set it
});

// The first crag. Each hold is a prescription: hold `from`→`to` (fractions of max) for `secs`.
// `rest` is the jug after it. `wave` makes the target sway by ± that much over `period` s.
export const CRAGS = Object.freeze([
  {
    id: 'quarry',
    name: 'The Quarry',
    blurb: 'Short routes to learn the feel of the band.',
    routes: [
      { id: 'q1', name: 'First Steps', holds: [{ from: 0.2, secs: 10, rest: 8 }, { from: 0.25, secs: 10, rest: 8 }, { from: 0.2, secs: 10 }] },
      { id: 'q2', name: 'Slab Dance', holds: [{ from: 0.15, to: 0.3, secs: 12, rest: 6 }, { from: 0.3, secs: 8, rest: 6 }, { from: 0.3, to: 0.15, secs: 12, rest: 6 }, { from: 0.25, secs: 10 }] },
      { id: 'q3', name: 'Long Haul', holds: [{ from: 0.2, secs: 15, rest: 5 }, { from: 0.2, secs: 15, rest: 5 }, { from: 0.2, secs: 15, rest: 5 }, { from: 0.2, secs: 15 }] },
      { id: 'q4', name: 'Pocket Line', holds: [{ from: 0.4, secs: 7, rest: 6 }, { from: 0.3, secs: 10, rest: 6 }, { from: 0.45, secs: 7, rest: 6 }, { from: 0.35, secs: 10, rest: 6 }, { from: 0.5, secs: 5 }] },
      { id: 'q5', name: 'Swing Low', holds: [{ from: 0.3, secs: 12, wave: 0.06, period: 6, rest: 6 }, { from: 0.4, secs: 10, wave: 0.08, period: 5, rest: 6 }, { from: 0.3, to: 0.5, secs: 10, rest: 6 }, { from: 0.35, secs: 12, wave: 0.1, period: 4 }] },
      { id: 'q6', name: 'The Crux', holds: [{ from: 0.3, secs: 10, rest: 8 }, { from: 0.5, secs: 7, rest: 8 }, { from: 0.65, secs: 5, rest: 10 }, { from: 0.4, secs: 10, rest: 8 }, { from: 0.55, secs: 7 }] },
    ],
  },
]);

export const allRoutes = () => CRAGS.flatMap((c) => c.routes.map((r) => ({ ...r, crag: c.id })));
export const findRoute = (id) => allRoutes().find((r) => r.id === id) || null;

/** Difficulty 1–5 from the hardest target and total time under load (for the dots on the route card). */
export function routeGrade(route) {
  const peak = Math.max(...route.holds.map((h) => Math.max(h.from, h.to ?? h.from) + (h.wave || 0)));
  const work = route.holds.reduce((a, h) => a + h.secs, 0);
  return Math.max(1, Math.min(5, Math.round(peak * 6 + work / 40)));
}

/** The route's timeline: start jug, then hold / jug / hold … ending on the last hold. */
export function timeline(route) {
  const out = [{ kind: 'start', start: 0, end: TUNING.lead }];
  let t = TUNING.lead;
  route.holds.forEach((h, i) => {
    out.push({ kind: 'hold', index: i, start: t, end: t + h.secs, from: h.from, to: h.to ?? h.from, wave: h.wave || 0, period: h.period || 5 });
    t += h.secs;
    if (i < route.holds.length - 1) {
      out.push({ kind: 'rest', index: i, start: t, end: t + (h.rest ?? 6) });
      t += h.rest ?? 6;
    }
  });
  return out;
}
export const duration = (tl) => tl[tl.length - 1].end;

export function phaseAt(tl, t) {
  for (const p of tl) if (t < p.end) return p;
  return tl[tl.length - 1];
}

/** Target (fraction of max) during a hold phase at time t. */
export function targetAt(p, t) {
  const k = Math.min(1, Math.max(0, (t - p.start) / (p.end - p.start)));
  const base = p.from + (p.to - p.from) * k;
  return base + (p.wave ? p.wave * Math.sin((2 * Math.PI * (t - p.start)) / p.period) : 0);
}

/** Accuracy of one moment: 1 inside the perfect zone, falling to 0 at the band edge, 0 outside. */
export function accuracyOf(err) {
  const e = Math.abs(err);
  if (e <= TUNING.perfectHalf) return 1;
  if (e > TUNING.bandHalf) return 0;
  return 1 - (e - TUNING.perfectHalf) / (TUNING.bandHalf - TUNING.perfectHalf);
}

export function newRun(route) {
  const tl = timeline(route);
  return {
    route: route.id, tl, t: 0, grip: 1, pump: 0, inBand: false, done: false, fell: false,
    holds: route.holds.map(() => ({ scored: 0, sum: 0, inside: 0, perfect: 0 })),
    peak: 0, newMax: false, _win: [],
  };
}

/**
 * Advance a run by dt seconds with force f (fraction of max). Mutates `run`; returns events for
 * sound and effects: hold, rest, tick (last 3 s of a phase), lock / slip (entering / leaving the
 * band), holdDone, fell, top, newMax.
 */
export function step(run, dt, f) {
  const ev = [];
  if (run.done || dt <= 0) return ev;
  const t0 = run.t;
  const end = duration(run.tl);
  run.t = Math.min(end, run.t + dt);
  const p = phaseAt(run.tl, run.t);
  const before = phaseAt(run.tl, t0);
  if (p !== before) {
    if (before.kind === 'hold') ev.push({ type: 'holdDone', index: before.index, accuracy: holdAccuracy(run.holds[before.index]) });
    ev.push({ type: p.kind, index: p.index });
  }
  // countdown ticks in the last 3 s of every phase
  for (let s = 3; s >= 1; s--) if (p.end - t0 > s && p.end - run.t <= s) ev.push({ type: 'tick', n: s, kind: p.kind });

  // 1 s rolling mean of force: a hold above 100 % means the max was too low
  run._win.push([run.t, f]);
  while (run._win.length && run.t - run._win[0][0] > TUNING.maxWindow) run._win.shift();
  if (run._win.length && run.t - run._win[0][0] >= TUNING.maxWindow * 0.8) {
    const m = run._win.reduce((a, x) => a + x[1], 0) / run._win.length;
    if (m > run.peak) run.peak = m;
    if (m > 1 && !run.newMax) { run.newMax = true; ev.push({ type: 'newMax', peak: m }); }
  }

  if (p.kind === 'hold') {
    const h = run.holds[p.index];
    const err = f - targetAt(p, run.t);
    const inside = Math.abs(err) <= TUNING.bandHalf;
    const settling = run.t - p.start < TUNING.settle;
    if (inside !== run.inBand && !settling) ev.push({ type: inside ? 'lock' : 'slip' });
    if (!settling || inside) run.inBand = inside;
    run.pump = Math.min(1, run.pump + TUNING.pumpRate * Math.max(0, f - TUNING.pumpFrom) * dt);
    if (!settling) {
      const a = accuracyOf(err);
      h.scored += dt;
      h.sum += a * dt;
      if (inside) h.inside += dt;
      if (a === 1) h.perfect += dt;
      if (inside) run.grip = Math.min(1, run.grip + TUNING.gripRegen * dt);
      else run.grip = Math.max(0, run.grip - TUNING.gripDrain * (1 + TUNING.pumpDrain * run.pump) * dt);
    }
  } else {
    run.inBand = false;
    run.pump = Math.max(0, run.pump - TUNING.pumpRecover * dt);
    run.grip = Math.min(1, run.grip + TUNING.gripRegen * dt);
  }

  if (run.grip <= 0) {
    run.done = run.fell = true;
    ev.push({ type: 'fell', index: p.index });
  } else if (run.t >= end) {
    run.done = true;
    if (p.kind === 'hold') ev.push({ type: 'holdDone', index: p.index, accuracy: holdAccuracy(run.holds[p.index]) });
    ev.push({ type: 'top' });
  }
  return ev;
}

export const holdAccuracy = (h) => (h.scored > 0 ? h.sum / h.scored : 0);

/** Route result. Accuracy is time-weighted over every scored second; a fall earns no stars. */
export function result(run) {
  const scored = run.holds.reduce((a, h) => a + h.scored, 0);
  const accuracy = scored > 0 ? run.holds.reduce((a, h) => a + h.sum, 0) / scored : 0;
  const stars = run.fell ? 0 : TUNING.stars.filter((s) => accuracy >= s).length;
  const reached = run.holds.filter((h) => h.scored > 0).length;
  return {
    route: run.route, accuracy, stars, fell: run.fell, reached, holds: run.holds.map(holdAccuracy),
    score: Math.round(run.holds.reduce((a, h) => a + h.sum * 10 + h.perfect * 5, 0)),
    peak: run.peak, newMax: run.newMax,
  };
}

/** Max from a calibration pull: the best 1 s rolling mean of [t, kg] samples. */
export function calibrateMax(samples, window = TUNING.maxWindow) {
  let best = 0, j = 0, sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i][1];
    while (samples[i][0] - samples[j][0] > window) sum -= samples[j++][1];
    if (samples[i][0] - samples[j][0] >= window * 0.6) best = Math.max(best, sum / (i - j + 1));
  }
  return best;
}

/** Route unlocking: the first route of each crag is open; the next opens once the previous has a star. */
export function unlocked(progress, crag) {
  const open = new Set();
  crag.routes.forEach((r, i) => {
    if (i === 0 || (progress[crag.routes[i - 1].id]?.stars || 0) > 0) open.add(r.id);
  });
  return open;
}

/** Merge a result into saved progress, keeping the best stars and accuracy. */
export function record(progress, res) {
  const old = progress[res.route] || { stars: 0, accuracy: 0, score: 0, climbs: 0 };
  return {
    ...progress,
    [res.route]: {
      stars: Math.max(old.stars, res.stars),
      accuracy: res.fell ? old.accuracy : Math.max(old.accuracy, res.accuracy),
      score: res.fell ? old.score : Math.max(old.score, res.score),
      climbs: old.climbs + 1,
    },
  };
}

/** Warm-up before a max pull: four pulls by feel, 5 s on, 10 s off. No targets, because there is no max yet. */
export const WARMUP = Object.freeze([
  { label: 'Easy', secs: 5, rest: 10 },
  { label: 'Moderate', secs: 5, rest: 10 },
  { label: 'Firm', secs: 5, rest: 10 },
  { label: 'Strong', secs: 5, rest: 0 },
]);

/** Demo pilot for tests and ?sim=1: aims slightly ahead at the target, lets go on jugs. */
export function pilot(run, lookahead = 0.25) {
  const p = phaseAt(run.tl, Math.min(duration(run.tl), run.t + lookahead));
  return p.kind === 'hold' ? targetAt(p, run.t + lookahead) : 0;
}
