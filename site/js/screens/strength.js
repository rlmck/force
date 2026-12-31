// Max strength: Steve Bechtel's 3-6-9 ladders on the scale, as a 4-week block of sessions twice a week.
// All numbers live in STRENGTH_DEFAULTS (core.js); see METHODS.md → Max strength.
import {
  STRENGTH_HANDS, STRENGTH_SOURCE, phaseAt, repWindow, analyzeStrengthSet, strengthPlan, strengthSessionLength, strengthSummary, strengthWeek,
  strengthSessions, strengthStart, strengthBand, strengthTestPlan, analyzeLoadTest, STRENGTH_TEST, planSessions, sessionCalendar, timeInBand, daysBetween, localISO, recordsToCSV,
} from '../core.js';
import { source, now } from '../source.js';
import { settings, db, newId } from '../store.js';
import { h, icon, Gauge, niceMax, force, forceU, unit, segmented, stepper, toast, holdButton, clock, sheet, confirmSheet, dateTime, drawSetTrace, shareFile, nav, backHook } from '../ui.js';
import { unlockAudio, scheduleCF } from '../audio.js';
import { connectScale, keepAwake } from '../app.js';
import { exportPayload, stamp } from './history.js';

const STEADY_NEEDED = 10;
const HANDS = { L: 'Left', R: 'Right', B: 'Both hands' };
const handName = (x) => (x === 'B' ? 'Both hands' : `${HANDS[x]} hand`);
// The source's grips, in its order: finish all ladders on one grip before the next.
const DEFAULT_GRIPS = ['Open hand', 'Full crimp', 'Half crimp'];
const REST_DAYS = 'Two sessions a week, with rest days between. No other hard finger training on rest days.';

function infoBody() {
  const sec = (title, ...items) => h('section', { class: 'info-sec' }, h('h2', {}, title), h('ul', {}, items.map((x) => h('li', {}, x))));
  return h('div', { class: 'safety rehab-info' },
    sec('How it works',
      'A ladder is a 3 s, 6 s and 9 s pull, with 30 s rest between them. About 3 minutes between ladders.',
      'Week 1: 3 ladders per grip. Week 2: 4. Week 3: 5. Week 4: 3 ladders, each with an extra 12 s pull. Then retest.',
      'The load stays the same for the whole block: add ladders before adding weight. Pick a load you could hold for about 10 to 12 seconds when fresh.'),
    sec('Warm up first',
      'Warm up well before the first ladder. The Warm-up tab works for this.'),
    sec('During the session',
      'Load smoothly, with no jerky moves. The scale checks each pull, after a second to load up.',
      'Pulling harder than the target is fine.',
      'Use only grips you know well and that are pain-free. The full crimp loads the finger joints hard: leave it out if in doubt.'),
    sec('Safety',
      'Stop if you notice sharp pain, swelling, or aches that last many hours after a session.',
      'If the combined training load gets too high, take a break after a couple of blocks.',
      'This is a training method, not medical advice.'));
}
const showInfo = () => sheet({ title: '3-6-9 ladders: read before you start', body: infoBody(), buttons: [{ label: 'Close', value: true, kind: 'primary' }] });
const infoButton = () => h('button', { class: 'info-btn', 'aria-label': 'Max strength information', onclick: () => showInfo() }, icon('info', 20));

// ---- small helpers -----------------------------------------------------------------------------
const today = () => localISO();
function fmtDate(iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, opts);
}
function relDay(iso) {
  const d = daysBetween(today(), iso);
  return d === 0 ? 'today' : d === 1 ? 'tomorrow' : d === -1 ? 'yesterday' : d > 0 ? `in ${d} days` : `${-d} days ago`;
}
const num = (v) => {
  const x = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(x) ? x : null;
};
const kg = (x) => `${(Math.round(x * 10) / 10).toString()} kg`;
const put = (el, ...xs) => el.append(...xs.flat().filter((x) => x != null && x !== false));
const field = (label, input, extra) => h('label', { class: 'form-row' }, h('span', { class: 'form-label' }, label), input, extra || null);
const handsOf = (hands) => (hands === 'B' ? ['B'] : ['L', 'R']);
const planFor = (block, opts = settings.strengthOptions()) => planSessions({ startDate: block.meta.startDate, done: block.log.map((e) => e.date), today: today() }, { sessions: block.meta.sessions, spacingDays: opts.spacingDays });
const blockTitle = () => '3-6-9 ladders';
const legacy = (b) => !!b.meta?.level; // 1.4.0 blocks used the book's routines, which were replaced
const weekLine = (wk) => `Week ${wk.week + 1}: ${wk.ladders} ladders of ${wk.hangs.join('-')} s`;

async function loadBlocks() {
  return (await db.all()).filter((r) => r.type === 'strength-block');
}

// =================================================================================================
// Session runner state
// =================================================================================================
let run = null;
/** True while a session is under way (from the first timed set until it is saved). */
export const strengthRunning = () => !!run?.locked;

async function persist() {
  if (!run?.record) return;
  try {
    await db.put(run.record);
  } catch (err) {
    console.error(err);
  }
}

/** On load: any strength session still marked "running" was interrupted. */
export async function recoverStrength() {
  let recs;
  try {
    recs = (await db.all()).filter((r) => (r.type === 'strength-session' || r.type === 'strength-test') && r.status === 'running');
  } catch {
    return;
  }
  for (const r of recs) {
    r.status = 'interrupted';
    for (const s of r.sets || []) if (s.status === 'running') s.status = 'interrupted';
    await db.put(r);
    const v = await sheet({
      title: r.type === 'strength-test' ? 'Unfinished load test' : 'Unfinished strength session',
      body: `${new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. The app closed during the session (${(r.sets || []).length} set${(r.sets || []).length === 1 ? '' : 's'} started). The data is saved, but it doesn't count toward the block.`,
      buttons: [{ label: 'Discard', value: 'discard', kind: 'ghost' }, { label: 'View', value: 'view', kind: 'primary' }],
    });
    if (v === 'discard') await db.delete(r.id);
    else if (v === 'view') nav(`#strength-session/${r.id}`);
  }
}

// =================================================================================================
// Router entry
// =================================================================================================
export function mountStrength(view, arg) {
  if (arg === 'run') {
    if (!run) {
      location.replace('#strength');
      return null;
    }
    return mountRunner(view);
  }
  if (arg === 'new') return newBlockView(view);
  if (arg === 'single') return singleView(view);
  if (arg === 'test') return testSetupView(view);
  if (arg) return blockView(view, arg);
  return homeView(view);
}

// ---- home: list of blocks ----------------------------------------------------------------------
function homeView(view) {
  const list = h('div', { class: 'block-list' });
  put(view,
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#plans' }, '‹ Plans'),
      h('h1', {}, 'Max strength', infoButton()),
      h('p', { class: 'lede' }, `${STRENGTH_SOURCE}: 3, 6 and 9 s pulls at a load you could hold for about 10 to 12 s. A 4-week block, twice a week.`)),
    list,
    h('a', { class: 'btn primary wide', href: '#strength/new' }, 'New block'),
    h('div', { class: 'export-bar' },
      h('a', { class: 'btn ghost', href: '#strength/test' }, 'Load test'),
      h('a', { class: 'btn ghost', href: '#strength/single' }, 'Single session')),
    h('p', { class: 'muted small' }, 'Not sure what load to use? The load test finds it: one 12 s all-out pull per grip. A single session runs ladders at a load you choose, outside any block.'),
  );
  loadBlocks().then((blocks) => {
    if (!blocks.length) {
      list.replaceChildren(h('div', { class: 'rehab-intro' },
        h('p', {}, 'Week 1: 3 ladders per grip. Week 2: 4. Week 3: 5. Week 4: 3 ladders with an extra 12 s pull, then retest.'),
        h('p', { class: 'muted' }, 'The load stays the same for the block. Add ladders before adding weight.')));
      return;
    }
    list.replaceChildren(...blocks.map((b) => {
      const plan = planFor(b);
      const status = legacy(b) ? h('span', { class: 'tag' }, 'Old routine') : b.status === 'complete' ? h('span', { class: 'tag ok' }, 'Complete') : h('span', { class: 'tag' }, `${b.log.length} of ${b.meta.sessions}`);
      const sub = legacy(b) ? 'Replaced by the ladders' : b.status === 'active' ? `Next: ${fmtDate(plan.nextDate)} (${relDay(plan.nextDate)})` : `Finished ${fmtDate(b.log[b.log.length - 1]?.date || b.meta.startDate)}`;
      return h('a', { class: 'h-item', href: `#strength/${b.id}` },
        h('div', { class: 'h-kind strength' }, b.meta.hands === 'B' ? 'B' : 'LR'),
        h('div', { class: 'h-main' }, h('div', { class: 'h-title' }, legacy(b) ? 'Strength (old)' : blockTitle(b), status), h('div', { class: 'h-sub' }, [b.meta.grips.map((g) => g.name).join(', '), sub].join(' · '))),
        icon('chevron', 20));
    }));
  });
  return null;
}

// ---- new block form ----------------------------------------------------------------------------
let draft = null;
function freshDraft(from) {
  return {
    hands: from?.meta.hands || 'LR',
    startDate: today(),
    // Retest after week 4: the form suggests loads from your latest Pull max again.
    grips: from && !legacy(from) ? from.meta.grips.map((g) => ({ name: g.name, targets: { ...g.targets } })) : DEFAULT_GRIPS.map((name) => ({ name, targets: {} })),
    previousId: from?.id || null,
  };
}

/** Best pull per hand in the last 30 days, from the Pull screen. */
export async function recentMax(recs) {
  const since = Date.now() - 30 * 86400000;
  const best = {};
  for (const r of recs || (await db.all())) {
    if (r.type !== 'pulls') continue;
    for (const p of r.pulls || []) if ((p.at ?? r.createdAt) >= since && (!best[p.hand] || p.peak > best[p.hand].peak)) best[p.hand] = p;
  }
  return best;
}

export const gripKey = (name, hand) => `${String(name || '').trim().toLowerCase()}|${hand}`;
/** Latest load-test result per grip name and hand, from the last 60 days. */
export async function recentTests(all) {
  const since = Date.now() - 60 * 86400000;
  const out = {};
  const recs = (all || (await db.all())).filter((r) => r.type === 'strength-test' && r.createdAt >= since).sort((a, b) => a.createdAt - b.createdAt);
  for (const r of recs) for (const x of r.result?.loads || []) if (x.load > 0) out[gripKey(x.gripName, x.hand)] = { load: x.load, at: r.createdAt };
  return out;
}

/**
 * Grip list editor shared by the block, single-session and load-test forms. d: { hands, grips: [{ name, targets }] }.
 * withLoads: show a load field per hand, with a suggestion from the latest load test, else from the Pull max.
 */
function gripEditor(d, { withLoads = true, opts, onChange = () => {} }) {
  const el = h('div', { class: 'grip-list' });
  let maxes = {};
  let tests = {};
  function render() {
    const hands = handsOf(d.hands);
    el.replaceChildren(...d.grips.map((g, gi) => {
      const name = h('input', { class: 'field', type: 'text', value: g.name, placeholder: 'e.g. Half crimp', autocomplete: 'off' });
      name.addEventListener('change', () => { g.name = name.value; render(); });
      name.addEventListener('input', () => (g.name = name.value));
      const inputs = !withLoads ? [] : hands.map((hd) => {
        const input = h('input', { class: 'field', type: 'number', inputmode: 'decimal', step: '0.5', min: '1', placeholder: 'kg', value: g.targets[hd] ?? '' });
        input.addEventListener('input', () => { g.targets[hd] = num(input.value); });
        const t = tests[gripKey(g.name, hd)];
        const m = maxes[hd];
        const s = t ? t.load : m ? strengthStart(m.peak, opts) : null;
        const why = t ? `from your load test on ${new Date(t.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : m ? `${opts.startPct} % of your best ${hd === 'B' ? 'two-hand' : HANDS[hd].toLowerCase()} pull (${kg(m.peak)}). A load test is more accurate` : '';
        return h('label', { class: 'form-row' }, h('span', { class: 'form-label' }, `${handName(hd)}: load, kg`), input,
          s ? h('button', { type: 'button', class: 'link-btn', onclick: () => { g.targets[hd] = s; input.value = s; } }, `Use ${kg(s)}: ${why}`) : null);
      });
      return h('div', { class: 'grip-card' },
        h('div', { class: 'grip-head' }, h('b', {}, `Grip ${gi + 1}`),
          d.grips.length > 1 ? h('button', { type: 'button', class: 'link-btn', onclick: () => { d.grips.splice(gi, 1); render(); } }, 'Remove') : null),
        h('label', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Grip'), name), ...inputs);
    }), d.grips.length < opts.maxGrips ? h('button', { type: 'button', class: 'btn ghost wide', onclick: () => { d.grips.push({ name: '', targets: {} }); render(); } }, 'Add a grip') : null);
    onChange();
  }
  render();
  if (withLoads) Promise.all([recentMax(), recentTests()]).then(([m, t]) => { maxes = m; tests = t; render(); });
  return { el, render };
}
const handsPicker = (d, after) => segmented(Object.entries(STRENGTH_HANDS).map(([value, label]) => ({ label, value })), d.hands, (v) => { d.hands = v; after(); });
const loadsNote = () => h('p', { class: 'form-note' }, 'A load you could hold for about 10 to 12 seconds when fresh. Not sure? Do the ', h('a', { href: '#strength/test' }, 'load test'), ' first.');
/** The form's grips with loads as numbers, or null (after a toast) when one is missing. */
function readGrips(d) {
  const hands = handsOf(d.hands);
  const grips = d.grips.map((g) => ({ name: (g.name || '').trim() || 'Grip', targets: Object.fromEntries(hands.map((x) => [x, num(g.targets[x])])) }));
  if (grips.some((g) => hands.some((x) => !(g.targets[x] > 0)))) {
    toast('Set a load in kg for every grip and hand.', 3000);
    return null;
  }
  return grips;
}

function newBlockView(view) {
  draft ??= freshDraft();
  const d = draft;
  const opts = settings.strengthOptions();
  const handNote = h('p', { class: 'form-note' });
  const lengthNote = h('p', { class: 'form-note' });
  const startDate = h('input', { class: 'field', type: 'date', value: d.startDate });
  startDate.addEventListener('input', () => (d.startDate = startDate.value));

  function update() {
    handNote.textContent = d.hands === 'B' ? '' : 'Left and right ladders run back to back, so each hand rests about 3 min between its own ladders.';
    handNote.hidden = !handNote.textContent;
    const fake = d.grips.map((g) => ({ ...g, targets: Object.fromEntries(handsOf(d.hands).map((x) => [x, 10])) }));
    const mins = (i) => Math.round(strengthSessionLength(strengthPlan({ index: i, hands: d.hands, grips: fake }, opts), opts) / 60);
    lengthNote.textContent = `Sessions take about ${mins(0)} minutes in week 1 and ${mins(4)} minutes in week 3, after your warm-up.`;
  }
  const grips = gripEditor(d, { opts, onChange: update });

  async function submit(e) {
    e.preventDefault();
    const gs = readGrips(d);
    if (!gs) return;
    const block = {
      id: newId('strength'),
      type: 'strength-block',
      status: 'active',
      createdAt: Date.now(),
      meta: { protocol: '3-6-9', hands: d.hands, sessions: strengthSessions(opts), startDate: d.startDate || today(), grips: gs.map((g) => ({ ...g, start: { ...g.targets } })) },
      previousBlockId: d.previousId,
      log: [],
      events: [],
    };
    await db.put(block);
    draft = null;
    nav(`#strength/${block.id}`);
  }

  put(view,
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#strength', onclick: () => (draft = null) }, '‹ Max strength'),
      h('h1', {}, d.previousId ? 'Next block' : 'New ladder block', infoButton()),
      h('p', { class: 'lede' }, `${strengthSessions(opts)} sessions over 4 weeks, twice a week.`)),
    h('form', { class: 'form', onsubmit: submit },
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Hands'), handsPicker(d, () => grips.render()), handNote),
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Grips and loads'),
        d.previousId ? h('p', { class: 'form-note' }, 'Retest first: do the ', h('a', { href: '#strength/test' }, 'load test'), ', then use the suggested loads, or keep last block\'s.') : loadsNote(),
        h('p', { class: 'form-note' }, 'The load stays the same for the whole block.'),
        grips.el),
      lengthNote,
      field('Start date', startDate),
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Create block')),
  );
  return null;
}

// ---- single session, outside any block -----------------------------------------------------------
let single = null;
function singleView(view) {
  single ??= { hands: 'LR', week: 0, grips: DEFAULT_GRIPS.map((name) => ({ name, targets: {} })) };
  const d = single;
  const opts = settings.strengthOptions();
  const lengthNote = h('p', { class: 'form-note' });
  const update = () => {
    const fake = d.grips.map((g) => ({ ...g, targets: Object.fromEntries(handsOf(d.hands).map((x) => [x, 10])) }));
    lengthNote.textContent = `About ${Math.round(strengthSessionLength(strengthPlan({ index: d.week * opts.sessionsPerWeek, hands: d.hands, grips: fake }, opts), opts) / 60)} minutes, after your warm-up.`;
  };
  const grips = gripEditor(d, { opts, onChange: update });
  const weeks = opts.laddersByWeek.map((_, w) => {
    const wk = strengthWeek(w * opts.sessionsPerWeek, opts);
    return { label: wk.testWeek ? `${wk.ladders} + 12 s` : `${wk.ladders} ladders`, value: w };
  });
  const submit = (e) => {
    e.preventDefault();
    const gs = readGrips(d);
    if (!gs) return;
    startRun({ mode: 'single', hands: d.hands, grips: gs, index: d.week * opts.sessionsPerWeek, back: '#strength/single' });
  };
  put(view,
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#strength' }, '‹ Max strength'),
      h('h1', {}, 'Single session', infoButton()),
      h('p', { class: 'lede' }, '3-6-9 ladders at a load you choose, outside any block. Saved to History.')),
    h('form', { class: 'form', onsubmit: submit },
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Ladders per grip'),
        segmented(weeks, d.week, (v) => { d.week = v; update(); }),
        h('p', { class: 'form-note' }, 'As in weeks 1 to 4 of a block. The last adds a 12 s pull to each ladder.')),
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Hands'), handsPicker(d, () => grips.render())),
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Grips and loads'), loadsNote(), grips.el),
      lengthNote,
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Start session')),
  );
  return null;
}

// ---- load test ---------------------------------------------------------------------------------
let testDraft = null;
function testSetupView(view) {
  testDraft ??= { hands: draft?.hands || single?.hands || 'LR', grips: (draft?.grips || single?.grips || DEFAULT_GRIPS.map((name) => ({ name }))).map((g) => ({ name: g.name, targets: {} })) };
  const d = testDraft;
  const opts = settings.strengthOptions();
  const lengthNote = h('p', { class: 'form-note' });
  const update = () => (lengthNote.textContent = `About ${Math.max(1, Math.round(strengthSessionLength(strengthTestPlan({ hands: d.hands, grips: d.grips }, opts), opts) / 60))} minutes, after a full warm-up.`);
  const grips = gripEditor(d, { withLoads: false, opts, onChange: update });
  const submit = (e) => {
    e.preventDefault();
    const gs = d.grips.map((g) => ({ name: (g.name || '').trim() || 'Grip', targets: {} }));
    startRun({ mode: 'test', hands: d.hands, grips: gs, back: '#strength/test' });
  };
  put(view,
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#strength' }, '‹ Max strength'),
      h('h1', {}, 'Load test', infoButton()),
      h('p', { class: 'lede' }, `One all-out ${STRENGTH_TEST.work} s pull per grip and hand. Your ladder load is the force you still hold over the last ${STRENGTH_TEST.tail} s.`)),
    h('form', { class: 'form', onsubmit: submit },
      h('ul', { class: 'checklist' },
        h('li', {}, 'Warm up fully first. The Warm-up tab works for this.'),
        h('li', {}, `Pull as hard as you can for the whole ${STRENGTH_TEST.work} s. The force will fade: that's the point.`),
        h('li', {}, 'About 3 minutes rest between pulls on the same hand. Use the grips you will train, in the same order.')),
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Hands'), handsPicker(d, () => grips.render())),
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Grips'), grips.el),
      lengthNote,
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Start the test')),
  );
  return null;
}

// ---- block view --------------------------------------------------------------------------------
function blockView(view, id) {
  Promise.all([db.get(id), db.all()]).then(([block, all]) => {
    if (!block || block.type !== 'strength-block') return put(view, h('p', { class: 'empty' }, 'This block no longer exists.'), h('a', { class: 'back-btn', href: '#strength' }, '‹ Max strength'));
    const opts = settings.strengthOptions();
    const m = block.meta;
    const sessions = all.filter((r) => r.type === 'strength-session' && r.blockId === id).sort((a, b) => a.createdAt - b.createdAt);
    const plan = planFor(block, opts);
    const cal = sessionCalendar(plan, m.startDate, today(), 28);
    const hands = handsOf(m.hands);

    const head = h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#strength' }, '‹ Max strength'),
      h('h1', {}, legacy(block) ? 'Strength (old routine)' : blockTitle(block), infoButton()),
      h('p', { class: 'lede' }, [STRENGTH_HANDS[m.hands].toLowerCase(), m.grips.map((g) => g.name).join(', '), `started ${fmtDate(m.startDate)}`].join(' · ')));

    const strip = h('div', { class: 'cal-strip', role: 'list', 'aria-label': 'Block calendar' },
      cal.map((c) => h('div', { class: `cal-day ${c.state}${c.today ? ' today' : ''}`, role: 'listitem', title: `${fmtDate(c.date)}: ${c.state}` },
        h('span', { class: 'cal-num' }, new Date(`${c.date}T12:00:00`).getDate()),
        c.session != null ? h('span', { class: 'cal-s' }, `S${c.session + 1}`) : null)));

    let main;
    if (legacy(block)) {
      main = h('div', { class: 'stop-card' }, h('h2', {}, 'Replaced'), h('p', {}, 'This block used the earlier routines, which have been replaced by 3-6-9 ladders. Its sessions are still in History. Start a new block for the ladders.'),
        h('a', { class: 'btn primary wide', href: '#strength/new' }, 'New block'));
    } else if (block.status === 'complete') {
      main = endOfBlock(block);
    } else {
      const wk = strengthWeek(plan.nextIndex, opts);
      // The load is fixed for the block, but adjustable here if a grip is clearly too easy or too hard.
      const chosen = m.grips.map((g) => ({ ...g.targets }));
      const rows = m.grips.map((g, gi) => h('div', { class: 'grip-today' },
        h('div', { class: 'stat-label' }, g.name),
        hands.map((hd) => h('div', { class: 'grip-hand' }, h('span', { class: 'muted small' }, hands.length > 1 ? HANDS[hd] : 'Load'),
          stepper(chosen[gi][hd], { min: opts.minTarget, max: 300, step: 0.5, format: (v) => `${force(v)} ${unit()}` }, (v) => { chosen[gi][hd] = Math.round(v * 10) / 10; })))));
      main = h('div', { class: 'today-card' },
        h('div', { class: 'today-top' },
          h('div', {}, h('div', { class: 'stat-label' }, `Session ${plan.nextIndex + 1} of ${m.sessions} · ${weekLine(wk)}`),
            h('div', { class: 'today-date' }, plan.nextDate === today() ? 'Today' : fmtDate(plan.nextDate), h('small', {}, plan.nextDate === today() ? '' : ` ${relDay(plan.nextDate)}`)))),
        rows,
        wk.testWeek ? h('p', { class: 'muted small center' }, 'Last week: 3 ladders, each with an extra 12 s pull. Retest after it.') : null,
        plan.missed.length ? h('p', { class: 'form-warn' }, `The planned day (${fmtDate(plan.missed[0])}) has passed. The rest of the block is planned from your next session.`) : null,
        h('button', { class: 'btn primary wide start-btn', onclick: () => startSession(block, chosen) }, plan.tooSoon ? 'Start session (early)' : 'Start session'));
    }

    const logTable = block.log.length && !legacy(block)
      ? h('table', { class: 'rep-table log-table' },
        h('thead', {}, h('tr', {}, ['#', 'Date', 'Week', 'Grip', 'Hand', 'Load', 'Pulls'].map((c) => h('th', {}, c)))),
        h('tbody', {}, block.log.flatMap((e) => (e.grips || []).map((g, k) => h('tr', { class: g.repsHit < g.planned ? 'bad' : '', onclick: () => nav(`#strength-session/${e.sessionId}`) },
          h('td', {}, k ? '' : e.index + 1), h('td', {}, k ? '' : fmtDate(e.date, { day: 'numeric', month: 'short' })), h('td', {}, k ? '' : (e.week ?? 0) + 1),
          h('td', {}, m.grips[g.grip]?.name || g.grip + 1), h('td', {}, g.hand), h('td', {}, force(g.target)), h('td', {}, `${g.repsHit}/${g.planned}`))))))
      : null;
    const others = sessions.filter((s) => !block.log.some((e) => e.sessionId === s.id));

    view.replaceChildren();
    put(view,
      head,
      main,
      legacy(block) ? null : [
        h('h2', { class: 'chart-title' }, 'Calendar'),
        h('p', { class: 'chart-legend cal-legend' }, h('i', { class: 'lg cal-done' }), 'done', h('i', { class: 'lg cal-next' }), 'next', h('i', { class: 'lg cal-planned' }), 'planned', h('i', { class: 'lg cal-missed' }), 'missed'),
        strip,
        h('ul', { class: 'checklist' }, h('li', {}, REST_DAYS)),
      ],
      logTable ? h('h2', { class: 'chart-title' }, 'Sessions') : null,
      logTable,
      others.length && !legacy(block) ? h('div', { class: 'other-sessions' }, h('p', { class: 'muted small' }, "Sessions that didn't count (stopped before any pull, or interrupted):"),
        others.map((s) => h('a', { class: 'link-btn', href: `#strength-session/${s.id}` }, `${dateTime(s.createdAt)}: ${s.status}`))) : null,
      h('div', { class: 'export-bar' },
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-strength-${stamp()}.json`, exportPayload([block, ...sessions]), 'application/json') }, icon('share', 18), 'JSON'),
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-strength-${stamp()}.csv`, recordsToCSV(sessions), 'text/csv') }, icon('share', 18), 'CSV'),
        h('button', { class: 'btn danger-ghost', onclick: async () => {
          if (!(await confirmSheet('Delete this block?', `The block and its ${sessions.length} session${sessions.length === 1 ? '' : 's'} are removed from this phone. Export first if you want a copy.`))) return;
          for (const s of sessions) await db.delete(s.id);
          await db.delete(block.id);
          toast('Deleted');
          nav('#strength');
        } }, icon('trash', 18), 'Delete')),
    );
  });
  return null;
}

function endOfBlock(block) {
  const m = block.meta;
  const last = block.log[block.log.length - 1];
  const rows = (last?.grips || []).map((g) => h('tr', {}, h('td', {}, m.grips[g.grip]?.name), h('td', {}, g.hand), h('td', {}, force(g.target)), h('td', {}, `${g.repsHit}/${g.planned}`)));
  return h('div', { class: 'eob' },
    h('h2', {}, 'Block complete'),
    h('p', { class: 'lede' }, `${block.log.length} sessions. The last session:`),
    h('table', { class: 'rep-table' }, h('thead', {}, h('tr', {}, ['Grip', 'Hand', 'Load', 'Pulls done'].map((c) => h('th', {}, c)))), h('tbody', {}, rows)),
    h('div', { class: 'next-steps' },
      h('h3', {}, 'Retest'),
      h('p', {}, 'Retest each grip under the same conditions: measure it on the Pull screen, then start the next block. The form suggests new loads from your latest pulls.'),
      h('p', {}, 'Expect the load to go up by a few per cent of body weight over a block. If the combined training load gets too high, take a break after a couple of blocks.')),
    h('div', { class: 'export-bar' },
      h('a', { class: 'btn ghost', href: '#pull' }, 'Retest on Pull'),
      h('button', { class: 'btn primary', onclick: () => { draft = freshDraft(block); nav('#strength/new'); } }, 'Next block')));
}

// =================================================================================================
// Starting a session
// =================================================================================================
async function startSession(block, chosen) {
  const opts = settings.strengthOptions();
  const plan = planFor(block, opts);
  if (plan.tooSoon) {
    const body = block.log.length
      ? `Only ${plan.restDays} full rest day${plan.restDays === 1 ? '' : 's'} since the last session. The plan is two sessions a week, with rest days between.`
      : `This block starts on ${fmtDate(block.meta.startDate)}.`;
    const go = await sheet({ title: 'Too soon', body, buttons: [{ label: 'Wait', value: false, kind: 'primary' }, { label: 'Start anyway', value: true }] });
    if (!go) return;
  }
  const grips = block.meta.grips.map((g, gi) => ({ name: g.name, targets: { ...chosen[gi] } }));
  startRun({ mode: 'block', block, hands: block.meta.hands, grips, index: block.log.length, early: plan.tooSoon, suggested: block.meta.grips.map((g) => ({ ...g.targets })), back: `#strength/${block.id}` });
}

/** From Train, hand by hand: ladders on one hand, or left then right. items: handsPlan() items. */
export function startHandsStrength(items) {
  const hands = [...new Set(items.map((it) => it.hand))].sort().join('');
  const grips = [];
  for (const it of items) (grips[it.grip] ??= { name: it.gripName, targets: {} }).targets[it.hand] = it.target;
  startRun({ mode: 'single', hands, grips, back: '#train', items });
}

/** mode: 'block' (a block session), 'single' (outside any block) or 'test' (the load test). */
function startRun({ mode, block = null, hands, grips, index = 0, early = false, suggested = null, back, items = null }) {
  const opts = settings.strengthOptions();
  const test = mode === 'test';
  run = {
    mode,
    back,
    blockId: block?.id || null,
    block,
    hands,
    opts,
    early,
    stage: test || settings.get('strengthInfoHidden') ? 'preflight' : 'info',
    locked: false,
    index,
    grips,
    suggested,
    items, // from Train: the plan is already made
    week: test || items ? null : strengthWeek(index, opts),
    plan: items || (test ? strengthTestPlan({ hands, grips }, opts) : strengthPlan({ index, hands, grips }, opts)),
    record: null,
    setIdx: 0,
    live: null,
    restEnd: null,
    ending: false,
  };
  nav('#strength/run');
}

function lockAndCreate() {
  const test = run.mode === 'test';
  run.locked = true;
  run.record = {
    id: newId(test ? 'strengtht' : 'strengths'),
    type: test ? 'strength-test' : 'strength-session',
    status: 'running',
    createdAt: Date.now(),
    date: today(),
    blockId: run.blockId,
    single: run.mode === 'single' || undefined,
    sessionIndex: run.mode === 'block' ? run.index : null,
    early: run.early,
    protocol: test ? 'load-test' : '3-6-9',
    week: run.week?.week ?? null,
    hands: run.hands,
    grips: run.grips,
    suggested: run.suggested,
    plan: run.plan,
    options: run.opts,
    source: source.mode,
    sets: [],
    events: [],
  };
  persist();
}

const endRun = () => (run = null);

// =================================================================================================
// Runner views
// =================================================================================================
function mountRunner(view) {
  // Back before the first set, or after saving, goes to the block page (like Cancel / Done).
  backHook.fn = () => {
    if (!run || run.locked) return false;
    const back = run.back;
    endRun();
    nav(back);
    return true;
  };
  let cleanup = null;
  const go = () => {
    cleanup?.();
    view.replaceChildren();
    delete view.dataset.phase;
    if (!run) return;
    const fn = { info: infoView, preflight: preflightView, set: setView, between: betweenView, result: resultView }[run.stage];
    cleanup = fn(view, (stage) => { run.stage = stage; go(); }) || null;
  };
  go();
  return () => cleanup?.();
}

const itemLabel = (it) => (it.test ? `${it.gripName}${it.hand === 'B' ? '' : ` · ${HANDS[it.hand]}`} · all out` : `${it.gripName} · ladder ${it.set + 1} of ${it.sets}${it.hand === 'B' ? '' : ` · ${HANDS[it.hand]}`}`);
const kicker = () => (run.mode === 'test' ? 'Load test' : run.items ? `${run.hands === 'LR' ? 'Both hands, one at a time' : handName(run.hands)} · strength` : run.mode === 'single' ? `Single session · ${weekLine(run.week)}` : `Session ${run.index + 1} · ${blockTitle(run.block)}`);
const stepHead = (title, lede, back) => h('header', { class: 'screen-head' },
  back || null,
  h('p', { class: 'step-kicker' }, kicker()),
  h('h1', {}, title),
  lede ? h('p', { class: 'lede' }, lede) : null);
const cancelLink = () => h('button', { class: 'back-btn', onclick: () => { const back = run.back; endRun(); nav(back); } }, '‹ Cancel');

function infoView(view, go) {
  const hide = h('input', { type: 'checkbox' });
  hide.checked = !!settings.get('strengthInfoHidden');
  put(view,
    stepHead('Before you start', `${run.week ? `${weekLine(run.week)}. ` : ''}${run.plan.length} ladders, about ${Math.round(strengthSessionLength(run.plan, run.opts) / 60)} minutes.`, cancelLink()),
    infoBody(),
    h('label', { class: 'dont-show' }, hide, h('span', {}, "Don't show this next time"), h('small', {}, 'It stays under the ⓘ button on the Max strength screens.')),
    h('div', { class: 'sticky-cta' }, h('button', { class: 'btn primary wide', onclick: () => { settings.set('strengthInfoHidden', hide.checked); go('preflight'); } }, 'Continue')),
  );
}

function preflightView(view, go) {
  const ring = h('div', { class: 'steady-ring' });
  const ringNum = h('div', { class: 'steady-num' });
  const rate = h('div', { class: 'kv' });
  const reading = h('div', { class: 'kv' });
  const gap = h('div', { class: 'kv' });
  const status = h('p', { class: 'signal-status' });
  const begin = () => { lockAndCreate(); startSet(); go('set'); };
  const startBtn = h('button', { class: 'btn primary wide start-btn', disabled: true, onclick: begin }, run.mode === 'test' ? 'Start first pull' : 'Start first ladder');
  const anyway = h('button', { class: 'link-btn', hidden: true, onclick: begin }, 'Signal is uneven. Start anyway');
  const connectBtn = h('button', { class: 'btn ghost wide', onclick: () => connectScale() }, 'Connect scale');
  const openedAt = now();
  const first = run.plan[0];
  source.simQuiet(true);
  put(view,
    stepHead('Signal check', `First: ${itemLabel(first)}, ${forceU(first.target)}.`, settings.get('strengthInfoHidden') || run.mode === 'test' ? cancelLink() : h('button', { class: 'back-btn', onclick: () => go('info') }, '‹ Info')),
    h('div', { class: 'signal-card' }, h('div', { class: 'ring-wrap' }, ring, ringNum), h('div', { class: 'kvs' }, rate, gap, reading)),
    status,
    connectBtn,
    h('ul', { class: 'checklist' },
      h('li', {}, h('b', {}, 'Hands off the scale. '), 'It re-zeroes when you press Start (and before each set), then counts down from 5.'),
      h('li', {}, h('b', {}, 'Keep this screen open. '), "Don't lock the phone or switch apps until the session is saved.")),
    h('div', { class: 'sticky-cta' }, startBtn, anyway),
  );
  let raf;
  const frame = () => {
    const st = source.stats(10);
    const steady = Math.min(STEADY_NEEDED, st.steady);
    const ready = source.mode !== 'none' && steady >= STEADY_NEEDED && st.rate >= 2;
    ring.style.setProperty('--p', steady / STEADY_NEEDED);
    ring.classList.toggle('ready', ready);
    ringNum.replaceChildren(ready ? 'Ready' : h('span', {}, Math.floor(steady), h('small', {}, ` / ${STEADY_NEEDED} s`)));
    rate.replaceChildren(h('span', {}, 'Packet rate'), h('b', {}, st.count > 1 ? `${st.rate.toFixed(1)} Hz` : '—'));
    gap.replaceChildren(h('span', {}, 'Longest gap'), h('b', {}, st.count > 1 ? `${st.maxGap.toFixed(2)} s` : '—'));
    reading.replaceChildren(h('span', {}, 'Reading now'), h('b', {}, source.value == null ? '—' : `${force(source.value)} ${unit()}`));
    connectBtn.hidden = source.mode !== 'none';
    const sig = source.signal();
    status.textContent = source.mode === 'none' ? 'Connect the scale to begin.'
      : sig.state === 'waiting' ? 'Listening… press the button on the scale to wake it.'
        : sig.state === 'lost' ? 'Readings stopped. Wake the scale or move the phone closer.'
          : ready ? 'Signal is steady. Hands off the scale, then press Start.' : 'Checking the signal…';
    startBtn.disabled = !ready;
    anyway.hidden = ready || !(source.mode !== 'none' && now() - openedAt > 20 && st.count > 10);
    raf = requestAnimationFrame(frame);
  };
  frame();
  return () => {
    cancelAnimationFrame(raf);
    if (!run?.live) source.simQuiet(false);
  };
}

// ---- timed set control -------------------------------------------------------------------------
/** Pulls whose cue window has ended by elapsed time `el` (works for ladders' varying pull lengths). */
const pullsDone = (el, p) => { let n = 0; while (n < p.reps && el >= repWindow(n, p).end) n++; return n; };

function onSetSample(e) {
  const L = run?.live;
  if (!L) return;
  const el = e.detail.t - L.t0;
  if (el < -run.opts.countdown - 0.5 || el > L.end + 0.5) return;
  L.set.samples.push([Math.round(el * 1000) / 1000, Math.round(e.detail.f * 100) / 100]);
}
function onVisibility() {
  const L = run?.live;
  if (!L) return;
  const el = now() - L.t0;
  if (document.visibilityState === 'hidden') {
    L.hiddenAt = el;
    L.set.events.push({ type: 'hidden', t: el });
    persist();
  } else if (L.hiddenAt != null) {
    L.set.events.push({ type: 'visible', t: el });
    toast(`The app was in the background for ${(el - L.hiddenAt).toFixed(0)} s. Readings during that time are missing.`, 4000);
    L.hiddenAt = null;
    keepAwake();
  }
}
const onPageHide = () => persist();

function startSet() {
  const o = run.opts;
  const it = run.plan[run.setIdx];
  unlockAudio();
  source.zero();
  const protocol = { ...it.protocol };
  const t0 = now() + o.countdown;
  const set = { index: run.setIdx, grip: it.grip, gripName: it.gripName, set: it.set, hand: it.hand, target: it.target, protocol, startedAt: Date.now(), tare: source.tare, samples: [], repsCompleted: 0, status: 'running', repsHit: null, allHit: null, events: [] };
  run.record.sets.push(set);
  const w = repWindow(protocol.reps - 1, protocol);
  run.live = {
    t0, set, protocol, band: it.test ? null : strengthBand(it.target, o), end: w.end + 1.5, lastPhase: null, hiddenAt: null,
    cancelAudio: settings.get('sound') ? scheduleCF(t0, protocol) : () => {},
  };
  source.simQuiet(false);
  if (it.test) source.simStartTest(t0, protocol);
  else source.simStartStrength(t0, protocol, it.target, it.set === it.sets - 1 && it.hand !== 'L');
  source.addEventListener('sample', onSetSample);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  run.live.timer = setInterval(tickSet, 100);
  keepAwake();
  persist();
}

function tickSet() {
  const L = run?.live;
  if (!L) return;
  const el = now() - L.t0;
  const ph = phaseAt(el, L.protocol);
  const key = `${ph.phase}${ph.rep}`;
  if (key !== L.lastPhase) {
    if (L.lastPhase && settings.get('vibration') && navigator.vibrate) {
      if (ph.phase === 'pull') navigator.vibrate(300);
      else if (ph.phase === 'rest') navigator.vibrate([90, 70, 90]);
    }
    L.lastPhase = key;
  }
  const done = pullsDone(el, L.protocol);
  if (done > L.set.repsCompleted) {
    L.set.repsCompleted = done;
    persist();
  }
  if (el >= L.end) finishSet('complete');
}

/** status: complete | aborted */
function finishSet(status) {
  const L = run?.live;
  if (!L) return;
  clearInterval(L.timer);
  if (status !== 'complete') L.cancelAudio();
  source.removeEventListener('sample', onSetSample);
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('pagehide', onPageHide);
  source.simStopCF();
  const el = now() - L.t0;
  const set = L.set;
  set.status = status;
  set.repsCompleted = status === 'complete' ? L.protocol.reps : pullsDone(el, L.protocol);
  set.endedAt = Date.now();
  if (run.plan[run.setIdx].test) {
    const t = analyzeLoadTest(set.samples, { ...run.opts, protocol: set.protocol });
    Object.assign(set, { peak: t.peak, hold: t.hold, load: status === 'complete' ? t.load : null });
  } else {
    const a = analyzeStrengthSet(set.samples, { ...run.opts, target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
    set.repsHit = a.hits;
    set.allHit = a.allHit;
  }
  if (status === 'aborted') {
    set.events.push({ type: 'aborted', t: el });
    run.record.aborted = true;
    run.ending = 'aborted';
  } else if (run.setIdx >= run.plan.length - 1) {
    run.ending = 'done';
  }
  run.restEnd = run.ending ? null : now() + run.plan[run.setIdx].restAfter;
  run.live = null;
  document.body.classList.remove('immersive');
  persist();
  run.stage = 'between';
  window.dispatchEvent(new CustomEvent('strength-stage'));
}

function setView(view, go) {
  const L = run.live;
  if (!L) return go('between');
  const onStage = () => go(run.stage);
  window.addEventListener('strength-stage', onStage);
  document.body.classList.add('immersive');
  const P = L.protocol;
  const it = run.plan[run.setIdx];
  const fieldEl = h('div', { class: 'phase-field' }, h('div', { class: 'phase-fill' }));
  const word = () => h('div', { class: 'phase-word' }, h('span', { class: 'pw' }), h('span', { class: 'ps' }));
  const base = word();
  const over = word();
  over.classList.add('over');
  fieldEl.append(base, over);
  const segs = h('div', { class: 'segments', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': P.reps }, Array.from({ length: P.reps }, () => h('i')));
  const repLabel = h('div', { class: 'rep-label' });
  const stale = h('div', { class: 'stale-ind' });
  const numEl = h('div', { class: 'big-num' });
  const gauge = new Gauge({ size: 300, stroke: 20, center: h('div', { class: 'gauge-center' }, numEl, h('div', { class: 'big-unit' }, unit())) });
  const bandEl = h('b');
  const peakEl = h('b');
  let peak = 0;
  const stateEl = h('b', { class: 'band-state' });
  const cue = h('div', { class: 'run-cue' });
  const panel = h('div', { class: 'run-panel' }, gauge.el,
    h('div', { class: 'run-stats' },
      it.test ? h('div', {}, h('span', {}, 'Peak'), peakEl) : h('div', {}, h('span', {}, 'Target'), h('b', {}, force(it.target))),
      h('div', {}, h('span', {}, it.test ? `Last ${STRENGTH_TEST.tail} s` : 'At target, this pull'), bandEl),
      h('div', {}, h('span', {}, 'Now'), stateEl)));
  const abortBtn = holdButton('Hold to stop', 1500, () => finishSet('aborted'), 'abort');
  put(view,
    fieldEl,
    h('div', { class: 'run-top' }, h('div', { class: 'run-row' }, h('div', { class: 'set-label-run' }, itemLabel(it)), stale, repLabel), segs),
    cue,
    panel,
    h('div', { class: 'run-bottom' }, abortBtn),
  );
  const band = L.band;
  let raf;
  const frame = () => {
    const live = run?.live;
    if (!live) return;
    const el = now() - live.t0;
    const ph = phaseAt(el, P);
    const tail = el > repWindow(P.reps - 1, P).end;
    const phase = tail ? 'rest' : ph.phase;
    view.dataset.phase = phase;
    const fill = phase === 'pull' ? ph.progress : ph.phase === 'countdown' ? 1 - ph.remaining / run.opts.countdown : tail ? 1 : 1 - ph.progress;
    fieldEl.style.setProperty('--fill', fill.toFixed(4));
    const w = tail ? 'Done' : ph.phase === 'pull' ? 'Pull' : ph.phase === 'rest' ? 'Rest' : 'Ready';
    const secs = tail ? '' : String(Math.max(1, Math.ceil(ph.remaining)));
    for (const layer of [base, over]) {
      layer.firstChild.textContent = w;
      layer.lastChild.textContent = secs;
    }
    const doneReps = ph.phase === 'countdown' ? 0 : tail ? P.reps : ph.phase === 'pull' ? ph.rep : ph.rep + 1;
    [...segs.children].forEach((s, i) => (s.className = i < doneReps ? 'done' : i === ph.rep && ph.phase === 'pull' ? 'now' : ''));
    segs.style.setProperty('--now', ph.phase === 'pull' ? ph.progress : 0);
    segs.setAttribute('aria-valuenow', doneReps);
    const cur = ph.phase === 'countdown' ? 0 : Math.min(P.reps - 1, ph.rep + (ph.phase === 'rest' ? 1 : 0));
    repLabel.replaceChildren(h('b', {}, `${P.works ? P.works[cur] : P.work} s`), ` ${cur + 1}/${P.reps}`);
    const sig = source.signal();
    stale.className = `stale-ind ${sig.state}`;
    stale.textContent = sig.state === 'stale' ? `Signal ${sig.since.toFixed(1)} s` : sig.state === 'lost' ? `No signal ${Math.floor(sig.since)} s` : sig.state === 'live' ? 'Live' : 'Waiting';
    cue.textContent = ph.phase === 'countdown' ? (it.test ? `Hands off. Then pull as hard as you can for all ${P.work} s.` : 'Hands off. Then load smoothly to the target.') : '';
    cue.style.visibility = cue.textContent ? '' : 'hidden'; // keep its space so the panel never moves

    const v = source.value ?? 0;
    numEl.textContent = force(Math.abs(v) < 0.05 ? 0 : v);
    const pulling = ph.phase === 'pull' && !tail;
    if (it.test) {
      // All out: no target. Show the peak, and the running mean over the last few seconds of the pull.
      if (pulling) peak = Math.max(peak, v);
      gauge.setMax(niceMax(Math.max(peak, v, 20), 10));
      gauge.set(Math.max(0, v), { peak: peak || null, target: null, band: null });
      peakEl.textContent = peak ? force(peak) : '—';
      const ws = repWindow(0, P);
      const lo = ws.end - STRENGTH_TEST.tail;
      stateEl.textContent = !pulling ? '—' : el < lo ? 'All out' : 'Hold on!';
      stateEl.className = `band-state ${pulling ? 'in' : ''}`;
      if (pulling && el > STRENGTH_TEST.tail + 0.3) {
        const a = analyzeLoadTest(live.set.samples.filter(([t]) => t <= Math.min(el, ws.end)), { ...run.opts, protocol: { ...P, work: Math.min(P.work, el) } });
        bandEl.textContent = a.hold != null ? force(a.hold) : '—';
      } else if (!pulling && el < 0) bandEl.textContent = '—';
      raf = requestAnimationFrame(frame);
      return;
    }
    gauge.setMax(niceMax(Math.max(it.target * 1.3, v), 10));
    gauge.set(Math.max(0, v), { target: it.target, band: [band.lo, band.hi], peak: null });
    const st = v >= band.lo ? 'in' : 'low';
    stateEl.textContent = !pulling ? '—' : st === 'in' ? 'At target' : 'Pull harder';
    stateEl.className = `band-state ${pulling ? st : ''}`;
    if (pulling) {
      const ws = repWindow(ph.rep, P);
      const from = ws.start + Math.min(run.opts.loadIn, (ws.end - ws.start) / 3);
      const recent = live.set.samples.slice(-200);
      bandEl.textContent = el - from > 0.3 ? `${Math.round(timeInBand(recent, from, el, band.lo, Infinity) * 100)} %` : '—';
    }
    raf = requestAnimationFrame(frame);
  };
  frame();
  return () => {
    cancelAnimationFrame(raf);
    gauge.destroy();
    window.removeEventListener('strength-stage', onStage);
    document.body.classList.remove('immersive');
  };
}

// Between sets: reps done, what's next, rest timer
function betweenView(view, go) {
  const o = run.opts;
  const set = run.record.sets[run.record.sets.length - 1];
  const it = run.plan[run.setIdx];
  const test = !!it.test;
  const a = test ? null : analyzeStrengthSet(set.samples, { ...o, target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
  const next = run.ending ? null : run.plan[run.setIdx + 1];
  const unitWord = test ? 'pull' : 'ladder';
  const saveWord = test ? 'Save the test' : 'Save session';
  const nextBtn = h('button', { class: 'btn primary wide start-btn' });
  const timerEl = h('div', { class: 'rest-clock' });
  const skip = holdButton('Hold to skip rest', 1200, () => { run.restEnd = now(); });
  const endLink = h('button', { class: 'link-btn', onclick: async () => {
    if (!(await confirmSheet(test ? 'End the test here?' : 'End the session here?', test ? 'The remaining pulls are skipped. Loads are saved for the pulls you finished.' : 'The remaining ladders are skipped. The session still counts if you did at least one pull.', test ? 'End test' : 'End session'))) return;
    run.record.endedEarly = true;
    run.ending = 'ended';
    go('between');
  } }, test ? 'End the test here' : 'End the session here');
  const sig = h('p', { class: 'muted small center' });
  let saving = false;

  const refresh = () => {
    const restLeft = run.restEnd == null ? 0 : run.restEnd - now();
    if (run.ending) {
      nextBtn.textContent = saving ? 'Saving…' : saveWord;
      nextBtn.disabled = saving;
    } else {
      nextBtn.textContent = `Start next ${unitWord}`;
      nextBtn.disabled = restLeft > 0 || source.mode === 'none';
    }
    endLink.hidden = !!run.ending;
  };

  const testCard = test ? h('div', { class: 'stats' },
    h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Peak'), h('div', { class: 'stat-value' }, forceU(set.peak))),
    h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, `Held, last ${STRENGTH_TEST.tail} s`), h('div', { class: 'stat-value' }, forceU(set.hold))),
    h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Ladder load'), h('div', { class: 'stat-value' }, set.load ? forceU(set.load) : '—'))) : null;
  const repChips = test ? null : h('div', { class: 'rep-chips' }, a.reps.map((r) => h('span', { class: `rep-chip ${r.hit ? 'hit' : 'miss'}`, title: r.flags.join(' ') },
    h('b', {}, `${r.work}s`), `${Math.round(r.timeAtTarget * 100)}%`)));

  put(view,
    h('header', { class: 'screen-head' },
      h('p', { class: 'step-kicker' }, `${kicker()} · ${unitWord} ${run.setIdx + 1} of ${run.plan.length}`),
      h('h1', {}, set.status === 'aborted' ? `${test ? 'Pull' : 'Ladder'} stopped` : `${test ? 'Pull' : 'Ladder'} done`),
      h('p', { class: 'lede' }, test ? `${itemLabel(it)}.${set.load ? '' : ' No load from this pull: it was stopped, or the signal was patchy.'}` : `${itemLabel(it)}: ${a.hits} of ${set.protocol.reps} pulls at ${forceU(set.target)}.`)),
    testCard,
    repChips,
    next ? h('div', { class: 'rest-card' },
      h('div', { class: 'stat-label' }, 'Rest, then'),
      h('p', { class: 'next-up' }, h('b', {}, itemLabel(next)), next.test ? `, ${next.protocol.work} s` : ` at ${forceU(next.target)}`),
      timerEl, skip) : null,
    next ? h('p', { class: 'muted small' }, 'Hands off the scale when you press Start: it re-zeroes, then counts down from 5.') : null,
    sig,
    h('div', { class: 'sticky-cta' }, nextBtn, endLink),
  );
  nextBtn.addEventListener('click', () => {
    if (run.ending) {
      if (saving) return;
      saving = true;
      refresh();
      saveSession().then(() => go('result'));
      return;
    }
    run.setIdx++;
    run.restEnd = null;
    startSet();
    go('set');
  });
  const timer = setInterval(() => {
    const left = run.restEnd == null ? 0 : run.restEnd - now();
    timerEl.textContent = left > 0 ? clock(left) : 'Rest done';
    timerEl.classList.toggle('ready', left <= 0);
    skip.hidden = left <= 0;
    const s = source.signal();
    sig.textContent = source.mode === 'none' ? 'Scale not connected.' : s.state === 'lost' ? 'No readings from the scale: press its button to wake it.' : '';
    refresh();
  }, 250);
  refresh();
  return () => clearInterval(timer);
}

async function saveSession() {
  const rec = run.record;
  rec.status = rec.aborted || rec.endedEarly ? 'aborted' : 'complete';
  rec.endedAt = Date.now();
  if (run.mode === 'test') {
    const loads = rec.sets.map((s) => ({ grip: s.grip, gripName: s.gripName, hand: s.hand, peak: s.peak, hold: s.hold, load: s.load }));
    rec.result = { counts: loads.some((x) => x.load > 0), loads };
    await db.put(rec);
    run.locked = false;
    return;
  }
  const counts = rec.sets.some((s) => s.repsCompleted > 0);
  const summary = strengthSummary({ plan: rec.plan, sets: rec.sets });
  rec.result = { counts, summary };
  if (run.mode === 'block') {
    const block = (await db.get(run.blockId)) || run.block;
    if (counts) {
      block.log.push({ sessionId: rec.id, index: block.log.length, date: rec.date, week: rec.week, ladders: run.week.ladders, grips: summary });
      rec.sessionIndex = block.log.length - 1;
      // Keep any load changed on the block page for the rest of the block.
      rec.grips.forEach((g, gi) => { if (block.meta.grips[gi]) block.meta.grips[gi].targets = { ...g.targets }; });
      if (block.log.length >= block.meta.sessions) block.status = 'complete';
    }
    await db.put(block);
    run.block = block;
  }
  await db.put(rec);
  run.locked = false;
}

function resultView(view) {
  const rec = run.record;
  const res = rec.result;
  const leave = () => { const back = run.mode === 'block' || run.items ? run.back : '#strength'; endRun(); nav(back); };
  const viewData = h('button', { class: 'link-btn', onclick: () => { const id = rec.id; endRun(); nav(`#strength-session/${id}`); } }, 'View the data');
  if (run.mode === 'test') {
    const loads = res.loads.filter((x) => x.load > 0);
    // Hand the loads to the forms: a new block, or a single session.
    const toForm = (into) => {
      const grips = rec.grips.map((g, gi) => ({ name: g.name, targets: Object.fromEntries(loads.filter((x) => x.grip === gi).map((x) => [x.hand, x.load])) }));
      return { ...into, hands: rec.hands, grips };
    };
    put(view,
      h('header', { class: 'screen-head' }, h('p', { class: 'step-kicker' }, 'Load test'), h('h1', {}, 'Your ladder loads')),
      loadTable(res.loads),
      h('p', { class: 'muted small' }, `Each load is the force you still held over the last ${STRENGTH_TEST.tail} s of a ${STRENGTH_TEST.work} s all-out pull${run.opts.testPct < 100 ? `, × ${run.opts.testPct} %` : ''}, rounded down to 0.5 kg. The new block and single session forms offer them for the next 60 days.`),
      h('div', { class: 'sticky-cta' },
        h('button', { class: 'btn primary wide', disabled: !loads.length, onclick: () => { draft = toForm(freshDraft()); endRun(); nav('#strength/new'); } }, 'New block with these loads'),
        h('button', { class: 'btn ghost wide', disabled: !loads.length, onclick: () => { single = toForm(single || { week: 0 }); endRun(); nav('#strength/single'); } }, 'Single session with these loads'),
        h('button', { class: 'link-btn', onclick: leave }, 'Done'),
        viewData),
    );
    return;
  }
  const hit = rec.sets.reduce((n, s) => n + (s.repsHit || 0), 0);
  const planned = rec.plan.reduce((n, it) => n + it.reps, 0);
  let next = null;
  if (run.mode === 'block') {
    const block = run.block;
    const plan = planFor(block, run.opts);
    const nextWk = plan.nextIndex != null ? strengthWeek(plan.nextIndex, run.opts) : null;
    next = block.status === 'complete' ? h('p', { class: 'ok-note' }, 'That was the last session of the block. Retest each grip with the load test, then start the next block.')
      : plan.nextDate ? h('p', { class: 'lede' }, `Next session: ${fmtDate(plan.nextDate)} (${relDay(plan.nextDate)}). ${weekLine(nextWk)}.`) : null;
  }
  put(view,
    h('header', { class: 'screen-head' }, h('p', { class: 'step-kicker' }, kicker()), h('h1', {}, 'Session saved')),
    h('div', { class: 'stats' }, h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Pulls at target'), h('div', { class: 'stat-value' }, `${hit}/${planned}`))),
    !res.counts ? h('div', { class: 'decision repeat' }, h('h2', {}, "Doesn't count"), h('p', {}, run.mode === 'block' ? 'No pulls were done, so the block is unchanged.' : 'No pulls were done.')) : summaryTable(res.summary, rec.grips),
    next,
    h('p', { class: 'muted small' }, REST_DAYS),
    h('div', { class: 'sticky-cta' },
      h('button', { class: 'btn primary wide', onclick: leave }, 'Done'),
      viewData),
  );
}

function loadTable(loads) {
  return h('table', { class: 'rep-table' },
    h('thead', {}, h('tr', {}, ['Grip', 'Hand', 'Peak', `Last ${STRENGTH_TEST.tail} s`, 'Load'].map((c) => h('th', {}, c)))),
    h('tbody', {}, (loads || []).map((x) => h('tr', { class: x.load ? '' : 'bad' },
      h('td', {}, x.gripName), h('td', {}, x.hand), h('td', {}, force(x.peak)), h('td', {}, x.hold != null ? force(x.hold) : '—'), h('td', {}, x.load ? force(x.load) : '—')))));
}

function summaryTable(summary, grips) {
  return h('table', { class: 'rep-table' },
    h('thead', {}, h('tr', {}, ['Grip', 'Hand', 'Load', 'Pulls done'].map((c) => h('th', {}, c)))),
    h('tbody', {}, (summary || []).map((g) => h('tr', { class: g.repsHit < g.planned ? 'bad' : '' },
      h('td', {}, grips?.[g.grip]?.name || g.grip + 1), h('td', {}, g.hand), h('td', {}, force(g.target)), h('td', {}, `${g.repsHit}/${g.planned}`)))));
}

// =================================================================================================
// Session detail (History)
// =================================================================================================
export function mountStrengthSession(view, id) {
  let ro = null;
  db.get(id).then(async (r) => {
    if (!r || (r.type !== 'strength-session' && r.type !== 'strength-test')) return put(view, h('p', { class: 'empty' }, 'This record no longer exists.'), h('a', { class: 'back-btn', href: '#history' }, '‹ History'));
    const block = await db.get(r.blockId);
    const o = { ...(r.options || {}) };
    const canvases = [];
    const isTest = r.type === 'strength-test';
    const setBlocks = (r.sets || []).map((set) => {
      if (isTest) {
        const t = analyzeLoadTest(set.samples || [], { ...o, protocol: set.protocol });
        const name = `${set.gripName}${set.hand === 'B' ? '' : ` · ${HANDS[set.hand]}`}`;
        const canvas = h('canvas', { class: 'chart', role: 'img', 'aria-label': `${name} load test force trace` });
        // The dashed line and band mark the force held over the last seconds, which sets the load.
        canvases.push([canvas, set, { band: null, target: t.hold || 0 }]);
        return h('section', { class: 'set-detail' },
          h('h2', { class: 'chart-title' }, `${name}: load ${t.load ? forceU(t.load) : '—'}`),
          h('p', { class: 'chart-legend' }, [`peak ${forceU(t.peak)}`, `last ${STRENGTH_TEST.tail} s ${t.hold != null ? forceU(t.hold) : '—'}`, t.valid ? null : 'patchy or not pulled', set.status !== 'complete' ? set.status : null].filter(Boolean).join(' · ')),
          canvas);
      }
      const a = analyzeStrengthSet(set.samples || [], { ...o, target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
      const name = `${set.gripName} · ${set.protocol?.works ? 'ladder' : 'set'} ${set.set + 1}${set.hand === 'B' ? '' : ` · ${HANDS[set.hand]}`}`;
      const canvas = h('canvas', { class: 'chart', role: 'img', 'aria-label': `${name} force trace with the target` });
      canvases.push([canvas, set, a]);
      return h('section', { class: 'set-detail' },
        h('h2', { class: 'chart-title' }, `${name}: ${forceU(set.target)}`),
        h('p', { class: 'chart-legend' }, [`${a.hits}/${set.protocol.reps} pulls at target`, set.status !== 'complete' ? set.status : null].filter(Boolean).join(' · ')),
        canvas,
        h('table', { class: 'rep-table' },
          h('thead', {}, h('tr', {}, ['Pull', 'Mean', 'Peak', 'At target', 'Cover', ''].map((c) => h('th', {}, c)))),
          h('tbody', {}, a.reps.map((rp) => h('tr', { class: rp.hit ? '' : 'bad' },
            h('td', {}, `${rp.work} s`), h('td', {}, force(rp.mean)), h('td', {}, force(rp.peak)), h('td', {}, `${Math.round(rp.timeAtTarget * 100)}%`),
            h('td', {}, `${Math.round(rp.coverage * 100)}%`), h('td', { class: 'flags' }, rp.flags.filter((f) => f !== 'patchy' || !rp.valid).join(' ')))))));
    });
    const status = r.status === 'complete' ? null : h('span', { class: 'tag warn' }, r.status);
    put(view,
      h('header', { class: 'screen-head' },
        h('a', { class: 'back-btn', href: '#history' }, '‹ History'),
        h('h1', {}, isTest ? 'Load test' : r.level ? 'Strength (old routine)' : r.single ? 'Single session' : blockTitle(), status),
        h('p', { class: 'lede' }, [dateTime(r.createdAt), isTest || r.single ? null : `session ${(r.sessionIndex ?? 0) + 1}`, r.week != null ? `week ${r.week + 1}` : null, (STRENGTH_HANDS[r.hands] || (HANDS[r.hands] ? handName(r.hands) : null))?.toLowerCase(), r.early ? 'early' : null, r.source === 'sim' ? 'Simulated' : null].filter(Boolean).join(' · '))),
      isTest ? loadTable(r.result?.loads || []) : r.result?.summary && r.result.counts ? summaryTable(r.result.summary, r.grips) : r.result && !r.result.counts ? h('div', { class: 'decision repeat' }, h('h2', {}, "Didn't count")) : null,
      block ? h('a', { class: 'link-btn', href: `#strength/${block.id}` }, `Open the block (${blockTitle(block)})`) : null,
      ...setBlocks,
      isTest ? h('p', { class: 'muted small' }, `Load = force held over the last ${STRENGTH_TEST.tail} s of a ${STRENGTH_TEST.work} s all-out pull${(o.testPct ?? 100) < 100 ? ` × ${o.testPct} %` : ''}, rounded down to 0.5 kg.`) : h('p', { class: 'muted small' }, `At target from ${o.tolPct ?? '—'} % under; a pull is done at ≥ ${o.hitPct ?? '—'} % of it at target${o.loadIn != null ? `, after ${o.loadIn} s to load up` : ''}.`),
      h('div', { class: 'export-bar' },
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-strength-session-${stamp()}.json`, exportPayload([r]), 'application/json') }, icon('share', 18), 'JSON'),
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-strength-session-${stamp()}.csv`, recordsToCSV([r]), 'text/csv') }, icon('share', 18), 'CSV'),
        h('button', { class: 'btn danger-ghost', onclick: async () => {
          if (!(await confirmSheet(isTest ? 'Delete this test?' : 'Delete this session?', isTest ? 'It is removed from this phone. Forms stop suggesting its loads.' : 'It is removed from this phone. A block keeps its summary line for it.'))) return;
          await db.delete(r.id);
          toast('Deleted');
          nav('#history');
        } }, icon('trash', 18), 'Delete')),
    );
    const draw = () => canvases.forEach(([c, set, a]) => drawSetTrace(c, set.samples || [], { protocol: set.protocol, target: a.target ?? set.target, band: a.band }));
    requestAnimationFrame(draw);
    ro = new ResizeObserver(() => draw());
    ro.observe(view);
  });
  return () => ro?.disconnect();
}
