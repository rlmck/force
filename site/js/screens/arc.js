// ARC endurance: long, easy repeaters (7 s on, 3 s off by default) at a light target, for as long as you choose.
// Missed pulls never fail the session; a run of them pauses it. It can be paused, so the timeline is
// session time (`el`), which stops while paused, not wall time.
import { ARC_BLOCK, ARC_HANDS, ARC_LIMITS, ARC_STEP, analyzeArc, arcBlockAt, arcBlockCounts, arcBlockStep, arcBlockTargets, localISO, daysBetween, arcCounts, arcCues, arcMisses, arcOptions, arcPhaseAt, arcPlan, arcReadingsCSV, arcSilent, recordsToCSV } from '../core.js';
import { source, now } from '../source.js';
import { settings, db, newId } from '../store.js';
import { h, icon, Gauge, niceMax, force, forceU, unit, clock, dateTime, segmented, stepper, toast, sheet, confirmSheet, drawArcChart, shareFile, nav } from '../ui.js';
import { unlockAudio, beep, cuePlayer } from '../audio.js';
import { connectScale, keepAwake } from '../app.js';
import { exportPayload, stamp } from './history.js';
import { arcAnalysis } from './arc-analysis.js';
import { birdPicker, birdChoice, birdName, flightView, PLAIN } from './arc-flight.js';

const HAND = { B: 'Both hands', L: 'Left hand', R: 'Right hand' };
const LEAD_IN = 3; // s of "get ready" after a pause
// The scale often drops out for a few seconds and comes back (Ross). Counted from its last reading:
const SIGNAL_PAUSE = 7; // s before the session pauses itself. Back soon after, it carries straight on
const SIGNAL_LONG = 10; // s from which it goes back to the last reading and gives a 3, 2, 1 instead
const put = (el, ...xs) => el.append(...xs.flat().filter((x) => x != null && x !== false));
const minutes = (s) => { const m = Math.round(s / 6) / 10; return `${m} min`; };
const times = (n) => (n === 2 ? 'twice' : `${n} times`);

// One session at a time; survives tab re-renders, not reloads (the record is saved as it goes).
let run = null; // { stage: 'run' | 'result', o, plan, rec, t0, held, resumeAt, … }
export const arcRunning = () => run?.stage === 'run';

/** Session time. Frozen while paused and during the lead-in after a pause. */
const elapsed = () => (run.held != null ? run.held : now() - run.t0);

const rerender = () => window.dispatchEvent(new CustomEvent('arc-stage'));
export function mountArc(view) {
  let cleanup = null;
  const go = () => {
    cleanup?.();
    view.replaceChildren();
    view.classList.toggle('arc-running', run?.stage === 'run');
    view.classList.toggle('arc-setup', !run);
    cleanup = (run?.stage === 'run' ? runView : run?.stage === 'result' ? resultView : setupView)(view) || null;
  };
  window.addEventListener('arc-stage', go);
  go();
  return () => {
    cleanup?.();
    window.removeEventListener('arc-stage', go);
    if (run?.stage === 'result') run = null;
  };
}

// ---- training block ----------------------------------------------------------------------------
const kg = (v) => v.toFixed(1);
/** The block and where it is today, or null when there is none or it is finished. */
function activeBlock() {
  const block = settings.get('arcBlock');
  const at = block && arcBlockAt(block, localISO());
  return at && !at.complete ? { block, at } : null;
}
const setBlock = (change) => settings.set('arcBlock', change && { ...settings.get('arcBlock'), ...change });

/** Start a block, or change the one that is running. `base` is the first week's target for a new one. */
async function blockSheet(base) {
  const active = activeBlock();
  const d = active ? { ...active.block } : { base, weeks: ARC_BLOCK.weeks, step: arcBlockStep(base) };
  const weeksRow = h('div', { class: 'arc-weeks' });
  const draw = () => weeksRow.replaceChildren(...weekCells(arcBlockTargets(d), active ? active.at.week : 0));
  draw();
  const next = active?.at.next;
  const v = await sheet({
    title: active ? `Week ${active.at.week + 1} of ${active.block.weeks}` : 'Training block',
    body: h('div', { class: 'arc-block-form' },
      segmented(ARC_BLOCK.weekChoices.map((n) => ({ value: n, label: `${n} weeks` })), d.weeks, (n) => { d.weeks = n; draw(); }),
      h('div', { class: 'arc-block-step' }, h('span', {}, 'Add each week'), stepper(d.step, { ...ARC_STEP, format: (x) => `${kg(x)} kg` }, (x) => { d.step = Math.round(x * 10) / 10; draw(); })),
      weeksRow,
      h('p', { class: 'small' }, next ? `This week is covered, and more sessions are fine. The target goes up in ${daysBetween(localISO(), next) === 1 ? '1 day' : `${daysBetween(localISO(), next)} days`}.` : `Do at least one session a week, with ${ARC_BLOCK.donePct} % of the pulls counted. Miss a week and the target waits for you.`)),
    buttons: active
      ? [{ label: 'End block', value: 'end', kind: 'danger-ghost' }, { label: 'Save', value: 'save', kind: 'primary' }]
      : [{ label: 'Cancel', value: null }, { label: 'Start block', value: 'save', kind: 'primary' }],
  });
  if (v === 'end') setBlock(null);
  else if (v === 'save' && active) setBlock({ weeks: d.weeks, step: d.step });
  else if (v === 'save') settings.set('arcBlock', { id: newId('arcblock'), startDate: localISO(), done: [], on: true, ...d });
}
const weekCells = (targets, week) => targets.map((t, i) => h('span', { class: i === week ? 'on' : i < week ? 'past' : '' }, h('small', {}, `Week ${i + 1}`), kg(t)));

/** A finished session counts towards the block it was done in. Returns the block's new position. */
function creditBlock(rec, a) {
  const block = settings.get('arcBlock');
  if (!rec.block || rec.block.id !== block?.id || !arcBlockCounts(a)) return null;
  setBlock({ done: [...block.done, localISO(new Date(rec.createdAt))] });
  return arcBlockAt(settings.get('arcBlock'), localISO());
}

// ---- setup -------------------------------------------------------------------------------------
function setupView(view) {
  let active = null; // the training block, when this session is part of it
  let o;
  const load = () => {
    active = activeBlock();
    if (active && !active.block.on) active = null;
    o = arcOptions({ ...settings.get('arc'), ...(active ? { target: active.at.target } : {}) });
  };
  load();
  const L = ARC_LIMITS;
  const target = h('output', { 'aria-live': 'polite' });
  const total = h('b');
  const split = h('span');
  const counts = h('p', { class: 'muted small' });
  const weeksBtn = h('button', { type: 'button', class: 'arc-weeks', 'aria-label': 'Change the training block', onclick: () => editBlock() });
  const mode = h('div', { class: 'arc-mode' });
  const editBlock = async () => {
    const last = settings.get('arcBlock');
    // A finished block carries on from its last week.
    await blockSheet(last && !activeBlock() ? arcBlockAt(last, localISO()).targets.at(-1) : o.target);
    load();
    refresh();
  };
  const pickMode = (v) => {
    const running = activeBlock();
    if (v === 'block' && !running) return editBlock();
    if (running) setBlock({ on: v === 'block' });
    load();
    refresh();
  };
  const timeLabel = h('span');
  const setsLabel = h('span');
  const set = (k, v) => {
    // In a block, changing today's target moves every week with it.
    if (k === 'target' && active) setBlock({ base: Math.round((active.block.base + arcOptions({ target: v }).target - o.target) * 10) / 10 });
    else settings.setArc(k, v);
    load();
    refresh();
  };
  const refresh = () => {
    const plan = arcPlan(o);
    target.replaceChildren(o.target.toFixed(1), h('small', {}, ' kg'));
    const running = activeBlock();
    mode.replaceChildren(segmented([{ value: 'single', label: 'Single session' }, { value: 'block', label: running ? `Block: week ${running.at.week + 1} of ${running.block.weeks}` : 'Training block' }], active ? 'block' : 'single', pickMode));
    weeksBtn.hidden = !active;
    counts.hidden = !!active;
    if (active) weeksBtn.replaceChildren(...weekCells(active.at.targets, active.at.week));
    counts.textContent = `A pull counts from ${((o.target * o.countPct) / 100).toFixed(1)} kg.`;
    const many = o.sets > 1;
    timeLabel.textContent = o.hands === 'LR' ? 'Time per hand' : many ? 'Time per set' : 'Time';
    setsLabel.textContent = o.hands === 'LR' ? 'Sets per hand' : 'Sets';
    total.textContent = `${o.hands === 'LR' ? `${o.minutes * 2 * o.sets} min` : minutes(plan.total)} total`;
    split.textContent = o.hands === 'LR' ? `Left ${o.minutes} min, ${o.swapRest} s to swap, right ${o.minutes} min${many ? `, ${times(o.sets)}` : ''}. ${plan.pulls / 2} pulls each.`
      : o.hands === 'ALT' ? `Left and right take turns. ${plan.pulls} pulls, shared.`
        : `Both hands. ${plan.pulls} pulls${many ? `, ${clock(o.setRest)} rest between sets` : ''}.`;
    tiles.classList.toggle('three', o.hands === 'B' && many);
    restTile.hidden = !(o.hands === 'B' && many); // when hands swap, one rests while the other works
  };
  const nudge = (d, label) => h('button', { type: 'button', 'aria-label': `${d > 0 ? 'Add' : 'Take off'} ${Math.abs(d)} kg`, onclick: () => set('target', o.target + d) }, label);
  const tile = (label, k, format, cls = '') => h('div', { class: `arc-tile ${cls}` }, h('span', { class: 'form-label' }, label), stepper(o[k], { ...L[k], format }, (v) => set(k, v)));
  const restTile = tile('Between sets', 'setRest', (v) => clock(v));
  const tiles = h('div', { class: 'arc-tiles' },
    tile(timeLabel, 'minutes', (v) => `${v} min`, 'half'),
    tile(setsLabel, 'sets', (v) => v, 'half'),
    tile('Pull', 'work', (v) => `${v} s`),
    tile('Rest', 'rest', (v) => `${v} s`),
    restTile);

  const picker = birdPicker((bird) => settings.setArc('bird', bird));
  const startBtn = h('button', { class: 'btn primary wide start-btn', onclick: () => start(o, active) }, 'Start');
  const connectBtn = h('button', { class: 'btn primary wide', onclick: () => connectScale() }, 'Connect scale');
  const status = h('p', { class: 'muted small center' });
  put(view,
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#train' }, '‹ Train'),
      h('h1', {}, 'ARC endurance')),
    picker.el,
    h('div', { class: 'arc-target' },
      mode,
      h('div', { class: 'arc-nudge' }, nudge(-1, '−1'), nudge(-0.1, '−0.1'), target, nudge(0.1, '+0.1'), nudge(1, '+1')),
      counts, weeksBtn),
    h('div', { class: 'arc-hands' },
      segmented(Object.entries(ARC_HANDS).map(([value, label]) => ({ value, label })), o.hands, (v) => set('hands', v))),
    tiles,
    h('p', { class: 'arc-summary' }, total, split),
    h('div', { class: 'arc-go' }, connectBtn, startBtn, status));
  refresh();
  const tick = () => {
    const connected = source.mode !== 'none';
    const sig = source.signal();
    connectBtn.hidden = connected;
    startBtn.hidden = !connected;
    status.textContent = !connected ? 'Press the button on the scale, then connect.'
      : sig.state === 'waiting' ? 'Waiting for a reading. Press the scale\'s button.'
        : sig.state === 'lost' ? 'No readings. The scale may be asleep: press its button.'
          : 'Hands off when you press Start: it zeroes first.';
  };
  tick();
  const timer = setInterval(tick, 250);
  return () => { clearInterval(timer); picker.stop(); };
}

// ---- screen: fullscreen landscape while running (both need Start's tap; either may be refused) ---
async function goLandscape() {
  try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch {}
  try { await screen.orientation.lock('landscape'); } catch {}
  if (!arcRunning()) leaveLandscape();
}
function leaveLandscape() {
  try { screen.orientation.unlock(); } catch {}
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

// ---- run control -------------------------------------------------------------------------------
function start(opts, active = null) {
  const o = arcOptions(opts);
  const plan = arcPlan(o);
  unlockAudio();
  source.zero();
  run = {
    stage: 'run', o, plan, t0: now() + o.countdown, held: null, resumeAt: null, why: null,
    marks: [], // per pull so far: did it count? null when the signal was lost
    counted: 0, misses: 0, fresh: 0, lastPhase: null, block: -1, savedAt: now(),
    cues: cuePlayer(arcCues(plan)),
    rec: { id: newId('arc'), type: 'arc', createdAt: Date.now(), status: 'running', options: o, elapsed: 0, samples: [], readings: [], events: [], recorded: 0, bird: birdChoice(), source: source.mode, tare: source.tare, ...(active ? { block: { id: active.block.id, week: active.at.week, weeks: active.block.weeks } } : {}) },
  };
  run.w0 = run.t0; // real time of the first pull cue: the full recording counts from here and never stops
  run.seen = { held: false, t0: run.t0 };
  run.cues.seek(-o.countdown);
  source.simQuiet(false);
  source.addEventListener('sample', onSample);
  source.addEventListener('tare', onTare);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', persist);
  run.timer = setInterval(tick, 50);
  keepAwake();
  goLandscape();
  persist();
  rerender();
}

const ms = (t) => Math.round(t * 1000) / 1000;
const kg2 = (f) => Math.round(f * 100) / 100;
/** Log a pause, a resume or a skipped rest by watching the session clock, so it can't miss one whatever caused it. */
function track() {
  const held = run.held != null;
  const t = ms(now() - run.w0);
  if (held && !run.seen.held) run.rec.events.push({ t, kind: 'pause', el: ms(run.held), why: run.quiet ? 'signal' : run.missed ? 'missed' : run.why ? 'away' : 'user' });
  else if (!held && run.seen.held) run.rec.events.push({ t, kind: 'resume', el: ms(elapsed()) });
  else if (!held && Math.abs(run.t0 - run.seen.t0) > 0.01) run.rec.events.push({ t, kind: 'skip', el: ms(elapsed()) });
  run.seen = { held, t0: run.t0 };
  run.rec.recorded = t;
}
const onTare = (e) => run.rec.events.push({ t: ms(now() - run.w0), kind: 'tare', tare: ms(e.detail) });

function onSample(e) {
  if (!arcRunning()) return;
  // Every reading, on real time, paused or not. `samples` below is the session's own clock, for counting.
  run.rec.readings.push([ms(e.detail.t - run.w0), kg2(e.detail.f)]);
  if (run.held != null) return;
  const el = e.detail.t - run.t0;
  if (el < -run.o.countdown - 0.5 || el > run.plan.total + 1) return;
  run.rec.samples.push([ms(el), kg2(e.detail.f)]);
}

function persist() {
  if (!arcRunning()) return;
  run.savedAt = now();
  track();
  run.rec.elapsed = Math.max(0, Math.min(run.plan.total, elapsed()));
  db.put(run.rec).catch(() => {});
}

// Chrome stops the scale's readings when the page is hidden, so wait for the user to come back.
function onVisibility() {
  if (document.visibilityState !== 'hidden') return;
  pause('You left the app.');
  persist();
}

const scaleLive = () => source.signal().state === 'live';
const pullEnd = (i) => { const { reps, work, rest } = run.plan.protocol; return run.plan.blocks[Math.floor(i / reps)].start + (i % reps) * (work + rest) + work; };
function tally() {
  run.counted = run.marks.filter(Boolean).length;
  run.misses = arcMisses(run.marks, run.fresh);
}
const lastReading = () => run.rec.samples.at(-1)?.[0] ?? -run.o.countdown;
function pauseForSignal() {
  pause();
  run.quiet = true;
  run.lostSince = now() - (source.signal().since ?? 0);
  persist();
}
/** Paused without a signal: carry on by itself once the scale is back. */
function waitForSignal() {
  const long = now() - run.lostSince >= SIGNAL_LONG;
  if (long) run.held = Math.min(run.held, lastReading()); // too long to pick up the rhythm: do the lost part again
  if (!scaleLive()) return;
  if (long) {
    resume();
    run.back = true;
  } else {
    run.quiet = false;
    goOn();
  }
}
function goOn() {
  run.t0 = now() - run.held;
  run.cues.seek(run.held);
  run.held = null;
  run.resumeAt = null;
}

function pause(why = null) {
  if (!arcRunning()) return;
  if (run.held == null) run.held = elapsed();
  run.resumeAt = null;
  run.why = why;
  run.quiet = false; // only a lost signal sets this: it is the one pause that ends by itself
  run.back = false;
  run.missed = false;
  run.block = -1; // restart the simulator's block on resume
  source.simStopCF();
}
function resume() {
  if (run?.held == null || !scaleLive()) return;
  unlockAudio();
  run.resumeAt = now() + LEAD_IN;
  run.pips = LEAD_IN;
  run.why = null;
  run.missed = false;
  if (!run.quiet) { run.fresh = run.marks.length; tally(); } // you chose to carry on: the count of misses starts again
  run.quiet = false;
}
/** Too many missed in a row: wait for you, rather than play on without you. */
function pauseForMisses() {
  pause(`${run.misses} missed in a row. Resume when you are ready.`);
  run.missed = true;
  if (settings.get('sound')) beep('fall');
  persist();
}
/** Jump to 5 s before the next set. */
function skipBreak() {
  const ph = arcPhaseAt(elapsed(), run.plan);
  if (ph.phase !== 'break' || ph.remaining <= 6) return;
  run.t0 -= ph.remaining - 5;
  run.block = -1; // move the simulator's block too
  run.cues.seek(elapsed());
}

/** Zero the scale mid-session. Not while loaded in a pull, which would zero out the pull itself. */
function tare() {
  const pulling = run.held == null && arcPhaseAt(elapsed(), run.plan).phase === 'pull';
  if (pulling && (source.value ?? 0) > run.o.target * 0.3) return toast('Let go first, then tare.');
  source.zero();
  toast('Zeroed', 1200);
}

function tick() {
  if (!arcRunning()) return;
  track();
  const { o, plan } = run;
  if (run.quiet) waitForSignal();
  if (run.resumeAt != null) {
    const left = run.resumeAt - now();
    if (left <= 0) goOn();
    else if (left <= run.pips) {
      if (settings.get('sound')) beep('pip');
      run.pips--;
    }
  }
  if (run.held != null) return;
  const el = elapsed();
  const ph = arcPhaseAt(el, plan);
  if (settings.get('sound')) run.cues.tick(el);
  if (ph.phase !== run.lastPhase) {
    if (run.lastPhase && settings.get('vibration') && navigator.vibrate) {
      if (ph.phase === 'pull') navigator.vibrate(180);
      else if (run.lastPhase === 'pull') navigator.vibrate([60, 60, 60]);
    }
    run.lastPhase = ph.phase;
  }
  if (ph.block !== run.block) {
    run.block = ph.block;
    source.simStartArc(run.t0 + plan.blocks[ph.block].start, plan.protocol, o.target);
  }

  // Judge each pull just after it ends, once its last readings are in.
  while (run.marks.length < plan.pulls) {
    const to = pullEnd(run.marks.length);
    const from = to - plan.protocol.work;
    if (el < to + 0.4 || lastReading() < to) break; // no signal just now: wait for what comes next
    const near = [];
    for (let k = run.rec.samples.length - 1; k >= 0 && run.rec.samples[k][0] > from - 2; k--) near.unshift(run.rec.samples[k]);
    run.marks.push(arcCounts(near, from, to, o) || (arcSilent(near, from, to) ? null : false)); // null: lost, neither counted nor missed
    tally();
  }
  // The signal comes before the misses: silence is not a missed pull.
  const sig = source.signal();
  if (el < plan.total && (sig.state === 'none' || sig.state === 'waiting' || sig.since > SIGNAL_PAUSE)) return pauseForSignal();
  if (run.misses >= o.missLimit && run.marks.length < plan.pulls) return pauseForMisses();
  if (el >= plan.total + 1) return finish('complete');
  if (now() - run.savedAt > 30) persist();
}

function finish(why) {
  if (!arcRunning()) return;
  track();
  const { rec, plan } = run;
  rec.elapsed = Math.max(0, Math.min(plan.total, elapsed()));
  rec.status = why === 'complete' ? 'complete' : 'ended';
  rec.endedBy = why; // complete | user ('missed' before 1.25.1)
  clearInterval(run.timer);
  source.removeEventListener('sample', onSample);
  source.removeEventListener('tare', onTare);
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('pagehide', persist);
  source.simStopCF();
  run.stage = 'result';
  leaveLandscape();
  const a = analyzeArc(rec.samples, rec.options, rec.elapsed);
  if (!a.pulled) {
    // Nothing was pulled: leave no trace in History.
    db.delete(rec.id).catch(() => {});
    run = null;
    toast(why === 'complete' ? 'Nothing was pulled. Nothing saved.' : 'Stopped before the first pull. Nothing saved.', 3500);
  } else {
    db.put(rec).catch(() => toast('Could not save this session', 3500));
    const at = creditBlock(rec, a);
    if (at && !at.complete) toast(`Week ${at.week + 1} of ${at.targets.length} done.${at.targets[at.week + 1] ? ` Next week: ${kg(at.targets[at.week + 1])} kg.` : ' That was the last week.'}`, 4500);
  }
  rerender();
}

/** A session cut off by a reload or crash keeps its data. */
export async function recoverArc() {
  try {
    for (const r of (await db.all()).filter((x) => x.type === 'arc' && x.status === 'running' && x.id !== run?.rec.id)) {
      const a = analyzeArc(r.samples, r.options, r.elapsed);
      if (a.pulled) {
        await db.put({ ...r, status: 'interrupted' });
        creditBlock(r, a);
      } else await db.delete(r.id);
    }
  } catch {}
}

// ---- running -----------------------------------------------------------------------------------
/** What to show right now, for both views. Null once the session is over. */
function readout() {
  if (!arcRunning()) return null;
  const { o, plan } = run;
  const el = elapsed();
  const ph = arcPhaseAt(el, plan);
  const paused = run.held != null;
  const lead = run.resumeAt != null;
  const live = scaleLive();
  const next = plan.blocks[ph.block + 1];
  const swap = (ph.phase === 'break' && ph.hand !== 'B') || ph.swap ? `Next: ${HAND[ph.hand].toLowerCase()}.`
    : ph.phase === 'pull' && ph.rep === plan.protocol.reps - 1 ? (next && next.hand !== plan.blocks[ph.block].hand ? 'Last pull on this hand.' : !next ? 'Last pull.' : '')
      : ph.last ? 'That was the last pull.' : '';
  const sig = source.signal();
  return {
    el, ph, paused, lead, live, sig,
    pulling: !paused && ph.phase === 'pull',
    word: lead ? 'Ready' : paused ? 'Paused' : { countdown: 'Ready', pull: 'Pull', rest: 'Rest', swap: 'Swap', break: 'Rest', done: 'Done' }[ph.swap ? 'swap' : ph.phase],
    secs: lead ? Math.max(1, Math.ceil(run.resumeAt - now())) : paused || ph.phase === 'done' ? '' : ph.phase === 'break' && !ph.swap ? clock(ph.remaining) : Math.max(1, Math.ceil(ph.remaining)),
    cue: paused && !lead ? (!live ? (source.mode === 'none' ? 'The scale is not connected.' : sig.off ? 'The scale is off. Turn it on to carry on.' : 'No signal. Press the button on the scale to wake it.') : run.why || '')
      : lead && run.back ? 'The scale is back. Carrying on.'
        : ph.phase === 'countdown' ? 'Hands off the scale.'
          : run.misses >= o.missWarn && run.misses < o.missLimit ? `${run.misses} missed in a row. Pausing in ${o.missLimit - run.misses}.`
            : swap,
    hand: HAND[ph.hand] || '',
    setNo: o.sets > 1 ? ` Set ${plan.blocks[ph.block].set + 1} of ${o.sets}` : '',
    left: clock(plan.total - Math.max(0, el)),
    sigText: sig.state === 'stale' ? `Signal ${sig.since.toFixed(1)} s` : sig.state === 'lost' ? `No signal ${Math.floor(sig.since)} s` : sig.state === 'live' ? 'Live' : 'Waiting',
  };
}

/** Pause, Tare and the rest: the same buttons in both views. */
function controls() {
  const btn = (label, onclick, cls = '') => h('button', { class: `btn ${cls}`, type: 'button', onclick }, label);
  const b = {
    pause: btn('Pause', () => (run.held == null || run.resumeAt != null ? pause() : resume())),
    link: btn('Connect scale', () => connectScale()),
    tare: btn('Tare', tare),
    skip: btn('Skip rest', skipBreak, 'ghost'),
    end: btn('Finish', () => finish('user'), 'danger-ghost'),
  };
  b.update = ({ ph, paused, lead, live }) => {
    const off = paused && !lead && !live;
    b.pause.textContent = paused && !lead ? 'Resume' : 'Pause';
    b.pause.disabled = off; // no resuming until the scale is back
    b.link.hidden = !(off && source.mode === 'none');
    b.pause.classList.toggle('primary', paused && !lead);
    b.end.hidden = !paused || lead;
    b.skip.hidden = paused || ph.phase !== 'break' || ph.swap || ph.remaining <= 6;
  };
  return b;
}

function runView(view) {
  document.body.classList.add('immersive');
  // The flight if this phone can draw it, or the plain gauge.
  const stop = (!run.plain && run.rec.bird !== PLAIN && flightView(view, { run, readout, buttons: controls(), onLost: () => { run.plain = true; rerender(); } })) || gaugeView(view);
  return () => {
    stop();
    document.body.classList.remove('immersive');
  };
}

function gaugeView(view) {
  const { o, plan } = run;
  const fill = h('div', { class: 'arc-fill' });
  const hand = h('b');
  const setNo = h('span');
  const left = h('b');
  const stale = h('div', { class: 'stale-ind' });
  const bar = h('i');
  const word = h('div', { class: 'arc-word' });
  const secs = h('div', { class: 'arc-secs' });
  const cue = h('div', { class: 'arc-cue' });
  const num = h('div', { class: 'big-num' });
  const gauge = new Gauge({ size: 300, stroke: 20, center: h('div', { class: 'gauge-center' }, num, h('div', { class: 'big-unit' }, unit())) });
  const state = h('div', { class: 'arc-state' });
  const tally = h('b');
  const buttons = controls();
  put(view, fill,
    h('div', { class: 'arc-top' }, h('div', {}, hand, setNo), stale, h('div', { class: 'arc-left' }, left, h('span', {}, 'left'))),
    h('div', { class: 'arc-bar' }, bar),
    h('div', { class: 'arc-main' },
      h('div', { class: 'arc-say' }, word, secs, cue),
      h('div', { class: 'arc-dial' }, gauge.el, state)),
    h('div', { class: 'arc-bottom' },
      h('div', { class: 'arc-tally' }, tally, h('span', {}, 'pulls')),
      buttons.skip, buttons.end, buttons.link, buttons.tare, buttons.pause));

  const minKg = (o.target * o.countPct) / 100;
  const band = [minKg, (o.target * o.heavyPct) / 100];
  let top = o.target * 1.5;
  let raf;
  const frame = () => {
    const r = readout();
    if (!r) return;
    const { ph, paused, pulling } = r;
    view.dataset.phase = paused ? 'paused' : ph.phase;
    fill.style.transform = `scaleX(${(paused ? 0 : pulling ? ph.progress : ph.phase === 'rest' || ph.phase === 'break' ? 1 - ph.progress : 0).toFixed(4)})`;
    word.textContent = r.word;
    secs.textContent = r.secs;
    cue.textContent = r.cue;
    hand.textContent = r.hand;
    setNo.textContent = r.setNo;
    left.textContent = r.left;
    bar.style.transform = `scaleX(${Math.max(0, Math.min(1, r.el / plan.total)).toFixed(4)})`;
    tally.textContent = `${run.counted} / ${plan.pulls}`;
    stale.className = `stale-ind ${r.sig.state}`;
    stale.textContent = r.sigText;

    const v = Math.max(0, source.value ?? 0);
    top = pulling ? Math.max(top, v) : ph.phase === 'pull' ? top : o.target * 1.5; // grow for a hard pull, settle back in the rest
    num.textContent = force(v < 0.05 ? 0 : v);
    gauge.setMax(niceMax(top / 1.2, 10));
    gauge.set(v, { target: o.target, band, peak: null });
    const st = !pulling ? '' : v < minKg ? 'low' : v > band[1] ? 'high' : 'in';
    state.className = `arc-state ${st}`;
    state.textContent = { low: `Pull past ${forceU(minKg)}`, in: v < o.target * 0.9 ? 'Good, it counts' : 'On target', high: 'Heavy, ease off', '': `Target ${forceU(o.target)}` }[st];
    buttons.update(r);
    raf = requestAnimationFrame(frame);
  };
  frame();
  return () => {
    cancelAnimationFrame(raf);
    gauge.destroy();
    delete view.dataset.phase;
  };
}

// ---- result and saved session ------------------------------------------------------------------
function details(rec) {
  const a = analyzeArc(rec.samples || [], rec.options, rec.elapsed);
  const o = a.plan.protocol;
  const stat = (label, value, sub) => h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label), h('div', { class: 'stat-value' }, value), sub ? h('div', { class: 'stat-sub' }, sub) : null);
  const canvas = h('canvas', { class: 'chart', role: 'img', 'aria-label': 'Mean force of each pull, with the target as a dashed line' });
  const two = a.pulls.some((p) => p.hand === 'R');
  const byHand = (x) => { const p = a.pulls.filter((q) => q.hand === x); return `${p.filter((q) => q.counted).length}/${p.length}`; };
  const deep = arcAnalysis(rec);
  const body = h('div', {},
    h('div', { class: 'cf-hero' },
      h('div', { class: 'cf-hero-label' }, 'Pulls that counted'),
      h('div', { class: 'cf-hero-num' }, a.counted, h('span', {}, `of ${a.planned}`)),
      h('p', { class: 'muted small' }, `${o.work} s on, ${o.rest} s off at ${forceU(a.target)}. A pull counts from ${forceU((a.target * (rec.options?.countPct ?? 60)) / 100)}.`)),
    deep.top,
    two ? h('div', { class: 'stats' }, stat('Left', byHand('L'), 'pulls that counted'), stat('Right', byHand('R'), 'pulls that counted')) : null,
    deep.explorer,
    h('h2', { class: 'chart-title' }, 'Average of each planned pull'),
    h('p', { class: 'chart-legend' }, h('i', { class: 'lg amber' }), two ? 'left' : 'average force', two ? [h('i', { class: 'lg glacier' }), 'right'] : null, h('span', {}, 'Faded pulls did not count.')),
    canvas,
    deep.rest);
  const ro = new ResizeObserver(() => { drawArcChart(canvas, a); deep.draw(); });
  ro.observe(body);
  return { a, body, stop: () => ro.disconnect() };
}

function resultView(view) {
  const { a, body, stop } = details(run.rec);
  put(view,
    h('header', { class: 'screen-head' }, h('h1', {}, a.complete ? 'Session done' : 'Session ended')),
    body,
    h('div', { class: 'sticky-cta' },
      h('a', { class: 'btn primary wide', href: '#train' }, 'Done'),
      h('button', { class: 'link-btn', onclick: () => { run = null; rerender(); } }, 'Go again')));
  window.scrollTo(0, 0);
  return stop;
}

export function mountArcSession(view, id) {
  let stop = null;
  let gone = false;
  db.get(id).then((r) => {
    if (gone) return;
    if (r?.type !== 'arc') return put(view, h('p', { class: 'empty' }, 'This record no longer exists.'), h('a', { class: 'back-btn', href: '#history' }, '‹ History'));
    const d = details(r);
    stop = d.stop;
    put(view,
      h('header', { class: 'screen-head' },
        h('a', { class: 'back-btn', href: '#history' }, '‹ History'),
        h('h1', {}, 'ARC endurance', d.a.complete ? null : h('span', { class: 'tag warn' }, 'Ended early')),
        h('p', { class: 'lede' }, [dateTime(r.createdAt), ARC_HANDS[r.options?.hands]?.toLowerCase(), birdName(r.bird)?.toLowerCase(), r.source === 'sim' ? 'Simulated' : null].filter(Boolean).join(' · '))),
      d.body,
      h('div', { class: 'export-bar' },
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-arc-${stamp()}.json`, exportPayload([r]), 'application/json') }, icon('share', 18), 'JSON'),
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-arc-${stamp()}.csv`, recordsToCSV([r]), 'text/csv') }, icon('share', 18), 'Pulls CSV'),
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-arc-readings-${stamp()}.csv`, arcReadingsCSV(r), 'text/csv') }, icon('share', 18), 'Readings CSV'),
        h('button', { class: 'btn danger-ghost', onclick: async () => {
          if (!(await confirmSheet('Delete this session?', 'It is removed from this phone.'))) return;
          await db.delete(r.id);
          toast('Deleted');
          nav('#history');
        } }, icon('trash', 18), 'Delete')));
  });
  return () => { gone = true; stop?.(); };
}
