import { createPullDetector, asymmetry } from '../core.js';
import { source } from '../source.js';
import { settings, db, newId, recentNames } from '../store.js';
import { h, Gauge, niceMax, force, unit, segmented, toast, sparkline } from '../ui.js';
import { connectScale } from '../app.js';

// One pull session per visit (survives tab switches, not reloads).
const session = { id: null, createdAt: null, pulls: [], hand: 'L', name: '', peak: null };
let context = null; // { hand, name, back, label } when another screen sent the user here to measure

/** Open Pull set up for one hand, with a banner linking back (used by Rehab "Measure now"). */
export function pullFor({ hand, name = '', back, label }) {
  session.hand = hand;
  if (name) session.name = name;
  context = { hand, back, label };
  location.hash = '#pull';
}

export function mountPull(view) {
  const num = h('div', { class: 'big-num' }, '—');
  const unitEl = h('div', { class: 'big-unit' }, unit());
  const gauge = new Gauge({ size: 340, stroke: 22, center: h('div', { class: 'gauge-center' }, num, unitEl) });
  const peakNum = h('span', { class: 'peak-num' }, '—');
  const peakBox = h('div', { class: 'peak-box' }, h('span', { class: 'peak-label' }, 'Peak'), peakNum, h('span', { class: 'peak-unit' }, unit()));

  const hand = segmented([{ label: 'Left', value: 'L' }, { label: 'Both', value: 'B' }, { label: 'Right', value: 'R' }], session.hand, (v) => (session.hand = v), 'hand-toggle');
  const listId = 'names-' + Math.random().toString(36).slice(2);
  const datalist = h('datalist', { id: listId });
  const nameInput = h('input', { class: 'field', type: 'text', placeholder: "Who's pulling? (optional)", value: session.name, list: listId, autocomplete: 'off', enterkeyhint: 'done', 'aria-label': 'Name' });
  nameInput.addEventListener('input', () => (session.name = nameInput.value.trim()));
  db.all().then((recs) => datalist.replaceChildren(...recentNames(recs).map((n) => h('option', { value: n }))));

  const connectCta = h('button', { class: 'btn primary wide', onclick: () => connectScale() }, 'Connect scale');
  const resetBtn = h('button', { class: 'btn primary wide reset', onclick: reset }, 'Reset');
  const hint = h('p', { class: 'hint' });
  const summary = h('div', { class: 'pull-summary' });
  const list = h('ol', { class: 'pull-list' });
  const newSessionBtn = h('button', { class: 'link-btn', onclick: newSession }, 'Start a new session');

  const banner = context
    ? h('div', { class: 'context-banner' },
      h('p', {}, context.label),
      h('a', { class: 'btn small', href: context.back, onclick: () => (context = null) }, '‹ Back'))
    : null;
  view.append(
    ...(banner ? [banner] : []),
    h('div', { class: 'pull-stage' }, gauge.el, peakBox),
    h('div', { class: 'pull-controls' }, hand, nameInput, datalist, connectCta, resetBtn, hint),
    h('div', { class: 'pull-session' }, h('div', { class: 'section-head' }, h('h2', {}, 'This session'), newSessionBtn), summary, list),
  );

  const detector = createPullDetector({ threshold: settings.get('pullThreshold') });
  let buf = []; // recent [t, f] for storing pull traces

  function reset() {
    source.zero();
    session.peak = null;
    detector.reset();
    gauge.set(0, { peak: null });
    peakNum.textContent = '—';
    resetBtn.classList.remove('flash');
    void resetBtn.offsetWidth;
    resetBtn.classList.add('flash');
  }

  function newSession() {
    session.id = null;
    session.pulls = [];
    session.peak = null;
    renderList();
    toast('New session started');
  }

  async function logPull(p) {
    if (!session.id) {
      session.id = newId('pulls');
      session.createdAt = Date.now();
      session.t0 = p.start;
    }
    const samples = buf.filter(([t]) => t >= p.start - 1 && t <= p.end + 0.5).map(([t, f]) => [+(t - p.start).toFixed(3), +f.toFixed(2)]);
    const pull = { hand: session.hand, name: session.name, peak: +p.peak.toFixed(2), start: +(p.start - session.t0).toFixed(3), duration: +(p.end - p.start).toFixed(2), at: Date.now(), samples };
    session.pulls.push(pull);
    renderList(true);
    try {
      await db.put({ id: session.id, type: 'pulls', createdAt: session.createdAt, pulls: session.pulls, source: source.mode, settings: settings.all() });
    } catch (err) {
      toast('Could not save to history: ' + err.message);
    }
  }

  function renderList(flash = false) {
    const pulls = session.pulls;
    list.replaceChildren(
      ...pulls
        .map((p, i) =>
          h('li', { class: `pull-row${flash && i === pulls.length - 1 ? ' new' : ''}` },
            h('span', { class: `hand-tag h-${p.hand}` }, p.hand === 'B' ? 'Both' : p.hand),
            h('span', { class: 'pull-name' }, p.name || 'Unnamed'),
            sparkline(p.samples, { w: 64, h: 22 }),
            h('span', { class: 'pull-peak' }, force(p.peak), h('small', {}, ` ${unit()}`)),
          ))
        .reverse(),
    );
    // Best L/R per person and asymmetry
    const byName = new Map();
    for (const p of pulls) {
      const k = p.name || 'Unnamed';
      const e = byName.get(k) || { L: 0, R: 0, B: 0 };
      e[p.hand] = Math.max(e[p.hand], p.peak);
      byName.set(k, e);
    }
    summary.replaceChildren(
      ...[...byName].map(([name, e]) => {
        const a = asymmetry(e.L, e.R);
        const parts = [];
        if (e.L) parts.push(h('span', {}, h('b', {}, 'L '), `${force(e.L)} ${unit()}`));
        if (e.R) parts.push(h('span', {}, h('b', {}, 'R '), `${force(e.R)} ${unit()}`));
        if (e.B) parts.push(h('span', {}, h('b', {}, 'Both '), `${force(e.B)} ${unit()}`));
        return h('div', { class: 'person' },
          h('div', { class: 'person-name' }, name),
          h('div', { class: 'person-best' }, parts),
          a ? h('div', { class: `asym${a.pct >= 10 ? ' warn' : ''}` }, a.weaker ? `${a.pct.toFixed(0)} % asymmetry, ${a.weaker === 'L' ? 'left' : 'right'} weaker` : 'Even left and right') : null);
      }),
    );
    if (!pulls.length) summary.append(h('p', { class: 'empty' }, 'Pulls appear here when force rises past the threshold and returns to zero. Tap Reset between people or hands.'));
  }
  renderList();

  const onSample = (e) => {
    const { t, f } = e.detail;
    buf.push([t, f]);
    if (buf.length > 3000) buf = buf.slice(-2000);
    if (f > (session.peak ?? -Infinity) && f > 0.5) session.peak = f;
    const done = detector.push(t, f);
    if (done) logPull(done);
  };
  source.addEventListener('sample', onSample);

  let raf;
  const frame = () => {
    const v = source.value;
    const sig = source.signal();
    num.textContent = v == null ? '—' : force(Math.abs(v) < 0.05 ? 0 : v);
    num.classList.toggle('dim', sig.state !== 'live');
    unitEl.textContent = unit();
    const pk = session.peak;
    peakNum.textContent = pk != null ? force(pk) : '—';
    gauge.setMax(niceMax(Math.max(pk ?? 0, v ?? 0), 40));
    gauge.set(Math.max(0, v ?? 0), { peak: pk });
    const connected = source.mode !== 'none';
    connectCta.hidden = connected;
    resetBtn.hidden = !connected;
    hint.textContent = !connected
      ? 'Hang the scale from a bar or eyelet, press its button to wake it, then connect.'
      : sig.state === 'waiting'
        ? 'Waiting for the first reading. Press the button on the scale to wake it.'
        : sig.state === 'lost'
          ? 'No readings for a few seconds. The scale may have gone to sleep: press its button.'
          : `Pulls over ${force(settings.get('pullThreshold'))} ${unit()} are logged automatically.`;
    raf = requestAnimationFrame(frame);
  };
  frame();

  return () => {
    cancelAnimationFrame(raf);
    gauge.destroy();
    source.removeEventListener('sample', onSample);
  };
}
