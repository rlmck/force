// Route game rules. Pure: no DOM or browser APIs, so Node can test it (test/game.test.mjs).
// Force is a fraction of the climber's max (0 = hands off, 1 = max). Times are seconds of route
// clock, which the screen only advances while the scale's signal is live.
//
// Grip, pump and every hold type's numbers are game tuning for feel. They are not a physiological
// model, and they still need checking on the real scale.

import { PORTLAND_CRAGS } from './crags.js';

export const TUNING = Object.freeze({
  perfectHalf: 0.02, // within ± 2 % of target scores full marks (less on narrow bands)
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
  dynoWindow: 0.5, // s: a dyno counts your best half-second, enough for 4 readings at 8 Hz
  dynoMiss: 0.4, // grip lost for a dyno that never reaches the mark
});

/**
 * Hold types. `half` is the band's half-width (fraction of max). `hidden` hides the target and
 * your trace after `reveal` s, so you hold by feel; hidden holds neither drain grip nor make the
 * out-of-band sound, because either would give the answer away.
 */
export const HOLD_TYPES = Object.freeze({
  edge: Object.freeze({ label: 'Edge', half: 0.05, blurb: 'Hold the line.' }),
  crimp: Object.freeze({ label: 'Crimp', half: 0.035, blurb: 'A narrow band. Short and precise.' }),
  sloper: Object.freeze({ label: 'Sloper', half: 0.07, drift: 0.08, blurb: 'A wide band that wanders. Follow it.' }),
  blind: Object.freeze({ label: 'Blind', half: 0.05, hidden: true, reveal: 2, blurb: 'The line vanishes after 2 s. Hold it by feel.' }),
  dyno: Object.freeze({ label: 'Dyno', half: 0.05, blurb: 'Burst up to the mark, stick it, let go.' }),
  match: Object.freeze({ label: 'Match', half: 0.05, hidden: true, reveal: 0, blurb: 'Pull what you pulled on an earlier hold, from memory.' }),
});

// Holds: `from`→`to` (fractions of max) for `secs`; `rest` is the jug after it. `wave` sways the
// target by ± that much over `period` s. A match hold's `ref` is the hold whose force you repeat.
const E = (from, secs, rest, more) => ({ type: 'edge', from, secs, rest, ...more });
export const CRAGS = Object.freeze([
  {
    id: 'quarry',
    name: 'The Quarry',
    blurb: 'Edges. Learn the feel of the band.',
    routes: [
      { id: 'q1', name: 'First Steps', holds: [E(0.2, 13, 8), E(0.25, 13, 8), E(0.2, 13)] },
      { id: 'q2', name: 'Slab Dance', holds: [E(0.15, 10, 6, { to: 0.3 }), E(0.3, 8, 6), E(0.3, 10, 6, { to: 0.15 }), E(0.25, 10)] },
      { id: 'q3', name: 'Long Haul', holds: [E(0.2, 15, 5), E(0.2, 15, 5), E(0.2, 15)] },
      { id: 'q4', name: 'Pocket Line', holds: [E(0.4, 7, 5), E(0.3, 8, 5), E(0.45, 7, 5), E(0.35, 8, 5), E(0.5, 5)] },
      { id: 'q5', name: 'Swing Low', holds: [E(0.3, 10, 6, { wave: 0.06, period: 6 }), E(0.4, 10, 6, { wave: 0.08, period: 5 }), E(0.3, 9, 6, { to: 0.5 }), E(0.35, 10, 0, { wave: 0.1, period: 4 })] },
      { id: 'q6', name: 'The Crux', holds: [E(0.3, 10, 5), E(0.5, 7, 6), E(0.65, 5, 6), E(0.4, 8, 4), E(0.55, 6)] },
    ],
  },
  {
    id: 'gully',
    name: 'Slate Gully',
    blurb: 'New holds. Each route brings one in.',
    routes: [
      { id: 'g1', name: 'Sloper Street', holds: [{ type: 'sloper', from: 0.3, secs: 12, rest: 4 }, { type: 'sloper', from: 0.35, secs: 10, rest: 4 }, { type: 'sloper', from: 0.3, secs: 12, rest: 4 }, { type: 'sloper', from: 0.4, secs: 10 }] },
      { id: 'g2', name: 'Lights Out', holds: [E(0.25, 10, 5), { type: 'blind', from: 0.25, secs: 12, rest: 5 }, E(0.35, 8, 5), { type: 'blind', from: 0.35, secs: 12 }] },
      { id: 'g3', name: 'Jump Start', holds: [{ type: 'dyno', from: 0.6, secs: 3, rest: 3 }, E(0.3, 10, 5), { type: 'dyno', from: 0.7, secs: 3, rest: 3 }, E(0.35, 10, 5), { type: 'dyno', from: 0.75, secs: 3, rest: 3 }, { type: 'sloper', from: 0.3, secs: 10 }] },
      { id: 'g4', name: 'Echo', holds: [E(0.3, 8, 5), E(0.45, 8, 5), { type: 'match', ref: 0, from: 0.3, secs: 12, rest: 5 }, { type: 'match', ref: 1, from: 0.45, secs: 12 }] },
      { id: 'g5', name: 'Gully Top', holds: [{ type: 'sloper', from: 0.3, secs: 10, rest: 5 }, { type: 'crimp', from: 0.5, secs: 6, rest: 5 }, { type: 'blind', from: 0.35, secs: 10, rest: 5 }, { type: 'dyno', from: 0.7, secs: 3, rest: 4 }, { type: 'match', ref: 0, from: 0.3, secs: 10 }] },
    ],
  },
]);

// ---- Portland ------------------------------------------------------------------------------------
// The real crags and classic climbs (crags.js). Each climb's holds are made from its grade: harder
// grades pull a bigger share of your max, crimps come in on the walls, slopers on the slabs, and
// from 6b+ the crux is a dyno. No blind or match holds here.

const GRADES = ['3', '3+', '4a', '4b', '4c', '5a', '5b', '5c', '6a', '6a+', '6b', '6b+', '6c', '6c+', '7a', '7a+', '7b', '7b+', '7c'];
/** A sport grade as 0 (3) to 1 (7c). */
export const gradeLevel = (g) => Math.max(0, GRADES.indexOf(g)) / (GRADES.length - 1);
const seedOf = (s) => [...s].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7);
const round20 = (x) => Math.round(x * 20) / 20; // to the nearest 5 %

/** Fit holds to about a minute: trim the longest if even 3 s rests overrun, then share the rest out. */
function fitMinute(holds, secs = 60) {
  const minRests = 3 * (holds.length - 1);
  while (TUNING.lead + holds.reduce((a, h) => a + h.secs, 0) + minRests > secs + 3) holds.reduce((m, h) => (h.secs > m.secs ? h : m)).secs--;
  const work = holds.reduce((a, h) => a + h.secs, 0);
  const restEach = Math.min(8, Math.max(3, Math.round((secs - TUNING.lead - work) / (holds.length - 1))));
  holds.forEach((h, i) => { if (i < holds.length - 1) h.rest = restEach; });
  return holds;
}

/** A minute-long climb for a real route, from its grade and the crag's style (slab, wall or steep). */
export function climbFromGrade(id, grade, style = 'wall') {
  const d = gradeLevel(grade);
  const r = mulberry32(seedOf(id));
  const base = 0.18 + d * 0.36;
  const n = d < 0.3 ? 4 : 5;
  const crux = 1 + Math.floor(r() * (n - 2));
  const holds = [];
  for (let i = 0; i < n; i++) {
    const roll = r();
    let type = style === 'slab' ? (roll < 0.5 ? 'sloper' : 'edge') : style === 'steep' ? (roll < 0.4 ? 'crimp' : 'edge') : (roll < 0.25 ? 'crimp' : roll < 0.45 ? 'sloper' : 'edge');
    if (d < 0.3 && type === 'crimp') type = 'edge';
    let from = base + (r() - 0.5) * 0.08;
    if (i === crux) {
      if (d >= 0.55) { type = 'dyno'; from = Math.min(0.8, base + 0.25); } else { type = d > 0.35 ? 'crimp' : 'edge'; from = base + 0.1; }
    }
    if (type === 'sloper') from = Math.max(0.2, from);
    from = round20(Math.max(0.12, from));
    const extra = style === 'steep' ? 2 : 0;
    const secs = type === 'dyno' ? 3 : type === 'crimp' ? 6 + Math.floor(r() * 2) : type === 'sloper' ? 10 + Math.floor(r() * 3) + extra : 9 + Math.floor(r() * 3) + extra;
    const h = { type, from, secs };
    if (i === n - 1 && type === 'edge' && d > 0.5) h.to = round20(Math.min(0.8, from + 0.08));
    holds.push(h);
  }
  return fitMinute(holds);
}

// Areas (Blacknor) hold sectors (Blacknor Beach, Blacknor South); a crag with no sectors is its own
// one sector. Route ids are per sector, so they stay put if sectors move between areas.
export const PORTLAND = Object.freeze(PORTLAND_CRAGS.map((c) => {
  const sectors = (c.sectors || [{ ...c, name: c.name }]).map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, spot: !!s.spot, shift: s.shift || 0, maxH: s.maxH ?? null, style: s.style || c.style, climbs: s.climbs }));
  return Object.freeze({
    id: c.id, name: c.name, blurb: c.blurb, access: c.access, lat: c.lat, lon: c.lon, faces: c.faces,
    sectors: sectors.map(({ climbs, ...s }) => s),
    routes: sectors.flatMap((s) => s.climbs.map(([name, grade, stars], i) => ({ id: `${s.id}-${i + 1}`, name, grade, ukcStars: stars, sector: s.id, holds: climbFromGrade(`${s.id}-${i + 1}`, grade, s.style) }))),
  });
}));

export const allRoutes = () => [...PORTLAND, ...CRAGS].flatMap((c) => c.routes.map((r) => ({ ...r, crag: c.id })));
export const cragOf = (id) => PORTLAND.find((c) => c.routes.some((r) => r.id === id)) || CRAGS.find((c) => c.routes.some((r) => r.id === id)) || null;
export const routeSeconds = (route) => TUNING.lead + route.holds.reduce((a, h, i) => a + h.secs + (i < route.holds.length - 1 ? h.rest ?? 6 : 0), 0);
const typeOf = (h) => HOLD_TYPES[h.type] || HOLD_TYPES.edge;

/** Difficulty 1–5 from the hardest target, how many hold types and time under load (dots on the card). */
export function routeGrade(route) {
  const peak = Math.max(...route.holds.map((h) => Math.max(h.from, h.to ?? h.from) + (h.wave || 0)));
  const work = route.holds.reduce((a, h) => a + h.secs, 0);
  const kinds = new Set(route.holds.map((h) => h.type || 'edge')).size;
  return Math.max(1, Math.min(5, Math.round(peak * 5 + work / 40 + (kinds - 1) * 0.3)));
}

/** The route's timeline: start jug, then hold / jug / hold … ending on the last hold. */
export function timeline(route) {
  const out = [{ kind: 'start', start: 0, end: TUNING.lead }];
  let t = TUNING.lead;
  route.holds.forEach((h, i) => {
    const ty = typeOf(h);
    out.push({
      kind: 'hold', index: i, type: h.type || 'edge', start: t, end: t + h.secs, from: h.from, to: h.to ?? h.from,
      wave: h.wave || 0, period: h.period || 5, half: ty.half, drift: h.drift ?? ty.drift ?? 0,
      hidden: !!ty.hidden, reveal: ty.reveal ?? 0, ref: h.ref ?? null, phi: (i * 2.399) % (Math.PI * 2),
    });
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

/**
 * Target (fraction of max) during a hold phase at time t. A match hold's target is what you
 * actually held on its `ref` hold, so it needs the run; without one it falls back to `from`.
 */
export function targetAt(p, t, run = null) {
  if (p.type === 'match') return run?.matchTargets?.[p.index] ?? p.from;
  const s = t - p.start;
  const k = Math.min(1, Math.max(0, s / (p.end - p.start)));
  let v = p.from + (p.to - p.from) * k;
  if (p.wave) v += p.wave * Math.sin((2 * Math.PI * s) / p.period);
  // sloper drift: two slow sines so it wanders without feeling like a metronome; zero at the start
  if (p.drift) v += (p.drift * (0.6 * Math.sin((2 * Math.PI * s) / 7 + p.phi) + 0.4 * Math.sin((2 * Math.PI * s) / 3.3 + p.phi * 1.7) - (0.6 * Math.sin(p.phi) + 0.4 * Math.sin(p.phi * 1.7)))) / 1.6;
  return v;
}

/** Whether the target and your trace are hidden at time t (blind holds after their reveal, match holds throughout). */
export const isHidden = (p, t) => p.kind === 'hold' && p.hidden && t < p.end && t >= p.start + p.reveal;

/** Accuracy of one moment: 1 inside the perfect zone, falling to 0 at the band edge, 0 outside. */
export function accuracyOf(err, half = 0.05) {
  const e = Math.abs(err);
  const perfect = Math.min(TUNING.perfectHalf, half * 0.4);
  if (e <= perfect) return 1;
  if (e > half) return 0;
  return 1 - (e - perfect) / (half - perfect);
}

/** Dyno accuracy from your best half-second against the mark: short is worse than a little over. */
export function dynoAccuracy(best, mark) {
  const d = best - mark;
  if (d >= -0.02 && d <= 0.08) return 1;
  if (d < -0.02) return Math.max(0, 1 - (-d - 0.02) / 0.13);
  return Math.max(0, 1 - (d - 0.08) / 0.12);
}

export function newRun(route) {
  const tl = timeline(route);
  return {
    route: route.id, tl, t: 0, grip: 1, pump: 0, inBand: false, done: false, fell: false,
    holds: route.holds.map(() => ({ scored: 0, sum: 0, inside: 0, perfect: 0, force: 0, best: 0, stuck: false })),
    matchTargets: {}, peak: 0, newMax: false, _win: [], _dyno: [],
  };
}

/** The mean force you held over a hold's scored time (what a match hold repeats). */
export const holdForce = (h) => (h.scored > 0 ? h.force / h.scored : null);

function finishHold(run, p, ev) {
  const h = run.holds[p.index];
  if (p.type === 'dyno') {
    const a = dynoAccuracy(h.best, p.from);
    h.scored = p.end - p.start;
    h.sum = a * h.scored;
    h.perfect = a === 1 ? h.scored : 0;
    if (!h.stuck) run.grip = Math.max(0, run.grip - TUNING.dynoMiss);
  }
  ev.push({ type: 'holdDone', index: p.index, holdType: p.type, accuracy: holdAccuracy(h) });
}

/**
 * Advance a run by dt seconds with force f (fraction of max). Mutates `run`; returns events for
 * sound and effects: hold, rest, tick (last 3 s of a phase), lock / slip (entering / leaving the
 * band), stick (a dyno reached its mark), holdDone, fell, top, newMax.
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
    if (before.kind === 'hold') finishHold(run, before, ev);
    if (p.kind === 'hold' && p.type === 'match') run.matchTargets[p.index] = holdForce(run.holds[p.ref]) ?? p.from;
    if (p.kind === 'hold' && p.type === 'dyno') run._dyno = [];
    ev.push({ type: p.kind, index: p.index, holdType: p.type });
  }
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
    run.pump = Math.min(1, run.pump + TUNING.pumpRate * Math.max(0, f - TUNING.pumpFrom) * dt);
    if (p.type === 'dyno') {
      // best half-second mean; scored when the hold ends
      run._dyno.push([run.t, f]);
      while (run.t - run._dyno[0][0] > TUNING.dynoWindow) run._dyno.shift();
      if (run.t - run._dyno[0][0] >= TUNING.dynoWindow * 0.8) {
        const m = run._dyno.reduce((a, x) => a + x[1], 0) / run._dyno.length;
        h.best = Math.max(h.best, m);
        if (!h.stuck && m >= p.from - 0.02) { h.stuck = true; ev.push({ type: 'stick', index: p.index }); }
      }
      run.inBand = h.stuck;
    } else {
      const err = f - targetAt(p, run.t, run);
      const inside = Math.abs(err) <= p.half;
      const settling = run.t - p.start < TUNING.settle;
      if (inside !== run.inBand && !settling && !p.hidden) ev.push({ type: inside ? 'lock' : 'slip' });
      if (!settling || inside) run.inBand = inside;
      if (!settling) {
        const a = accuracyOf(err, p.half);
        h.scored += dt;
        h.sum += a * dt;
        h.force += f * dt;
        if (inside) h.inside += dt;
        if (a === 1) h.perfect += dt;
        if (inside || p.hidden) run.grip = Math.min(1, run.grip + TUNING.gripRegen * dt);
        else run.grip = Math.max(0, run.grip - TUNING.gripDrain * (1 + TUNING.pumpDrain * run.pump) * dt);
      }
    }
  } else {
    run.inBand = false;
    run.pump = Math.max(0, run.pump - TUNING.pumpRecover * dt);
    run.grip = Math.min(1, run.grip + TUNING.gripRegen * dt);
  }

  if (run.t >= end && p.kind === 'hold' && !run.done && run.grip > 0) finishHold(run, p, ev);
  if (run.grip <= 0) {
    run.done = run.fell = true;
    ev.push({ type: 'fell', index: p.index });
  } else if (run.t >= end) {
    run.done = true;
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

/**
 * Route unlocking: a route opens once the one before it has a star. A crag's first route opens
 * once the previous crag's last route has a star.
 */
export function unlocked(progress, crag) {
  const open = new Set();
  const ci = CRAGS.findIndex((c) => c.id === crag.id);
  const prevLast = ci > 0 ? CRAGS[ci - 1].routes.at(-1).id : null;
  crag.routes.forEach((r, i) => {
    const gate = i === 0 ? prevLast : crag.routes[i - 1].id;
    if (!gate || (progress[gate]?.stars || 0) > 0) open.add(r.id);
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

// ---- the weekly route ----------------------------------------------------------------------------
// One generated route per ISO week, the same for everyone because it's seeded by the week.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** ISO 8601 week of a date (weeks start Monday; week 1 holds the year's first Thursday), in UTC. */
export function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return { year, week };
}
/** Milliseconds until the next Monday 00:00 UTC, when the weekly route changes. */
export function weekEndsIn(date) {
  const day = date.getUTCDay() || 7;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 8 - day) - date.getTime();
}

const NAMES_A = ['Grey', 'Lichen', 'Raven', 'Hollow', 'Flint', 'Mossy', 'Salt', 'Iron', 'Quiet', 'Storm', 'Amber', 'Bone', 'Wind', 'Cobalt'];
const NAMES_B = ['Arête', 'Groove', 'Slab', 'Wall', 'Corner', 'Prow', 'Crack', 'Roof', 'Rib', 'Chimney', 'Buttress', 'Scoop'];
export const WEEKLY_SECS = 60;

export function weeklyRoute(year, week) {
  const r = mulberry32(year * 100 + week);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const between = (a, b) => Math.round((a + r() * (b - a)) * 20) / 20; // to the nearest 5 %
  // five holds, at least three types, never two dynos in a row; a match repeats an earlier edge or sloper
  const pool = ['edge', 'edge', 'crimp', 'sloper', 'sloper', 'dyno'];
  const holds = [];
  for (let i = 0; i < 5; i++) {
    let type = i === 0 ? pick(['edge', 'sloper']) : pick(pool);
    const refs = holds.map((h, k) => (h.type === 'edge' || h.type === 'sloper' ? k : -1)).filter((k) => k >= 0);
    if (type === 'match' && !refs.length) type = 'edge';
    if (type === 'dyno' && holds.at(-1)?.type === 'dyno') type = 'edge';
    const h = { type };
    if (type === 'edge') Object.assign(h, { from: between(0.2, 0.5), secs: 8 + Math.floor(r() * 3) });
    if (type === 'crimp') Object.assign(h, { from: between(0.35, 0.6), secs: 5 + Math.floor(r() * 2) });
    if (type === 'sloper') Object.assign(h, { from: between(0.25, 0.4), secs: 10 + Math.floor(r() * 3) });
    if (type === 'blind') Object.assign(h, { from: between(0.2, 0.4), secs: 10 + Math.floor(r() * 3) });
    if (type === 'dyno') Object.assign(h, { from: between(0.55, 0.75), secs: 3 });
    if (type === 'match') { const ref = pick(refs); Object.assign(h, { ref, from: holds[ref].from, secs: 10 }); }
    holds.push(h);
  }
  // at least three types: swap repeated holds, from the end, for whichever of sloper, crimp and edge is missing
  for (const type of ['sloper', 'crimp', 'edge']) {
    if (new Set(holds.map((h) => h.type)).size >= 3 || holds.some((h) => h.type === type)) continue;
    const count = (t) => holds.filter((h) => h.type === t).length;
    const i = holds.findLastIndex((h) => h.type !== 'dyno' && count(h.type) > 1);
    if (i >= 0) holds[i] = type === 'sloper' ? { type, from: between(0.25, 0.4), secs: 10 } : type === 'crimp' ? { type, from: between(0.35, 0.6), secs: 6 } : { type, from: between(0.2, 0.5), secs: 9 };
  }
  fitMinute(holds, WEEKLY_SECS);
  return { id: `w${year}-${String(week).padStart(2, '0')}`, name: `${pick(NAMES_A)} ${pick(NAMES_B)}`, weekly: { year, week }, holds };
}
export const thisWeeksRoute = (date = new Date()) => { const { year, week } = isoWeek(date); return weeklyRoute(year, week); };

export function findRoute(id) {
  const m = /^w(\d{4})-(\d{2})$/.exec(id || '');
  if (m) return weeklyRoute(Number(m[1]), Number(m[2]));
  return allRoutes().find((r) => r.id === id) || null;
}

/** Warm-up before a max pull: four pulls by feel, 5 s on, 10 s off. No targets, because there is no max yet. */
export const WARMUP = Object.freeze([
  { label: 'Easy', secs: 5, rest: 10 },
  { label: 'Moderate', secs: 5, rest: 10 },
  { label: 'Firm', secs: 5, rest: 10 },
  { label: 'Strong', secs: 5, rest: 0 },
]);

/** Demo pilot for tests and ?sim=1: aims slightly ahead at the target, bursts on dynos, lets go on jugs. */
export function pilot(run, lookahead = 0.25) {
  const tt = Math.min(duration(run.tl), run.t + lookahead);
  const p = phaseAt(run.tl, tt);
  if (p.kind !== 'hold') return 0;
  if (p.type === 'dyno') return tt - p.start < 1.6 ? p.from + 0.03 : 0;
  if (p.type === 'match') return holdForce(run.holds[p.ref]) ?? p.from;
  return targetAt(p, tt, run);
}
