// The detailed analysis of an ARC session, from every reading the scale sent (analyzeArcRecording in core.js).
// The chart is the main tool: whatever stretch it shows is added up underneath, and tapping a pull reads that pull out.
import { ARC_ANALYSIS, KG_TO_N, analyzeArcRecording, forceBetween } from '../core.js';
import { h, force, forceU, unit, segmented, infoButton, drawArcTrace, drawArcStrip } from '../ui.js';

const HAND = { L: 'left', R: 'right', B: 'both hands' };
const ZOOMS = [{ value: 0, label: 'All' }, { value: 300, label: '5 min' }, { value: 60, label: '1 min' }, { value: 15, label: '15 s' }];
const MIN_SPAN = 4; // s: closer than this there are only a few dozen readings to see

const conv = (x) => (unit() === 'N' ? x * KG_TO_N : x);
const loadU = (x) => `${Math.round(conv(x)).toLocaleString()} ${unit()}·s`;
/** 3:07, or 3:07.4 when tenths matter. Time before the first pull is negative. */
export const at = (t, tenths = false) => {
  const v = tenths ? Math.round(Math.abs(t) * 10) / 10 : Math.round(Math.abs(t));
  const s = v % 60;
  return `${t < 0 && v ? '−' : ''}${Math.floor(v / 60)}:${tenths ? s.toFixed(1).padStart(4, '0') : String(s).padStart(2, '0')}`;
};
const secs = (s) => (s >= 60 ? `${at(s)} min` : `${s.toFixed(1)} s`);
const count = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const stat = (label, value, sub, extra) => h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label, extra || null), h('div', { class: 'stat-value' }, value), sub ? h('div', { class: 'stat-sub' }, sub) : null);
const table = (heads, rows) => h('div', { class: 'arc-scroll' }, h('table', { class: 'rep-table' },
  h('thead', {}, h('tr', {}, heads.map((x) => h('th', {}, x)))), h('tbody', {}, rows)));
const cells = (list, attrs = {}) => h('tr', attrs, list.map((x) => h('td', {}, x)));

const LOAD_INFO = () => h('div', {},
  h('p', {}, 'Load is force multiplied by time, added up over every reading. Holding 5 kg for 10 seconds is 50 kg·s, and so is 10 kg for 5 seconds.'),
  h('p', {}, 'It counts what you really pulled, whenever you pulled it, not only inside the planned pull times.'),
  h('p', { class: 'muted' }, `Where the scale sent nothing for more than ${ARC_ANALYSIS.gap} second, nothing is guessed: that time adds no load.`));

export function arcAnalysis(rec) {
  const s = analyzeArcRecording(rec);
  if (!s.readings.length) return { s, top: null, explorer: null, rest: null, draw() {} };
  const top = h('div', { class: 'stats' },
    stat('Total load', loadU(s.total.load), 'force × time', infoButton('Total load', LOAD_INFO())),
    stat('Time pulling', at(s.total.time), `above ${forceU(s.on)}, in ${at(s.end)}`),
    stat('Average while pulling', forceU(s.total.mean), `target ${forceU(s.target)}`),
    stat('Peak', forceU(s.total.peak), `at ${at(s.total.peakAt)}${s.pauses.some((p) => s.total.peakAt >= p.start && s.total.peakAt <= p.end) ? ', while paused' : ''}`));
  const x = explorer(s);
  return { s, top, explorer: x.el, rest: breakdown(s, x.showPull), draw: x.draw };
}

// ---- the chart ---------------------------------------------------------------------------------
function explorer(s) {
  const whole = s.end - s.start;
  const view = { from: s.start, to: s.end };
  let pick = null; // { pull, t, kg }
  const chart = h('canvas', { class: 'chart arc-trace', role: 'img', 'aria-label': 'Every force reading over the session. The totals for the stretch shown are listed below.' });
  const strip = h('canvas', { class: 'chart arc-strip', role: 'img', 'aria-label': 'The whole session, with the stretch shown above marked' });
  const range = h('b');
  const sums = h('div', { class: 'arc-sums' });
  const picked = h('p', { class: 'arc-picked', 'aria-live': 'polite' });
  const zoom = segmented(ZOOMS.filter((z) => !z.value || z.value < whole), 0, (v) => setSpan(v || whole));
  const step = (d) => {
    if (!s.pulls.length) return;
    const mid = pick?.pull ? pick.pull.index + d : s.pulls.findIndex((p) => p.end > view.from);
    showPull(s.pulls[Math.max(0, Math.min(s.pulls.length - 1, mid))]);
  };
  const nav = h('div', { class: 'arc-step' },
    h('button', { type: 'button', class: 'btn ghost', 'aria-label': 'Previous pull', onclick: () => step(-1) }, '‹'),
    picked,
    h('button', { type: 'button', class: 'btn ghost', 'aria-label': 'Next pull', onclick: () => step(1) }, '›'));

  let raf = 0;
  const draw = () => {
    raf = 0;
    if (!chart.isConnected) return;
    drawArcTrace(chart, s, view, pick);
    drawArcStrip(strip, s, view);
    const span = view.to - view.from;
    const f = forceBetween(s.readings, view.from, view.to, { on: s.on });
    const pulls = s.pulls.filter((p) => p.end > view.from && p.start < view.to).length;
    range.textContent = `${at(view.from, span < 120)} to ${at(view.to, span < 120)}`;
    sums.replaceChildren(...[
      ['Load', loadU(f.load)], ['Average while pulling', forceU(f.mean)], ['Peak', forceU(f.peak)],
      ['Pulling', secs(f.time)], ['Pulls', pulls], [f.lost ? 'Readings (signal lost)' : 'Readings', f.lost ? `${f.readings.toLocaleString()} (${f.lost.toFixed(1)} s)` : f.readings.toLocaleString()],
    ].map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, v))));
    const p = pick?.pull;
    picked.replaceChildren(...(p ? [
      h('b', {}, `Pull ${p.index + 1} of ${s.pulls.length}${p.paused ? ', while paused' : p.hand && p.hand !== 'B' ? `, ${HAND[p.hand]}` : ''}`),
      h('span', {}, `${p.seconds.toFixed(1)} s at ${forceU(p.mean)}, peak ${forceU(p.peak)}, ${loadU(p.load)}`),
      h('span', {}, pick.t != null ? `At ${at(pick.t, true)}: ${force(pick.kg, { digits: 2 })} ${unit()}` : p.lost ? `Signal lost for ${p.lost.toFixed(1)} s of it` : p.cut ? 'Cut short by lost signal' : `Started at ${at(p.start, true)}`),
    ] : pick ? [h('b', {}, `At ${at(pick.t, true)}`), h('span', {}, `${force(pick.kg, { digits: 2 })} ${unit()}, between pulls`), h('span')]
      : [h('b', {}, 'Tap a pull to read it'), h('span', {}, 'Drag to move, pinch to zoom, or step with the arrows'), h('span')]));
  };
  const redraw = () => { raf ||= requestAnimationFrame(draw); };
  const setView = (from, span) => {
    span = Math.min(whole, Math.max(MIN_SPAN, span));
    from = Math.min(s.end - span, Math.max(s.start, from));
    view.from = from;
    view.to = from + span;
    redraw();
  };
  const setSpan = (span) => {
    const c = pick?.pull && span < whole ? (pick.pull.start + pick.pull.end) / 2 : view.to - view.from >= whole - 1 ? s.start + span / 2 : (view.from + view.to) / 2;
    setView(c - span / 2, span);
  };
  function showPull(p, scroll = false) {
    pick = { pull: p, t: null };
    const span = Math.min(view.to - view.from, 60);
    if (span < view.to - view.from) zoom.setValue(ZOOMS.some((z) => z.value === 60) && whole > 60 ? 60 : 0);
    if (p.start < view.from || p.end > view.to || span < view.to - view.from) setView((p.start + p.end) / 2 - span / 2, span);
    else redraw();
    if (scroll) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Touch: one finger pans (up and down still scrolls the page), two pinch, a tap picks the nearest reading.
  const timeAt = (canvas, clientX) => {
    const r = canvas.getBoundingClientRect();
    const [a, b] = canvas === chart ? [view.from, view.to] : [s.start, s.end];
    return a + ((clientX - r.left - drawArcTrace.left) / (r.width - drawArcTrace.left)) * (b - a);
  };
  const fingers = new Map();
  let grab = null;
  const hold = () => {
    const xs = [...fingers.values()];
    grab = { moved: grab?.moved || xs.length > 1, x: xs[0], from: view.from, span: view.to - view.from, wide: xs.length > 1 ? Math.max(20, Math.abs(xs[0] - xs[1])) : 0, mid: xs.length > 1 ? timeAt(chart, (xs[0] + xs[1]) / 2) : 0 };
  };
  chart.addEventListener('pointerdown', (e) => { chart.setPointerCapture(e.pointerId); if (!fingers.size) grab = null; fingers.set(e.pointerId, e.clientX); hold(); });
  chart.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, e.clientX);
    const w = chart.clientWidth - drawArcTrace.left;
    const xs = [...fingers.values()];
    if (xs.length > 1) {
      const span = Math.min(whole, Math.max(MIN_SPAN, (grab.span * grab.wide) / Math.max(20, Math.abs(xs[0] - xs[1]))));
      const share = ((xs[0] + xs[1]) / 2 - chart.getBoundingClientRect().left - drawArcTrace.left) / w;
      setView(grab.mid - share * span, span);
      zoom.setValue(null);
    } else if (grab.moved || Math.abs(e.clientX - grab.x) > 6) {
      grab.moved = true;
      setView(grab.from - ((e.clientX - grab.x) / w) * grab.span, grab.span);
    }
  });
  const lift = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    if (fingers.size) return hold();
    if (e.type !== 'pointerup' || grab.moved) return;
    const t = timeAt(chart, e.clientX);
    const near = s.readings.reduce((best, r) => (Math.abs(r[0] - t) < Math.abs(best[0] - t) ? r : best));
    pick = { t: near[0], kg: near[1], pull: s.pulls.find((p) => near[0] >= p.start && near[0] <= p.end) ?? null };
    redraw();
  };
  chart.addEventListener('pointerup', lift);
  chart.addEventListener('pointercancel', lift);
  const jump = (e) => { if (e.buttons || e.type === 'pointerdown') setView(timeAt(strip, e.clientX) - (view.to - view.from) / 2, view.to - view.from); };
  strip.addEventListener('pointerdown', (e) => { strip.setPointerCapture(e.pointerId); jump(e); });
  strip.addEventListener('pointermove', jump);

  const two = s.pulls.some((p) => p.hand === 'R');
  const el = h('section', { class: 'arc-explorer' },
    h('h2', { class: 'chart-title' }, 'Every reading'),
    h('p', { class: 'chart-legend' }, h('i', { class: 'lg amber' }), two ? 'left' : 'pulls', two ? [h('i', { class: 'lg glacier' }), 'right'] : null, h('i', { class: 'lg bad' }), 'signal lost', s.pauses.length ? [h('i', { class: 'lg pause' }), 'paused'] : null),
    zoom, chart, strip, nav,
    h('div', { class: 'arc-range' }, h('span', {}, 'What you pulled from '), range),
    sums);
  return { el, draw: redraw, showPull };
}

// ---- the breakdown -----------------------------------------------------------------------------
const MOMENT = {
  user: 'Paused', away: 'Paused: you left the app', signal: 'Paused: no signal', missed: 'Paused: missed pulls', lost: 'Signal lost', tare: 'Tared', skip: 'Skipped the rest',
};
function breakdown(s, showPull) {
  const { signal } = s;
  const totalZones = Math.max(1e-6, s.zones.reduce((t, z) => t + z.seconds, 0));
  const change = (x) => (x.first && x.last ? ((x.last - x.first) / x.first) * 100 : null);
  // Long tables are only built when opened: an hour is 360 pulls.
  const lazy = (title, build) => {
    const d = h('details', { class: 'rep-table-wrap' }, h('summary', {}, title));
    d.addEventListener('toggle', () => { if (d.open && d.children.length === 1) d.append(build()); });
    return d;
  };
  const moments = () => h('ul', { class: 'arc-moments' }, s.moments.map((m) => h('li', {},
    h('b', {}, at(m.start)), h('span', {}, MOMENT[m.kind === 'pause' ? m.why : m.kind], m.kind === 'pause' && m.why !== 'user' && m.lost ? h('small', {}, `no readings for ${secs(m.lost)}`) : null),
    h('b', {}, m.seconds ? secs(m.seconds) : ''))));
  const zoneName = (z, i) => ['Very light', 'Light', 'On target', 'Heavy', 'Too heavy'][i] + `, ${z.to == null ? `over ${forceU(z.from)}` : `${force(z.from)} to ${forceU(z.to)}`}`;
  const pullRow = (p) => h('tr', { class: p.lost || p.cut ? 'patchy' : '' },
    h('td', {}, h('button', { type: 'button', class: 'link-btn', 'aria-label': `Show pull ${p.index + 1} on the chart`, onclick: () => showPull(p, true) }, p.index + 1)),
    [at(p.start), p.paused ? '·' : p.hand ?? '·', p.seconds.toFixed(1), force(p.mean), force(p.peak), Math.round(conv(p.load)), p.wobble == null ? '·' : p.wobble.toFixed(0), p.restBefore == null ? '·' : p.restBefore >= 100 ? at(p.restBefore) : p.restBefore.toFixed(1)].map((x) => h('td', {}, x)));

  return h('div', {},
    h('h2', { class: 'chart-title' }, 'How hard, for how long'),
    h('div', { class: 'arc-zones' }, s.zones.map((z, i) => h('div', { class: 'arc-zone' },
      h('span', {}, zoneName(z, i)), h('b', {}, `${at(z.seconds)} (${Math.round((z.seconds / totalZones) * 100)} %)`),
      h('div', { class: 'arc-zone-bar' }, h('i', { style: { width: `${(z.seconds / totalZones) * 100}%` } }))))),

    s.hands.length ? [
      h('h2', { class: 'chart-title' }, s.hands.length > 1 ? 'Left and right' : 'Your pulls'),
      table(['', ...s.hands.map((x) => (x.hand === 'B' ? 'Both' : HAND[x.hand][0].toUpperCase() + HAND[x.hand].slice(1)))], [
        ['Pulls', (x) => x.pulls], ['Time pulling', (x) => at(x.time)], ['Load', (x) => loadU(x.load)], ['Average', (x) => forceU(x.mean)], ['Peak', (x) => forceU(x.peak)],
        ['Typical pull length', (x) => `${x.length.toFixed(1)} s`], ['Typical wobble', (x) => (x.wobble == null ? '—' : `±${x.wobble.toFixed(1)} %`)],
        ['First third, average', (x) => forceU(x.first)], ['Last third, average', (x) => forceU(x.last)],
        ['Change', (x) => { const c = change(x); return c == null ? '—' : `${c < 0 ? '−' : '+'}${Math.abs(c).toFixed(1)} %`; }],
      ].map(([label, get]) => cells([label, ...s.hands.map(get)]))),
    ] : null,

    h('h2', { class: 'chart-title' }, 'Pauses and signal'),
    h('p', { class: 'muted small' }, `${count(signal.readings, 'reading')}, ${signal.rate ? `${signal.rate.toFixed(1)} a second` : ''}. `,
      signal.gaps ? `The signal dropped out ${signal.gaps === 1 ? 'once' : `${signal.gaps} times`}, for ${secs(signal.lost)} in all (longest ${secs(signal.longest)}).` : 'The signal never dropped out.',
      s.full ? null : ' This session is from before the app recorded pauses, so its pauses are cut out and only readings taken while it ran are here.'),
    s.moments.length > 6 ? lazy('Every pause and dropout', moments) : s.moments.length ? moments() : null,

    lazy('Every pull', () => h('div', {},
      h('p', { class: 'muted small' }, 'Pulls as you really did them: from the force rising to it letting go. Tap a number to see it on the chart. Wobble is how much the force varied while you held it. Red rows lost some signal. A dot for the hand means the session was paused.'),
      table(['Pull', 'At', 'Hand', 'Secs', 'Avg', 'Peak', `${unit()}·s`, '±%', 'Rest'], s.pulls.map(pullRow)))),
    lazy('Minute by minute', () => table(['Minute', 'Pulls', 'Pulling', 'Avg', 'Peak', `${unit()}·s`, 'Lost'], s.minutes.map((m) => cells([at(m.start), m.pulls, `${m.time.toFixed(0)} s`, force(m.mean), force(m.peak), Math.round(conv(m.load)), m.lost ? `${m.lost.toFixed(1)} s` : '·'])))));
}
