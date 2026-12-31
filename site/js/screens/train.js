// Train: pick what each hand does (strength, rehab or rest), press Start, and both run as one session.
// The plan itself comes from handsPlan (core.js); the rehab and strength runners do the rest.
import { HAND_JOBS, HAND_GRIPS, HANDS_DEFAULTS, handsSetup, handsPlan, startingTarget, strengthStart, rehabPlan, localISO, daysBetween } from '../core.js';
import { settings, db } from '../store.js';
import { h, icon, forceU, force, unit, segmented, stepper, toggle, sheet, nav } from '../ui.js';
import { startHandsRehab } from './rehab.js';
import { startHandsStrength, recentMax, recentTests, gripKey } from './strength.js';

const HANDS = { L: 'Left', R: 'Right' };
const other = (x) => (x === 'L' ? 'R' : 'L');

// The set sessions, which use one or both hands in their own way.
const MODES = [
  { href: '#warmup', icon: 'warmup', title: 'Finger warm-up', sub: '7 short pulls, easy to strong', tone: 'amber' },
  { href: '#arc', icon: 'arc', title: 'ARC endurance', sub: 'Long, easy pulls, with the bird flight', tone: 'rose' },
  { href: '#cf', icon: 'cf', title: 'Critical force test', sub: '4 minutes. Measures endurance', tone: 'glacier' },
  { href: '#plans', icon: 'history', title: 'Plans and load test', sub: '4-week rehab and max strength', tone: 'violet' },
];
const modeList = (modes, cls = '') => h('div', { class: `mode-list ${cls}` },
  modes.map((m) => h('a', { class: 'mode-card', href: m.href },
    h('span', { class: `mode-icon ${m.tone}` }, icon(m.icon, 24)),
    h('span', { class: 'mode-text' }, h('b', {}, m.title), h('small', {}, m.sub)),
    icon('chevron', 20))));

export function mountTrain(view) {
  let maxes = {};
  let tests = {};
  let blocks = {}; // per hand: the newest rehab block that isn't finished
  const today = {}; // per hand: a rehab target changed for today only, when a block sets it

  const opts = () => ({ rehab: settings.rehabOptions(), strength: settings.strengthOptions() });
  const suggestLoad = (x, grip) => {
    const t = tests[gripKey(grip, x)];
    if (t) return { load: t.load, why: 'from your load test' };
    const m = maxes[x];
    return m ? { load: strengthStart(m.peak, opts().strength), why: `${opts().strength.startPct} % of your best ${HANDS[x].toLowerCase()} pull` } : null;
  };
  /** The choices with every load filled in, and the rehab block each hand is on (if any). */
  const current = () => {
    const s = handsSetup(settings.get('hands'));
    for (const x of ['L', 'R']) {
      s[x].block = (s[x].plan ?? !!blocks[x]) ? blocks[x] || null : null;
      s[x].plan = s[x].plan ?? !!blocks[x];
      s[x].load ??= suggestLoad(x, s[x].grip)?.load ?? HANDS_DEFAULTS.load;
      s[x].rehab ??= startingTarget({ healthyMax: maxes[other(x)]?.peak }, opts().rehab).target ?? HANDS_DEFAULTS.rehab;
      if (s[x].block) s[x].rehab = today[x] ?? s[x].block.nextTarget;
    }
    return s;
  };
  const paused = (hand) => hand.block?.status === 'stopped';
  const blockLine = (hand) => {
    if (!hand.plan) return 'One session';
    if (paused(hand)) return 'Plan paused';
    const o = opts().rehab;
    if (!hand.block) return `Session 1 of ${o.sessions}`;
    const p = rehabPlan({ startDate: hand.block.meta.startDate, done: hand.block.log.map((e) => e.date), today: localISO() }, o);
    const d = daysBetween(localISO(), p.nextDate);
    return `Session ${p.nextIndex + 1} of ${o.sessions}${d > 0 ? `, due ${d === 1 ? 'tomorrow' : `in ${d} days`}` : ''}`;
  };

  const cards = h('div', { class: 'hand-cards' });
  const action = h('div', { class: 'hand-start' });

  function render() {
    const s = current();
    cards.replaceChildren(...['L', 'R'].map((x) => {
      const c = s[x];
      const lines = c.job === 'strength' ? [forceU(c.load), `${c.ladders} ladders`] : c.job === 'rehab' ? [forceU(c.rehab), blockLine(c)] : ['', 'Tap to choose'];
      return h('button', { type: 'button', class: `hand-card ${c.job}`, onclick: () => pick(x) },
        h('span', { class: 'hand-name' }, `${HANDS[x]} hand`),
        h('b', {}, HAND_JOBS[c.job]),
        h('span', { class: 'hand-kg' }, lines[0]),
        h('small', {}, lines[1]));
    }));
    const plan = handsPlan(s, opts());
    const isPaused = plan.hand && paused(s[plan.hand]);
    action.replaceChildren(plan.mode
      ? h('button', { type: 'button', class: 'btn primary wide start-btn', onclick: () => start(s, plan) }, isPaused ? 'Rehab plan paused: see why' : `Start, about ${Math.ceil(plan.seconds / 60)} min`)
      : h('p', { class: 'muted' }, 'Tap a hand to give it strength or rehab.'));
  }

  function start(s, plan) {
    if (plan.mode === 'strength') return startHandsStrength(plan.items);
    const c = s[plan.hand];
    if (paused(c)) return nav(`#rehab/${c.block.id}`);
    const o = plan.other && s[plan.other];
    return startHandsRehab({
      plan, target: c.rehab, block: c.block, asBlock: c.plan,
      strength: o ? { hand: plan.other, load: o.load, ladders: o.ladders, grip: o.grip } : null,
    });
  }

  async function pick(x) {
    const body = h('div', { class: 'hand-sheet' });
    const row = (label, control) => h('div', { class: 'hand-row' }, h('span', {}, label), control);
    const kg = (v, min, onChange) => stepper(v, { min, max: 300, step: 0.5, format: (n) => `${force(n)} ${unit()}` }, onChange);
    const change = (c) => { settings.setHand(x, c); render(); };
    const fill = () => {
      const c = current()[x];
      const parts = [segmented(Object.entries(HAND_JOBS).map(([value, label]) => ({ value, label })), c.job, (job) => {
        const wasRehab = current()[other(x)].job === 'rehab';
        if (job === 'rehab' && wasRehab) settings.setHand(other(x), { job: 'rest' }); // rehab is one hand at a time
        change({ job });
        fill();
      })];
      if (c.job === 'strength') {
        const sug = suggestLoad(x, c.grip);
        parts.push(
          h('p', { class: 'muted small' }, '3-6-9 ladders: pulls of 3, 6 and 9 s. Use a load you could hold for 10 to 12 seconds.'),
          row('Load', kg(c.load, opts().strength.minTarget, (load) => change({ load }))));
        if (sug && sug.load !== c.load) parts.push(h('button', { type: 'button', class: 'link-btn', onclick: () => { change({ load: sug.load }); fill(); } }, `Use ${forceU(sug.load)}: ${sug.why}`));
        parts.push(
          h('div', { class: 'hand-field' }, h('span', { class: 'form-label' }, 'Ladders'), segmented([3, 4, 5].map((n) => ({ value: n, label: String(n) })), c.ladders, (ladders) => change({ ladders }))),
          h('div', { class: 'hand-field' }, h('span', { class: 'form-label' }, 'Grip'), segmented(HAND_GRIPS.map((g) => ({ value: g, label: g })), c.grip, (grip) => { change({ grip }); fill(); })));
      } else if (c.job === 'rehab') {
        const o = opts().rehab;
        parts.push(
          h('p', { class: 'muted small' }, `A warm-up set, then ${o.workSets} sets of ${o.protocol.reps} × ${o.protocol.work} s. Start very light (p. 182). This is not medical advice.`),
          row('Target', kg(c.rehab, o.minTarget, (v) => { if (current()[x].block) { today[x] = v; render(); } else change({ rehab: v }); })),
          h('div', { class: 'hand-row' }, h('span', {}, '4-week plan', h('small', {}, c.plan && c.block ? `${blockLine(c)}. The target moves with your sessions.` : `${o.sessions} sessions, one every ${o.spacingDays} days. The target moves for you.`)),
            toggle(c.plan, (plan) => { change({ plan }); fill(); }, '4-week plan')));
      } else parts.push(h('p', { class: 'muted small' }, 'Nothing for this hand today.'));
      body.replaceChildren(...parts);
    };
    fill();
    await sheet({ title: `${HANDS[x]} hand`, body, buttons: [{ label: 'Done', value: true, kind: 'primary' }] });
    render();
  }

  view.append(
    h('header', { class: 'screen-head' }, h('h1', {}, 'Train'), h('p', { class: 'lede' }, 'What is each hand doing today?')),
    cards,
    action,
    h('h2', { class: 'mode-head' }, 'Or a set session'),
    modeList(MODES, 'compact'),
  );
  render();
  db.all().then(async (recs) => {
    [maxes, tests] = await Promise.all([recentMax(recs), recentTests(recs)]);
    for (const x of ['L', 'R']) blocks[x] = recs.find((r) => r.type === 'rehab-block' && r.meta?.hand === x && r.status !== 'complete');
    render();
  }).catch((err) => console.error(err));
}

/** The 4-week plans' own pages: calendars, set-up in full, and the load test. */
export function mountPlans(view) {
  view.append(
    h('header', { class: 'screen-head' }, h('a', { class: 'back-btn', href: '#train' }, '‹ Train'), h('h1', {}, 'Plans')),
    modeList([
      { href: '#rehab', icon: 'rehab', title: 'Finger rehab', sub: '4-week plans, calendar and full set-up', tone: 'ok' },
      { href: '#strength', icon: 'strength', title: 'Max strength', sub: '4-week ladder plans, twice a week, up to 4 grips', tone: 'violet' },
      { href: '#strength/test', icon: 'pull', title: 'Load test', sub: 'One 12 s all-out pull finds your ladder load', tone: 'amber' },
    ]),
  );
}
