// The ARC session as a flight: the bird picker on the setup page, and the full-screen view that arc.js runs.
// The session itself (timing, counting, pausing) stays in arc.js; this only shows it.
import { now, source } from '../source.js';
import { settings } from '../store.js';
import { h, icon, forceU, force, unit } from '../ui.js';
import { unlockAudio } from '../audio.js';
import { arcPlan, followForce } from '../core.js';
import { FlightScene } from '../flight/scene.js';
import { FlightSound } from '../flight/sound.js';
import { BIRDS, BIRD_KEYS } from '../flight/birds.js';

export const PLAIN = 'none'; // no bird: the plain gauge
export const birdChoice = () => { const b = settings.get('arc')?.bird; return b === PLAIN || BIRDS[b] ? b : 'owl'; };
export const birdName = (key) => BIRDS[key]?.name ?? null;
const HOME = { owl: 'lake', crow: 'pines', robin: 'tops', pigeon: 'valley', kingfisher: 'lake', puffin: 'sea', kite: 'edge', peregrine: 'sea' }; // where each bird is shown in the picker
const CHOICES = [...BIRD_KEYS, PLAIN];

/** Swipe or tap through the birds. The picture is live, and flies on a real pull if the scale is connected. */
export function birdPicker(onChange) {
  let key = birdChoice();
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const name = h('b');
  const step = (d) => {
    key = CHOICES[(CHOICES.indexOf(key) + d + CHOICES.length) % CHOICES.length];
    onChange(key);
    show();
  };
  const arrow = (d, label) => h('button', { type: 'button', 'aria-label': label, onclick: () => step(d) }, d < 0 ? '‹' : '›');
  const el = h('div', { class: 'arc-bird' }, canvas, arrow(-1, 'Previous bird'), h('div', { class: 'arc-bird-name', 'aria-live': 'polite' }, name), arrow(1, 'Next bird'));
  let from = null;
  el.addEventListener('pointerdown', (e) => { from = e.clientX; });
  el.addEventListener('pointerup', (e) => {
    if (from != null && Math.abs(e.clientX - from) > 40) step(e.clientX < from ? 1 : -1);
    from = null;
  });

  const plan = arcPlan({ minutes: 40, hands: 'B' });
  let scene = null;
  let broken = false;
  let el0 = 0;
  let raf;
  let last = now();
  function show() {
    const plain = key === PLAIN;
    name.textContent = plain ? 'No bird, just the gauge' : BIRDS[key].name;
    el.classList.toggle('plain', plain || broken);
    if (plain || broken) return;
    try {
      scene ??= new FlightScene(canvas, plan, { bird: key, shot: 'portrait' });
    } catch { broken = true; el.classList.add('plain'); return; }
    scene.setBird(key);
    el0 = (scene.trip.route.indexOf(HOME[key]) + 0.35) * scene.trip.each;
    el0 = Math.floor(el0 / 10) * 10;
  }
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const t = now();
    if (t - last < 0.03 || !scene || key === PLAIN) return; // 30 frames a second is plenty here
    const dt = Math.min(0.1, t - last);
    last = t;
    el0 += dt;
    const live = Math.max(0, source.value ?? 0);
    const target = settings.arcOptions().target;
    const beat = el0 % 10;
    scene.render({ el: el0, dt, force: live > 0.3 ? live : beat < 5 ? target * 0.9 : 0, target });
  };
  show();
  frame();
  return { el, stop: () => { cancelAnimationFrame(raf); scene?.destroy(); } };
}

/**
 * The flight, full screen. ctl: { plan, o, readout() (arc.js), buttons, onLost() }.
 * Returns cleanup, or null when this phone can't draw it.
 */
export function flightView(view, { run, readout, buttons, onLost }) {
  const { plan, o } = run;
  const canvas = h('canvas', { class: 'fl-canvas', 'aria-hidden': 'true' });
  view.classList.add('arc-flight');
  view.append(canvas);
  const alongside = (counted) => JOIN.filter((x) => counted >= Math.max(2, Math.ceil(x * plan.pulls))).length;
  let scene;
  try {
    scene = new FlightScene(canvas, plan, { bird: run.rec.bird, flock: alongside(run.counted) });
  } catch {
    view.classList.remove('arc-flight');
    canvas.remove();
    return null;
  }
  const lost = (e) => { e.preventDefault(); onLost(); };
  canvas.addEventListener('webglcontextlost', lost);

  const word = h('div', { class: 'fl-word' });
  const secs = h('div', { class: 'fl-secs' });
  const cue = h('div', { class: 'fl-cue' });
  const hand = h('b');
  const setNo = h('span');
  const left = h('b');
  const signal = h('div', { class: 'stale-ind' });
  const story = h('div', { class: 'fl-story' }, h('b'), h('span'));
  const num = h('b', {}, force(0));
  const fill = h('i');
  const meter = h('div', { class: 'fl-meter' }, fill, h('u', { style: `left:${o.countPct / METER * 100}%` }), h('s', { style: `left:${100 / METER * 100}%` }));
  const tally = h('span');
  // How far through the session: a small bird on a thin line, a dot where each new place begins, a tick where the hands swap.
  const soFar = h('i');
  const marker = h('b', {}, h('svg:svg', { viewBox: '0 0 24 12', 'aria-hidden': 'true' }, h('svg:path', { d: 'M1 3.6C5 .8 9 1.6 12 6.2 15 1.6 19 .8 23 3.6 19 3.4 15.6 5.4 12 11 8.4 5.4 5 3.4 1 3.6Z' })));
  const way = h('div', { class: 'fl-way', role: 'progressbar', 'aria-label': 'Session progress', 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('div', {}, soFar));
  const soundBtn = h('button', { class: 'btn fl-sound', type: 'button', onclick: () => { settings.setArc('music', !musicOn()); label(); } });
  const musicOn = () => settings.get('arc')?.music !== false;
  const label = () => soundBtn.replaceChildren(musicOn() ? 'Sound on' : 'Sound off');
  label();
  soundBtn.hidden = !settings.get('sound');
  view.append(
    h('div', { class: 'fl-shade' }),
    h('div', { class: 'fl-top' },
      h('div', { class: 'fl-hand' }, hand, setNo),
      h('div', { class: 'fl-say' }, h('div', { class: 'fl-line' }, word, secs), cue),
      h('div', { class: 'fl-left' }, left, signal)),
    story,
    h('div', { class: 'fl-bottom' },
      h('div', { class: 'fl-force' }, h('div', { class: 'fl-num' }, num, h('small', {}, ` ${unit()}`), tally), meter),
      way, buttons.skip, buttons.end, buttons.link, soundBtn, buttons.tare, buttons.pause));

  const line = way.firstChild;
  scene.trip.route.slice(1).forEach((_, i) => line.append(h('u', { style: `left:${(i + 1) / scene.trip.route.length * 100}%` })));
  plan.blocks.slice(1).forEach((b, i) => { if (plan.blocks[i].hand !== b.hand) line.append(h('s', { style: `left:${(plan.blocks[i].end + b.start) / 2 / plan.total * 100}%` })); });
  line.append(marker);

  // A line of the story: the place when you reach it, or a bird that joins you.
  let storyUntil = 0;
  const tell = (title, line, s = 8) => {
    story.firstChild.textContent = title;
    story.lastChild.textContent = line;
    story.classList.add('in');
    storyUntil = now() + s;
  };

  let sound = null;
  const hear = () => {
    const want = musicOn() && settings.get('sound');
    if (want && !sound) {
      const ctx = unlockAudio();
      if (ctx) sound = new FlightSound(ctx);
    } else if (!want && sound) { sound.stop(); sound = null; }
  };

  let raf;
  let last = now();
  let lastEl = null;
  let ahead = 0; // s the world is ahead of the session, after a lost signal took the session back to its last reading
  let place = null;
  let heard = 0;
  let bar = { h: 0, v: 0 }; // the live force, smoothed for the eye
  let shown = 0; // the number on screen
  let numbered = 0;
  let gone = -1; // progress shown, in tenths of a percent
  const frame = (stamp) => {
    raf = requestAnimationFrame(frame);
    const r = readout();
    if (!r) return;
    const t = now();
    const dt = t - last;
    last = t;
    if (lastEl != null && r.el - lastEl > 3) { // skipped a rest: cut to the new spot behind a short fade
      canvas.getAnimations?.().forEach((a) => a.cancel());
      canvas.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 900, easing: 'ease-out' });
    }
    // Going back a few seconds: don't pull the bird backwards. It flies a little slower until the session catches up.
    if (lastEl != null && r.el < lastEl - 0.3 && lastEl - r.el < 12) ahead += lastEl - r.el;
    else if (!r.paused) ahead = Math.max(0, ahead - dt * 0.35);
    lastEl = r.el;
    // Place the world by the frame's own time, not by when this code happened to run, or the ground judders.
    const el = ahead + r.el + (r.paused || stamp == null ? 0 : Math.max(-0.05, Math.min(0, stamp / 1000 - now())));
    const kg = Math.max(0, source.value ?? 0);
    const frozen = r.paused;
    scene.render({ el, dt, force: frozen ? 0 : kg, target: o.target, frozen, calm: r.ph.phase === 'countdown' || (r.ph.phase === 'break' && !r.ph.swap && r.ph.remaining > 6) ? 1 : 0 });

    const stop = scene.trip.at(Math.max(0, r.el));
    const here = stop.f > 0.5 ? stop.keyB : stop.keyA;
    const p = stop.f > 0.5 ? stop.b : stop.a;
    if (here !== place) { place = here; tell(p.name, p.line); }
    if (scene.flock < alongside(run.counted)) {
      const who = scene.join();
      sound?.join();
      if (who) tell(`A ${BIRDS[who].name.toLowerCase()} joins you`, scene.flock > 1 ? `${scene.flock} birds are flying with you.` : 'You are not alone up here.', 6);
    }
    if (storyUntil && t > storyUntil) { story.classList.remove('in'); storyUntil = 0; }
    bar = followForce(bar, kg, dt);
    if (t - heard > 0.06) {
      heard = t;
      hear();
      sound?.update({ m: scene.mood, key: here, pull: bar.h / o.target, paused: frozen });
    }

    word.textContent = r.word;
    secs.textContent = r.secs;
    cue.textContent = r.cue;
    hand.textContent = r.hand;
    setNo.textContent = r.setNo;
    left.textContent = r.left;
    signal.className = `stale-ind ${r.sig.state}`;
    signal.textContent = r.sig.state === 'live' ? '' : r.sigText;
    if (t - numbered > 0.1 && Math.abs(bar.h - shown) > 0.06) { // a hair of give, so a steady pull doesn't flicker between two tenths
      numbered = t;
      shown = bar.h < 0.08 ? 0 : bar.h;
      num.textContent = force(shown);
    }
    fill.style.transform = `scaleX(${Math.min(1, (bar.h / o.target) / (METER / 100)).toFixed(4)})`;
    meter.classList.toggle('in', bar.h >= (o.target * o.countPct) / 100);
    meter.classList.toggle('high', bar.h > (o.target * o.heavyPct) / 100);
    const done = Math.round(1000 * Math.min(1, Math.max(0, r.el) / plan.total));
    if (done !== gone) {
      gone = done;
      soFar.style.transform = `scaleX(${done / 1000})`;
      marker.style.left = `${done / 10}%`;
      way.setAttribute('aria-valuenow', Math.round(done / 10));
    }
    tally.textContent = `of ${forceU(o.target)} · ${run.counted}/${plan.pulls} pulls`;
    view.classList.toggle('held', r.paused && !r.lead);
    buttons.update(r);
  };
  frame();
  return () => {
    cancelAnimationFrame(raf);
    canvas.removeEventListener('webglcontextlost', lost);
    view.classList.remove('arc-flight', 'held');
    sound?.stop();
    scene.destroy();
  };
}
const METER = 160; // the force line runs to this % of the target
const JOIN = [0.04, 0.13, 0.25, 0.38, 0.52, 0.68, 0.84]; // share of all pulls counted when each of the others joins
