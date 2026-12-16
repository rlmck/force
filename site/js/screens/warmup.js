// Finger warm-up: short pulls that ramp from easy to strong, guided by the scale. No known max needed:
// targets come from the pulls already measured (warmupTarget in core.js). Nothing is saved to History yet.
import { phaseAt, repWindow, analyzeWarmup, warmupTarget, warmupBand, effortWord, WARMUP_GRIPS } from '../core.js';
import { source, now } from '../source.js';
import { settings } from '../store.js';
import { h, Gauge, niceMax, force, forceU, unit, segmented, holdButton } from '../ui.js';
import { unlockAudio, scheduleCF } from '../audio.js';
import { connectScale, keepAwake } from '../app.js';

// One warm-up at a time; survives tab re-renders, not reloads.
let run = null; // { stage: 'run' | 'result', t0, o, grip, samples, peaks, end, pullsDone, analysis, cancelAudio, timer }

export const warmupRunning = () => run?.stage === 'run';

const effort10 = (pct) => Math.round(pct / 10);
const put = (el, ...xs) => el.append(...xs.flat().filter((x) => x != null && x !== false));

export function mountWarmup(view) {
  let cleanup = null;
  const go = () => {
    cleanup?.();
    view.replaceChildren();
    delete view.dataset.phase;
    const fn = run?.stage === 'run' ? runView : run?.stage === 'result' ? resultView : setupView;
    cleanup = fn(view) || null;
  };
  window.addEventListener('warmup-stage', go);
  go();
  return () => {
    cleanup?.();
    window.removeEventListener('warmup-stage', go);
  };
}

const rerender = () => window.dispatchEvent(new CustomEvent('warmup-stage'));

// ---- 1. Setup: grip, then Start ----------------------------------------------------------------
function setupView(view) {
  const o = settings.warmupOptions();
  const P = o.protocol;
  const mins = Math.round(((P.reps - 1) * (P.work + P.rest) + P.work + o.countdown) / 60);
  let grip = WARMUP_GRIPS[settings.get('warmupGrip')] ? settings.get('warmupGrip') : 'half';
  const startBtn = h('button', { class: 'btn primary wide start-btn', onclick: () => start(grip) }, 'Start warm-up');
  const connectBtn = h('button', { class: 'btn primary wide', onclick: () => connectScale() }, 'Connect scale');
  const status = h('p', { class: 'muted small center' });
  put(view,
    h('header', { class: 'screen-head' },
      h('a', { class: 'back-btn', href: '#train' }, '‹ Train'),
      h('h1', {}, 'Finger warm-up'),
      h('p', { class: 'lede' }, `${P.reps} short pulls on a ${o.edge} mm edge, building from easy to strong. You don't need to know your max: the scale learns your level as you go. About ${mins} minutes.`)),
    h('div', { class: 'form' },
      h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, 'Grip'),
        segmented(Object.entries(WARMUP_GRIPS).map(([value, label]) => ({ label, value })), grip, (v) => { grip = v; settings.set('warmupGrip', v); }))),
    h('ul', { class: 'checklist' },
      h('li', {}, h('b', {}, 'Get warm first. '), 'A few minutes of light movement: arm circles, easy pull-ups or jugs.'),
      h('li', {}, h('b', {}, 'Go by feel at first. '), `Pulls 1 and 2 are easy. From pull 3 the gauge shows a target based on what you've pulled so far.`),
      h('li', {}, h('b', {}, 'Never all-out. '), `${P.work} s pulls, loaded smoothly. The last pull is strong but controlled, about 9 out of 10.`),
      h('li', {}, h('b', {}, 'One hand? '), 'Run it once for each hand.'),
      h('li', {}, h('b', {}, 'Stop if anything hurts. '), 'Sharp pain or a pop in a finger means stop for today.')),
    status,
    h('div', { class: 'sticky-cta' }, connectBtn, startBtn),
  );
  const tick = () => {
    const connected = source.mode !== 'none';
    connectBtn.hidden = connected;
    startBtn.hidden = !connected;
    const sig = source.signal();
    status.textContent = !connected ? 'Hang the scale, press its button to wake it, then connect.'
      : sig.state === 'waiting' ? 'Waiting for the first reading. Press the button on the scale.'
        : sig.state === 'lost' ? 'No readings. The scale may be asleep: press its button.'
          : 'Hands off the scale when you press Start: it zeroes, then counts down from 5.';
  };
  tick();
  const timer = setInterval(tick, 250);
  return () => clearInterval(timer);
}

// ---- run control -------------------------------------------------------------------------------
function onSample(e) {
  if (!run || run.stage !== 'run') return;
  const el = e.detail.t - run.t0;
  const f = e.detail.f;
  if (el < -run.o.countdown - 0.5 || el > run.end + 0.5) return;
  run.samples.push([Math.round(el * 1000) / 1000, Math.round(f * 100) / 100]);
  // live peak per pull over the same window analyzeRep uses (cue − 0.5 s to end + 1 s)
  const P = run.o.protocol;
  for (let i = 0; i < P.reps; i++) {
    const w = repWindow(i, P);
    if (el >= w.start - 0.5 && el <= w.end + 1 && f >= run.o.activeMin) run.peaks[i] = Math.max(run.peaks[i] ?? 0, f);
  }
}

function start(grip) {
  const o = settings.warmupOptions();
  const P = o.protocol;
  unlockAudio();
  source.zero();
  const t0 = now() + o.countdown;
  run = {
    stage: 'run', t0, o, grip, samples: [], peaks: Array(P.reps).fill(null), end: repWindow(P.reps - 1, P).end + 1.5, lastPhase: null,
    cancelAudio: settings.get('sound') ? scheduleCF(t0, P) : () => {},
  };
  source.simQuiet(false);
  source.simStartWarmup(t0, P, o.efforts);
  source.addEventListener('sample', onSample);
  run.timer = setInterval(tick, 100);
  keepAwake();
  rerender();
}

function tick() {
  if (!run || run.stage !== 'run') return;
  const el = now() - run.t0;
  const ph = phaseAt(el, run.o.protocol);
  const key = `${ph.phase}${ph.rep}`;
  if (key !== run.lastPhase) {
    if (run.lastPhase && settings.get('vibration') && navigator.vibrate) {
      if (ph.phase === 'pull') navigator.vibrate(300);
      else if (ph.phase === 'rest') navigator.vibrate([90, 70, 90]);
    }
    run.lastPhase = key;
  }
  if (el >= run.end) finish(true);
}

function finish(complete) {
  if (!run || run.stage !== 'run') return;
  clearInterval(run.timer);
  if (!complete) run.cancelAudio();
  source.removeEventListener('sample', onSample);
  source.simStopCF();
  const P = run.o.protocol;
  const el = now() - run.t0;
  // a pull counts once its cue has started
  const pullsDone = complete ? P.reps : Math.max(0, Math.min(P.reps, Math.floor(el / (P.work + P.rest)) + (el >= 0 ? 1 : 0)));
  run.analysis = analyzeWarmup(run.samples, { work: run.o.work, rest: run.o.rest, pullsDone });
  run.stage = 'result';
  document.body.classList.remove('immersive');
  rerender();
}

// ---- 2. Running (immersive, like the CF test) --------------------------------------------------
function runView(view) {
  document.body.classList.add('immersive');
  const o = run.o;
  const P = o.protocol;
  const field = h('div', { class: 'phase-field' }, h('div', { class: 'phase-fill' }));
  const word = () => h('div', { class: 'phase-word' }, h('span', { class: 'pw' }), h('span', { class: 'ps' }));
  const base = word();
  const over = word();
  over.classList.add('over');
  field.append(base, over);
  const segs = h('div', { class: 'segments' }, Array.from({ length: P.reps }, () => h('i')));
  const repLabel = h('div', { class: 'rep-label' });
  const effortLabel = h('div', { class: 'set-label-run' });
  const stale = h('div', { class: 'stale-ind' });
  const numEl = h('div', { class: 'big-num' });
  const gauge = new Gauge({ size: 300, stroke: 20, center: h('div', { class: 'gauge-center' }, numEl, h('div', { class: 'big-unit' }, unit())) });
  const targetEl = h('b');
  const lastEl = h('b');
  const stateEl = h('b', { class: 'band-state' });
  const cue = h('div', { class: 'run-cue' });
  const panel = h('div', { class: 'run-panel' }, gauge.el,
    h('div', { class: 'run-stats' },
      h('div', {}, h('span', {}, 'Aim for'), targetEl),
      h('div', {}, h('span', {}, 'Last pull'), lastEl),
      h('div', {}, h('span', {}, 'Now'), stateEl)));
  const stopBtn = holdButton('Hold to stop', 1200, () => finish(false), 'abort');
  put(view,
    field,
    h('div', { class: 'run-top' }, h('div', { class: 'run-row' }, effortLabel, stale, repLabel), segs),
    cue,
    panel,
    h('div', { class: 'run-bottom' }, stopBtn),
  );

  let raf;
  const frame = () => {
    if (!run || run.stage !== 'run') return;
    const el = now() - run.t0;
    const ph = phaseAt(el, P);
    const tail = el > repWindow(P.reps - 1, P).end;
    const phase = tail ? 'rest' : ph.phase;
    view.dataset.phase = phase;
    const fill = phase === 'pull' ? ph.progress : ph.phase === 'countdown' ? 1 - ph.remaining / o.countdown : tail ? 1 : 1 - ph.progress;
    field.style.setProperty('--fill', fill.toFixed(4));
    const w = tail ? 'Done' : ph.phase === 'pull' ? 'Pull' : ph.phase === 'rest' ? 'Rest' : 'Ready';
    const secs = tail ? '' : String(Math.max(1, Math.ceil(ph.remaining)));
    for (const layer of [base, over]) {
      layer.firstChild.textContent = w;
      layer.lastChild.textContent = secs;
    }
    // The pull this screen is about: the current one, or the next one while resting.
    const j = ph.phase === 'countdown' ? 0 : ph.phase === 'pull' ? ph.rep : Math.min(P.reps - 1, ph.rep + 1);
    const doneReps = ph.phase === 'countdown' ? 0 : tail ? P.reps : ph.phase === 'pull' ? ph.rep : ph.rep + 1;
    [...segs.children].forEach((s, i) => (s.className = i < doneReps ? 'done' : i === ph.rep && ph.phase === 'pull' ? 'now' : ''));
    segs.style.setProperty('--now', ph.phase === 'pull' ? ph.progress : 0);
    repLabel.replaceChildren('Pull ', h('b', {}, j + 1), ` / ${P.reps}`);
    const eff = o.efforts[j];
    effortLabel.textContent = `${effortWord(eff)} · ${effort10(eff)}/10`;
    const sig = source.signal();
    stale.className = `stale-ind ${sig.state}`;
    stale.textContent = sig.state === 'stale' ? `Signal ${sig.since.toFixed(1)} s` : sig.state === 'lost' ? `No signal ${Math.floor(sig.since)} s` : sig.state === 'live' ? 'Live' : 'Waiting';

    const target = warmupTarget(j, run.peaks, o);
    const band = target != null ? warmupBand(target, o) : null;
    const lastIdx = ph.phase === 'pull' ? ph.rep - 1 : ph.phase === 'countdown' ? -1 : ph.rep;
    const last = lastIdx >= 0 ? run.peaks[lastIdx] : null;
    targetEl.textContent = target != null ? force(target) : 'Feel';
    lastEl.textContent = last != null ? force(last) : '—';

    const isLast = j === P.reps - 1;
    cue.textContent = tail ? 'Done. Nice work.'
      : ph.phase === 'countdown' ? 'Hands off. Then load smoothly, no jerky moves.'
        : ph.phase === 'rest' ? `Next: ${effortWord(eff).toLowerCase()}, ${effort10(eff)}/10${target != null ? `, about ${forceU(target)}` : ''}.${isLast ? ' Last pull: strong but controlled, not all-out.' : ''}`
          : target == null ? `${effortWord(eff)}: about ${effort10(eff)}/10 effort.` : isLast ? 'Strong but controlled. Not all-out.' : '';
    cue.style.visibility = cue.textContent ? '' : 'hidden'; // keep its space so the panel never moves

    const v = source.value ?? 0;
    numEl.textContent = force(Math.abs(v) < 0.05 ? 0 : v);
    gauge.setMax(niceMax(Math.max(target ? target * 1.3 : 0, v, ...run.peaks.map((p) => p ?? 0)), 20));
    gauge.set(Math.max(0, v), { target: target ?? null, band: band ? [band.lo, band.hi] : null, peak: null });
    const pulling = ph.phase === 'pull' && !tail;
    const st = !band ? null : v > band.over ? 'over' : v > band.hi ? 'high' : v >= band.lo ? 'in' : 'low';
    stateEl.textContent = !pulling || !st ? '—' : st === 'over' ? 'Ease off' : st === 'high' ? 'A bit high' : st === 'in' ? 'Spot on' : 'A little harder';
    stateEl.className = `band-state ${pulling && st ? st : ''}`;
    panel.classList.toggle('over', pulling && st === 'over');
    raf = requestAnimationFrame(frame);
  };
  frame();
  return () => {
    cancelAnimationFrame(raf);
    gauge.destroy();
    document.body.classList.remove('immersive');
  };
}

// ---- 3. Result ---------------------------------------------------------------------------------
function resultView(view) {
  const a = run.analysis;
  const o = run.o;
  const grip = WARMUP_GRIPS[run.grip];
  const again = () => { run = null; rerender(); };
  put(view,
    h('header', { class: 'screen-head' },
      h('p', { class: 'step-kicker' }, `Warm-up · ${grip} · ${o.edge} mm`),
      h('h1', {}, a.complete ? "You're warmed up" : 'Warm-up stopped')),
    h('div', { class: 'cf-hero' },
      h('div', { class: 'cf-hero-label' }, 'Rough max today (estimate)'),
      a.roughMax != null
        ? h('div', { class: 'cf-hero-num' }, force(a.roughMax), h('span', {}, unit()))
        : h('div', { class: 'cf-hero-nocf' }, '—'),
      h('p', { class: 'muted small' }, a.roughMax != null
        ? `From your last pull (${forceU(a.pulls[a.pulls.length - 1].peak)} at about ${effort10(o.efforts[o.efforts.length - 1])}/10). It's a guide for today's session, not a test. For a real number, use the Pull screen.`
        : 'The last pull was not done, so there is no estimate. Your best pull is below.')),
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Best pull'), h('div', { class: 'stat-value' }, forceU(a.best))),
      h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Pulls done'), h('div', { class: 'stat-value' }, `${a.pulls.length}/${o.protocol.reps}`))),
    h('h2', { class: 'chart-title' }, 'Each pull'),
    h('div', { class: 'rep-chips' }, a.pulls.map((p) => h('span', { class: `rep-chip${p.peak != null ? ' hit' : ' miss'}${p.over ? ' over' : ''}`, title: p.target != null ? `Aim ${force(p.target)}` : 'By feel' },
      h('b', {}, p.peak != null ? force(p.peak) : '—'), `${effort10(p.effort)}/10`))),
    a.pulls.some((p) => p.over) ? h('p', { class: 'muted small' }, 'Red underline: well over the aim. Build up more gently next time.') : null,
    h('div', { class: 'sticky-cta' },
      h('a', { class: 'btn primary wide', href: '#pull', onclick: () => { run = null; } }, 'Go to Pull'),
      h('button', { class: 'link-btn', onclick: again }, 'Warm up again')),
  );
}
