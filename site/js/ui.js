// DOM helpers, formatting, gauge, charts, dialogs.
import { ARC_ANALYSIS, KG_TO_N, repWindow } from './core.js';
import { settings } from './store.js';

export function h(tag, attrs = {}, ...children) {
  const el = document.createElementNS(tag.startsWith('svg:') ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xhtml', tag.replace('svg:', ''));
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

// ---- formatting --------------------------------------------------------------------------------
export const unit = () => (settings.get('units') === 'N' ? 'N' : 'kg');
export function force(kg, { digits } = {}) {
  if (kg == null || !Number.isFinite(kg)) return '—';
  if (unit() === 'N') return Math.round(kg * KG_TO_N).toString();
  return kg.toFixed(digits ?? 1);
}
export const forceU = (kg) => (kg == null ? '—' : `${force(kg)} ${unit()}`);
export const pct = (x, d = 0) => (x == null || !Number.isFinite(x) ? '—' : `${x.toFixed(d)} %`);
export function dateTime(ms) {
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
export function clock(s) {
  s = Math.max(0, Math.ceil(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---- icons -------------------------------------------------------------------------------------
const ICONS = {
  pull: 'M12 3v10m0 0-4-4m4 4 4-4M5 20h14',
  cf: 'M3 17l4-6 4 3 4-8 6 11M3 21h18',
  arc: 'M2 15c3 0 3-7 6.5-7S12 15 15 15s3.5-7 7-7M2 20h20',
  history: 'M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 2.5-6M3 3v4h4',
  settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M14 4v6M8 14v6',
  info: 'M12 16v-5m0-3h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  share: 'M12 15V3m0 0-4 4m4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6',
  trash: 'M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3',
  back: 'M15 5l-7 7 7 7',
  chevron: 'M9 5l7 7-7 7',
  bt: 'M7 7l10 10-5 4V3l5 4L7 17',
  rehab: 'M5.2 14.3l9.1-9.1a3.5 3.5 0 0 1 5 5l-9.1 9.1a3.5 3.5 0 0 1-5-5zM9.75 9.75l4.5 4.5M10.5 13.5h.01M13.5 10.5h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  strength: 'M3 10v4M6 7v10M18 7v10M21 10v4M6 12h12',
  train: 'M4 5h6v6H4zM14 5h6v6h-6zM4 15h6v4H4zM14 15h6v4h-6z',
  warmup: 'M12 3c.6 3.2 5 5.4 5 10a5 5 0 0 1-10 0c0-2.6 1.3-4.3 2.6-5.4.2 1.8 1 3 2.4 3.4C11.4 8.6 11 6 12 3z',
};
export function icon(name, size = 22) {
  return h('svg:svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, h('svg:path', { d: ICONS[name] }));
}

// ---- navigation --------------------------------------------------------------------------------
// In-app moves replace the current history entry, so the stack stays [base, screen] and the Android back
// button can mean "up a level" (app.js). A screen with inner steps sets backHook.fn: return true if it handled back.
export const backHook = { fn: null };
export function nav(hash) {
  if (location.hash === hash) return;
  // Sitting on the base entry (back was pressed on Pull): push, so the base stays underneath.
  if (history.state?.base) history.pushState({ top: 1 }, '', hash);
  else history.replaceState({ top: 1 }, '', hash);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

// ---- toast & dialogs ---------------------------------------------------------------------------
export function toast(text, ms = 2200) {
  const el = h('div', { class: 'toast', role: 'status' }, text);
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, ms);
}

/** Bottom sheet. buttons: [{label, value, kind}] → resolves to the chosen value (or null on dismiss). */
export function sheet({ title, body, buttons = [{ label: 'OK', value: true, kind: 'primary' }] }) {
  return new Promise((resolve) => {
    const close = (v) => {
      wrap.classList.remove('show');
      setTimeout(() => wrap.remove(), 250);
      resolve(v);
    };
    const wrap = h('div', { class: 'sheet-wrap', onclick: (e) => e.target === wrap && close(null) },
      h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h2', {}, title),
        typeof body === 'string' ? h('p', {}, body) : body,
        h('div', { class: 'sheet-actions' }, buttons.map((b) => h('button', { class: `btn ${b.kind || 'ghost'}`, onclick: () => close(b.value) }, b.label))),
      ));
    document.body.append(wrap);
    requestAnimationFrame(() => wrap.classList.add('show'));
  });
}
export const confirmSheet = (title, body, ok = 'Delete') =>
  sheet({ title, body, buttons: [{ label: 'Cancel', value: false }, { label: ok, value: true, kind: 'danger' }] });
export const info = (title, body) => sheet({ title, body, buttons: [{ label: 'Got it', value: true, kind: 'primary' }] });
export const infoButton = (title, body) => h('button', { class: 'info-btn', 'aria-label': `About ${title}`, onclick: () => info(title, body) }, icon('info', 18));

/** Button that must be held for `ms` to fire. */
export function holdButton(label, ms, onDone, cls = '') {
  let timer = null;
  let start = 0;
  let raf = 0;
  const btn = h('button', { class: `hold-btn ${cls}`, type: 'button' }, h('span', { class: 'hold-fill' }), h('span', { class: 'hold-label' }, label));
  const stop = () => {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    btn.style.setProperty('--p', 0);
    btn.classList.remove('holding');
  };
  const tick = () => {
    btn.style.setProperty('--p', Math.min(1, (performance.now() - start) / ms));
    raf = requestAnimationFrame(tick);
  };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    start = performance.now();
    btn.classList.add('holding');
    tick();
    timer = setTimeout(() => { stop(); onDone(); }, ms);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, stop));
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  return btn;
}

export function segmented(options, value, onChange, cls = '') {
  const el = h('div', { class: `segmented ${cls}`, role: 'radiogroup' });
  const render = (v) => {
    el.replaceChildren(...options.map((o) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(o.value === v), class: o.value === v ? 'on' : '', onclick: () => { render(o.value); onChange(o.value); } }, o.label)));
  };
  render(value);
  el.setValue = render;
  return el;
}

export function stepper(value, { min, max, step = 1, format = (v) => v }, onChange) {
  let v = value;
  const out = h('output', {}, format(v));
  const set = (nv) => {
    v = Math.min(max, Math.max(min, Math.round(nv / step) * step));
    out.textContent = format(v);
    onChange(v);
  };
  return h('div', { class: 'stepper' },
    h('button', { type: 'button', 'aria-label': 'Decrease', onclick: () => set(v - step) }, '−'),
    out,
    h('button', { type: 'button', 'aria-label': 'Increase', onclick: () => set(v + step) }, '+'));
}

export function toggle(checked, onChange, label) {
  const input = h('input', { type: 'checkbox', role: 'switch', 'aria-label': label });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'switch' }, input, h('span', { class: 'track' }, h('span', { class: 'thumb' })));
}

// ---- gauge -------------------------------------------------------------------------------------
const A0 = 135;
const SWEEP = 270;
const rad = (d) => (d * Math.PI) / 180;
const pt = (cx, cy, r, deg) => [cx + r * Math.cos(rad(deg)), cy + r * Math.sin(rad(deg))];
function arcD(cx, cy, r, a0, a1) {
  const [x0, y0] = pt(cx, cy, r, a0);
  const [x1, y1] = pt(cx, cy, r, a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
export function niceMax(x, floor = 40) {
  const v = Math.max(floor, x * 1.2);
  const step = v > 150 ? 50 : v > 60 ? 20 : 10;
  return Math.ceil(v / step) * step;
}

/** Arc gauge. Displayed value eases toward the latest reading every frame (60 fps). */
export class Gauge {
  constructor({ size = 320, stroke = 20, center } = {}) {
    this.size = size;
    const c = size / 2;
    this.c = c;
    this.r = c - stroke / 2 - 14;
    this.max = 40;
    this.value = 0;
    this.shown = 0;
    this.peak = null;
    this.target = null;
    this.band = null;
    this._bandKey = '';
    const svg = h('svg:svg', { viewBox: `0 0 ${size} ${size}`, class: 'gauge-svg', 'aria-hidden': 'true' });
    this.ticks = h('svg:g', { class: 'gauge-ticks' });
    const d = arcD(c, c, this.r, A0, A0 + SWEEP);
    this.track = h('svg:path', { d, class: 'gauge-track', 'stroke-width': stroke, pathLength: 1 });
    this.arc = h('svg:path', { d, class: 'gauge-arc', 'stroke-width': stroke, pathLength: 1, 'stroke-dasharray': '1 2', 'stroke-dashoffset': 1 });
    this.peakEl = h('svg:line', { class: 'gauge-peak', 'stroke-width': 4, 'stroke-linecap': 'round', opacity: 0 });
    this.targetEl = h('svg:path', { class: 'gauge-target', opacity: 0 });
    this.stroke = stroke;
    this.bandEl = h('svg:path', { class: 'gauge-band', 'stroke-width': 7, opacity: 0 });
    svg.append(this.ticks, this.track, this.bandEl, this.arc, this.targetEl, this.peakEl);
    this.el = h('div', { class: 'gauge' }, svg, center || null);
    this._renderTicks();
    this._loop = this._loop.bind(this);
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._loop);
  }
  _angle(v) {
    return A0 + SWEEP * Math.max(0, Math.min(1, v / this.max));
  }
  _renderTicks() {
    const { c, r } = this;
    const step = this.max > 150 ? 50 : this.max > 60 ? 20 : 10;
    const nodes = [];
    for (let v = 0; v <= this.max + 1e-6; v += step / 2) {
      const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      const a = this._angle(v);
      const [x0, y0] = pt(c, c, r - 18, a);
      const [x1, y1] = pt(c, c, r - (major ? 28 : 23), a);
      nodes.push(h('svg:line', { x1: x0, y1: y0, x2: x1, y2: y1, class: major ? 'tick major' : 'tick' }));
      if (major) {
        const [tx, ty] = pt(c, c, r - 42, a);
        const label = settings.get('units') === 'N' ? Math.round(v * 9.80665) : v;
        nodes.push(h('svg:text', { x: tx, y: ty, class: 'tick-label', 'text-anchor': 'middle', 'dominant-baseline': 'central' }, String(label)));
      }
    }
    this.ticks.replaceChildren(...nodes);
  }
  setMax(m) {
    if (m !== this.max) {
      this.max = m;
      this._renderTicks();
    }
  }
  /** band: [lo, hi] drawn as an outer arc (rehab target band). */
  set(value, { peak = this.peak, target = this.target, band = this.band } = {}) {
    this.value = value ?? 0;
    this.peak = peak;
    this.target = target;
    this.band = band;
  }
  _loop(ts) {
    const dt = Math.min(0.1, (ts - this._last) / 1000);
    this._last = ts;
    this.shown += (this.value - this.shown) * (1 - Math.exp(-dt / 0.05));
    const frac = Math.max(0, Math.min(1, this.shown / this.max));
    this.arc.setAttribute('stroke-dashoffset', String(1 - frac));
    this.arc.setAttribute('opacity', frac > 0.002 ? 1 : 0);
    const { c, r } = this;
    if (this.peak != null && this.peak > 0.5) {
      const a = this._angle(this.peak);
      const [x0, y0] = pt(c, c, r - 15, a);
      const [x1, y1] = pt(c, c, r + 15, a);
      Object.entries({ x1: x0, y1: y0, x2: x1, y2: y1, opacity: 1 }).forEach(([k, v]) => this.peakEl.setAttribute(k, v));
    } else this.peakEl.setAttribute('opacity', 0);
    if (this.target != null && this.target > 0) {
      const a = this._angle(this.target);
      const [tx, ty] = pt(c, c, r + 16, a);
      const [lx, ly] = pt(c, c, r + 30, a - 4);
      const [rx, ry] = pt(c, c, r + 30, a + 4);
      this.targetEl.setAttribute('d', `M${tx} ${ty}L${lx} ${ly}L${rx} ${ry}Z`);
      this.targetEl.setAttribute('opacity', 1);
    } else this.targetEl.setAttribute('opacity', 0);
    const key = this.band ? `${this.band[0]},${this.band[1]},${this.max}` : '';
    if (key !== this._bandKey) {
      this._bandKey = key;
      if (this.band) {
        const a0 = this._angle(this.band[0]);
        const a1 = Math.max(a0 + 0.5, this._angle(this.band[1]));
        this.bandEl.setAttribute('d', arcD(c, c, r + this.stroke / 2 + 6, a0, a1));
        this.bandEl.setAttribute('opacity', 1);
      } else this.bandEl.setAttribute('opacity', 0);
    }
    this._raf = requestAnimationFrame(this._loop);
  }
  destroy() {
    cancelAnimationFrame(this._raf);
  }
}

// ---- charts ------------------------------------------------------------------------------------
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function setupCanvas(canvas, height) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || canvas.parentElement.clientWidth || 320;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.height = `${height}px`;
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.font = `500 11px ${css('--font-body')}`;
  return { g, w, hgt: height };
}
const conv = (kg) => (settings.get('units') === 'N' ? kg * KG_TO_N : kg);

function yAxis(g, w, top, bottom, maxV, left) {
  const step = maxV > 300 ? 100 : maxV > 120 ? 50 : maxV > 60 ? 20 : maxV > 25 ? 10 : maxV > 12 ? 5 : 2;
  g.strokeStyle = css('--line');
  g.fillStyle = css('--muted');
  g.lineWidth = 1;
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  for (let v = 0; v <= maxV; v += step) {
    const y = bottom - ((bottom - top) * v) / maxV;
    g.beginPath();
    g.moveTo(left, Math.round(y) + 0.5);
    g.lineTo(w, Math.round(y) + 0.5);
    g.stroke();
    g.fillText(String(v), left - 6, y);
  }
}

/** Per-rep bars: filled = mean force, cap line = peak; CF line across. */
export function drawRepChart(canvas, a) {
  const { g, w, hgt } = setupCanvas(canvas, 220);
  const left = 34;
  const top = 12;
  const bottom = hgt - 22;
  const n = a.protocol.reps;
  const maxV = niceMax(conv(a.peakForce || 10), 10) / 1.2 * 1.08;
  const y = (kg) => bottom - ((bottom - top) * conv(kg)) / maxV;
  yAxis(g, w, top, bottom, maxV, left);
  const slot = (w - left - 4) / n;
  const bw = Math.max(3, slot * 0.62);
  // end-rep zone
  const zx = left + (n - a.endReps) * slot;
  g.fillStyle = 'rgba(255,255,255,0.035)';
  g.fillRect(zx, top, w - zx, bottom - top);
  for (const r of a.reps) {
    const x = left + r.index * slot + (slot - bw) / 2;
    const inCF = a.included.includes(r.index);
    g.fillStyle = !r.valid ? 'rgba(255,93,93,0.25)' : inCF ? css('--glacier') : css('--amber');
    g.globalAlpha = !r.valid ? 1 : inCF ? 0.95 : 0.85;
    const ym = y(r.mean);
    g.beginPath();
    g.roundRect ? g.roundRect(x, ym, bw, bottom - ym, [3, 3, 0, 0]) : g.rect(x, ym, bw, bottom - ym);
    g.fill();
    g.globalAlpha = 1;
    g.strokeStyle = css('--chalk');
    g.lineWidth = 2;
    const yp = y(r.peak);
    g.beginPath();
    g.moveTo(x - 1, yp);
    g.lineTo(x + bw + 1, yp);
    g.stroke();
    if (!r.valid) {
      g.strokeStyle = css('--danger');
      g.lineWidth = 1.5;
      g.strokeRect(x + 0.75, ym + 0.75, bw - 1.5, bottom - ym - 1.5);
    }
    if ((r.index + 1) % 4 === 0 || r.index === 0) {
      g.fillStyle = css('--muted');
      g.textAlign = 'center';
      g.textBaseline = 'top';
      g.fillText(String(r.index + 1), x + bw / 2, bottom + 6);
    }
  }
  if (a.cf != null) {
    const yc = y(a.cf);
    g.setLineDash([6, 4]);
    g.strokeStyle = css('--chalk');
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(left, yc);
    g.lineTo(w, yc);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = css('--chalk');
    g.textAlign = 'left';
    g.textBaseline = 'bottom';
    g.font = `600 12px ${css('--font-body')}`;
    g.fillText(`CF ${force(a.cf)}`, left + 6, yc - 4);
  }
}

/** Raw force trace with rep windows, CF line and the W′ area shaded. */
export function drawTrace(canvas, samples, a, { height = 200 } = {}) {
  const { g, w, hgt } = setupCanvas(canvas, height);
  const left = 34;
  const top = 10;
  const bottom = hgt - 22;
  const T = a.protocol.reps * (a.protocol.work + a.protocol.rest);
  const maxV = niceMax(conv(a.peakForce || 10), 10) / 1.2 * 1.08;
  const x = (t) => left + ((w - left - 2) * t) / T;
  const y = (kg) => bottom - ((bottom - top) * Math.max(0, conv(kg))) / maxV;
  yAxis(g, w, top, bottom, maxV, left);
  g.fillStyle = 'rgba(255,178,30,0.06)';
  for (let i = 0; i < a.protocol.reps; i++) {
    const s = i * (a.protocol.work + a.protocol.rest);
    g.fillRect(x(s), top, x(s + a.protocol.work) - x(s), bottom - top);
  }
  const pts = samples.filter(([t]) => t >= 0 && t <= T);
  if (a.cf != null && pts.length > 1) {
    // W′: area above CF
    g.save();
    g.beginPath();
    g.rect(left, top, w - left, y(a.cf) - top);
    g.clip();
    g.beginPath();
    g.moveTo(x(pts[0][0]), y(a.cf));
    for (const [t, f] of pts) g.lineTo(x(t), y(f));
    g.lineTo(x(pts[pts.length - 1][0]), y(a.cf));
    g.closePath();
    g.fillStyle = 'rgba(255,178,30,0.55)';
    g.fill();
    g.restore();
  }
  g.strokeStyle = css('--chalk');
  g.lineWidth = 1.2;
  g.lineJoin = 'round';
  g.beginPath();
  let prevT = null;
  for (const [t, f] of pts) {
    if (prevT != null && t - prevT > 1.5) g.moveTo(x(t), y(f)); // don't draw across dropouts
    else g.lineTo(x(t), y(f));
    prevT = t;
  }
  g.stroke();
  if (a.cf != null) {
    g.setLineDash([6, 4]);
    g.strokeStyle = css('--glacier');
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(left, y(a.cf));
    g.lineTo(w, y(a.cf));
    g.stroke();
    g.setLineDash([]);
  }
  g.fillStyle = css('--muted');
  g.textAlign = 'center';
  g.textBaseline = 'top';
  for (let s = 0; s <= T; s += 60) g.fillText(`${s / 60}:00`, Math.min(w - 14, Math.max(left + 12, x(s))), bottom + 6);
}

/** ARC session: mean force of each pull against the target; pulls that didn't count are dimmed. */
export function drawArcChart(canvas, a) {
  const { g, w, hgt } = setupCanvas(canvas, 180);
  const left = 34;
  const top = 10;
  const bottom = hgt - 22;
  const maxV = Math.max(4, conv(Math.max(a.target * 1.3, ...a.pulls.map((p) => p.mean))) * 1.05);
  const y = (kg) => bottom - ((bottom - top) * conv(kg)) / maxV;
  yAxis(g, w, top, bottom, maxV, left);
  const n = Math.max(1, a.pulls.length);
  const slot = (w - left - 4) / n;
  a.pulls.forEach((p, i) => {
    g.fillStyle = css(p.hand === 'R' ? '--glacier' : '--amber');
    g.globalAlpha = p.counted ? 0.95 : 0.35;
    g.fillRect(left + i * slot, y(p.mean), Math.max(0.6, slot - Math.min(2, slot * 0.25)), bottom - y(p.mean));
  });
  g.globalAlpha = 1;
  g.setLineDash([6, 4]);
  g.strokeStyle = css('--chalk');
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(left, y(a.target));
  g.lineTo(w, y(a.target));
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = css('--muted');
  g.textBaseline = 'top';
  g.textAlign = 'left';
  g.fillText('1', left, bottom + 6);
  g.textAlign = 'right';
  g.fillText(`pull ${a.pulls.length}`, w - 4, bottom + 6);
}

/** Pulls, pauses and lost signal shared by both ARC recording charts. x: time → px, y: kg → px. */
function arcLayers(g, s, { x, y, top, bottom, from, to, line }) {
  const { readings, pulls } = s;
  const box = (a, b, fill) => {
    if (b <= from || a >= to) return;
    const x0 = x(Math.max(a, from));
    g.fillStyle = fill;
    g.fillRect(x0, top, Math.max(1, x(Math.min(b, to)) - x0), bottom - top);
  };
  for (const p of s.pauses) box(p.start, p.end, 'rgba(141,146,153,0.22)');
  for (const q of s.gaps) box(q.start, q.end, 'rgba(255,100,100,0.25)');
  let i = 0;
  while (i < readings.length - 1 && readings[i + 1][0] < from) i++;
  const shown = [];
  for (; i < readings.length; i++) {
    shown.push(readings[i]);
    if (readings[i][0] > to) break;
  }
  const breaks = (a, b) => b[0] - a[0] > ARC_ANALYSIS.gap; // never draw across lost signal
  let k = 0;
  for (const p of pulls) {
    if (p.end < from || p.start > to) continue;
    while (k < shown.length && shown[k][0] < p.start) k++;
    g.fillStyle = css(p.paused || !p.hand ? '--muted' : p.hand === 'R' ? '--glacier' : '--amber');
    g.globalAlpha = line ? 0.55 : 0.85; // no outline when the whole session is squeezed in: it would hide the colours
    let run = [[p.start, k && !breaks(shown[k - 1], shown[k] ?? shown[k - 1]) ? s.on : 0]];
    const flush = () => {
      if (run.length > 1) {
        g.beginPath();
        g.moveTo(x(run[0][0]), bottom);
        for (const [t, f] of run) g.lineTo(x(t), y(f));
        g.lineTo(x(run.at(-1)[0]), bottom);
        g.fill();
      }
      run = [];
    };
    for (; k < shown.length && shown[k][0] <= p.end; k++) {
      if (k && run.length && breaks(shown[k - 1], shown[k])) flush();
      run.push(shown[k]);
    }
    if (!p.cut) run.push([p.end, s.on]);
    flush();
    g.globalAlpha = 1;
  }
  if (!line) return shown;
  g.strokeStyle = css('--chalk');
  g.lineWidth = line;
  g.lineJoin = 'round';
  g.beginPath();
  shown.forEach((r, j) => (j && !breaks(shown[j - 1], r) ? g.lineTo(x(r[0]), y(r[1])) : g.moveTo(x(r[0]), y(r[1]))));
  g.stroke();
  return shown;
}

/** ARC recording: every reading between view.from and view.to. Zoomed in, each reading is a dot and the pull cues are shaded. */
export function drawArcTrace(canvas, s, view, pick) {
  const { g, w, hgt } = setupCanvas(canvas, 240);
  const { from, to } = view;
  const span = to - from;
  const left = drawArcTrace.left;
  const top = 10;
  const bottom = hgt - 22;
  const maxV = Math.max(conv(1), conv(Math.max(s.target * 1.3, s.total.peak || 0)) * 1.06); // one scale for the whole session, so stretches compare
  const x = (t) => left + ((w - left) * (t - from)) / span;
  const y = (kg) => bottom - ((bottom - top) * Math.max(0, conv(kg))) / maxV;
  yAxis(g, w, top, bottom, maxV, left);
  g.save();
  g.beginPath();
  g.rect(left, 0, w - left, hgt);
  g.clip();
  if (span <= 180) {
    g.fillStyle = 'rgba(255,255,255,0.05)';
    for (const c of s.cues) if (c.end > from && c.start < to) g.fillRect(x(c.start), top, x(c.end) - x(c.start), bottom - top);
  }
  const shown = arcLayers(g, s, { x, y, top, bottom, from, to, line: span > 600 ? 0 : 1.4 });
  g.setLineDash([6, 4]);
  g.strokeStyle = css('--chalk');
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(left, y(s.target));
  g.lineTo(w, y(s.target));
  g.stroke();
  g.setLineDash([]);
  if (span <= 30) {
    g.fillStyle = css('--chalk');
    for (const [t, f] of shown) {
      g.beginPath();
      g.arc(x(t), y(f), 2.5, 0, 7);
      g.fill();
    }
  }
  if (pick?.pull) {
    g.strokeStyle = css('--chalk');
    g.lineWidth = 2;
    g.strokeRect(x(pick.pull.start), y(pick.pull.peak) - 4, Math.max(3, x(pick.pull.end) - x(pick.pull.start)), bottom - y(pick.pull.peak) + 4);
  }
  if (pick?.t != null) {
    g.fillStyle = css('--bg');
    g.strokeStyle = css('--chalk');
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x(pick.t), y(pick.kg), 5, 0, 7);
    g.fill();
    g.stroke();
  }
  g.restore();
  g.fillStyle = css('--muted');
  g.textAlign = 'center';
  g.textBaseline = 'top';
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800].find((n) => ((w - left) * n) / span >= 52) ?? 3600;
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) {
    if (t < 0) continue;
    if (x(t) > left + 12 && x(t) < w - 14) g.fillText(`${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`, x(t), bottom + 6);
  }
}
drawArcTrace.left = 34;

/** The whole ARC recording in a thin strip, with the stretch on the main chart marked. */
export function drawArcStrip(canvas, s, view) {
  const { g, w, hgt } = setupCanvas(canvas, 44);
  const left = drawArcTrace.left;
  const maxKg = Math.max(s.target * 1.3, s.total.peak || 0);
  const x = (t) => left + ((w - left) * (t - s.start)) / (s.end - s.start);
  arcLayers(g, s, { x, y: (kg) => hgt - 3 - ((hgt - 6) * Math.max(0, kg)) / maxKg, top: 0, bottom: hgt, from: s.start, to: s.end, line: 0 });
  g.fillStyle = 'rgba(18,19,21,0.65)';
  g.fillRect(left, 0, x(view.from) - left, hgt);
  g.fillRect(x(view.to), 0, w - x(view.to), hgt);
  g.strokeStyle = css('--chalk');
  g.lineWidth = 2;
  g.strokeRect(x(view.from) + 1, 1, Math.max(4, x(view.to) - x(view.from) - 2), hgt - 2);
}

/** Rehab set trace: pull windows shaded, target band, target line, raw force. */
export function drawSetTrace(canvas, samples, { protocol, target, band, height = 150 }) {
  const { g, w, hgt } = setupCanvas(canvas, height);
  const left = 34;
  const top = 8;
  const bottom = hgt - 20;
  const T = repWindow(protocol.reps - 1, protocol).end + 1.5;
  const pts = samples.filter(([t]) => t >= -0.5 && t <= T);
  const peak = Math.max(band?.hi || target, ...pts.map((s) => s[1]));
  const maxV = Math.max(conv(peak) * 1.15, 5);
  const x = (t) => left + ((w - left - 2) * Math.max(0, t)) / T;
  const y = (kg) => bottom - ((bottom - top) * Math.max(0, conv(kg))) / maxV;
  yAxis(g, w, top, bottom, maxV, left);
  g.fillStyle = 'rgba(255,178,30,0.07)';
  for (let i = 0; i < protocol.reps; i++) {
    const r = repWindow(i, protocol);
    g.fillRect(x(r.start), top, x(r.end) - x(r.start), bottom - top);
  }
  if (band) {
    g.fillStyle = 'rgba(108,184,255,0.18)';
    g.fillRect(left, y(band.hi), w - left, y(band.lo) - y(band.hi));
  }
  g.setLineDash([6, 4]);
  g.strokeStyle = css('--glacier');
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(left, y(target));
  g.lineTo(w, y(target));
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = css('--chalk');
  g.lineWidth = 1.3;
  g.lineJoin = 'round';
  g.beginPath();
  let prevT = null;
  for (const [t, f] of pts) {
    if (prevT == null || t - prevT > 1.5) g.moveTo(x(t), y(f));
    else g.lineTo(x(t), y(f));
    prevT = t;
  }
  g.stroke();
}

/** Small inline sparkline (SVG) for pull traces. */
export function sparkline(samples, { w = 96, h: hh = 28, max } = {}) {
  if (!samples?.length) return h('span');
  const t0 = samples[0][0];
  const t1 = samples[samples.length - 1][0] || 1;
  const m = max || Math.max(...samples.map((s) => s[1]), 1);
  const d = samples.map(([t, f], i) => `${i ? 'L' : 'M'}${(((t - t0) / (t1 - t0 || 1)) * w).toFixed(1)} ${(hh - 2 - (Math.max(0, f) / m) * (hh - 4)).toFixed(1)}`).join('');
  return h('svg:svg', { viewBox: `0 0 ${w} ${hh}`, width: w, height: hh, class: 'spark', 'aria-hidden': 'true' }, h('svg:path', { d }));
}

// ---- share / download --------------------------------------------------------------------------
export async function shareFile(name, text, type) {
  const file = new File([text], name, { type });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      return 'shared';
    }
  } catch (err) {
    if (err.name === 'AbortError') return 'cancelled';
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}
