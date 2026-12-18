// Force Routes: screens, input and the frame loop. Rules live in rules.js, drawing in draw.js.
import { source, detectSupport, now } from '../js/source.js';
import { h } from '../js/ui.js';
import { CRAGS, PORTLAND, cragOf, HOLD_TYPES, findRoute, routeGrade, routeSeconds, newRun, step, result, calibrateMax, unlocked, record, WARMUP, pilot, phaseAt, duration, thisWeeksRoute, weekEndsIn, TUNING } from './rules.js';
import { Scene, layout } from './draw.js';
import { World, webglOK, worldCanvas } from './world3d.js';
import { themeFor, THEMES } from './scenery.js';
import { PortlandView } from './portland3d.js';
import * as sfx from './sfx.js';

// ---- saved state ---------------------------------------------------------------------------------
const KEY = 'force.game.v1';
const RUNS_KEPT = 40;
const save = (() => {
  let d = { max: null, progress: {}, runs: [], muted: false };
  try { Object.assign(d, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
  return {
    get: () => d,
    set(patch) {
      d = { ...d, ...patch };
      try { localStorage.setItem(KEY, JSON.stringify(d)); } catch {}
    },
  };
})();
sfx.setMuted(!!save.get().muted);

// ---- input: the scale, practice (finger drag) or demo (?sim=1) -----------------------------------------
const support = detectSupport();
const params = new URLSearchParams(location.search);
const ALL_OPEN = params.get('all') === '1'; // design testing: every route unlocked
const input = {
  mode: params.get('sim') === '1' ? 'demo' : 'none', // none | scale | practice | demo
  practiceMax: 40,
  aim: 0, // practice/demo: what the hand is trying to pull (fraction of max)
  kg: 0,
  _last: 0,
  // practice and demo behave like the scale: about 8 readings a second with a little lag
  tick(t) {
    if (this.mode !== 'practice' && this.mode !== 'demo') return;
    if (t - this._last < 0.125) return;
    const dt = t - this._last;
    this._last = t;
    const goal = this.aim * this.practiceMax;
    this.kg += (1 - Math.exp(-dt / 0.15)) * (goal - this.kg) + (Math.random() - 0.5) * 0.15;
    this.kg = Math.max(0, this.kg);
  },
  value() {
    return this.mode === 'scale' ? Math.max(0, source.value ?? 0) : this.kg;
  },
  maxKg() {
    return this.mode === 'scale' ? save.get().max?.kg || null : this.practiceMax;
  },
  live() {
    if (this.mode !== 'scale') return true;
    return source.signal().state === 'live';
  },
};
source.addEventListener('status', () => { if (source.mode === 'ble') input.mode = 'scale'; render(); });

// ---- screens -----------------------------------------------------------------------------------
const app = document.getElementById('app');
const canvas = document.getElementById('stage');
const g = canvas.getContext('2d');
let screen = { name: 'home' };
let wakeLock = null;
let lastScene = null; // kept after the climb so its last frame can sit behind the result

async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}

function go(name, data = {}) {
  sfx.play('ui');
  screen = { name, ...data };
  render();
}

let lastRendered = null;
function render() {
  const busy = screen.name === 'climb' || screen.name === 'maxtest';
  // the last frame of the climb stays behind the result, blurred and dimmed
  canvas.hidden = screen.name !== 'climb' && screen.name !== 'result';
  canvas.classList.toggle('behind', screen.name === 'result');
  const wc = worldCanvas();
  const onMap = screen.name === 'home' && portland?.ready;
  if (wc) { wc.hidden = !onMap && (!(climb?.scene instanceof World || lastScene instanceof World) || canvas.hidden); wc.classList.toggle('behind', screen.name === 'result'); }
  if (portland) { if (screen.name === 'home') portland.show(); else portland.hide(); }
  document.body.classList.toggle('map', screen.name === 'home' && !!portland);
  document.body.classList.toggle('busy', busy);
  app.replaceChildren(...[views[screen.name]?.()].flat().filter(Boolean));
  // animate only when the screen changes, not on the home screen's signal refresh
  if (lastRendered !== screen.name) {
    lastRendered = screen.name;
    app.classList.remove('enter');
    void app.offsetWidth; // restart the entry animation
    app.classList.add('enter');
    countUp();
  } else app.classList.remove('enter');
}

const stars = (n, total = 3, cls = '') => h('span', { class: `stars ${cls}`, 'aria-label': `${n} of ${total} stars` }, ...Array.from({ length: total }, (_, i) => h('span', { class: i < n ? 'on' : '' }, '★')));
const dots = (n) => h('span', { class: 'grade', 'aria-label': `Grade ${n} of 5` }, ...Array.from({ length: 5 }, (_, i) => h('i', { class: i < n ? 'on' : '' })));
const typeChips = (types) => h('span', { class: 'types' }, ...types.filter((t) => t !== 'edge').map((t) => h('i', { class: `t-${t}`, title: HOLD_TYPES[t].blurb }, HOLD_TYPES[t].label)));

const kg = (x) => (x == null ? '—' : `${x.toFixed(1)} kg`);

function inputBar() {
  const m = input.mode;
  const scaleOn = m === 'scale';
  const sig = scaleOn ? source.signal().state : null;
  return h('div', { class: 'inputs' },
    h('button', {
      class: `chip ${scaleOn ? 'on' : ''}`,
      onclick: async () => {
        sfx.unlock();
        if (scaleOn) return;
        try { await source.connect(); input.mode = 'scale'; } catch {}
        render();
      },
      disabled: !support.ok && !scaleOn,
    }, h('i', { class: `dot ${sig || ''}` }), scaleOn ? (sig === 'live' ? 'Scale live' : 'Scale: waiting') : 'Connect scale'),
    h('button', { class: `chip ${m === 'practice' ? 'on' : ''}`, onclick: () => { sfx.unlock(); input.mode = m === 'practice' ? 'none' : 'practice'; render(); } }, 'Practice by touch'),
  );
}

let portland = null;
function ensurePortland() {
  if (portland || portland === false) return;
  if (!webglOK() || params.get('2d') === '1') { portland = false; return; }
  portland = new PortlandView(PORTLAND.map((c) => ({ ...c })));
  portland.onPick = (id) => { sfx.unlock(); screen.crag = id; sfx.play('ui'); render(); };
  portland.loading = portland.load().then(render).catch((e) => { console.warn('Portland 3D', e); portland.hide(); portland = false; render(); });
}

function weeklyPill(s, canClimb) {
  const r = thisWeeksRoute();
  const best = s.progress[r.id];
  return h('button', { class: 'weekpill', disabled: !canClimb, onclick: () => startClimb(r.id) },
    h('span', { class: 'kicker' }, `Week ${r.weekly.week}`), h('b', {}, r.name), best ? stars(best.stars) : h('span', { class: 'muted small' }, 'Same for everyone'));
}

const ukc = (n) => (n ? '★'.repeat(n) : '');
function cragSheet(crag, s, canClimb, ready, needMax) {
  return h('section', { class: 'sheet' },
    h('div', { class: 'sheet-head' },
      h('button', { class: 'chip', onclick: () => { screen.crag = null; sfx.play('ui'); render(); } }, '← All crags'),
      h('span', { class: 'muted small' }, `★ ${crag.routes.reduce((a, r) => a + (s.progress[r.id]?.stars || 0), 0)} / ${crag.routes.length * 3}`)),
    h('p', { class: 'blurb' }, crag.blurb),
    // climbs grouped by sector; tapping one shows its line on the rock, and Climb starts it
    ...(crag.sectors || [{ id: null }]).map((sec) => {
      const rs = crag.routes.filter((r) => !sec.id || r.sector === sec.id);
      return [
        crag.sectors?.length > 1 ? h('p', { class: 'sector' }, sec.name) : null,
        h('ol', { class: 'routes' }, ...rs.map((r) => {
          const p = s.progress[r.id];
          const types = [...new Set(r.holds.map((x) => x.type || 'edge'))];
          const on = screen.route === r.id;
          return h('li', { class: on ? 'on' : '' },
            h('button', { class: 'route', onclick: () => { sfx.unlock(); sfx.play('ui'); screen.route = on ? null : r.id; render(); } },
              h('span', { class: 'name' }, h('span', { class: 'grade-tag' }, r.grade), r.name, h('span', { class: 'ukc' }, ukc(r.ukcStars))),
              h('span', { class: 'meta' }, `${routeSeconds(r)} s`, typeChips(types)),
              h('span', { class: 'best' }, stars(p?.stars || 0), p?.accuracy ? ` ${Math.round(p.accuracy * 100)}%` : '')),
            on ? h('button', { class: 'btn climbgo', disabled: !canClimb, onclick: () => startClimb(r.id) }, 'Climb') : null);
        })),
      ];
    }).flat(),
    !ready ? h('p', { class: 'note' }, 'Connect the scale or turn on practice to climb.') : needMax ? h('p', { class: 'note' }, 'Test or enter your max first.') : null,
    h('p', { class: 'muted small' }, crag.access),
    h('p', { class: 'credits' }, 'Names, grades and stars from the UKC logbook. Each climb here is a one-minute game version made from its grade, not the real moves.'),
    ready ? null : inputBar());
}

const views = {
  home() {
    ensurePortland();
    const s = save.get();
    const needMax = input.mode === 'scale' && !s.max;
    const ready = input.mode !== 'none';
    const canClimb = ready && !needMax;
    const crag = screen.crag ? PORTLAND.find((c) => c.id === screen.crag) : null;
    if (portland) {
      portland.select(crag?.id || null);
      if (!crag || !crag.routes.some((r) => r.id === screen.route)) screen.route = null;
      portland.selectRoute(screen.route);
      for (const c of PORTLAND) {
        const got = c.routes.reduce((a, r) => a + (s.progress[r.id]?.stars || 0), 0);
        portland.setPinInfo(c.id, `${c.routes[0].grade}–${c.routes.at(-1).grade} · ★ ${got}/${c.routes.length * 3}`);
      }
    }
    const top = h('header', { class: 'maptop' },
      h('div', {}, h('p', { class: 'kicker' }, 'Force Routes'), h('h1', {}, crag ? crag.name : 'Portland')),
      h('button', { class: 'chip icon', 'aria-label': s.muted ? 'Sound off' : 'Sound on', onclick: () => { save.set({ muted: !s.muted }); sfx.setMuted(save.get().muted); render(); } }, s.muted ? '🔇' : '🔊'));
    // crag cards: each has a window with a small live flyby of that crag (drawn by portland3d)
    const pick = (id) => { sfx.unlock(); sfx.play('ui'); screen.crag = id; render(); };
    const cards = [];
    const cardRow = portland ? h('div', { class: 'cards' }, ...PORTLAND.map((c) => {
      const win = h('i', { class: 'win' });
      cards.push({ id: c.id, el: win });
      const got = c.routes.reduce((a, r) => a + (s.progress[r.id]?.stars || 0), 0);
      return h('button', { class: `ccard ${crag?.id === c.id ? 'on' : ''}`, onclick: () => pick(crag?.id === c.id ? null : c.id) },
        win, h('b', {}, c.name), h('span', {}, `${c.routes[0].grade}–${c.routes.at(-1).grade} · ★ ${got}/${c.routes.length * 3}`));
    })) : null;
    if (portland) portland.setCards(cards);
    if (cardRow) requestAnimationFrame(() => cardRow.querySelector('.ccard.on')?.scrollIntoView({ inline: 'center', block: 'nearest' }));
    // with a climb picked, the cards make way so the rock and its line have the screen
    if (crag) return [top, h('div', { class: 'bottom' }, screen.route ? null : cardRow, cragSheet(crag, s, canClimb, ready, needMax))];
    return [
      top,
      h('div', { class: 'bottom' }, cardRow, h('section', { class: 'dock' },
        portland ? null : h('div', { class: 'craglist' }, ...PORTLAND.map((c) => h('button', { class: 'btn ghost', onclick: () => pick(c.id) }, c.name))),
        weeklyPill(s, canClimb),
        inputBar(),
        h('div', { class: 'maxrow' },
          h('span', {}, h('span', { class: 'label' }, 'Max '), h('b', {}, input.mode === 'practice' || input.mode === 'demo' ? `${input.practiceMax} kg (practice)` : kg(s.max?.kg))),
          h('button', { class: 'chip', disabled: input.mode !== 'scale', onclick: () => go('warmup', { i: 0, t0: null }) }, 'Test max'),
          h('button', { class: 'chip', onclick: enterMax }, 'Enter')),
        screen.entering ? maxForm() : null,
        !support.ok && input.mode === 'none' ? h('p', { class: 'note' }, support.iOS ? 'iPhone browsers cannot read Bluetooth scales. You can still practise by touch.' : 'To use the scale, open this in Chrome on Android with chrome://flags/#enable-experimental-web-platform-features turned on.') : null,
        !ready ? h('p', { class: 'note' }, 'Connect the scale or turn on practice to climb.') : needMax ? h('p', { class: 'note' }, 'Test or enter your max first. Every target is a % of it.') : null,
        h('p', { class: 'credits' }, h('a', { href: '../' }, '← Force'), ' · Not medical advice. Terrain © Environment Agency (OGL) · Aerial photos © Environment Agency 2014 (OGL), Copernicus Sentinel-2 (2024) · Routes: UKC logbook'))),
    ];
  },

  warmup() {
    // four pulls by feel before a max test; the loop drives the timer
    const w = WARMUP[screen.i];
    return h('section', { class: 'full' },
      h('p', { class: 'kicker' }, `Warm-up ${screen.i + 1} of ${WARMUP.length}`),
      h('h1', { class: 'huge', id: 'wu-label' }, screen.t0 == null ? 'Ready?' : w.label),
      h('p', { class: 'giant', id: 'wu-time' }, ''),
      h('p', { class: 'live', id: 'wu-kg' }, ''),
      h('p', { class: 'muted' }, 'Pull by feel: easy, moderate, firm, strong. Rest when it says rest.'),
      h('div', { class: 'row center' },
        screen.t0 == null ? h('button', { class: 'btn', onclick: () => { sfx.unlock(); source.zero(); screen.t0 = now() + 3; render(); } }, 'Start warm-up') : null,
        h('button', { class: 'btn ghost', onclick: () => go('maxtest', { stage: 'ready' }) }, "I'm warm, skip"),
        h('button', { class: 'btn ghost', onclick: () => go('home') }, 'Cancel')));
  },

  maxtest() {
    const st = screen.stage;
    return h('section', { class: 'full' },
      h('p', { class: 'kicker' }, 'Max pull'),
      h('h1', { class: 'huge', id: 'mx-label' }, st === 'ready' ? 'Hard, not reckless' : st === 'done' ? kg(screen.max) : ''),
      h('p', { class: 'giant', id: 'mx-time' }, ''),
      h('p', { class: 'live', id: 'mx-kg' }, ''),
      st === 'ready' ? h('p', { class: 'muted' }, 'Hands off while it zeroes, then pull as hard as you safely can for 5 s on the countdown. Your max is your best second.') : null,
      st === 'done' ? h('p', { class: 'muted' }, screen.max < 3 ? 'That looked like no pull at all. Try again.' : 'Save it, and every route sets its targets from this.') : null,
      h('div', { class: 'row center' },
        st === 'ready' ? h('button', { class: 'btn', onclick: () => { sfx.unlock(); keepAwake(true); screen = { name: 'maxtest', stage: 'zero', t0: now(), samples: [] }; render(); } }, 'Start') : null,
        st === 'done' && screen.max >= 3 ? h('button', { class: 'btn', onclick: () => { save.set({ max: { kg: screen.max, at: Date.now(), source: 'test' } }); go('home'); } }, 'Save max') : null,
        st === 'done' ? h('button', { class: 'btn ghost', onclick: () => go('maxtest', { stage: 'ready' }) }, 'Again') : null,
        h('button', { class: 'btn ghost', onclick: () => { keepAwake(false); go('home'); } }, 'Cancel')));
  },

  climb() {
    return h('div', { class: 'climb-ui' },
      h('button', { class: 'chip quit', onclick: quitClimb }, 'Quit'));
  },

  result() {
    const { res, route } = screen;
    const s = save.get();
    const crag = cragOf(route.id);
    const idx = crag ? crag.routes.findIndex((r) => r.id === route.id) : -1;
    const next = crag ? crag.routes[idx + 1] : null;
    const portlandCrag = PORTLAND.includes(crag);
    const nextOpen = next && (ALL_OPEN || portlandCrag || unlocked(s.progress, crag).has(next.id));
    const best = s.progress[route.id];
    return h('section', { class: 'result' },
      h('p', { class: 'kicker' }, route.weekly ? `Week ${route.weekly.week} · ${route.name}` : route.name),
      h('h1', { class: 'huge' }, res.fell ? 'Fell off' : 'Topped out'),
      stars(res.stars, 3, 'big reveal'),
      h('div', { class: 'stats' },
        h('div', {}, h('p', { class: 'label' }, 'Accuracy'), h('p', { class: 'big', 'data-count': Math.round(res.accuracy * 100), 'data-suffix': '%' }, '0%')),
        h('div', {}, h('p', { class: 'label' }, 'Score'), h('p', { class: 'big', 'data-count': res.score }, '0')),
        h('div', {}, h('p', { class: 'label' }, 'Holds'), h('p', { class: 'big' }, `${res.reached}/${route.holds.length}`))),
      h('div', { class: 'holdbars' }, ...route.holds.map((x, i) => {
        const a = i < res.reached ? res.holds[i] : null;
        return h('div', { class: 'hb' },
          h('div', { class: 'bar' }, h('i', { style: { height: `${Math.round((a ?? 0) * 100)}%` }, class: a >= 0.88 ? 'clean' : a >= 0.6 ? 'ok' : 'low' })),
          h('span', { class: `t-${x.type || 'edge'}` }, x.type === 'match' ? `=${x.ref + 1}` : `${Math.round(x.from * 100)}${x.to != null && x.to !== x.from ? `→${Math.round(x.to * 100)}` : ''}%`));
      })),
      res.newMax && input.mode === 'scale' ? h('div', { class: 'note' }, `You held ${Math.round(res.peak * 100)}% of your max for a second. Your max is probably higher.`,
        h('button', { class: 'btn small', onclick: () => { save.set({ max: { kg: save.get().max.kg * res.peak, at: Date.now(), source: 'climb' } }); render(); } }, `Use ${kg(save.get().max.kg * res.peak)}`)) : null,
      route.weekly && best && input.mode === 'scale' ? h('p', { class: 'muted' }, `Your best this week: ${best.score}.`) : null,
      input.mode !== 'scale' ? h('p', { class: 'muted small' }, 'Practice climbs don’t count for stars or bests.') : null,
      res.fell ? h('p', { class: 'muted' }, res.reached ? `You came off on hold ${res.reached}. Stay in the band and your grip comes back.` : 'You came off before the first hold.') : null,
      h('div', { class: 'row center' },
        h('button', { class: 'btn', onclick: () => startClimb(route.id) }, 'Climb again'),
        nextOpen ? h('button', { class: 'btn ghost', onclick: () => startClimb(next.id) }, `Next: ${next.name}`) : null,
        h('button', { class: 'btn ghost', onclick: () => go('home', { crag: portlandCrag ? crag.id : null }) }, portlandCrag ? crag.name : 'Routes')));
  },
};

/** Numbers marked data-count tick up from zero, easing out, with a soft tick sound. */
function countUp() {
  const els = [...app.querySelectorAll('[data-count]')];
  if (!els.length) return;
  const t0 = performance.now(), dur = 1100;
  let lastTick = 0;
  const frame = (t) => {
    const k = Math.min(1, (t - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    for (const el of els) el.textContent = `${Math.round(Number(el.dataset.count) * e)}${el.dataset.suffix || ''}`;
    if (t - lastTick > 70 && k < 1) { lastTick = t; sfx.play('ui'); }
    if (k < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function enterMax() {
  screen.entering = !screen.entering;
  render();
  document.getElementById('max-in')?.focus();
}
function maxForm() {
  const cur = save.get().max?.kg;
  return h('form', {
    class: 'row max-form',
    onsubmit: (e) => {
      e.preventDefault();
      const n = Number(String(e.target.elements.kg.value).replace(',', '.'));
      if (!(Number.isFinite(n) && n >= 3 && n <= 300)) return;
      save.set({ max: { kg: n, at: Date.now(), source: 'entered' } });
      screen.entering = false;
      render();
    },
  },
  h('input', { id: 'max-in', name: 'kg', type: 'number', inputmode: 'decimal', min: 3, max: 300, step: 0.1, value: cur ? cur.toFixed(1) : '', placeholder: 'kg', 'aria-label': 'Your max in kg' }),
  h('button', { class: 'btn', type: 'submit' }, 'Save'));
}

// ---- climbing ----------------------------------------------------------------------------------
let climb = null;

function startClimb(id) {
  const route = findRoute(id);
  sfx.unlock();
  keepAwake(true);
  // "hands off" for 1.5 s so the scale zeroes on nothing, then the route clock starts on the start jug
  const run = newRun(route);
  const th = themeFor(route);
  sfx.startAmbience(Object.keys(THEMES).find((k) => THEMES[k] === th));
  // the 3D climb, or the 2D scene where WebGL isn't available (or ?2d=1 for comparison)
  lastScene?.dispose?.();
  const scene = webglOK() && params.get('2d') !== '1' ? new World(route, run, { cliff: params.get('flat') !== '1' && portland?.ready ? portland.cliff(route.id) : null }) : new Scene(route, run);
  lastScene = scene;
  climb = { route, run, scene, handsOffUntil: now() + 1.5, zeroed: false, samples: [], lastT: null, f: 0, lastTick: null };
  go('climb');
}

function quitClimb() {
  if (!climb) return;
  sfx.stopAmbience();
  const back = PORTLAND.find((c) => c.routes.some((r) => r.id === climb.route.id))?.id || null;
  climb = null;
  keepAwake(false);
  go('home', { crag: back });
}

function finishClimb() {
  const { run, route, samples } = climb;
  const res = result(run);
  const s = save.get();
  const runs = [...s.runs, { at: Date.now(), route: route.id, mode: input.mode, maxKg: input.maxKg(), res, samples }].slice(-RUNS_KEPT);
  // practice and demo climbs don't earn stars: they aren't real pulls
  if (input.mode === 'scale') save.set({ progress: record(s.progress, res), runs });
  else save.set({ runs });
  setTimeout(() => {
    sfx.stopAmbience();
    keepAwake(false);
    screen = { name: 'result', res, route };
    climb = null;
    render();
    res.stars && [0, 1, 2].slice(0, res.stars).forEach((i) => setTimeout(() => sfx.play('star', i), 350 + i * 380));
  }, run.fell ? 2400 : 3200);
}

function climbFrame(t, dt) {
  const L = layout(canvas.clientWidth, canvas.clientHeight);
  const { run, scene } = climb;
  const maxKg = input.maxKg();
  if (input.mode === 'demo') input.aim = params.get('fail') === '1' && run.t > 12 ? 0.05 : pilot(run, 0.3); // ?fail=1 lets go, to see a fall
  input.tick(t);
  const f = input.value() / maxKg;
  climb.f += (f - climb.f) * (1 - Math.exp(-dt / 0.07)); // smooth between ~8 Hz readings for drawing only
  let paused = null;
  if (t < climb.handsOffUntil) {
    paused = ['Hands off', 'Zeroing the scale'];
  } else {
    if (!climb.zeroed) { if (input.mode === 'scale') source.zero(); climb.zeroed = true; sfx.play('go'); }
    if (!input.live()) paused = ['Waiting for the scale', 'The clock is paused. It carries on when the signal comes back.'];
    else if (!run.done) {
      const events = step(run, Math.min(dt, 0.1), f);
      climb.samples.push([+run.t.toFixed(3), +(f * maxKg).toFixed(2)]);
      for (const e of events) {
        scene.onEvent(e, run, L);
        if (e.type === 'tick') sfx.play('tick', e.n);
        else if (e.type === 'hold') sfx.play('hold');
        else if (e.type === 'rest') sfx.play('rest');
        else if (e.type === 'lock') sfx.play('lock');
        else if (e.type === 'stick') sfx.play('stick');
        else if (e.type === 'slip') sfx.play('slip');
        else if (e.type === 'holdDone') sfx.play('holdDone', e.accuracy);
        else if (e.type === 'fell') sfx.play('fell');
        else if (e.type === 'top') { sfx.play('top'); climb.slowUntil = t + 1.6; }
        else if (e.type === 'newMax') sfx.play('newMax');
      }
      // a low pulse every half second while you're out of the band, so you can hear it without looking
      const ph = phaseAt(run.tl, run.t);
      if (ph.kind === 'hold' && !ph.hidden && ph.type !== 'dyno' && !run.inBand && run.t - ph.start > TUNING.settle && (climb.lastWarn == null || run.t - climb.lastWarn > 0.5)) { climb.lastWarn = run.t; sfx.play('warn'); }
      if (run.done) finishClimb();
    }
  }
  // slow motion for the top-out
  const slow = climb.slowUntil && t < climb.slowUntil ? 0.35 : 1;
  scene.update(paused ? 0 : dt * slow, run, climb.f, L);
  for (const e of scene.flowEvents.splice(0)) sfx.play(e.type === 'flow' || e.type === 'clip' || e.type === 'latch' ? e.type : 'slip', e.level);
  const cur = phaseAt(run.tl, run.t);
  sfx.ambienceTick({ pump: run.pump, inBand: run.inBand, hidden: cur.hidden, holding: cur.kind === 'hold' && !paused });
  scene.render(g, L, run, climb.f, { paused, practice: input.mode === 'practice' });
}

// ---- warm-up and max test run off the same frame loop -------------------------------------------
function warmupFrame(t) {
  if (screen.t0 == null) return;
  const w = WARMUP[screen.i];
  const el = (id) => document.getElementById(id);
  const into = t - screen.t0;
  const v = input.value();
  if (el('wu-kg')) el('wu-kg').textContent = kg(v);
  let label, left;
  if (into < 0) { label = 'Get ready'; left = -into; }
  else if (into < w.secs) { label = w.label; left = w.secs - into; }
  else if (into < w.secs + w.rest) { label = 'Rest'; left = w.secs + w.rest - into; }
  else {
    if (screen.i + 1 < WARMUP.length) { screen.i++; screen.t0 = t + 0.01; sfx.play('hold'); render(); }
    else go('maxtest', { stage: 'ready' });
    return;
  }
  const sec = Math.ceil(left);
  if (screen.lastSec !== sec) {
    if (sec <= 3 && sec >= 1) sfx.play('tick', sec);
    if (screen.lastLabel !== label) { if (label === 'Rest') sfx.play('rest'); else if (label !== 'Get ready') sfx.play('hold'); }
    screen.lastSec = sec;
    screen.lastLabel = label;
  }
  if (el('wu-label')) el('wu-label').textContent = label;
  if (el('wu-time')) el('wu-time').textContent = String(sec);
}

function maxFrame(t) {
  const el = (id) => document.getElementById(id);
  if (screen.stage !== 'zero' && screen.stage !== 'count' && screen.stage !== 'pull') return;
  const into = t - screen.t0;
  const v = input.value();
  if (el('mx-kg')) el('mx-kg').textContent = kg(v);
  let label, left;
  if (screen.stage === 'zero') {
    label = 'Hands off'; left = 1.5 - into;
    if (into >= 1.5) { source.zero(); screen.stage = 'count'; screen.t0 = t; }
  } else if (screen.stage === 'count') {
    label = 'Get on'; left = 3 - into;
    if (into >= 3) { screen.stage = 'pull'; screen.t0 = t; screen.samples = []; sfx.play('hold'); }
  } else {
    label = 'PULL'; left = 5 - into;
    screen.samples.push([t, v]);
    if (into >= 5) {
      sfx.play('rest');
      keepAwake(false);
      screen = { name: 'maxtest', stage: 'done', max: calibrateMax(screen.samples) };
      render();
      return;
    }
  }
  const sec = Math.max(1, Math.ceil(left));
  if (screen.lastSec !== sec && screen.stage !== 'zero') { if (sec <= 3) sfx.play('tick', sec); screen.lastSec = sec; }
  if (el('mx-label')) el('mx-label').textContent = label;
  if (el('mx-time')) el('mx-time').textContent = String(sec);
}

// ---- frame loop --------------------------------------------------------------------------------
let lastFrame = null;
function frame() {
  const t = now();
  const dt = lastFrame == null ? 0 : Math.min(0.1, t - lastFrame);
  lastFrame = t;
  if (input.mode !== 'scale') input.tick(t);
  if (screen.name === 'climb' && climb) {
    fit();
    climbFrame(t, dt);
  } else if (screen.name === 'home' && portland?.ready) portland.frame(dt, window.innerWidth, window.innerHeight);
  else if (screen.name === 'warmup') warmupFrame(t);
  else if (screen.name === 'maxtest') maxFrame(t);
  requestAnimationFrame(frame);
}

function fit() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth, hh = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hh * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hh * dpr);
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// practice: the finger's height on the screen is how hard you pull, up to the top of the trace
function aimFromPointer(e) {
  if (input.mode !== 'practice') return;
  const top = climb?.scene.top ?? 1;
  input.aim = Math.max(0, Math.min(top, (1 - e.clientY / window.innerHeight) * top * 1.15 - 0.05));
}
canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); aimFromPointer(e); });
canvas.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'mouse') aimFromPointer(e); });
canvas.addEventListener('pointerup', () => { if (input.mode === 'practice') input.aim = 0; });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && screen.name === 'climb') quitClimb(); });

// keep the signal chip honest on the home screen
setInterval(() => { if (screen.name === 'home' && input.mode === 'scale' && !screen.entering) render(); }, 1500);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (screen.name === 'climb' || screen.name === 'maxtest')) keepAwake(true); });

if (input.mode === 'none' && support.ok) source.resume().then((ok) => { if (ok) { input.mode = 'scale'; render(); } });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('../sw.js').catch(() => {});
render();
requestAnimationFrame(frame);
// a deep-linked climb waits for the island, so a Portland route is played on its real cliff
if (params.get('route') && input.mode === 'demo') Promise.resolve(portland?.loading).then(() => startClimb(params.get('route')));
window.game = { input, save, source, duration };
