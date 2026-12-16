import { CF_PROTOCOL, phaseAt, totalDuration } from '../core.js';
import { source, now } from '../source.js';
import { settings, db, newId, recentNames } from '../store.js';
import { h, Gauge, niceMax, force, unit, segmented, toast, holdButton, clock, sheet, nav, backHook } from '../ui.js';
import { unlockAudio, scheduleCF, beep } from '../audio.js';
import { connectScale, keepAwake } from '../app.js';

const P = CF_PROTOCOL;
const TOTAL = totalDuration(P);
const COUNTDOWN = 5;
const STEADY_NEEDED = 10;

const meta = { name: '', hand: 'L', bodyweight: '', notes: '' };
let test = null; // running test state
let stage = 'setup'; // setup | preflight | running

export const cfRunning = () => !!test;

// ---- persistence -------------------------------------------------------------------------------
async function persist() {
  if (!test) return;
  try {
    await db.put(test.record);
  } catch (err) {
    console.error(err);
  }
}
const pullsDone = (el) => Math.max(0, Math.min(P.reps, Math.floor((el - P.work) / (P.work + P.rest)) + 1));

/** On load: any record still marked "running" was interrupted (crash, reload, tab closed). */
export async function recoverInterrupted() {
  let recs;
  try {
    recs = (await db.all()).filter((r) => r.type === 'cf' && r.status === 'running');
  } catch {
    return;
  }
  for (const r of recs) {
    const lastT = r.samples.length ? r.samples[r.samples.length - 1][0] : 0;
    r.repsCompleted = Math.max(r.repsCompleted || 0, pullsDone(lastT));
    r.status = r.repsCompleted >= P.reps && lastT >= TOTAL - P.rest - 0.5 ? 'complete' : 'interrupted';
    if (r.status === 'complete') r.repsCompleted = P.reps;
    await db.put(r);
    const v = await sheet({
      title: 'Unfinished CF test found',
      body: `${r.meta?.name || 'Unnamed'}, ${new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. The app closed during the test after ${r.repsCompleted} of ${P.reps} reps. The data up to that point is saved.`,
      buttons: [{ label: 'Discard', value: 'discard', kind: 'ghost' }, { label: 'View result', value: 'view', kind: 'primary' }],
    });
    if (v === 'discard') await db.delete(r.id);
    else if (v === 'view') nav(`#result/${r.id}`);
  }
}

// ---- test control ------------------------------------------------------------------------------
function onTestSample(e) {
  if (!test) return;
  const el = e.detail.t - test.t0;
  if (el < -COUNTDOWN - 0.5 || el > TOTAL + 1) return;
  const f = e.detail.f;
  test.record.samples.push([Math.round(el * 1000) / 1000, Math.round(f * 100) / 100]);
  const ph = phaseAt(el);
  if (ph.phase === 'pull' || (ph.phase === 'rest' && ph.remaining > P.rest - 1)) test.repPeaks[ph.rep] = Math.max(test.repPeaks[ph.rep], f);
}

function onVisibility() {
  if (!test) return;
  const el = now() - test.t0;
  if (document.visibilityState === 'hidden') {
    test.hiddenAt = el;
    test.record.events.push({ type: 'hidden', t: el });
    persist();
  } else if (test.hiddenAt != null) {
    test.record.events.push({ type: 'visible', t: el });
    toast(`The app was in the background for ${(el - test.hiddenAt).toFixed(0)} s. Readings during that time are missing.`, 4000);
    test.hiddenAt = null;
    keepAwake();
  }
}
function onPageHide() {
  if (test) persist();
}

function start() {
  unlockAudio();
  source.zero();
  const t0 = now() + COUNTDOWN;
  const bw = parseFloat(String(meta.bodyweight).replace(',', '.'));
  test = {
    t0,
    repPeaks: Array(P.reps).fill(0),
    lastPhase: null,
    hiddenAt: null,
    cancelAudio: settings.get('sound') ? scheduleCF(t0) : () => {},
    record: {
      id: newId('cf'),
      type: 'cf',
      status: 'running',
      createdAt: Date.now(),
      meta: { name: meta.name.trim(), hand: meta.hand, bodyweight: bw > 0 ? bw : null, notes: meta.notes.trim() },
      protocol: P,
      analysis: settings.analysisOptions(),
      settings: settings.all(),
      source: source.mode,
      tare: source.tare,
      samples: [],
      repsCompleted: 0,
      events: [],
    },
  };
  source.simStartCF(t0);
  source.addEventListener('sample', onTestSample);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  test.timer = setInterval(tick, 100);
  keepAwake();
  persist();
}

function tick() {
  if (!test) return;
  const el = now() - test.t0;
  const ph = phaseAt(el);
  const key = `${ph.phase}${ph.rep}`;
  if (key !== test.lastPhase) {
    if (test.lastPhase && settings.get('vibration') && navigator.vibrate) {
      if (ph.phase === 'pull') navigator.vibrate(300);
      else if (ph.phase === 'rest') navigator.vibrate([90, 70, 90]);
    }
    test.lastPhase = key;
  }
  const done = pullsDone(el);
  const periods = Math.max(0, Math.min(P.reps, Math.floor(el / (P.work + P.rest))));
  if (periods > test.record.repsCompleted) {
    test.record.repsCompleted = periods; // saved after every rep
    persist();
  }
  if (el >= TOTAL) finish('complete', done);
}

async function finish(status, done) {
  const t = test;
  if (!t) return;
  clearInterval(t.timer);
  if (status !== 'complete') t.cancelAudio();
  source.removeEventListener('sample', onTestSample);
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('pagehide', onPageHide);
  source.simStopCF();
  t.record.status = status;
  t.record.repsCompleted = status === 'complete' ? P.reps : done;
  t.record.endedAt = Date.now();
  test = null;
  stage = 'setup';
  await db.put(t.record);
  document.body.classList.remove('immersive');
  nav(`#result/${t.record.id}`);
}

function abort() {
  if (!test) return;
  const el = now() - test.t0;
  test.record.events.push({ type: 'aborted', t: el });
  finish('aborted', pullsDone(el));
  beep('rest');
}

// ---- views -------------------------------------------------------------------------------------
export function mountCF(view) {
  let cleanup = null;
  const go = (fn) => {
    cleanup?.();
    view.replaceChildren();
    delete view.dataset.phase;
    cleanup = fn(view, go) || null;
  };
  // Back from the signal check returns to the details form.
  backHook.fn = () => {
    if (test || stage !== 'preflight') return false;
    stage = 'setup';
    go(setupView);
    return true;
  };
  go(test ? runningView : stage === 'preflight' ? preflightView : setupView);
  return () => cleanup?.();
}

function setupView(view, go) {
  const listId = 'cf-names';
  const datalist = h('datalist', { id: listId });
  db.all().then((recs) => datalist.replaceChildren(...recentNames(recs).map((n) => h('option', { value: n }))));
  const field = (label, input, extra) => h('label', { class: 'form-row' }, h('span', { class: 'form-label' }, label, extra || null), input);
  const name = h('input', { class: 'field', type: 'text', value: meta.name, list: listId, placeholder: 'Optional', autocomplete: 'off' });
  name.addEventListener('input', () => (meta.name = name.value));
  const bw = h('input', { class: 'field', type: 'number', inputmode: 'decimal', step: '0.1', min: '20', max: '200', value: meta.bodyweight, placeholder: 'Optional, for CF as % body weight' });
  bw.addEventListener('input', () => (meta.bodyweight = bw.value));
  const notes = h('input', { class: 'field', type: 'text', value: meta.notes, placeholder: 'e.g. 20 mm edge, half crimp' });
  notes.addEventListener('input', () => (meta.notes = notes.value));

  view.append(
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#train' }, '‹ Train'),
      h('h1', {}, 'Critical force test'),
      h('p', { class: 'lede' }, `${P.reps} maximal pulls of ${P.work} s with ${P.rest} s rest. Four minutes, all-out from the very first rep. Don't pace it.`)),
    h('div', { class: 'proto-strip', 'aria-hidden': 'true' }, Array.from({ length: P.reps }, () => h('span', {}, h('i', { class: 'w' }), h('i', { class: 'r' })))),
    h('form', { class: 'form', onsubmit: (e) => { e.preventDefault(); stage = 'preflight'; go(preflightView); } },
      field('Name', name), datalist,
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Hand'), segmented([{ label: 'Left', value: 'L' }, { label: 'Both', value: 'B' }, { label: 'Right', value: 'R' }], meta.hand, (v) => (meta.hand = v))),
      field('Body weight (kg)', bw),
      field('Edge and grip', notes),
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Continue'),
    ),
  );
}

function preflightView(view, go) {
  const ring = h('div', { class: 'steady-ring' });
  const ringNum = h('div', { class: 'steady-num' });
  const rate = h('div', { class: 'kv' });
  const reading = h('div', { class: 'kv' });
  const jitter = h('div', { class: 'kv' });
  const status = h('p', { class: 'signal-status' });
  const startBtn = h('button', { class: 'btn primary wide start-btn', disabled: true, onclick: () => { start(); go(runningView); } }, 'Start test');
  const anyway = h('button', { class: 'link-btn', hidden: true, onclick: () => { start(); go(runningView); } }, 'Signal is uneven. Start anyway');
  const connectBtn = h('button', { class: 'btn ghost wide', onclick: () => connectScale() }, 'Connect scale');
  const openedAt = now();
  source.simQuiet(true); // simulator: hands off during the signal check

  view.append(
    h('header', { class: 'screen-head' },
      h('button', { class: 'back-btn', onclick: () => { stage = 'setup'; go(setupView); } }, '‹ Details'),
      h('h1', {}, 'Signal check'),
      h('p', { class: 'lede' }, `Start unlocks after ${STEADY_NEEDED} s of steady readings from the scale.`)),
    h('div', { class: 'signal-card' }, h('div', { class: 'ring-wrap' }, ring, ringNum), h('div', { class: 'kvs' }, rate, jitter, reading)),
    status,
    connectBtn,
    h('ul', { class: 'checklist' },
      h('li', {}, h('b', {}, 'Hands off the scale. '), 'It re-zeroes when you press Start, then counts down from 5.'),
      h('li', {}, h('b', {}, 'Keep this screen open. '), "Don't lock the phone or switch apps: Chrome stops listening to the scale in the background."),
      h('li', {}, h('b', {}, 'Turn the sound up. '), 'A high beep means pull, a falling tone means rest, and two pips count you into the next pull.')),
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
    jitter.replaceChildren(h('span', {}, 'Longest gap'), h('b', {}, st.count > 1 ? `${st.maxGap.toFixed(2)} s` : '—'));
    reading.replaceChildren(h('span', {}, 'Reading now'), h('b', {}, source.value == null ? '—' : `${force(source.value)} ${unit()}`));
    connectBtn.hidden = source.mode !== 'none';
    const sig = source.signal();
    status.textContent =
      source.mode === 'none' ? 'Connect the scale to begin.'
        : sig.state === 'waiting' ? 'Listening… press the button on the scale to wake it.'
          : sig.state === 'lost' ? 'Readings stopped. Wake the scale or move the phone closer.'
            : ready ? 'Signal is steady. Hands off the scale, then press Start.'
              : st.rate < 2 && st.count > 1 ? 'Readings are arriving slowly. Move the phone closer to the scale.' : 'Checking the signal…';
    startBtn.disabled = !ready;
    anyway.hidden = ready || !(source.mode !== 'none' && now() - openedAt > 20 && st.count > 10);
    raf = requestAnimationFrame(frame);
  };
  frame();
  return () => {
    cancelAnimationFrame(raf);
    if (!test) source.simQuiet(false);
  };
}

function runningView(view) {
  document.body.classList.add('immersive');
  const field = h('div', { class: 'phase-field' }, h('div', { class: 'phase-fill' }));
  const word = () => h('div', { class: 'phase-word' }, h('span', { class: 'pw' }), h('span', { class: 'ps' }));
  const base = word();
  const over = word();
  over.classList.add('over');
  field.append(base, over);

  const segs = h('div', { class: 'segments', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': P.reps }, Array.from({ length: P.reps }, () => h('i')));
  const repLabel = h('div', { class: 'rep-label' });
  const timeLeft = h('div', { class: 'time-left' });
  const stale = h('div', { class: 'stale-ind' });
  const abortBtn = holdButton('Hold to abort', 1500, abort, 'abort');

  const num = h('div', { class: 'big-num' });
  const unitEl = h('div', { class: 'big-unit' }, unit());
  const gauge = new Gauge({ size: 300, stroke: 20, center: h('div', { class: 'gauge-center' }, num, unitEl) });
  const repPeak = h('b');
  const refPeak = h('b');
  const pctRef = h('b');

  view.append(
    field,
    h('div', { class: 'run-top' }, h('div', { class: 'run-row' }, repLabel, stale, timeLeft), segs),
    h('div', { class: 'run-panel' }, gauge.el,
      h('div', { class: 'run-stats' },
        h('div', {}, h('span', {}, 'This rep'), repPeak),
        h('div', {}, h('span', {}, 'Rep 1'), refPeak),
        h('div', {}, h('span', {}, 'Of rep 1'), pctRef))),
    h('div', { class: 'run-bottom' }, abortBtn),
  );

  let raf;
  const frame = () => {
    if (!test) return;
    const el = now() - test.t0;
    const ph = phaseAt(el);
    view.dataset.phase = ph.phase;
    // Fill sweeps across during PULL and drains during REST.
    const fill = ph.phase === 'pull' ? ph.progress : ph.phase === 'rest' ? 1 - ph.progress : ph.phase === 'countdown' ? 1 - ph.remaining / COUNTDOWN : 0;
    field.style.setProperty('--fill', fill.toFixed(4));
    const last = ph.rep === P.reps - 1 && ph.phase === 'rest';
    const w = ph.phase === 'pull' ? 'Pull' : ph.phase === 'rest' ? (last ? 'Done' : 'Rest') : ph.phase === 'countdown' ? 'Ready' : 'Done';
    const secs = String(Math.max(1, Math.ceil(ph.remaining)));
    for (const layer of [base, over]) {
      layer.firstChild.textContent = w;
      layer.lastChild.textContent = last ? '' : secs;
    }
    const doneReps = ph.phase === 'countdown' ? 0 : ph.phase === 'pull' ? ph.rep : ph.rep + 1;
    [...segs.children].forEach((s, i) => (s.className = i < doneReps ? 'done' : i === ph.rep && ph.phase === 'pull' ? 'now' : ''));
    segs.style.setProperty('--now', ph.phase === 'pull' ? ph.progress : 0);
    segs.setAttribute('aria-valuenow', doneReps);
    repLabel.replaceChildren('Rep ', h('b', {}, ph.phase === 'countdown' ? 1 : ph.rep + 1), ` / ${P.reps}`);
    timeLeft.replaceChildren(h('b', {}, clock(Math.min(TOTAL, TOTAL - el))), ' left');
    const sig = source.signal();
    stale.className = `stale-ind ${sig.state}`;
    stale.textContent = sig.state === 'stale' ? `Signal ${sig.since.toFixed(1)} s` : sig.state === 'lost' ? `No signal ${Math.floor(sig.since)} s` : sig.state === 'live' ? 'Live' : 'Waiting';

    const v = source.value ?? 0;
    const ref = el > P.work + 0.5 ? test.repPeaks[0] : null;
    const cur = ph.phase === 'countdown' ? 0 : test.repPeaks[ph.rep];
    num.textContent = force(Math.abs(v) < 0.05 ? 0 : v);
    gauge.setMax(niceMax(Math.max(ref || 0, test.repPeaks[0], v), 40));
    gauge.set(Math.max(0, v), { peak: cur > 0.5 ? cur : null, target: ref });
    repPeak.textContent = cur > 0.5 ? force(cur) : '—';
    refPeak.textContent = test.repPeaks[0] > 0.5 ? force(test.repPeaks[0]) : '—';
    pctRef.textContent = ref && cur > 0.5 ? `${Math.round((cur / ref) * 100)} %` : '—';
    raf = requestAnimationFrame(frame);
  };
  frame();
  return () => {
    cancelAnimationFrame(raf);
    gauge.destroy();
    document.body.classList.remove('immersive');
  };
}

