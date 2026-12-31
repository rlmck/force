// Rehab: a 4-week, progressive, force-guided finger pulley rehab block (stage 4 of the five-stage rehab in
// The Rock Climber's Training Manual, Anderson). All numbers live in REHAB_DEFAULTS (core.js).
import {
  phaseAt, repWindow, analyzeRehabSet, summarizeRehabSession, nextTarget, startingTarget, rehabPlan, rehabCalendar,
  rehabBand, timeInBand, daysBetween, localISO, recordsToCSV,
  analyzeStrengthSet, strengthBand, strengthStart, otherHandNext, OTHER_HAND, handsTitle,
} from '../core.js';
import { source, now } from '../source.js';
import { settings, db, newId, recentNames } from '../store.js';
import { h, icon, Gauge, niceMax, force, forceU, unit, segmented, stepper, toast, holdButton, clock, sheet, confirmSheet, dateTime, drawSetTrace, shareFile, nav, backHook } from '../ui.js';
import { unlockAudio, scheduleCF, beep } from '../audio.js';
import { connectScale, keepAwake } from '../app.js';
import { pullFor } from './pull.js';
import { exportPayload, stamp } from './history.js';

const STEADY_NEEDED = 10;
const HANDS = { L: 'Left', R: 'Right' };
const other = (hand) => (hand === 'L' ? 'R' : 'L');

// ---- the book's text ---------------------------------------------------------------------------
const BOOK = "The Rock Climber's Training Manual";
export const STOP_MSG = 'Pause the programme. Rest, and get the finger assessed by a sports physio or hand specialist before continuing.';
const WARNING_SIGNS = 'Stop and get it checked if you notice: swelling, sharp pain, less range of movement, unusual lumps, twinges that come and go, tingling, or aches lasting many hours after a session (p. 77, 177).';
const LISTEN = 'Listen to your body to decide the load and when to raise it (p. 181). Going slightly too hard usually costs weeks (p. 183).';
const GRIP_NOTE = 'Avoid the closed crimp: it loads the finger joints very hard (p. 116). Avoid any hold that twists the fingers (p. 116–117).';
const REST_DAYS = 'No other finger training on rest days. Light aerobic exercise is fine (p. 126).';
const DEFAULT_GRIP = '20 mm edge, open hand / half crimp';

function safetyBody() {
  return h('div', { class: 'safety' },
    h('ul', {},
      h('li', {}, 'This follows the general rehab guidance in ', h('i', {}, BOOK), '. It is not a diagnosis or medical advice.'),
      h('li', {}, h('b', {}, 'For severe acute trauma where surgery might be needed, see a doctor immediately'), ' (p. 181). For fingers, a hand specialist. Rehab is ideally guided by a sports physiotherapist (p. 181).'),
      h('li', {}, "Start rehab only after at least a week's rest, once major swelling has gone and basic range of movement is back (p. 181–182)."),
      h('li', {}, "Don't take NSAIDs such as ibuprofen or aspirin for this: they hide warning signs and slow healing (p. 177, 181)."),
      h('li', {}, "Stop and get it checked if you notice: swelling, sharp pain, less range of movement, unusual lumps, twinges that come and go, tingling, or aches lasting many hours after a session (p. 77, 177). If several weeks of rest and rehab don't help, see a doctor (p. 181)."),
      h('li', {}, 'A torn finger tendon or ligament should end the climbing season (p. 174).')));
}
/** Everything a session needs to know, on one page: replaces the old safety sheet, pre-session check and checklists. */
function infoBody() {
  const sec = (title, ...items) => h('section', { class: 'info-sec' }, h('h2', {}, title), h('ul', {}, items.map((x) => h('li', {}, x))));
  return h('div', { class: 'safety rehab-info' },
    sec("Don't train today if you have",
      'Swelling, sharp pain, or less range of movement than last time.',
      'Aches that lasted many hours after the last session (p. 77, 177).'),
    sec('Warm up first',
      'Warm the finger: light exercise, a heat pad or warm water (p. 182).',
      'Move it through its pain-free range, increasing the range as it warms, then very light stretching (p. 182).',
      'Optional: H-tape the injured finger. It supports the A2 and A3 pulleys (p. 180).'),
    sec('During the session',
      GRIP_NOTE,
      'Load slowly, with no jerky or sudden moves (p. 115). A tone sounds if you go well over the target.',
      'Sharp pain: tap "Sharp pain: stop" and end the session (p. 176).',
      'Optional: in each 3 min rest, do one short strength set with your other hand. It keeps that hand strong while the injured one recovers.'),
    sec('Afterwards',
      'Ice the finger (p. 181) and repeat the range-of-movement exercises (p. 182).',
      REST_DAYS,
      LISTEN),
    h('section', { class: 'info-sec' }, h('h2', {}, 'Safety'), safetyBody()));
}
const showSafety = () => sheet({ title: 'Rehab: read before you start', body: infoBody(), buttons: [{ label: 'Close', value: true, kind: 'primary' }] });
const safetyButton = () => h('button', { class: 'info-btn', 'aria-label': 'Rehab information', onclick: () => showSafety() }, icon('info', 20));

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
const planFor = (block, opts = settings.rehabOptions()) => rehabPlan({ startDate: block.meta.startDate, done: block.log.map((e) => e.date), today: today() }, opts);
const blockTitle = (b) => b.meta.finger || `${HANDS[b.meta.hand]} hand`;
const ACTION = { raise: 'Raise', repeat: 'Repeat', drop: 'Drop', stop: 'Stop' };

/** DOM append that skips null/false (the h() helper does this for children; Element.append does not). */
const put = (el, ...xs) => el.append(...xs.flat().filter((x) => x != null && x !== false));
const field = (label, input, extra) => h('label', { class: 'form-row' }, h('span', { class: 'form-label' }, label), input, extra || null);

async function loadBlocks() {
  return (await db.all()).filter((r) => r.type === 'rehab-block');
}

// =================================================================================================
// Session runner state
// =================================================================================================
let run = null;
/** True while a session is under way (from the first timed set until it is saved). */
export const rehabRunning = () => !!run?.locked;

async function persist() {
  if (!run?.record) return;
  try {
    await db.put(run.record);
  } catch (err) {
    console.error(err);
  }
}

/** On load: any rehab session still marked "running" was interrupted. */
export async function recoverRehab() {
  let recs;
  try {
    recs = (await db.all()).filter((r) => r.type === 'rehab-session' && r.status === 'running');
  } catch {
    return;
  }
  for (const r of recs) {
    r.status = 'interrupted';
    for (const s of r.sets || []) if (s.status === 'running') s.status = 'interrupted';
    await db.put(r);
    const work = (r.sets || []).filter((s) => s.kind === 'work').length;
    const v = await sheet({
      title: 'Unfinished rehab session',
      body: `${r.meta?.finger || 'Rehab'}, ${new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. The app closed during the session (${work} working set${work === 1 ? '' : 's'} started). The data is saved, but it doesn't count toward the block. If the finger hurt, don't repeat the session today.`,
      buttons: [{ label: 'Discard', value: 'discard', kind: 'ghost' }, { label: 'View', value: 'view', kind: 'primary' }],
    });
    if (v === 'discard') await db.delete(r.id);
    else if (v === 'view') nav(`#rehab-session/${r.id}`);
  }
}

// =================================================================================================
// Router entry
// =================================================================================================
export function mountRehab(view, arg) {
  if (arg === 'run') {
    if (!run) {
      location.replace('#rehab');
      return null;
    }
    return mountRunner(view);
  }
  if (arg === 'new') return newBlockView(view);
  if (arg === 'single') return singleView(view);
  if (arg) return blockView(view, arg);
  return homeView(view);
}

// ---- home: list of blocks ----------------------------------------------------------------------
function homeView(view) {
  const list = h('div', { class: 'block-list' });
  put(view, 
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#plans' }, '‹ Plans'),
      h('h1', {}, 'Rehab', safetyButton()),
      h('p', { class: 'lede' }, 'A 4-week, progressive finger pulley rehab block on the hangboard, guided by the scale. It is stage 4 of the five-stage rehab in ', h('i', {}, BOOK), '.')),
    list,
    h('a', { class: 'btn primary wide', href: '#rehab/new' }, 'New block'),
    h('a', { class: 'btn ghost wide', href: '#rehab/single' }, 'Single session'),
    h('p', { class: 'muted small' }, `A single session runs the same warm-up set and ${settings.rehabOptions().workSets} × ${settings.rehabOptions().protocol.reps} × ${settings.rehabOptions().protocol.work} s sets at a target you set, outside any block. It doesn't change a block's plan.`),
  );
  loadBlocks().then((blocks) => {
    if (!blocks.length) {
      list.replaceChildren(h('div', { class: 'rehab-intro' },
        h('p', {}, 'Start after at least 1, and generally no more than 4, weeks of rest (p. 181), once major swelling has gone and basic range of movement is back (p. 182).'),
        h('p', {}, "The book's A2 pulley example: 2 weeks' complete rest, then 4 weeks of conservative, progressive hangboarding starting at half the normal starting load, with an extra rest day each week (p. 182)."),
        h('p', { class: 'muted' }, '10 sessions over 28 days, one every 3rd day. Each session: a warm-up set, then 3 sets of 6 × 10 s pulls with 5 s rest, on the injured hand only.')));
      return;
    }
    const opts = settings.rehabOptions();
    list.replaceChildren(...blocks.map((b) => {
      const plan = planFor(b);
      const done = b.log.length;
      const status = b.status === 'complete' ? h('span', { class: 'tag ok' }, 'Complete')
        : b.status === 'stopped' ? h('span', { class: 'tag danger' }, 'Paused')
          : h('span', { class: 'tag' }, `${done} of ${opts.sessions}`);
      const sub = b.status === 'active' ? `Next: ${fmtDate(plan.nextDate)} (${relDay(plan.nextDate)}), ${forceU(b.nextTarget)}` : b.status === 'complete' ? `Finished at ${forceU(b.log[b.log.length - 1]?.target)}` : 'Get it assessed before continuing';
      return h('a', { class: 'h-item', href: `#rehab/${b.id}` },
        h('div', { class: `h-kind rehab` }, HANDS[b.meta.hand][0]),
        h('div', { class: 'h-main' }, h('div', { class: 'h-title' }, blockTitle(b), status), h('div', { class: 'h-sub' }, [b.meta.name, sub].filter(Boolean).join(' · '))),
        icon('chevron', 20));
    }));
  });
  return null;
}

// ---- new block form ----------------------------------------------------------------------------
let draft = null;
function freshDraft(from) {
  return {
    name: from?.meta.name || '',
    hand: from?.meta.hand || 'L',
    finger: from?.meta.finger || '',
    grip: from?.meta.grip || DEFAULT_GRIP,
    restWeeks: '',
    baseline: from?.meta.baseline ?? '',
    healthyMax: from?.meta.healthyMax ?? '',
    startDate: today(),
    target: from ? String(from.log[from.log.length - 1]?.target ?? from.nextTarget ?? '') : '',
    targetFromPrevious: from ? from.log[from.log.length - 1]?.target ?? from.nextTarget : null,
    previousId: from?.id || null,
  };
}

function newBlockView(view) {
  draft ??= freshDraft();
  const d = draft;
  const listId = 'rehab-names';
  const datalist = h('datalist', { id: listId });
  const recentPull = h('div', { class: 'recent-pull' });
  db.all().then((recs) => {
    datalist.replaceChildren(...recentNames(recs).map((n) => h('option', { value: n })));
    // Offer the best pull of the uninjured hand from the last 24 h (e.g. just measured with "Measure now").
    const since = Date.now() - 86400000;
    let best = null;
    for (const r of recs) {
      if (r.type !== 'pulls' || r.createdAt < since - 3600000) continue;
      for (const p of r.pulls) if (p.at >= since && p.hand === other(d.hand) && (!d.name || !p.name || p.name === d.name) && (!best || p.peak > best.peak)) best = p;
    }
    if (best) {
      recentPull.replaceChildren(h('button', { type: 'button', class: 'link-btn', onclick: () => { healthy.value = best.peak.toFixed(1); d.healthyMax = healthy.value; update(); } },
        `Use ${kg(best.peak)}: best ${HANDS[other(d.hand)].toLowerCase()}-hand pull in the last 24 h`));
    }
  });

  const input = (key, attrs) => {
    const el = h('input', { class: 'field', value: d[key], autocomplete: 'off', ...attrs });
    el.addEventListener('input', () => { d[key] = el.value; update(); });
    return el;
  };
  const name = input('name', { type: 'text', list: listId, placeholder: 'Optional' });
  const finger = input('finger', { type: 'text', placeholder: 'e.g. Left ring A2' });
  const grip = input('grip', { type: 'text' });
  const restWeeks = input('restWeeks', { type: 'number', inputmode: 'decimal', step: '0.5', min: '0', max: '52', placeholder: 'e.g. 2' });
  const baseline = input('baseline', { type: 'number', inputmode: 'decimal', step: '0.5', min: '0', placeholder: 'Optional' });
  const healthy = input('healthyMax', { type: 'number', inputmode: 'decimal', step: '0.5', min: '0', placeholder: 'Optional' });
  const startDate = input('startDate', { type: 'date' });
  const target = input('target', { type: 'number', inputmode: 'decimal', step: '0.5', min: '0.5', placeholder: 'kg' });
  const restWarn = h('p', { class: 'form-warn' });
  const targetNote = h('p', { class: 'form-note' });
  const healthyLabel = h('span');
  const measure = h('button', { type: 'button', class: 'btn small ghost', onclick: () => pullFor({
    hand: other(d.hand), name: d.name, back: '#rehab/new',
    label: `Measuring your uninjured ${HANDS[other(d.hand)].toLowerCase()} hand for rehab. Use the same grip (${d.grip || 'your rehab grip'}). Tap Reset, pull max, then go back.`,
  }) }, 'Measure now');

  function update() {
    const w = num(d.restWeeks);
    restWarn.textContent = w == null ? '' : w < 1 ? 'The book says rest at least 1 week first (p. 181). Generally no more than 4.' : w > 4 ? 'The book says generally no more than 4 weeks of rest (p. 181).' : '';
    restWarn.hidden = !restWarn.textContent;
    healthyLabel.textContent = `Uninjured (${HANDS[other(d.hand)].toLowerCase()}) hand max, kg`;
    const st = startingTarget({ baseline: num(d.baseline), healthyMax: num(d.healthyMax) }, settings.rehabOptions());
    const t = num(d.target);
    if (d.targetFromPrevious != null) {
      targetNote.textContent = `Pre-filled with the last target of the previous block (${kg(d.targetFromPrevious)}).`;
    } else if (st.target != null) {
      targetNote.textContent = st.basis === 'baseline'
        ? `${kg(st.target)} = ${st.pct} % of your ${kg(st.from)} baseline (half the normal starting load, p. 182).`
        : `${kg(st.target)} = ${st.pct} % of your uninjured hand's ${kg(st.from)} max (Inferred: the book only says start at an "extremely low load", p. 182).`;
      if (t == null || target.dataset.auto === '1') {
        d.target = String(st.target);
        target.value = d.target;
        target.dataset.auto = '1';
      }
    } else {
      targetNote.textContent = 'Start very light: "extremely low load (perhaps just the weight of the limb)" (p. 182). Or open More details to work it out from your uninjured hand.';
    }
  }
  target.addEventListener('input', () => (target.dataset.auto = '0'));

  async function submit(e) {
    e.preventDefault();
    const t = num(d.target);
    const st = startingTarget({ baseline: num(d.baseline), healthyMax: num(d.healthyMax) }, settings.rehabOptions());
    const cap = d.targetFromPrevious ?? st.target;
    if (!(t > 0)) return toast('Set a starting target in kg.', 3000);
    if (!d.startDate) d.startDate = today();
    const w = num(d.restWeeks);
    const block = {
      id: newId('rehab'),
      type: 'rehab-block',
      status: 'active',
      createdAt: Date.now(),
      meta: { name: d.name.trim(), hand: d.hand, finger: d.finger.trim(), grip: d.grip.trim() || DEFAULT_GRIP, restWeeks: w, baseline: num(d.baseline), healthyMax: num(d.healthyMax), startDate: d.startDate },
      start: { target: t, basis: d.targetFromPrevious != null ? 'previous' : st.basis, computed: cap },
      previousBlockId: d.previousId,
      nextTarget: t,
      drops: 0,
      log: [],
      events: [],
    };
    await db.put(block);
    draft = null;
    nav(`#rehab/${block.id}`);
  }

  put(view, 
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#rehab', onclick: () => (draft = null) }, '‹ Rehab'),
      h('h1', {}, d.previousId ? 'Another block' : 'New rehab block', safetyButton()),
      h('p', { class: 'lede' }, `${settings.rehabOptions().sessions} sessions over 28 days on the injured hand only.`)),
    h('form', { class: 'form', onsubmit: submit },
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Injured hand'),
        segmented([{ label: 'Left', value: 'L' }, { label: 'Right', value: 'R' }], d.hand, (v) => { d.hand = v; update(); })),
      field('Starting target, kg', target, targetNote),
      h('details', { class: 'more-details', open: !!(d.healthyMax || d.baseline || d.restWeeks) },
        h('summary', {}, 'More details (optional)'),
        field('Name', name), datalist,
        field('Finger and pulley', finger),
        field('Grip', grip, h('p', { class: 'form-note' }, GRIP_NOTE)),
        field('Rest completed (weeks)', restWeeks, restWarn),
        field('Pre-injury baseline, kg', baseline, h('p', { class: 'form-note' }, 'The load you used for a normal 6 × 10 s set on this grip with this hand. Fills in the target.')),
        h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, healthyLabel), h('div', { class: 'field-row' }, healthy, measure), recentPull),
        field('Start date', startDate)),
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Create block')),
  );
  update();
  return null;
}

// ---- block view --------------------------------------------------------------------------------
function blockView(view, id) {
  Promise.all([db.get(id), db.all()]).then(([block, all]) => {
    if (!block || block.type !== 'rehab-block') return put(view, h('p', { class: 'empty' }, 'This block no longer exists.'), h('a', { class: 'back-btn', href: '#rehab' }, '‹ Rehab'));
    const opts = settings.rehabOptions();
    const sessions = all.filter((r) => r.type === 'rehab-session' && r.blockId === id).sort((a, b) => a.createdAt - b.createdAt);
    const plan = planFor(block, opts);
    const cal = rehabCalendar(plan, block.meta.startDate, today(), opts);
    const m = block.meta;

    const head = h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#rehab' }, '‹ Rehab'),
      h('h1', {}, blockTitle(block), safetyButton()),
      h('p', { class: 'lede' }, [m.name, `${HANDS[m.hand]} hand`, m.grip, `started ${fmtDate(m.startDate)}`].filter(Boolean).join(' · ')));

    const strip = h('div', { class: 'cal-strip', role: 'list', 'aria-label': 'Block calendar' },
      cal.map((c) => h('div', { class: `cal-day ${c.state}${c.today ? ' today' : ''}`, role: 'listitem', title: `${fmtDate(c.date)}: ${c.state}` },
        h('span', { class: 'cal-num' }, new Date(`${c.date}T12:00:00`).getDate()),
        c.session != null ? h('span', { class: 'cal-s' }, `S${c.session + 1}`) : null)));
    const legend = h('p', { class: 'chart-legend cal-legend' },
      h('i', { class: 'lg cal-done' }), 'done', h('i', { class: 'lg cal-next' }), 'next', h('i', { class: 'lg cal-planned' }), 'planned', h('i', { class: 'lg cal-missed' }), 'missed');

    let main;
    if (block.status === 'stopped') {
      main = h('div', { class: 'stop-card' },
        h('h2', {}, 'Programme paused'),
        h('p', {}, STOP_MSG),
        h('p', { class: 'muted' }, block.lastDecision?.reason || ''),
        h('button', { class: 'btn ghost wide', onclick: async () => {
          const ok = await sheet({ title: 'Resume the block?', body: 'Only resume once a sports physio or hand specialist has assessed the finger and is happy for you to continue.', buttons: [{ label: 'Cancel', value: false }, { label: 'It has been assessed', value: true, kind: 'primary' }] });
          if (!ok) return;
          block.status = 'active';
          block.drops = 0;
          block.events.push({ type: 'resumed', at: Date.now() });
          await db.put(block);
          rerender();
        } }, 'Resume after assessment'));
    } else if (block.status === 'complete') {
      main = endOfBlock(block, opts);
    } else {
      const next = plan.sessions[plan.nextIndex];
      // Today's target: suggested by the progression, adjustable either way right here.
      let chosen = block.nextTarget;
      const suggestNote = h('p', { class: 'muted small center' });
      const syncNote = () => (suggestNote.textContent = Math.abs(chosen - block.nextTarget) < 1e-9 ? `Suggested target. Adjust it up or down if you need to.` : `Suggested ${forceU(block.nextTarget)}. ${chosen > block.nextTarget ? 'Raise with care: going slightly too hard usually costs weeks (p. 183).' : ''}`);
      syncNote();
      main = h('div', { class: 'today-card' },
        h('div', { class: 'today-top' },
          h('div', {}, h('div', { class: 'stat-label' }, `Session ${plan.nextIndex + 1} of ${opts.sessions}`),
            h('div', { class: 'today-date' }, plan.nextDate === today() ? 'Today' : fmtDate(plan.nextDate), h('small', {}, plan.nextDate === today() ? '' : ` ${relDay(plan.nextDate)}`)))),
        h('div', { class: 'target-pick' },
          h('div', { class: 'stat-label' }, 'Target'),
          stepper(chosen, { min: opts.minTarget, max: 200, step: 0.5, format: (v) => `${force(v)} ${unit()}` }, (v) => { chosen = Math.round(v * 10) / 10; syncNote(); }),
          suggestNote),
        plan.missed.length ? h('p', { class: 'form-warn' }, `The planned day (${fmtDate(plan.missed[0])}) has passed. The rest of the block is planned from your next session.`) : null,
        block.lastDecision ? h('p', { class: 'muted small' }, `Last session: ${ACTION[block.lastDecision.action]}. ${block.lastDecision.reason}`) : null,
        h('button', { class: 'btn primary wide start-btn', onclick: () => startSession(block, chosen) }, plan.tooSoon ? 'Start session (early)' : 'Start session'),
        next && plan.restDays != null ? h('p', { class: 'muted small center' }, `${plan.restDays} full rest day${plan.restDays === 1 ? '' : 's'} since the last session. The plan uses ${opts.spacingDays - 1}.`) : null);
    }

    const logTable = block.log.length
      ? h('table', { class: 'rep-table log-table' },
        h('thead', {}, h('tr', {}, ['#', 'Date', 'Target', 'Reps', 'Next'].map((c) => h('th', {}, c)))),
        h('tbody', {}, block.log.map((e) => h('tr', { class: e.action === 'drop' || e.action === 'stop' ? 'bad' : '', onclick: () => (nav(`#rehab-session/${e.sessionId}`)) },
          h('td', {}, e.index + 1), h('td', {}, fmtDate(e.date, { day: 'numeric', month: 'short' })), h('td', {}, force(e.target)),
          h('td', {}, `${e.repsHit}/${e.planned}`), h('td', {}, `${ACTION[e.action]} ${force(e.next)}`)))))
      : null;
    const others = sessions.filter((s) => !block.log.some((e) => e.sessionId === s.id));

    view.replaceChildren();
    put(view,
      head,
      main,
      h('h2', { class: 'chart-title' }, 'Calendar'),
      legend,
      strip,
      h('ul', { class: 'checklist' }, h('li', {}, REST_DAYS), h('li', {}, LISTEN)),
      logTable ? h('h2', { class: 'chart-title' }, 'Sessions') : null,
      logTable,
      others.length ? h('div', { class: 'other-sessions' }, h('p', { class: 'muted small' }, "Sessions that didn't count (aborted before any working set, or interrupted):"),
        others.map((s) => h('a', { class: 'link-btn', href: `#rehab-session/${s.id}` }, `${dateTime(s.createdAt)}: ${s.status}`))) : null,
      h('div', { class: 'export-bar' },
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-rehab-${stamp()}.json`, exportPayload([block, ...sessions]), 'application/json') }, icon('share', 18), 'JSON'),
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-rehab-${stamp()}.csv`, recordsToCSV(sessions), 'text/csv') }, icon('share', 18), 'CSV'),
        h('button', { class: 'btn danger-ghost', onclick: async () => {
          if (!(await confirmSheet('Delete this block?', `The block and its ${sessions.length} session${sessions.length === 1 ? '' : 's'} are removed from this phone. Export first if you want a copy.`))) return;
          for (const s of sessions) await db.delete(s.id);
          await db.delete(block.id);
          toast('Deleted');
          nav('#rehab');
        } }, icon('trash', 18), 'Delete')),
    );
  });
  const rerender = () => {
    view.replaceChildren();
    blockView(view, id);
  };
  return null;
}

/** End-of-block summary (after session 7). */
function endOfBlock(block, opts) {
  const log = block.log;
  const last = log[log.length - 1];
  const hm = block.meta.healthyMax;
  return h('div', { class: 'eob' },
    h('h2', {}, 'Block complete'),
    h('p', { class: 'lede' }, `${log.length} sessions, from ${forceU(log[0]?.target)} to ${forceU(last?.target)}.`),
    h('h3', { class: 'mini-title' }, 'Target per session'),
    lineChart(log.map((e) => e.target), { fmt: (v) => force(v), unitLabel: unit() }),
    h('table', { class: 'rep-table' },
      h('thead', {}, h('tr', {}, ['#', 'Target', 'Reps hit'].map((c) => h('th', {}, c)))),
      h('tbody', {}, log.map((e) => h('tr', {}, h('td', {}, e.index + 1), h('td', {}, force(e.target)), h('td', {}, `${e.repsHit}/${e.planned}`))))),
    hm > 0 && last ? h('div', { class: 'stat eob-pct' },
      h('div', { class: 'stat-label' }, 'Last target, as % of the uninjured hand'),
      h('div', { class: 'stat-value' }, `${Math.round((last.target / hm) * 100)} %`),
      h('div', { class: 'stat-sub' }, `${forceU(last.target)} of ${forceU(hm)}. In the book's example, after two 4-week rounds the finger tested at about 80 % of its previous strength (p. 182).`)) : null,
    h('div', { class: 'next-steps' },
      h('h3', {}, 'What next'),
      h('p', {}, 'If progress stalls, try a few weeks of moderate climbing (if safe), then another round. Severe injuries may need 3 or more rounds over several months (p. 182–183).'),
      h('p', {}, "The book's example: 3 weeks off, another 4-week round, a month of moderate climbing, then a third round; 6 months in all (p. 182)."),
      h('p', {}, 'After rehab, stage 5 is a return to normal training at reduced volume. Mild swelling after hard sessions is normal; keep icing and doing range-of-movement work (p. 183).')),
    h('button', { class: 'btn primary wide', onclick: () => { draft = freshDraft(block); nav('#rehab/new'); } }, 'Start another block'));
}

function lineChart(values, { fmt = String, unitLabel = '' } = {}) {
  const W = 320;
  const H = 120;
  const pad = { l: 34, r: 10, t: 12, b: 20 };
  if (!values.length) return h('div');
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const x = (i) => pad.l + ((W - pad.l - pad.r) * (values.length === 1 ? 0.5 : i / (values.length - 1)));
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - (v - lo + span * 0.1) / (span * 1.2));
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  return h('svg:svg', { viewBox: `0 0 ${W} ${H}`, class: 'mini-chart', role: 'img', 'aria-label': `Target per session: ${values.map(fmt).join(', ')} ${unitLabel}` },
    h('svg:text', { x: pad.l - 6, y: y(hi), class: 'mc-axis', 'text-anchor': 'end', 'dominant-baseline': 'central' }, fmt(hi)),
    hi !== lo ? h('svg:text', { x: pad.l - 6, y: y(lo), class: 'mc-axis', 'text-anchor': 'end', 'dominant-baseline': 'central' }, fmt(lo)) : null,
    h('svg:path', { d, class: 'mc-line' }),
    values.map((v, i) => h('svg:circle', { cx: x(i), cy: y(v), r: 4, class: 'mc-dot' })),
    values.map((v, i) => h('svg:text', { x: x(i), y: H - 4, class: 'mc-axis', 'text-anchor': 'middle' }, String(i + 1))));
}

// =================================================================================================
// Starting a session
// =================================================================================================
// ---- single session, outside any block -----------------------------------------------------------
let single = null;
function singleView(view) {
  single ??= { hand: 'L', target: '', grip: DEFAULT_GRIP };
  const d = single;
  const target = h('input', { class: 'field', type: 'number', inputmode: 'decimal', step: '0.5', min: '0.5', placeholder: 'kg', value: d.target });
  target.addEventListener('input', () => (d.target = target.value));
  const grip = h('input', { class: 'field', type: 'text', value: d.grip });
  grip.addEventListener('input', () => (d.grip = grip.value));
  const submit = async (e) => {
    e.preventDefault();
    const t = num(d.target);
    if (!(t > 0)) return toast('Set a target in kg.', 3000);
    // A stand-in block, never saved: the runner reads its hand and grip, and saveSession skips the progression.
    const pseudo = { id: null, single: true, status: 'active', meta: { name: '', hand: d.hand, finger: '', grip: d.grip.trim() || DEFAULT_GRIP }, log: [], nextTarget: t };
    await startSession(pseudo, t);
  };
  put(view,
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#rehab' }, '‹ Rehab'),
      h('h1', {}, 'Single session', safetyButton()),
      h('p', { class: 'lede' }, `A warm-up set, then ${settings.rehabOptions().workSets} × ${settings.rehabOptions().protocol.reps} × ${settings.rehabOptions().protocol.work} s at your target, outside any block. Saved to History.`)),
    h('form', { class: 'form', onsubmit: submit },
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Injured hand'),
        segmented([{ label: 'Left', value: 'L' }, { label: 'Right', value: 'R' }], d.hand, (v) => (d.hand = v))),
      field('Target, kg', target, h('p', { class: 'form-note' }, 'Start very light: "extremely low load (perhaps just the weight of the limb)" (p. 182). Raise with care: going slightly too hard usually costs weeks (p. 183).')),
      field('Grip', grip, h('p', { class: 'form-note' }, GRIP_NOTE)),
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Start session')),
  );
  return null;
}

/**
 * From Train, hand by hand. plan: handsPlan() output. block: the hand's active block, or null; asBlock starts a new
 * 4-week block, saved only once the first set starts, so backing out leaves nothing behind.
 */
export function startHandsRehab({ plan, target, block = null, asBlock = false, strength = null }) {
  const meta = { name: '', hand: plan.hand, finger: '', grip: DEFAULT_GRIP };
  const b = block || (asBlock
    ? { id: newId('rehab'), type: 'rehab-block', status: 'active', createdAt: Date.now(), meta: { ...meta, restWeeks: null, baseline: null, healthyMax: null, startDate: today() },
      start: { target, basis: null, computed: null }, previousBlockId: null, nextTarget: target, drops: 0, log: [], events: [] }
    : { id: null, single: true, status: 'active', meta, log: [], nextTarget: target });
  return startSession(b, target, { items: plan.items, strength, unsaved: !block && asBlock });
}

async function startSession(block, target = block.nextTarget, hands = null) {
  const opts = settings.rehabOptions();
  const plan = block.single ? { tooSoon: false } : planFor(block, opts);
  if (plan.tooSoon) {
    const body = block.log.length
      ? `Only ${plan.restDays} full rest day${plan.restDays === 1 ? '' : 's'} since the last session. The plan uses ${opts.spacingDays - 1} full rest days between sessions. The next session is planned for ${fmtDate(plan.earliest)}.`
      : `This block starts on ${fmtDate(block.meta.startDate)}.`;
    const go = await sheet({ title: 'Too soon', body, buttons: [{ label: 'Wait', value: false, kind: 'primary' }, { label: 'Start anyway', value: true }] });
    if (!go) return;
  }
  const sopts = settings.strengthOptions();
  run = {
    single: !!block.single,
    hands, // from Train: { items, strength: { hand, load, ladders, grip } or null, unsaved }
    ready: {}, // hands: when each hand has had its rest
    back: hands ? '#train' : block.single ? '#rehab/single' : `#rehab/${block.id}`,
    blockId: block.id,
    block,
    opts,
    sopts,
    otherTarget: await otherHandTarget(block, sopts),
    early: plan.tooSoon,
    stage: settings.get('rehabInfoHidden') ? 'preflight' : 'info',
    locked: false,
    index: block.log.length,
    suggested: block.nextTarget,
    target,
    grip: block.meta.grip,
    check: null, // the old yes/no pre-session check; now covered by the info page
    notes: '',
    record: null,
    setIdx: 0,
    plan: null,
    live: null,
    restEnd: null,
    ending: false,
    preSharp: undefined,
  };
  nav('#rehab/run');
}

/** Other-hand target: saved on the block after a session, else OTHER_HAND.startPct of its max, else a light default. */
async function otherHandTarget(block, sopts) {
  if (block.otherTarget > 0) return block.otherTarget;
  let max = block.meta.healthyMax > 0 ? block.meta.healthyMax : null;
  if (!max) {
    // Latest Pull session with that hand: its best pull.
    const hand = other(block.meta.hand);
    const recs = (await db.all()).filter((r) => r.type === 'pulls' && r.pulls?.some((p) => p.hand === hand)).sort((a, b) => b.createdAt - a.createdAt);
    if (recs[0]) max = Math.max(...recs[0].pulls.filter((p) => p.hand === hand).map((p) => p.peak));
  }
  return strengthStart(max, { ...sopts, startPct: OTHER_HAND.startPct }) ?? OTHER_HAND.fallback;
}
const otherItem = () => ({ kind: 'other', hand: other(run.block.meta.hand), reps: OTHER_HAND.protocol.reps, protocol: { ...OTHER_HAND.protocol }, target: run.otherTarget, label: `${HANDS[other(run.block.meta.hand)]} hand` });

function buildPlan() {
  if (run.hands) return run.hands.items;
  const o = run.opts;
  const warm = Math.max(o.minTarget / 2, Math.round(run.target * o.warmupPct * 10) / 1000);
  const plan = [{ kind: 'warmup', reps: o.warmupReps, target: warm, label: 'Warm-up set' }];
  for (let k = 0; k < o.workSets; k++) plan.push({ kind: 'work', reps: o.protocol.reps, target: run.target, label: `Set ${k + 1} of ${o.workSets}` });
  return plan;
}

function lockAndCreate() {
  const b = run.block;
  run.plan = buildPlan();
  run.locked = true;
  if (run.hands?.unsaved) db.put(b).catch((err) => console.error(err));
  run.record = {
    id: newId('rehabs'),
    type: 'rehab-session',
    status: 'running',
    createdAt: Date.now(),
    date: today(),
    blockId: b.id,
    single: run.single || undefined,
    sessionIndex: run.single ? null : run.index,
    early: run.early,
    meta: { name: b.meta.name, hand: b.meta.hand, finger: b.meta.finger, grip: run.grip },
    target: run.target,
    suggested: run.suggested,
    options: run.opts,
    strengthOptions: run.sopts,
    strength: run.hands?.strength ? { ...run.hands.strength } : undefined,
    source: source.mode,
    check: run.check ? { ...run.check } : null,
    warmup: null,
    sets: [],
    cooldown: {},
    notes: '',
    events: [],
  };
  persist();
}

function endRun() {
  run = null;
}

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

const kicker = () => (run.hands ? `${handsTitle(run.block.meta.hand, run.hands.strength?.hand)}${run.single ? '' : ` · session ${run.index + 1}`}` : run.single ? `Single session · ${HANDS[run.block.meta.hand]} hand` : `Session ${run.index + 1} · ${blockTitle(run.block)}`);
const stepHead = (title, lede, back) => h('header', { class: 'screen-head' },
  back || null,
  h('p', { class: 'step-kicker' }, kicker()),
  h('h1', {}, title),
  lede ? h('p', { class: 'lede' }, lede) : null);
const cancelLink = () => h('button', { class: 'back-btn', onclick: () => { const back = run.back; endRun(); nav(back); } }, '‹ Cancel');

// 1. Everything to know, on one page (can be hidden for next time)
function infoView(view, go) {
  const hide = h('input', { type: 'checkbox' });
  hide.checked = !!settings.get('rehabInfoHidden');
  put(view,
    stepHead('Before you start', `${HANDS[run.block.meta.hand]} hand · target ${forceU(run.target)} · 1 warm-up set, then ${run.opts.workSets} × ${run.opts.protocol.reps} × ${run.opts.protocol.work} s.`, cancelLink()),
    infoBody(),
    h('label', { class: 'dont-show' }, hide, h('span', {}, "Don't show this next time"), h('small', {}, 'It stays under the ⓘ button on the Rehab screens.')),
    h('div', { class: 'sticky-cta' }, h('button', { class: 'btn primary wide', onclick: () => { settings.set('rehabInfoHidden', hide.checked); go('preflight'); } }, 'Continue')),
  );
}

// 4. Signal check (same rules as the CF test)
function preflightView(view, go) {
  const ring = h('div', { class: 'steady-ring' });
  const ringNum = h('div', { class: 'steady-num' });
  const rate = h('div', { class: 'kv' });
  const reading = h('div', { class: 'kv' });
  const gap = h('div', { class: 'kv' });
  const status = h('p', { class: 'signal-status' });
  const begin = () => { lockAndCreate(); startSet(); go('set'); };
  const startBtn = h('button', { class: 'btn primary wide start-btn', disabled: true, onclick: begin }, 'Start warm-up set');
  const anyway = h('button', { class: 'link-btn', hidden: true, onclick: begin }, 'Signal is uneven. Start anyway');
  const connectBtn = h('button', { class: 'btn ghost wide', onclick: () => connectScale() }, 'Connect scale');
  const openedAt = now();
  source.simQuiet(true);
  put(view, 
    stepHead('Signal check', `Start unlocks after ${STEADY_NEEDED} s of steady readings.`, settings.get('rehabInfoHidden') ? cancelLink() : h('button', { class: 'back-btn', onclick: () => go('info') }, '‹ Info')),
    h('div', { class: 'signal-card' }, h('div', { class: 'ring-wrap' }, ring, ringNum), h('div', { class: 'kvs' }, rate, gap, reading)),
    status,
    connectBtn,
    h('ul', { class: 'checklist' },
      h('li', {}, h('b', {}, 'Hands off the scale. '), 'It re-zeroes when you press Start (and before each set), then counts down from 5.'),
      h('li', {}, h('b', {}, 'Keep this screen open. '), "Don't lock the phone or switch apps until the session is saved."),
      h('li', {}, h('b', {}, 'Sound up. '), 'Beeps for pull and rest, and a buzz if you go over the target band.')),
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
/** Pulls whose cue window has ended by elapsed time `el` (ladders have varying pull lengths). */
const pullsDone = (el, p) => { let n = 0; while (n < p.reps && el >= repWindow(n, p).end) n++; return n; };

function onSetSample(e) {
  const L = run?.live;
  if (!L) return;
  const el = e.detail.t - L.t0;
  if (el < -run.opts.countdown - 0.5 || el > L.end + 0.5) return;
  const f = e.detail.f;
  L.set.samples.push([Math.round(el * 1000) / 1000, Math.round(f * 100) / 100]);
  const ph = phaseAt(el, L.protocol);
  if (ph.phase === 'pull' && f > L.band.over && !L.set.overshootReps.includes(ph.rep)) {
    L.set.overshootReps.push(ph.rep);
    L.set.events.push({ type: 'overshoot', t: el, f });
    if (settings.get('sound')) beep('warn');
    if (settings.get('vibration') && navigator.vibrate) navigator.vibrate([60, 50, 60, 50, 60]);
  }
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

/** p: a plan item; by default the next injured-hand set. Other-hand sets (kind 'other') don't move setIdx. */
function startSet(p = run.plan[run.setIdx]) {
  const o = run.opts;
  unlockAudio();
  source.zero();
  const protocol = p.protocol ? { ...p.protocol } : { ...o.protocol, reps: p.reps };
  const t0 = now() + o.countdown;
  const set = { kind: p.kind, ...(p.hand ? { hand: p.hand } : {}), ...(p.gripName ? { gripName: p.gripName, set: p.set } : {}), index: run.setIdx, target: p.target, protocol, startedAt: Date.now(), tare: source.tare, samples: [], repsCompleted: 0, status: 'running', overshootReps: [], pain: null, allHit: null, allHitAuto: null, repsHit: null, sharp: false, events: [] };
  run.record.sets.push(set);
  const w = repWindow(p.reps - 1, protocol);
  run.live = {
    t0, set, item: p, protocol, band: p.kind === 'other' ? strengthBand(p.target, run.sopts) : rehabBand(p.target, o), end: w.end + 1.5, lastPhase: null, hiddenAt: null,
    cancelAudio: settings.get('sound') ? scheduleCF(t0, protocol) : () => {},
  };
  source.simQuiet(false);
  if (p.kind === 'other') source.simStartStrength(t0, protocol, p.target);
  else source.simStartSet(t0, protocol, p.target);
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

/** Hand by hand: note when the hand that just worked is rested, and wait for the hand that is next. */
function restForNext() {
  const it = run.plan[run.setIdx];
  run.ready[it.hand] = now() + it.ownRest;
  waitForNext();
}
function waitForNext() {
  const next = run.plan[run.setIdx + 1];
  if (!next && !run.ending) run.ending = 'done';
  run.restEnd = run.ending ? null : run.ready[next.hand] ?? now();
}

/** status: complete | sharp | aborted */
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
  if (set.kind === 'other') {
    // The uninjured hand: doesn't touch the rehab plan, the rest timer or the session's status.
    const a = analyzeStrengthSet(set.samples, { ...run.sopts, target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
    set.repsHit = a.hits;
    set.allHit = a.allHit;
    if (status !== 'complete') set.events.push({ type: 'aborted', t: el });
    if (run.hands) restForNext();
    run.live = null;
    document.body.classList.remove('immersive');
    persist();
    run.stage = 'between';
    window.dispatchEvent(new CustomEvent('rehab-stage'));
    return;
  }
  const a = analyzeRehabSet(set.samples, { ...run.opts, target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
  set.allHitAuto = a.allHit;
  set.allHit = a.allHit;
  set.repsHit = a.hits;
  set.repsHitAuto = a.hits;
  if (status === 'sharp') {
    set.sharp = true;
    set.events.push({ type: 'sharp-pain', t: el });
    run.ending = 'sharp';
  } else if (status === 'aborted') {
    set.events.push({ type: 'aborted', t: el });
    run.record.aborted = true;
    run.ending = 'aborted';
  } else if (run.setIdx >= run.plan.length - 1) {
    run.ending = 'done';
  }
  if (run.hands) restForNext();
  else run.restEnd = run.ending ? null : now() + (set.kind === 'warmup' ? run.opts.warmupRest : run.opts.setRest);
  run.live = null;
  document.body.classList.remove('immersive');
  persist();
  run.stage = 'between';
  // re-mount through the router's current view
  window.dispatchEvent(new CustomEvent('rehab-stage'));
}

// 5. Timed set (immersive, like the CF test)
function setView(view, go) {
  const L = run.live;
  if (!L) return go('between');
  const onStage = () => go(run.stage);
  window.addEventListener('rehab-stage', onStage);
  document.body.classList.add('immersive');
  const P = L.protocol;
  const p = L.item;
  const isOther = p.kind === 'other';
  const field = h('div', { class: 'phase-field' }, h('div', { class: 'phase-fill' }));
  const word = () => h('div', { class: 'phase-word' }, h('span', { class: 'pw' }), h('span', { class: 'ps' }));
  const base = word();
  const over = word();
  over.classList.add('over');
  field.append(base, over);
  const segs = h('div', { class: 'segments', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': P.reps }, Array.from({ length: P.reps }, () => h('i')));
  const repLabel = h('div', { class: 'rep-label' });
  const setLabel = h('div', { class: 'set-label-run' }, p.label);
  const stale = h('div', { class: 'stale-ind' });
  const numEl = h('div', { class: 'big-num' });
  const gauge = new Gauge({ size: 300, stroke: 20, center: h('div', { class: 'gauge-center' }, numEl, h('div', { class: 'big-unit' }, unit())) });
  const targetEl = h('b', {}, force(p.target));
  const bandEl = h('b');
  const stateEl = h('b', { class: 'band-state' });
  const cue = h('div', { class: 'run-cue' });
  const panel = h('div', { class: 'run-panel' }, gauge.el,
    h('div', { class: 'run-stats' },
      h('div', {}, h('span', {}, 'Target'), targetEl),
      h('div', {}, h('span', {}, isOther ? 'At target, this rep' : 'In band, this rep'), bandEl),
      h('div', {}, h('span', {}, 'Now'), stateEl)));
  const sharpBtn = h('button', { class: 'btn danger-ghost sharp-btn', type: 'button', onclick: () => finishSet('sharp') }, 'Sharp pain: stop');
  const abortBtn = holdButton(isOther ? 'Hold to stop this set' : 'Hold to abort', isOther ? 1200 : 1500, () => finishSet('aborted'), 'abort');
  put(view, 
    field,
    h('div', { class: 'run-top' }, h('div', { class: 'run-row' }, setLabel, stale, repLabel), segs),
    cue,
    panel,
    isOther ? h('div', { class: 'run-bottom' }, abortBtn) : h('div', { class: 'run-bottom two' }, sharpBtn, abortBtn),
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
    field.style.setProperty('--fill', fill.toFixed(4));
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
    if (P.works) {
      const cur = ph.phase === 'countdown' ? 0 : Math.min(P.reps - 1, ph.rep + (ph.phase === 'rest' ? 1 : 0));
      repLabel.replaceChildren(h('b', {}, `${P.works[cur]} s`), ` ${cur + 1}/${P.reps}`);
    } else repLabel.replaceChildren('Rep ', h('b', {}, ph.phase === 'countdown' ? 1 : Math.min(P.reps, ph.rep + 1)), ` / ${P.reps}`);
    const sig = source.signal();
    stale.className = `stale-ind ${sig.state}`;
    stale.textContent = sig.state === 'stale' ? `Signal ${sig.since.toFixed(1)} s` : sig.state === 'lost' ? `No signal ${Math.floor(sig.since)} s` : sig.state === 'live' ? 'Live' : 'Waiting';
    cue.textContent = ph.phase === 'countdown' ? (isOther ? `${p.label}. Hands off, then pull to the target. Harder is fine.` : 'Hands off. Then load slowly, no jerky moves.') : '';
    cue.style.visibility = cue.textContent ? '' : 'hidden'; // keep its space so the panel never moves

    const v = source.value ?? 0;
    numEl.textContent = force(Math.abs(v) < 0.05 ? 0 : v);
    gauge.setMax(niceMax(Math.max(p.target * 1.3, v), 10));
    gauge.set(Math.max(0, v), { target: p.target, band: [band.lo, band.hi], peak: null });
    const pulling = ph.phase === 'pull' && !tail;
    const st = v > band.over ? 'over' : v > band.hi ? 'high' : v >= band.lo ? 'in' : 'low';
    stateEl.textContent = !pulling ? '—' : isOther ? (st === 'low' ? 'Pull harder' : 'At target') : st === 'over' ? 'Too hard: ease off' : st === 'high' ? 'A bit high' : st === 'in' ? 'In band' : 'Pull a little harder';
    stateEl.className = `band-state ${pulling ? (isOther && st !== 'low' ? 'in' : st) : ''}`;
    panel.classList.toggle('over', pulling && st === 'over');
    if (pulling) {
      const ws = repWindow(ph.rep, P);
      const recent = live.set.samples.slice(-150);
      bandEl.textContent = el - ws.start > 0.5 ? `${Math.round(timeInBand(recent, ws.start, el, band.lo, isOther ? Infinity : band.hi) * 100)} %` : '—';
    }
    raf = requestAnimationFrame(frame);
  };
  frame();
  return () => {
    cancelAnimationFrame(raf);
    gauge.destroy();
    window.removeEventListener('rehab-stage', onStage);
    document.body.classList.remove('immersive');
  };
}

// 6. Between sets: how the set went, rest timer, and an optional set for the uninjured hand
function betweenView(view, go) {
  if (run.hands) return handsBetweenView(view, go);
  const o = run.opts;
  const sets = run.record.sets;
  const lastIdx = sets.findLastIndex((s) => s.kind !== 'other');
  const set = sets[lastIdx];
  const otherDone = sets.slice(lastIdx + 1).find((s) => s.kind === 'other');
  const a = analyzeRehabSet(set.samples, { ...o, target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
  const nextPlan = run.ending ? null : run.plan[run.setIdx + 1];
  const label = run.plan[run.setIdx].label;
  // One other-hand set per rest, after working sets, unless the session stopped for pain or was aborted.
  const offerOther = run.block.meta.hand in HANDS && set.kind === 'work' && !otherDone && (!run.ending || run.ending === 'done');

  const warnBox = h('div', { class: 'warn-box', hidden: true });
  const nextBtn = h('button', { class: 'btn primary wide start-btn' });
  const timerEl = h('div', { class: 'rest-clock' });
  const skip = holdButton('Hold to skip rest', 1200, () => { run.restEnd = now(); });
  const endLink = h('button', { class: 'link-btn', onclick: async () => {
    if (!(await confirmSheet('End the session here?', 'The remaining sets are skipped. The session counts if you did at least one rep of a working set. The target stays the same next time.', 'End session'))) return;
    run.record.endedEarly = true;
    run.ending = 'ended';
    go('between');
  } }, 'End the session here');
  const sig = h('p', { class: 'muted small center' });
  let saving = false;

  const refresh = () => {
    const msgs = [];
    if (set.sharp) msgs.push('Sharp pain: the rest of the session is skipped (p. 176). ' + WARNING_SIGNS);
    warnBox.replaceChildren(...msgs.map((m) => h('p', {}, m)));
    warnBox.hidden = !msgs.length;
    const restLeft = run.restEnd == null ? 0 : run.restEnd - now();
    if (run.ending) {
      nextBtn.textContent = saving ? 'Saving…' : 'Save session';
      nextBtn.disabled = saving;
    } else {
      nextBtn.textContent = `Start ${nextPlan.kind === 'warmup' ? 'warm-up set' : nextPlan.label.replace(' of ', '/')}`;
      nextBtn.disabled = restLeft > 0 || source.mode === 'none';
    }
    if (otherBtn) otherBtn.disabled = source.mode === 'none';
    endLink.hidden = !!run.ending;
  };

  const repChips = h('div', { class: 'rep-chips' }, a.reps.map((r) => h('span', { class: `rep-chip ${r.hit ? 'hit' : 'miss'}${r.overshoot ? ' over' : ''}`, title: r.flags.join(' ') },
    h('b', {}, r.index + 1), `${Math.round(r.timeInBand * 100)}%`)));

  // The uninjured hand: offer a set, or show how the one just done went.
  const oh = HANDS[other(run.block.meta.hand)];
  const OP = OTHER_HAND.protocol;
  let otherBtn = null;
  let otherCard = null;
  if (offerOther) {
    otherBtn = h('button', { class: 'btn wide', onclick: () => { startSet(otherItem()); go('set'); } }, `Start ${oh.toLowerCase()} hand`);
    otherCard = h('div', { class: 'other-card' },
      h('div', { class: 'other-head' }, h('b', {}, `Train your ${oh.toLowerCase()} hand while you rest`), h('small', {}, `Optional. ${OP.reps} × ${OP.work} s pulls, ${OP.rest} s rest, about ${Math.round((OP.reps * (OP.work + OP.rest)) / 10) * 10} s. Pulling harder than the target is fine.`)),
      h('div', { class: 'other-row' },
        stepper(run.otherTarget, { min: 1, max: 200, step: 0.5, format: (v) => `${force(v)} ${unit()}` }, (v) => { run.otherTarget = Math.round(v * 10) / 10; }),
        otherBtn));
  } else if (otherDone) {
    otherCard = h('p', { class: 'muted small' }, `${oh} hand: ${otherDone.repsHit ?? 0} of ${otherDone.protocol.reps} reps at ${forceU(otherDone.target)}${otherDone.status === 'complete' ? '' : ' (stopped early)'}.`);
  }

  put(view, 
    h('header', { class: 'screen-head' },
      h('p', { class: 'step-kicker' }, kicker()),
      h('h1', {}, set.status === 'aborted' ? `${label}: stopped` : set.sharp && set.status === 'sharp' ? `${label}: stopped` : `${label} done`),
      h('p', { class: 'lede' }, `${a.hits} of ${set.protocol.reps} reps in the band (${force(a.band.lo)}–${force(a.band.hi)} ${unit()}).${a.overshoots.length ? ` Overshoot on rep ${a.overshoots.map((i) => i + 1).join(', ')}: load more slowly.` : ''}`)),
    repChips,
    warnBox,
    otherCard,
    !run.ending ? h('div', { class: 'rest-card' }, h('div', { class: 'stat-label' }, `Rest before ${nextPlan.label.toLowerCase()}`), timerEl, skip) : null,
    !run.ending ? h('p', { class: 'muted small' }, 'Hands off the scale when you press Start: it re-zeroes, then counts down from 5.') : null,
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
    run.preSharp = undefined;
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

/** Between sets, hand by hand: how the last one went, what is next and for which hand, and the whole session as a list. */
function handsBetweenView(view, go) {
  const sets = run.record.sets;
  const set = sets[sets.length - 1];
  const strong = set.kind === 'other';
  const a = (strong ? analyzeStrengthSet : analyzeRehabSet)(set.samples, { ...(strong ? run.sopts : run.opts), target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
  const label = run.plan[set.index].label;
  const next = run.ending ? null : run.plan[run.setIdx + 1];
  const nextBtn = h('button', { class: 'btn primary wide start-btn' });
  const timerEl = h('div', { class: 'rest-clock' });
  const skip = holdButton('Hold to skip rest', 1200, () => { run.restEnd = now(); });
  const skipLadder = next?.kind === 'other' ? h('button', { class: 'link-btn', onclick: () => { run.setIdx++; waitForNext(); go('between'); } }, 'Skip this ladder') : null;
  const endLink = h('button', { class: 'link-btn', onclick: async () => {
    if (!(await confirmSheet('End the session here?', 'The remaining sets are skipped. What you have done is saved.', 'End session'))) return;
    run.record.endedEarly = true;
    run.ending = 'ended';
    go('between');
  } }, 'End the session here');
  const sig = h('p', { class: 'muted small center' });
  let saving = false;
  const refresh = () => {
    const left = run.restEnd == null ? 0 : run.restEnd - now();
    timerEl.textContent = left > 0 ? clock(left) : 'Ready';
    timerEl.classList.toggle('ready', left <= 0);
    skip.hidden = left <= 0;
    nextBtn.textContent = run.ending ? (saving ? 'Saving…' : 'Save session') : `Start ${HANDS[next.hand].toLowerCase()} hand`;
    nextBtn.disabled = run.ending ? saving : left > 0 || source.mode === 'none';
    const s = source.signal();
    sig.textContent = source.mode === 'none' ? 'Scale not connected.' : s.state === 'lost' ? 'No readings from the scale: press its button to wake it.' : '';
  };
  const done = (i) => sets.some((s) => s.index === i);
  const steps = run.plan.map((it, i) => {
    const state = done(i) ? 'done' : i <= run.setIdx || run.ending ? 'skipped' : i === run.setIdx + 1 ? 'next' : '';
    return h('li', { class: `${it.kind === 'other' ? 'strength' : 'rehab'} ${state}` }, h('span', {}, it.label), h('small', {}, state || forceU(it.target)));
  });
  put(view,
    h('header', { class: 'screen-head hands-head' },
      h('p', { class: 'step-kicker' }, kicker()),
      h('h1', {}, `${label}: ${set.status === 'complete' ? 'done' : 'stopped'}`),
      h('p', { class: 'lede' }, `${a.hits} of ${set.protocol.reps} pulls ${strong ? `at ${forceU(set.target)}` : `in the band (${force(a.band.lo)}–${force(a.band.hi)} ${unit()})`}.${a.overshoots?.length ? ` Overshoot on rep ${a.overshoots.map((i) => i + 1).join(', ')}: load more slowly.` : ''}`)),
    set.sharp ? h('div', { class: 'warn-box' }, h('p', {}, `Sharp pain: the rest of the session is skipped (p. 176). ${WARNING_SIGNS}`)) : null,
    next ? h('div', { class: `rest-card hands-next ${next.kind === 'other' ? 'strength' : 'rehab'}` },
      h('div', { class: 'stat-label' }, 'Next'),
      h('p', { class: 'next-up' }, h('b', {}, next.label), ` at ${forceU(next.target)}`),
      timerEl, skip) : null,
    h('ol', { class: 'hands-steps' }, steps),
    sig,
    h('div', { class: 'sticky-cta' }, nextBtn, next ? h('div', { class: 'hands-links' }, skipLadder, endLink) : null),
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
  const timer = setInterval(refresh, 250);
  refresh();
  return () => clearInterval(timer);
}

// 7. Save
async function saveSession() {
  const o = run.opts;
  const rec = run.record;
  const block = run.single ? run.block : (await db.get(run.blockId)) || run.block;
  const sum = summarizeRehabSession(rec.sets, o);
  const painIssue = sum.sharp || (sum.maxPain != null && sum.maxPain >= o.painDropMin);
  const counts = sum.workSetsDone > 0 || painIssue;
  // The uninjured hand's target moves on its own rules (Max strength's), whether or not the rehab session counts.
  // Ladders chosen on Train keep the load set there, so they skip that rule.
  const oh = run.hands ? {} : otherHandNext(run.otherTarget, rec.sets, run.sopts);
  if (rec.strength) {
    const ladders = run.plan.filter((it) => it.kind === 'other');
    rec.strength.hit = rec.sets.reduce((n, s) => n + (s.kind === 'other' ? s.repsHit || 0 : 0), 0);
    rec.strength.planned = ladders.reduce((n, it) => n + it.reps, 0);
  }
  if (oh.action) {
    rec.otherHand = { hand: other(block.meta.hand), used: run.otherTarget, ...oh }; // target = next time
    block.otherTarget = oh.target;
  }
  rec.status = sum.sharp ? 'stopped' : rec.aborted || rec.endedEarly ? 'aborted' : 'complete';
  rec.cooldown = null;
  rec.notes = run.notes.trim();
  rec.endedAt = Date.now();
  let decision = null;
  if (counts && !run.single) {
    decision = nextTarget(rec.target, { ...sum, prevDrops: block.drops || 0 }, o);
    block.log.push({ sessionId: rec.id, index: block.log.length, date: rec.date, target: rec.target, repsHit: sum.repsHit, planned: sum.planned, maxPain: sum.maxPain, sharp: sum.sharp, action: decision.action, next: decision.target, reason: decision.reason });
    rec.sessionIndex = block.log.length - 1;
    block.nextTarget = decision.target;
    block.drops = decision.drops;
    block.lastDecision = { action: decision.action, reason: decision.reason, at: Date.now() };
    if (decision.action === 'stop') block.status = 'stopped';
    else if (block.log.length >= o.sessions) block.status = 'complete';
    // A finished block is followed by time off (p. 182), so Train doesn't start another by itself.
    if (run.hands && block.status === 'complete') settings.setHand(block.meta.hand, { plan: null });
  }
  rec.result = { ...sum, counts, action: decision?.action ?? null, next: decision?.target ?? null, reason: decision?.reason ?? null };
  await db.put(rec);
  if (!run.single) await db.put(block);
  run.block = block;
  run.locked = false;
}

const strengthStat = (r) => (r.strength?.planned ? h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, `${HANDS[r.strength.hand]} hand pulls at target`), h('div', { class: 'stat-value' }, `${r.strength.hit}/${r.strength.planned}`),
  h('div', { class: 'stat-sub' }, `${r.strength.ladders} ladders at ${forceU(r.strength.load)}`)) : null);

// 8. Result
function resultView(view) {
  const rec = run.record;
  const res = rec.result;
  const block = run.block;
  const plan = run.single ? {} : planFor(block, run.opts);
  const leave = () => { const back = run.single && !run.hands ? '#rehab' : run.back; endRun(); nav(back); };
  let card;
  if (run.single) {
    card = res.sharp ? h('div', { class: 'decision drop' }, h('h2', {}, 'Sharp pain'), h('p', { class: 'warn-text' }, WARNING_SIGNS)) : null;
  } else if (!res.counts) {
    card = h('div', { class: 'decision repeat' }, h('h2', {}, "Doesn't count"), h('p', {}, 'No working sets were done, so the block is unchanged. Rest before trying again.'));
  } else {
    const titles = { raise: `Next time: ${forceU(res.next)}`, repeat: `Next time: ${forceU(res.next)} again`, drop: `Next time: ${forceU(res.next)}`, stop: 'Pause the programme' };
    card = h('div', { class: `decision ${res.action}` },
      h('div', { class: 'stat-label' }, ACTION[res.action]),
      h('h2', {}, titles[res.action]),
      h('p', {}, res.reason),
      res.action === 'drop' ? h('p', { class: 'warn-text' }, WARNING_SIGNS) : null,
      res.action === 'stop' ? h('p', { class: 'warn-text' }, h('b', {}, STOP_MSG)) : null);
  }
  put(view, 
    h('header', { class: 'screen-head' }, h('p', { class: 'step-kicker' }, run.single || run.hands ? kicker() : `Session ${rec.sessionIndex + 1} · ${blockTitle(block)}`), h('h1', {}, 'Session saved')),
    card,
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Working reps in band'), h('div', { class: 'stat-value' }, `${res.repsHit}/${res.planned}`)),
      strengthStat(rec),
      rec.otherHand ? h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, `${HANDS[rec.otherHand.hand]} hand at target`), h('div', { class: 'stat-value' }, `${rec.otherHand.hit}/${rec.otherHand.planned}`),
        run.single ? null : h('div', { class: 'stat-sub' }, rec.otherHand.action === 'raise' ? `Next time ${forceU(rec.otherHand.target)}` : rec.otherHand.action === 'drop' ? `Next time ${forceU(rec.otherHand.target)} (dropped)` : `Next time ${forceU(rec.otherHand.target)} again`)) : null),
    block.status === 'complete' ? h('p', { class: 'ok-note' }, 'That was the last session of the block. See the summary on the block page.')
      : block.status === 'active' && plan.nextDate ? h('p', { class: 'lede' }, `Next session: ${fmtDate(plan.nextDate)} (${relDay(plan.nextDate)}). ${REST_DAYS}`) : null,
    h('p', { class: 'muted small' }, 'Cool down: ice the finger (p. 181) and repeat the range-of-movement exercises (p. 182).'),
    h('p', { class: 'muted small' }, LISTEN),
    h('div', { class: 'sticky-cta' },
      h('button', { class: 'btn primary wide', onclick: leave }, 'Done'),
      h('button', { class: 'link-btn', onclick: () => { const id = rec.id; endRun(); nav(`#rehab-session/${id}`); } }, 'View the data')),
  );
}

// =================================================================================================
// Session detail (History)
// =================================================================================================
export function mountRehabSession(view, id) {
  let ro = null;
  db.get(id).then(async (r) => {
    if (!r || r.type !== 'rehab-session') return put(view, h('p', { class: 'empty' }, 'This record no longer exists.'), h('a', { class: 'back-btn', href: '#history' }, '‹ History'));
    const block = await db.get(r.blockId);
    const o = { ...(r.options || {}) };
    const res = r.result;
    const canvases = [];
    let w = 0;
    const setBlocks = (r.sets || []).map((set) => {
      const isOther = set.kind === 'other';
      const a = isOther
        ? analyzeStrengthSet(set.samples || [], { ...(r.strengthOptions || {}), target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted })
        : analyzeRehabSet(set.samples || [], { ...o, target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
      const name = set.kind === 'warmup' ? 'Warm-up set' : isOther ? `${HANDS[set.hand] || 'Other'} hand${set.protocol?.works ? ` · ladder ${(set.set ?? 0) + 1}` : ''}` : `Set ${++w}`;
      const canvas = h('canvas', { class: 'chart', role: 'img', 'aria-label': `${name} force trace with the target band` });
      canvases.push([canvas, set, a]);
      return h('section', { class: 'set-detail' },
        h('h2', { class: 'chart-title' }, `${name}: ${forceU(set.target)}`),
        h('p', { class: 'chart-legend' }, [
          `${a.hits}/${set.protocol.reps} ${isOther ? 'at target' : 'in band'}`,
          set.pain != null ? `pain ${set.pain}/10` : null,
          set.sharp ? 'sharp pain' : null,
          set.allHit !== set.allHitAuto ? `hit answer edited to ${set.allHit ? 'yes' : 'no'}` : null,
          set.status !== 'complete' ? set.status : null,
        ].filter(Boolean).join(' · ')),
        canvas,
        h('table', { class: 'rep-table' },
          h('thead', {}, h('tr', {}, ['Rep', 'Mean', 'Peak', isOther ? 'At target' : 'In band', 'Cover', ''].map((c) => h('th', {}, c)))),
          h('tbody', {}, a.reps.map((rp) => h('tr', { class: rp.hit ? '' : 'bad' },
            h('td', {}, rp.index + 1), h('td', {}, force(rp.mean)), h('td', {}, force(rp.peak)), h('td', {}, `${Math.round((rp.timeInBand ?? rp.timeAtTarget) * 100)}%`),
            h('td', {}, `${Math.round(rp.coverage * 100)}%`), h('td', { class: 'flags' }, rp.flags.filter((f) => f !== 'patchy' || !rp.valid).join(' ')))))));
    });
    const yes = (v) => (v === true ? 'yes' : v === false ? 'no' : '—');
    const ticks = (obj, labels) => labels.map(([k, l]) => `${obj?.[k] ? '✓' : '·'} ${l}`).join('   ');
    const status = r.status === 'complete' ? null : h('span', { class: 'tag warn' }, r.status);
    put(view, 
      h('header', { class: 'screen-head' },
        h('a', { class: 'back-btn', href: '#history' }, '‹ History'),
        h('h1', {}, r.strength ? handsTitle(r.meta.hand, r.strength.hand) : r.single ? 'Single rehab session' : r.meta?.finger || 'Rehab session', status),
        h('p', { class: 'lede' }, [dateTime(r.createdAt), r.single ? null : `session ${(r.sessionIndex ?? 0) + 1}`, r.meta?.name, `${HANDS[r.meta?.hand] || ''} hand`, r.meta?.grip, r.early ? 'early (fewer than 3 rest days)' : null, r.source === 'sim' ? 'Simulated' : null].filter(Boolean).join(' · '))),
      res ? h('div', { class: `decision ${res.counts ? res.action : 'repeat'}` },
        h('div', { class: 'stat-label' }, `Target ${forceU(r.target)}${r.suggested !== r.target ? ` (suggested ${forceU(r.suggested)})` : ''}`),
        h('h2', {}, res.counts ? `${ACTION[res.action]}: next ${forceU(res.next)}` : "Didn't count"),
        res.reason ? h('p', {}, res.reason) : null) : null,
      res ? h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Working reps in band'), h('div', { class: 'stat-value' }, `${res.repsHit}/${res.planned}`)),
        res.maxPain != null ? h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Max pain'), h('div', { class: 'stat-value' }, `${res.maxPain}/10`)) : null,
        strengthStat(r),
        r.otherHand ? h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, `${HANDS[r.otherHand.hand]} hand at target`), h('div', { class: 'stat-value' }, `${r.otherHand.hit}/${r.otherHand.planned}`), h('div', { class: 'stat-sub' }, `At ${forceU(r.otherHand.used)}, next ${forceU(r.otherHand.target)}`)) : null) : null,
      block ? h('a', { class: 'link-btn', href: `#rehab/${block.id}` }, `Open the block (${blockTitle(block)})`) : null,
      ...setBlocks,
      h('details', { class: 'rep-table-wrap' }, h('summary', {}, 'Checks and notes'),
        r.check ? h('p', {}, `Pre-session check: swelling ${yes(r.check.swelling)}, sharp pain ${yes(r.check.sharp)}, reduced range ${yes(r.check.rom)}, lasting aches ${yes(r.check.aches)}.`) : null,
        r.warmup && Object.keys(r.warmup).length ? h('p', { class: 'muted small' }, `Warm-up: ${ticks(r.warmup, [['warm', 'warm'], ['range', 'range'], ['stretch', 'stretch'], ['tape', 'H-tape']])}`) : null,
        r.cooldown && Object.keys(r.cooldown).length ? h('p', { class: 'muted small' }, `Cool-down: ${ticks(r.cooldown, [['ice', 'ice'], ['range', 'range of movement']])}`) : null,
        r.notes ? h('p', {}, r.notes) : null,
        h('p', { class: 'muted small' }, `Band ± ${o.bandPct ?? '—'} %, overshoot +${o.overshootPct ?? '—'} %, hit ≥ ${o.hitPct ?? '—'} % in band.`)),
      h('div', { class: 'export-bar' },
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-rehab-session-${stamp()}.json`, exportPayload([r]), 'application/json') }, icon('share', 18), 'JSON'),
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-rehab-session-${stamp()}.csv`, recordsToCSV([r]), 'text/csv') }, icon('share', 18), 'CSV'),
        h('button', { class: 'btn danger-ghost', onclick: async () => {
          if (!(await confirmSheet('Delete this session?', "It is removed from this phone. The block keeps its summary line for it, so the progression doesn't change."))) return;
          await db.delete(r.id);
          toast('Deleted');
          nav('#history');
        } }, icon('trash', 18), 'Delete')),
    );
    const draw = () => canvases.forEach(([c, set, a]) => drawSetTrace(c, set.samples || [], { protocol: set.protocol, target: set.target, band: a.band }));
    requestAnimationFrame(draw);
    ro = new ResizeObserver(() => draw());
    ro.observe(view);
  });
  return () => ro?.disconnect();
}
