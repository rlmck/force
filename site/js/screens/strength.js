// Max strength: the book's hangboard strength routines (The Rock Climber's Training Manual, Anderson, ch. 6), run on
// the scale as a block of sessions one every 3rd day. All numbers live in STRENGTH_DEFAULTS (core.js).
import {
  STRENGTH_ROUTINES, STRENGTH_HANDS, phaseAt, repWindow, analyzeStrengthSet, strengthPlan, strengthSessionLength, strengthProgress,
  strengthStart, strengthBand, strengthSteps, planSessions, sessionCalendar, timeInBand, daysBetween, localISO, recordsToCSV,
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
const DEFAULT_GRIP = '20 mm edge, half crimp';
const ACTION = { raise: 'Raise', repeat: 'Repeat', drop: 'Drop', skip: 'Not done' };

// ---- the book's text ---------------------------------------------------------------------------
const BOOK = "The Rock Climber's Training Manual";
const WHO = {
  beginner: 'New to hangboard training. Move up after 1 to 3 cycles (p. 118).',
  intermediate: 'Some hangboard experience and at least a year of focused training, or you climb 5.12 (p. 121).',
  advanced: 'Two or more years of hangboarding, or you climb 5.13 (p. 121).',
};
const EFFORT = {
  // How hard each set should feel (p. 118). Written for the advanced routine; the intermediate's two sets follow the first two.
  0: 'Set 1: about 80 % effort. Hard, but fully in control (p. 118).',
  1: 'Set 2: starts easy, the last 2 or 3 reps are very hard. Once in a while you won\'t finish them (p. 118).',
  2: 'Set 3: full effort. The last 2 reps should feel in doubt. Don\'t let go suddenly at the end (p. 118).',
};
const REST_DAYS = 'Two full rest days between sessions, with no other climbing or finger training. Light aerobic exercise is fine (p. 126).';

function infoBody() {
  const sec = (title, ...items) => h('section', { class: 'info-sec' }, h('h2', {}, title), h('ul', {}, items.map((x) => h('li', {}, x))));
  return h('div', { class: 'safety rehab-info' },
    sec('Warm up first',
      'At least 20 minutes of easy climbing or ARC, through every grip you\'ll train (p. 118). The Warm-up tab works too.',
      'Start the session within 30 minutes of warming up (p. 118).'),
    sec('During the session',
      'Load smoothly, with no jerky moves (p. 115). Hold the target for the whole pull: the scale checks each rep.',
      'Pulling harder than the target is fine. Each session should be a little harder than the last (p. 118).',
      'Breathe steadily during each pull and take a few deep breaths before each set (p. 118).',
      'Avoid the closed crimp unless you are very well trained and accept the risk (p. 116).'),
    sec('Afterwards',
      'Refuel, then 2 to 6 supplemental exercises, 2 to 4 sets each (p. 119, 123).',
      REST_DAYS),
    sec('Safety',
      'Start too light rather than too heavy. Too much load can hurt you (p. 115).',
      'Stop and rest if you notice sharp pain, swelling or aches that last many hours after a session (p. 77, 177).',
      'This follows the general guidance in the book. It is not medical advice.'));
}
const showInfo = () => sheet({ title: 'Max strength: read before you start', body: infoBody(), buttons: [{ label: 'Close', value: true, kind: 'primary' }] });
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
const blockTitle = (b) => `${STRENGTH_ROUTINES[b.meta.level]?.label || ''} strength`;
const routineLine = (level) => {
  const R = STRENGTH_ROUTINES[level];
  return `${R.sets.map((s) => s.reps).join(', ')} reps, ${R.work} s on / ${R.rest} s off`;
};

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
    recs = (await db.all()).filter((r) => r.type === 'strength-session' && r.status === 'running');
  } catch {
    return;
  }
  for (const r of recs) {
    r.status = 'interrupted';
    for (const s of r.sets || []) if (s.status === 'running') s.status = 'interrupted';
    await db.put(r);
    const v = await sheet({
      title: 'Unfinished strength session',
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
  if (arg) return blockView(view, arg);
  return homeView(view);
}

// ---- home: list of blocks ----------------------------------------------------------------------
function homeView(view) {
  const list = h('div', { class: 'block-list' });
  put(view,
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#train' }, '‹ Train'),
      h('h1', {}, 'Max strength', infoButton()),
      h('p', { class: 'lede' }, 'A strength phase on the scale, using the hangboard strength routines in ', h('i', {}, BOOK), '. One session every 3rd day, with the target raised as you get stronger.')),
    list,
    h('a', { class: 'btn primary wide', href: '#strength/new' }, 'New block'),
  );
  loadBlocks().then((blocks) => {
    if (!blocks.length) {
      list.replaceChildren(h('div', { class: 'rehab-intro' },
        h('p', {}, 'Pick a routine: Beginner (1 set of 6 × 10 s), Intermediate (7 then 6 reps of 7 s) or Advanced (7, 6 then 5 reps of 7 s, each set heavier) (p. 118–122).'),
        h('p', { class: 'muted' }, '5 to 10 sessions make a strength phase: 5 to 7 for less-trained climbers, at least 8 for experienced ones (p. 127).')));
      return;
    }
    list.replaceChildren(...blocks.map((b) => {
      const plan = planFor(b);
      const status = b.status === 'complete' ? h('span', { class: 'tag ok' }, 'Complete') : h('span', { class: 'tag' }, `${b.log.length} of ${b.meta.sessions}`);
      const sub = b.status === 'active' ? `Next: ${fmtDate(plan.nextDate)} (${relDay(plan.nextDate)})` : `Finished ${fmtDate(b.log[b.log.length - 1]?.date || b.meta.startDate)}`;
      return h('a', { class: 'h-item', href: `#strength/${b.id}` },
        h('div', { class: 'h-kind strength' }, (STRENGTH_ROUTINES[b.meta.level]?.label || '?')[0]),
        h('div', { class: 'h-main' }, h('div', { class: 'h-title' }, blockTitle(b), status), h('div', { class: 'h-sub' }, [b.meta.grips.map((g) => g.name).join(', '), sub].join(' · '))),
        icon('chevron', 20));
    }));
  });
  return null;
}

// ---- new block form ----------------------------------------------------------------------------
let draft = null;
function freshDraft(from) {
  const level = from?.meta.level || 'intermediate';
  return {
    level,
    hands: from?.meta.hands || 'LR',
    sessions: from?.meta.sessions || STRENGTH_ROUTINES[level].sessions,
    startDate: today(),
    // The book: go back near baseline at the start of each strength phase (p. 115).
    grips: from ? from.meta.grips.map((g) => ({ name: g.name, targets: { ...g.start } })) : [{ name: DEFAULT_GRIP, targets: {} }],
    previousId: from?.id || null,
    sessionsTouched: !!from,
  };
}

/** Best pull per hand in the last 30 days, from the Pull screen. */
async function recentMax() {
  const since = Date.now() - 30 * 86400000;
  const best = {};
  for (const r of await db.all()) {
    if (r.type !== 'pulls') continue;
    for (const p of r.pulls || []) if ((p.at ?? r.createdAt) >= since && (!best[p.hand] || p.peak > best[p.hand].peak)) best[p.hand] = p;
  }
  return best;
}

function newBlockView(view) {
  draft ??= freshDraft();
  const d = draft;
  const opts = settings.strengthOptions();
  let maxes = {};
  const gripsEl = h('div', { class: 'grip-list' });
  const levelNote = h('p', { class: 'form-note' });
  const stepNote = h('p', { class: 'form-note' });
  const lengthNote = h('p', { class: 'form-note' });
  const sessionsWrap = h('div');
  const startDate = h('input', { class: 'field', type: 'date', value: d.startDate });
  startDate.addEventListener('input', () => (d.startDate = startDate.value));

  function renderSessions() {
    sessionsWrap.replaceChildren(stepper(d.sessions, { min: opts.minSessions, max: opts.maxSessions, step: 1, format: (v) => `${v} sessions` }, (v) => { d.sessions = v; d.sessionsTouched = true; }));
  }

  function renderGrips() {
    const hands = handsOf(d.hands);
    gripsEl.replaceChildren(...d.grips.map((g, gi) => {
      const name = h('input', { class: 'field', type: 'text', value: g.name, placeholder: 'e.g. 20 mm edge, half crimp', autocomplete: 'off' });
      name.addEventListener('input', () => (g.name = name.value));
      const inputs = hands.map((hd) => {
        const el = h('input', { class: 'field', type: 'number', inputmode: 'decimal', step: '0.5', min: '1', placeholder: 'kg', value: g.targets[hd] ?? '' });
        el.addEventListener('input', () => { g.targets[hd] = num(el.value); });
        const m = maxes[hd];
        const s = m ? strengthStart(m.peak, opts) : null;
        return h('label', { class: 'form-row' }, h('span', { class: 'form-label' }, `${handName(hd)}: baseline, kg`), el,
          s ? h('button', { type: 'button', class: 'link-btn', onclick: () => { g.targets[hd] = s; el.value = s; } }, `Use ${kg(s)}: ${opts.startPct} % of your best ${hd === 'B' ? 'two-hand' : HANDS[hd].toLowerCase()} pull (${kg(m.peak)})`) : null);
      });
      return h('div', { class: 'grip-card' },
        h('div', { class: 'grip-head' }, h('b', {}, `Grip ${gi + 1}`),
          d.grips.length > 1 ? h('button', { type: 'button', class: 'link-btn', onclick: () => { d.grips.splice(gi, 1); renderGrips(); } }, 'Remove') : null),
        field('Grip', name), ...inputs);
    }), d.grips.length < opts.maxGrips ? h('button', { type: 'button', class: 'btn ghost wide', onclick: () => { d.grips.push({ name: '', targets: {} }); renderGrips(); } }, 'Add a grip') : null);
    update();
  }

  function update() {
    const R = STRENGTH_ROUTINES[d.level];
    levelNote.textContent = `${routineLine(d.level)}, 3 min between sets. ${WHO[d.level]}`;
    const { step } = strengthSteps(d.hands, opts);
    stepNote.textContent = R.sets.length > 1
      ? (d.hands === 'B' ? `Each set is ${step} kg heavier than the last (p. 115).` : `Each set is ${step} kg heavier than the last, per hand (Inferred: the book's step is 4.5 kg for two hands, p. 115). Left and right run back to back, so each hand rests about 3 min between its own sets.`)
      : (d.hands === 'B' ? '' : 'Left and right run back to back, so each hand rests about 3 min between its own sets.');
    stepNote.hidden = !stepNote.textContent;
    const len = strengthSessionLength(strengthPlan({ level: d.level, hands: d.hands, grips: d.grips.map((g) => ({ ...g, targets: Object.fromEntries(handsOf(d.hands).map((x) => [x, 10])) })) }, opts), opts);
    lengthNote.textContent = `About ${Math.round(len / 60)} minutes of hangs and rests per session, after your warm-up.`;
  }

  async function submit(e) {
    e.preventDefault();
    const hands = handsOf(d.hands);
    const grips = d.grips.map((g) => ({ name: (g.name || '').trim() || DEFAULT_GRIP, targets: Object.fromEntries(hands.map((x) => [x, num(g.targets[x])])) }));
    if (grips.some((g) => hands.some((x) => !(g.targets[x] > 0)))) return toast('Set a baseline in kg for every grip and hand.', 3000);
    const block = {
      id: newId('strength'),
      type: 'strength-block',
      status: 'active',
      createdAt: Date.now(),
      meta: { level: d.level, hands: d.hands, sessions: d.sessions, startDate: d.startDate || today(), grips: grips.map((g) => ({ ...g, start: { ...g.targets } })) },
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
      h('h1', {}, d.previousId ? 'Another block' : 'New strength block', infoButton()),
      h('p', { class: 'lede' }, 'One session every 3rd day (p. 126).')),
    h('form', { class: 'form', onsubmit: submit },
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Routine'),
        segmented(Object.entries(STRENGTH_ROUTINES).map(([value, r]) => ({ label: r.label, value })), d.level, (v) => {
          d.level = v;
          if (!d.sessionsTouched) { d.sessions = STRENGTH_ROUTINES[v].sessions; renderSessions(); }
          update();
        }), levelNote),
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Hands'),
        segmented(Object.entries(STRENGTH_HANDS).map(([value, label]) => ({ label, value })), d.hands, (v) => { d.hands = v; renderGrips(); }), stepNote),
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Grips and baselines'),
        h('p', { class: 'form-note' }, "Baseline is the first set's target. It should leave the last reps of the last set in doubt (p. 118, 121). Set it by trial and error, and start too light rather than too heavy (p. 115). Use the same grips every session (p. 115)."),
        gripsEl),
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Sessions in the block'), sessionsWrap,
        h('p', { class: 'form-note' }, '5 to 7 for less-trained climbers, at least 8 for experienced ones (p. 127).'), lengthNote),
      field('Start date', startDate),
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Create block')),
  );
  renderSessions();
  renderGrips();
  recentMax().then((m) => { maxes = m; renderGrips(); });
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
    const cal = sessionCalendar(plan, m.startDate, today(), 0);
    const hands = handsOf(m.hands);

    const head = h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#strength' }, '‹ Max strength'),
      h('h1', {}, blockTitle(block), infoButton()),
      h('p', { class: 'lede' }, [routineLine(m.level), STRENGTH_HANDS[m.hands].toLowerCase(), `started ${fmtDate(m.startDate)}`].join(' · ')));

    const strip = h('div', { class: 'cal-strip', role: 'list', 'aria-label': 'Block calendar' },
      cal.map((c) => h('div', { class: `cal-day ${c.state}${c.today ? ' today' : ''}`, role: 'listitem', title: `${fmtDate(c.date)}: ${c.state}` },
        h('span', { class: 'cal-num' }, new Date(`${c.date}T12:00:00`).getDate()),
        c.session != null ? h('span', { class: 'cal-s' }, `S${c.session + 1}`) : null)));

    let main;
    if (block.status === 'complete') {
      main = endOfBlock(block);
    } else {
      // Today's baselines: from the progression, adjustable here (the book: adjust the load so each session reaches the same effort, p. 118).
      const chosen = m.grips.map((g) => ({ ...g.targets }));
      const rows = m.grips.map((g, gi) => h('div', { class: 'grip-today' },
        h('div', { class: 'stat-label' }, g.name),
        hands.map((hd) => h('div', { class: 'grip-hand' }, h('span', { class: 'muted small' }, hands.length > 1 ? HANDS[hd] : 'Baseline'),
          stepper(chosen[gi][hd], { min: opts.minTarget, max: 300, step: 0.5, format: (v) => `${force(v)} ${unit()}` }, (v) => { chosen[gi][hd] = Math.round(v * 10) / 10; })))));
      main = h('div', { class: 'today-card' },
        h('div', { class: 'today-top' },
          h('div', {}, h('div', { class: 'stat-label' }, `Session ${plan.nextIndex + 1} of ${m.sessions}`),
            h('div', { class: 'today-date' }, plan.nextDate === today() ? 'Today' : fmtDate(plan.nextDate), h('small', {}, plan.nextDate === today() ? '' : ` ${relDay(plan.nextDate)}`)))),
        rows,
        STRENGTH_ROUTINES[m.level].sets.length > 1 ? h('p', { class: 'muted small center' }, `Baseline is set 1. Later sets add ${strengthSteps(m.hands, opts).step} kg each.`) : null,
        plan.missed.length ? h('p', { class: 'form-warn' }, `The planned day (${fmtDate(plan.missed[0])}) has passed. The rest of the block is planned from your next session.`) : null,
        h('button', { class: 'btn primary wide start-btn', onclick: () => startSession(block, chosen) }, plan.tooSoon ? 'Start session (early)' : 'Start session'),
        plan.restDays != null ? h('p', { class: 'muted small center' }, `${plan.restDays} full rest day${plan.restDays === 1 ? '' : 's'} since the last session. The plan uses ${opts.spacingDays - 1}.`) : null);
    }

    const logTable = block.log.length
      ? h('table', { class: 'rep-table log-table' },
        h('thead', {}, h('tr', {}, ['#', 'Date', 'Grip', 'Hand', 'Base', 'Reps', 'Next'].map((c) => h('th', {}, c)))),
        h('tbody', {}, block.log.flatMap((e) => e.grips.map((g, k) => h('tr', { class: g.action === 'drop' ? 'bad' : '', onclick: () => (nav(`#strength-session/${e.sessionId}`)) },
          h('td', {}, k ? '' : e.index + 1), h('td', {}, k ? '' : fmtDate(e.date, { day: 'numeric', month: 'short' })), h('td', {}, m.grips[g.grip]?.name?.split(',')[0] || g.grip + 1),
          h('td', {}, g.hand), h('td', {}, force(g.base)), h('td', {}, `${g.repsHit}/${g.planned}`), h('td', {}, `${ACTION[g.action]} ${force(g.next)}`))))))
      : null;
    const others = sessions.filter((s) => !block.log.some((e) => e.sessionId === s.id));

    view.replaceChildren();
    put(view,
      head,
      main,
      h('h2', { class: 'chart-title' }, 'Calendar'),
      h('p', { class: 'chart-legend cal-legend' }, h('i', { class: 'lg cal-done' }), 'done', h('i', { class: 'lg cal-next' }), 'next', h('i', { class: 'lg cal-planned' }), 'planned', h('i', { class: 'lg cal-missed' }), 'missed'),
      strip,
      h('ul', { class: 'checklist' }, h('li', {}, REST_DAYS)),
      logTable ? h('h2', { class: 'chart-title' }, 'Sessions') : null,
      logTable,
      others.length ? h('div', { class: 'other-sessions' }, h('p', { class: 'muted small' }, "Sessions that didn't count (stopped before any rep, or interrupted):"),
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
  const hands = handsOf(m.hands);
  const rows = m.grips.flatMap((g) => hands.map((hd) => {
    const from = g.start?.[hd];
    const to = g.targets[hd];
    const gain = from > 0 ? Math.round(((to - from) / from) * 100) : null;
    return h('tr', {}, h('td', {}, g.name), h('td', {}, hd), h('td', {}, force(from)), h('td', {}, force(to)), h('td', {}, gain == null ? '—' : `${gain > 0 ? '+' : ''}${gain} %`));
  }));
  return h('div', { class: 'eob' },
    h('h2', {}, 'Block complete'),
    h('p', { class: 'lede' }, `${block.log.length} sessions. Baselines at the start and for the next session:`),
    h('table', { class: 'rep-table' }, h('thead', {}, h('tr', {}, ['Grip', 'Hand', 'Start', 'Now', 'Change'].map((c) => h('th', {}, c)))), h('tbody', {}, rows)),
    h('div', { class: 'next-steps' },
      h('h3', {}, 'What next'),
      h('p', {}, 'The book follows the strength phase with a power phase (p. 126–127). Gains from strength training level off within a few weeks (p. 108).'),
      h('p', {}, 'At the start of the next strength phase, go back to near your starting baselines and build up again (p. 115).')),
    h('button', { class: 'btn primary wide', onclick: () => { draft = freshDraft(block); nav('#strength/new'); } }, 'Start another block'));
}

// =================================================================================================
// Starting a session
// =================================================================================================
async function startSession(block, chosen) {
  const opts = settings.strengthOptions();
  const plan = planFor(block, opts);
  if (plan.tooSoon) {
    const body = block.log.length
      ? `Only ${plan.restDays} full rest day${plan.restDays === 1 ? '' : 's'} since the last session. The book uses 2 full rest days, because a hangboard session tires your fingers far more than you feel (p. 126).`
      : `This block starts on ${fmtDate(block.meta.startDate)}.`;
    const go = await sheet({ title: 'Too soon', body, buttons: [{ label: 'Wait', value: false, kind: 'primary' }, { label: 'Start anyway', value: true }] });
    if (!go) return;
  }
  const grips = block.meta.grips.map((g, gi) => ({ name: g.name, targets: { ...chosen[gi] } }));
  run = {
    blockId: block.id,
    block,
    opts,
    early: plan.tooSoon,
    stage: settings.get('strengthInfoHidden') ? 'preflight' : 'info',
    locked: false,
    index: block.log.length,
    grips,
    suggested: block.meta.grips.map((g) => ({ ...g.targets })),
    plan: strengthPlan({ level: block.meta.level, hands: block.meta.hands, grips }, opts),
    record: null,
    setIdx: 0,
    live: null,
    restEnd: null,
    ending: false,
  };
  nav('#strength/run');
}

function lockAndCreate() {
  const b = run.block;
  run.locked = true;
  run.record = {
    id: newId('strengths'),
    type: 'strength-session',
    status: 'running',
    createdAt: Date.now(),
    date: today(),
    blockId: b.id,
    sessionIndex: run.index,
    early: run.early,
    level: b.meta.level,
    hands: b.meta.hands,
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
    const id = run.blockId;
    endRun();
    nav(`#strength/${id}`);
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

const itemLabel = (it) => `${it.gripName} · set ${it.set + 1} of ${it.sets}${it.hand === 'B' ? '' : ` · ${HANDS[it.hand]}`}`;
const stepHead = (title, lede, back) => h('header', { class: 'screen-head' },
  back || null,
  h('p', { class: 'step-kicker' }, `Session ${run.index + 1} · ${blockTitle(run.block)}`),
  h('h1', {}, title),
  lede ? h('p', { class: 'lede' }, lede) : null);
const cancelLink = () => h('button', { class: 'back-btn', onclick: () => { const id = run.blockId; endRun(); nav(`#strength/${id}`); } }, '‹ Cancel');

function infoView(view, go) {
  const hide = h('input', { type: 'checkbox' });
  hide.checked = !!settings.get('strengthInfoHidden');
  put(view,
    stepHead('Before you start', `${run.plan.length} sets, about ${Math.round(strengthSessionLength(run.plan, run.opts) / 60)} minutes.`, cancelLink()),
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
  const startBtn = h('button', { class: 'btn primary wide start-btn', disabled: true, onclick: begin }, 'Start first set');
  const anyway = h('button', { class: 'link-btn', hidden: true, onclick: begin }, 'Signal is uneven. Start anyway');
  const connectBtn = h('button', { class: 'btn ghost wide', onclick: () => connectScale() }, 'Connect scale');
  const openedAt = now();
  const first = run.plan[0];
  source.simQuiet(true);
  put(view,
    stepHead('Signal check', `First: ${itemLabel(first)}, ${forceU(first.target)}.`, settings.get('strengthInfoHidden') ? cancelLink() : h('button', { class: 'back-btn', onclick: () => go('info') }, '‹ Info')),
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
const pullsDone = (el, p) => Math.max(0, Math.min(p.reps, Math.floor((el - p.work) / (p.work + p.rest)) + 1));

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
    t0, set, protocol, band: strengthBand(it.target, o), end: w.end + 1.5, lastPhase: null, hiddenAt: null,
    cancelAudio: settings.get('sound') ? scheduleCF(t0, protocol) : () => {},
  };
  source.simQuiet(false);
  source.simStartStrength(t0, protocol, it.target, it.set === it.sets - 1);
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
  const a = analyzeStrengthSet(set.samples, { ...run.opts, target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
  set.repsHit = a.hits;
  set.allHit = a.allHit;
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
  const stateEl = h('b', { class: 'band-state' });
  const cue = h('div', { class: 'run-cue' });
  const panel = h('div', { class: 'run-panel' }, gauge.el,
    h('div', { class: 'run-stats' },
      h('div', {}, h('span', {}, 'Target'), h('b', {}, force(it.target))),
      h('div', {}, h('span', {}, 'At target, this rep'), bandEl),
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
    repLabel.replaceChildren('Rep ', h('b', {}, ph.phase === 'countdown' ? 1 : Math.min(P.reps, ph.rep + 1)), ` / ${P.reps}`);
    const sig = source.signal();
    stale.className = `stale-ind ${sig.state}`;
    stale.textContent = sig.state === 'stale' ? `Signal ${sig.since.toFixed(1)} s` : sig.state === 'lost' ? `No signal ${Math.floor(sig.since)} s` : sig.state === 'live' ? 'Live' : 'Waiting';
    cue.textContent = ph.phase === 'countdown' ? 'Hands off. Then load smoothly to the target.' : '';
    cue.style.visibility = cue.textContent ? '' : 'hidden'; // keep its space so the panel never moves

    const v = source.value ?? 0;
    numEl.textContent = force(Math.abs(v) < 0.05 ? 0 : v);
    gauge.setMax(niceMax(Math.max(it.target * 1.3, v), 10));
    gauge.set(Math.max(0, v), { target: it.target, band: [band.lo, band.hi], peak: null });
    const pulling = ph.phase === 'pull' && !tail;
    const st = v >= band.lo ? 'in' : 'low';
    stateEl.textContent = !pulling ? '—' : st === 'in' ? 'At target' : 'Pull harder';
    stateEl.className = `band-state ${pulling ? st : ''}`;
    if (pulling) {
      const ws = repWindow(ph.rep, P);
      const recent = live.set.samples.slice(-150);
      bandEl.textContent = el - ws.start > 0.5 ? `${Math.round(timeInBand(recent, ws.start, el, band.lo, Infinity) * 100)} %` : '—';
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
  const a = analyzeStrengthSet(set.samples, { ...o, target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
  const next = run.ending ? null : run.plan[run.setIdx + 1];
  const nextBtn = h('button', { class: 'btn primary wide start-btn' });
  const timerEl = h('div', { class: 'rest-clock' });
  const skip = holdButton('Hold to skip rest', 1200, () => { run.restEnd = now(); });
  const endLink = h('button', { class: 'link-btn', onclick: async () => {
    if (!(await confirmSheet('End the session here?', 'The remaining sets are skipped. Grips you finished still move on; the rest keep the same target.', 'End session'))) return;
    run.record.endedEarly = true;
    run.ending = 'ended';
    go('between');
  } }, 'End the session here');
  const sig = h('p', { class: 'muted small center' });
  let saving = false;

  const refresh = () => {
    const restLeft = run.restEnd == null ? 0 : run.restEnd - now();
    if (run.ending) {
      nextBtn.textContent = saving ? 'Saving…' : 'Save session';
      nextBtn.disabled = saving;
    } else {
      nextBtn.textContent = 'Start next set';
      nextBtn.disabled = restLeft > 0 || source.mode === 'none';
    }
    endLink.hidden = !!run.ending;
  };

  const repChips = h('div', { class: 'rep-chips' }, a.reps.map((r) => h('span', { class: `rep-chip ${r.hit ? 'hit' : 'miss'}`, title: r.flags.join(' ') },
    h('b', {}, r.index + 1), `${Math.round(r.timeAtTarget * 100)}%`)));
  const levelSets = STRENGTH_ROUTINES[run.block.meta.level].sets.length;
  const effort = next && levelSets > 1 ? EFFORT[next.set] : null;

  put(view,
    h('header', { class: 'screen-head' },
      h('p', { class: 'step-kicker' }, `Session ${run.index + 1} · set ${run.setIdx + 1} of ${run.plan.length}`),
      h('h1', {}, set.status === 'aborted' ? 'Set stopped' : 'Set done'),
      h('p', { class: 'lede' }, `${itemLabel(it)}: ${a.hits} of ${set.protocol.reps} reps at ${forceU(set.target)}.`)),
    repChips,
    next ? h('div', { class: 'rest-card' },
      h('div', { class: 'stat-label' }, 'Rest, then'),
      h('p', { class: 'next-up' }, h('b', {}, itemLabel(next)), ` at ${forceU(next.target)}, ${next.reps} reps`),
      timerEl, skip) : null,
    effort ? h('p', { class: 'muted small' }, effort) : null,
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
  const o = run.opts;
  const rec = run.record;
  const block = (await db.get(run.blockId)) || run.block;
  const counts = rec.sets.some((s) => s.repsCompleted > 0);
  rec.status = rec.aborted || rec.endedEarly ? 'aborted' : 'complete';
  rec.endedAt = Date.now();
  let progress = null;
  if (counts) {
    progress = strengthProgress({ plan: rec.plan, sets: rec.sets, grips: rec.grips, hands: rec.hands }, o);
    block.log.push({ sessionId: rec.id, index: block.log.length, date: rec.date, grips: progress });
    rec.sessionIndex = block.log.length - 1;
    for (const p of progress) block.meta.grips[p.grip].targets[p.hand] = p.next;
    if (block.log.length >= block.meta.sessions) block.status = 'complete';
  }
  rec.result = { counts, progress };
  await db.put(rec);
  await db.put(block);
  run.block = block;
  run.locked = false;
}

function resultView(view) {
  const rec = run.record;
  const res = rec.result;
  const block = run.block;
  const plan = planFor(block, run.opts);
  const leave = () => { const id = run.blockId; endRun(); nav(`#strength/${id}`); };
  const card = !res.counts
    ? h('div', { class: 'decision repeat' }, h('h2', {}, "Doesn't count"), h('p', {}, 'No reps were done, so the block is unchanged.'))
    : h('div', { class: 'progress-list' }, res.progress.map((p) => h('div', { class: `decision ${p.action === 'skip' ? 'repeat' : p.action}` },
      h('div', { class: 'stat-label' }, `${rec.grips[p.grip].name}${p.hand === 'B' ? '' : ` · ${HANDS[p.hand]}`}`),
      h('h2', {}, `${ACTION[p.action]}: ${forceU(p.next)}`),
      h('p', {}, p.reason))));
  const hit = rec.sets.reduce((n, s) => n + (s.repsHit || 0), 0);
  const planned = rec.plan.reduce((n, it) => n + it.reps, 0);
  put(view,
    h('header', { class: 'screen-head' }, h('p', { class: 'step-kicker' }, `Session ${(rec.sessionIndex ?? 0) + 1} · ${blockTitle(block)}`), h('h1', {}, 'Session saved')),
    h('div', { class: 'stats' }, h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Reps at target'), h('div', { class: 'stat-value' }, `${hit}/${planned}`))),
    card,
    block.status === 'complete' ? h('p', { class: 'ok-note' }, 'That was the last session of the block. See the summary on the block page.')
      : plan.nextDate ? h('p', { class: 'lede' }, `Next session: ${fmtDate(plan.nextDate)} (${relDay(plan.nextDate)}).`) : null,
    h('p', { class: 'muted small' }, 'Refuel, then 2 to 6 supplemental exercises, 2 to 4 sets each (p. 119, 123).'),
    h('p', { class: 'muted small' }, REST_DAYS),
    h('div', { class: 'sticky-cta' },
      h('button', { class: 'btn primary wide', onclick: leave }, 'Done'),
      h('button', { class: 'link-btn', onclick: () => { const id = rec.id; endRun(); nav(`#strength-session/${id}`); } }, 'View the data')),
  );
}

// =================================================================================================
// Session detail (History)
// =================================================================================================
export function mountStrengthSession(view, id) {
  let ro = null;
  db.get(id).then(async (r) => {
    if (!r || r.type !== 'strength-session') return put(view, h('p', { class: 'empty' }, 'This record no longer exists.'), h('a', { class: 'back-btn', href: '#history' }, '‹ History'));
    const block = await db.get(r.blockId);
    const o = { ...(r.options || {}) };
    const canvases = [];
    const setBlocks = (r.sets || []).map((set) => {
      const a = analyzeStrengthSet(set.samples || [], { ...o, target: set.target, protocol: set.protocol, repsCompleted: set.repsCompleted });
      const name = `${set.gripName} · set ${set.set + 1}${set.hand === 'B' ? '' : ` · ${HANDS[set.hand]}`}`;
      const canvas = h('canvas', { class: 'chart', role: 'img', 'aria-label': `${name} force trace with the target` });
      canvases.push([canvas, set, a]);
      return h('section', { class: 'set-detail' },
        h('h2', { class: 'chart-title' }, `${name}: ${forceU(set.target)}`),
        h('p', { class: 'chart-legend' }, [`${a.hits}/${set.protocol.reps} at target`, set.status !== 'complete' ? set.status : null].filter(Boolean).join(' · ')),
        canvas,
        h('table', { class: 'rep-table' },
          h('thead', {}, h('tr', {}, ['Rep', 'Mean', 'Peak', 'At target', 'Cover', ''].map((c) => h('th', {}, c)))),
          h('tbody', {}, a.reps.map((rp) => h('tr', { class: rp.hit ? '' : 'bad' },
            h('td', {}, rp.index + 1), h('td', {}, force(rp.mean)), h('td', {}, force(rp.peak)), h('td', {}, `${Math.round(rp.timeAtTarget * 100)}%`),
            h('td', {}, `${Math.round(rp.coverage * 100)}%`), h('td', { class: 'flags' }, rp.flags.filter((f) => f !== 'patchy' || !rp.valid).join(' ')))))));
    });
    const status = r.status === 'complete' ? null : h('span', { class: 'tag warn' }, r.status);
    put(view,
      h('header', { class: 'screen-head' },
        h('a', { class: 'back-btn', href: '#history' }, '‹ History'),
        h('h1', {}, `${STRENGTH_ROUTINES[r.level]?.label || ''} strength`, status),
        h('p', { class: 'lede' }, [dateTime(r.createdAt), `session ${(r.sessionIndex ?? 0) + 1}`, STRENGTH_HANDS[r.hands]?.toLowerCase(), r.early ? 'early' : null, r.source === 'sim' ? 'Simulated' : null].filter(Boolean).join(' · '))),
      r.result?.counts ? h('div', { class: 'progress-list' }, r.result.progress.map((p) => h('div', { class: `decision ${p.action === 'skip' ? 'repeat' : p.action}` },
        h('div', { class: 'stat-label' }, `${r.grips[p.grip]?.name}${p.hand === 'B' ? '' : ` · ${HANDS[p.hand]}`} · baseline ${forceU(p.base)}`),
        h('h2', {}, `${ACTION[p.action]}: next ${forceU(p.next)}`),
        h('p', {}, p.reason)))) : r.result ? h('div', { class: 'decision repeat' }, h('h2', {}, "Didn't count")) : null,
      block ? h('a', { class: 'link-btn', href: `#strength/${block.id}` }, `Open the block (${blockTitle(block)})`) : null,
      ...setBlocks,
      h('p', { class: 'muted small' }, `At target from ${o.tolPct ?? '—'} % under; a rep is done at ≥ ${o.hitPct ?? '—'} % of the pull at target.`),
      h('div', { class: 'export-bar' },
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-strength-session-${stamp()}.json`, exportPayload([r]), 'application/json') }, icon('share', 18), 'JSON'),
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-strength-session-${stamp()}.csv`, recordsToCSV([r]), 'text/csv') }, icon('share', 18), 'CSV'),
        h('button', { class: 'btn danger-ghost', onclick: async () => {
          if (!(await confirmSheet('Delete this session?', "It is removed from this phone. The block keeps its summary line for it, so the targets don't change."))) return;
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
