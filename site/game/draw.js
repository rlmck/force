// Canvas drawing for the climb: the wall and climber on one side, the force trace on the other.
// Everything is sized from the screen's short side so it reads from about 2 m away.
import { phaseAt, targetAt, isHidden, HOLD_TYPES, TUNING } from './rules.js';

const C = {
  bg: '#121315', bg2: '#1a1c1f', line: '#2d3136', chalk: '#f1eee8', muted: '#8d9299',
  amber: '#ffb21e', amberDeep: '#2a200d', glacier: '#6cb8ff', danger: '#ff6464', ok: '#62d69e',
  rock: ['#3a3530', '#433d36', '#4d463e', '#2f2b27'],
};
// each hold type has its own colour on the wall, so you can read the route before you climb it
const TYPE_COLOURS = { edge: '#ff8a3d', crimp: '#ff5d6c', sloper: '#62d69e', blind: '#b38cff', dyno: '#ffd23d', match: '#5fd4d8' };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const lerp = (a, b, k) => a + (b - a) * k;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seedOf = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

export function layout(w, h) {
  const landscape = w > h * 1.05;
  const u = Math.min(w, h) / 100; // one "unit": 1 % of the short side
  if (landscape) {
    const wallW = Math.round(w * 0.5);
    return { w, h, u, landscape, wall: { x: 0, y: 0, w: wallW, h }, panel: { x: wallW, y: 0, w: w - wallW, h } };
  }
  // portrait: the wall on top, the force trace below it at full width
  const wallH = Math.round(h * 0.44);
  return { w, h, u, landscape, wall: { x: 0, y: 0, w, h: wallH }, panel: { x: 0, y: wallH, w, h: h - wallH } };
}

export class Scene {
  constructor(route, run) {
    this.route = route;
    this.run = run;
    this.tl = run.tl; // the run's own timeline, so match targets set during the climb are seen here
    this.rand = rng(seedOf(route.id));
    // stops: the start ledge, then each hold followed by its jug
    this.stops = [{ kind: 'start' }];
    route.holds.forEach((h, i) => {
      const type = h.type || 'edge';
      this.stops.push({ kind: 'hold', index: i, type, colour: TYPE_COLOURS[type], size: 0.75 + this.rand() * 0.4, shape: this.rand() });
      if (i < route.holds.length - 1) this.stops.push({ kind: 'rest', index: i });
    });
    this.stops.forEach((s, i) => { s.x = i === 0 ? 0.5 : 0.28 + this.rand() * 0.44; s.y = i; });
    this.top = Math.max(0.8, Math.max(...route.holds.map((h) => Math.max(h.from, h.to ?? h.from) + (h.wave || 0) + (h.type === 'sloper' ? HOLD_TYPES.sloper.drift : 0) + (h.type === 'dyno' ? 0.08 : 0))) + 0.2);
    this.cam = 0;
    this.climber = { stop: 0, from: 0, k: 1, shake: 0, fall: 0, fallV: 0 };
    this.particles = [];
    this.popups = [];
    this.flash = null;
    this.trace = []; // [t, f] for the past few seconds
    this.rock = null;
  }

  stopIndex(p) {
    if (p.kind === 'start') return 0;
    return p.kind === 'hold' ? 1 + p.index * 2 : 2 + p.index * 2;
  }

  // ---- events from the rules -------------------------------------------------------------------
  onEvent(e, run, L) {
    const c = this.climber;
    if (e.type === 'hold' || e.type === 'rest') {
      const p = phaseAt(this.tl, run.t);
      c.from = lerp(c.from, c.stop, ease(c.k));
      c.stop = this.stopIndex(p);
      c.k = 0;
      this.dust(c.stop, 14);
    }
    if (e.type === 'lock') this.flash = { colour: C.ok, a: 0.22, decay: 2.5 };
    if (e.type === 'stick') { this.flash = { colour: TYPE_COLOURS.dyno, a: 0.35, decay: 2 }; this.dust(this.climber.stop, 30, true); }
    if (e.type === 'slip') { c.shake = 1; this.flash = { colour: C.danger, a: 0.3, decay: 2 }; }
    if (e.type === 'holdDone') {
      const pct = Math.round(e.accuracy * 100);
      this.popups.push({ text: `${pct}%`, sub: e.accuracy >= 0.88 ? 'Clean' : e.accuracy >= 0.75 ? 'Solid' : e.accuracy >= 0.6 ? 'Scrappy' : 'Hanging on', colour: e.accuracy >= 0.75 ? C.amber : C.chalk, life: 1.8, age: 0 });
      this.dust(this.climber.stop, e.accuracy >= 0.88 ? 40 : 18);
    }
    if (e.type === 'fell') { c.fall = 0.0001; c.fallV = 0; this.flash = { colour: C.danger, a: 0.5, decay: 1 }; }
    if (e.type === 'top') { this.dust(this.climber.stop, 80, true); this.flash = { colour: C.amber, a: 0.35, decay: 1.2 }; }
    if (e.type === 'newMax') this.popups.push({ text: 'New max', sub: 'Over 100 %', colour: C.glacier, life: 2.2, age: 0 });
  }

  dust(stop, n, gold = false) {
    const r = this.rand;
    for (let i = 0; i < n; i++) {
      this.particles.push({ stop, dx: (r() - 0.5) * 0.12, dy: (r() - 0.5) * 0.12, vx: (r() - 0.5) * 0.5, vy: -r() * 0.7 + 0.1, life: 0.8 + r() * 1.2, age: 0, size: 0.4 + r() * 1.1, gold: gold && r() < 0.6 });
    }
  }

  update(dt, run, f) {
    const c = this.climber;
    c.k = Math.min(1, c.k + dt / 0.9);
    c.shake = Math.max(0, c.shake - dt * 1.5);
    if (!run.inBand && phaseAt(this.tl, run.t).kind === 'hold' && run.t - phaseAt(this.tl, run.t).start > TUNING.settle) c.shake = Math.max(c.shake, 0.6);
    if (c.fall > 0) { c.fallV += dt * 9; c.fall = Math.min(2.2, c.fall + c.fallV * dt); if (c.fall >= 2.2) c.fallV = 0; }
    const pos = lerp(c.from, c.stop, ease(c.k)) - c.fall;
    this.cam += (pos - this.cam) * (1 - Math.exp(-dt / 0.35));
    for (const p of this.particles) { p.age += dt; p.dx += p.vx * dt * 0.1; p.dy += p.vy * dt * 0.1; p.vy += dt * 0.6; }
    this.particles = this.particles.filter((p) => p.age < p.life);
    for (const p of this.popups) p.age += dt;
    this.popups = this.popups.filter((p) => p.age < p.life);
    if (this.flash) { this.flash.a -= dt * this.flash.decay * this.flash.a + dt * 0.05; if (this.flash.a <= 0) this.flash = null; }
    this.trace.push([run.t, f]);
    while (this.trace.length && run.t - this.trace[0][0] > 4) this.trace.shift();
  }

  // ---- drawing ---------------------------------------------------------------------------------
  render(g, L, run, f, { paused = null, practice = false } = {}) {
    g.fillStyle = C.bg;
    g.fillRect(0, 0, L.w, L.h);
    g.save();
    g.translate(L.wall.x, L.wall.y);
    this.drawWall(g, { ...L, w: L.wall.w, h: L.wall.h, wall: { x: 0, y: 0, w: L.wall.w, h: L.wall.h } }, run);
    g.restore();
    this.drawPanel(g, L, run, f);
    if (this.flash) {
      g.save();
      const grad = g.createRadialGradient(L.w / 2, L.h / 2, Math.min(L.w, L.h) * 0.3, L.w / 2, L.h / 2, Math.max(L.w, L.h) * 0.75);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, this.flash.colour);
      g.globalAlpha = clamp(this.flash.a, 0, 1);
      g.fillStyle = grad;
      g.fillRect(0, 0, L.w, L.h);
      g.restore();
    }
    if (practice) this.tag(g, L, 'Practice: drag up and down to pull', C.glacier);
    if (paused) this.veil(g, L, paused);
  }

  spacing(L) { return clamp(L.h * 0.24, 70, 220); }
  stopXY(L, i) {
    const s = this.stops[i];
    const sp = this.spacing(L);
    const baseY = L.h * 0.38; // the climber's hands sit at this height on screen
    return { x: L.wall.x + L.wall.w * s.x, y: baseY - (i - this.cam) * sp };
  }

  makeRock(L) {
    const w = Math.ceil(L.wall.w), sp = this.spacing(L);
    const hgt = Math.ceil(sp * (this.stops.length + 4) + L.h);
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, hgt) : Object.assign(document.createElement('canvas'), { width: w, height: hgt });
    const g = cv.getContext('2d');
    const r = rng(seedOf(this.route.id) + 11);
    const grd = g.createLinearGradient(0, 0, w, 0);
    grd.addColorStop(0, '#2b2724');
    grd.addColorStop(0.5, '#3a342f');
    grd.addColorStop(1, '#25221f');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, hgt);
    // facets: overlapping polygons with light from the top left
    for (let i = 0; i < (w * hgt) / 2600; i++) {
      const x = r() * w, y = r() * hgt, s = 20 + r() * 80;
      g.beginPath();
      const n = 5 + Math.floor(r() * 3);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r() * 0.5;
        g.lineTo(x + Math.cos(a) * s * (0.6 + r() * 0.6), y + Math.sin(a) * s * (0.4 + r() * 0.5));
      }
      g.closePath();
      g.fillStyle = C.rock[Math.floor(r() * C.rock.length)];
      g.globalAlpha = 0.18 + r() * 0.25;
      g.fill();
      g.globalAlpha = 0.12;
      g.strokeStyle = r() < 0.5 ? '#000' : '#6a6158';
      g.lineWidth = 1;
      g.stroke();
    }
    // cracks
    g.globalAlpha = 0.5;
    g.strokeStyle = '#141210';
    for (let i = 0; i < hgt / 220; i++) {
      let x = r() * w, y = r() * hgt;
      g.lineWidth = 1 + r() * 2;
      g.beginPath();
      g.moveTo(x, y);
      for (let k = 0; k < 8; k++) { x += (r() - 0.5) * 30; y += 10 + r() * 25; g.lineTo(x, y); }
      g.stroke();
    }
    g.globalAlpha = 1;
    this.rock = { cv, w, hgt, sp, h: L.h };
  }

  drawWall(g, L, run) {
    const { wall } = L;
    if (!this.rock || this.rock.w !== Math.ceil(wall.w) || this.rock.h !== L.h) this.makeRock(L);
    const sp = this.spacing(L);
    g.save();
    g.beginPath();
    g.rect(wall.x, wall.y, wall.w, wall.h);
    g.clip();
    // rock scrolls with the camera; the texture's bottom sits below the start ledge
    const off = this.rock.hgt - L.h - sp * 2 + this.cam * sp;
    g.drawImage(this.rock.cv, 0, clamp(off, 0, this.rock.hgt - L.h), wall.w, L.h, wall.x, 0, wall.w, L.h);

    // ground at the start ledge
    const g0 = this.stopXY(L, 0);
    const floorY = g0.y + sp * 1.25;
    if (floorY < L.h) {
      g.fillStyle = '#151311';
      g.fillRect(wall.x, floorY, wall.w, L.h - floorY);
      g.fillStyle = '#2a2622';
      g.fillRect(wall.x, floorY, wall.w, L.u * 0.8);
    }

    // the route line: faint tape marks between holds
    g.strokeStyle = 'rgba(241,238,232,0.08)';
    g.lineWidth = L.u * 0.6;
    g.setLineDash([L.u * 1.5, L.u * 2]);
    g.beginPath();
    this.stops.forEach((_, i) => { const p = this.stopXY(L, i); g.lineTo(p.x, p.y); });
    g.stroke();
    g.setLineDash([]);

    // top anchor
    const last = this.stopXY(L, this.stops.length - 1);
    const anchor = { x: last.x, y: last.y - sp * 0.9 };
    this.drawAnchor(g, L, anchor);

    const here = this.climber.stop;
    this.stops.forEach((s, i) => {
      const p = this.stopXY(L, i);
      if (p.y < -sp || p.y > L.h + sp) return;
      if (s.kind === 'start') return;
      const state = i < here ? 'done' : i === here ? 'now' : 'next';
      if (s.kind === 'hold') this.drawHold(g, L, p, s, state, run);
      else this.drawJug(g, L, p, state);
    });

    this.drawClimber(g, L, run, anchor);

    for (const pt of this.particles) {
      const p = this.stopXY(L, pt.stop);
      const k = 1 - pt.age / pt.life;
      g.globalAlpha = k * 0.85;
      g.fillStyle = pt.gold ? C.amber : C.chalk;
      g.beginPath();
      g.arc(p.x + pt.dx * wall.w * 2, p.y + pt.dy * sp * 3, pt.size * L.u * (0.6 + k * 0.6), 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;

    // vignette so the climber reads against the rock
    const vg = g.createRadialGradient(wall.w / 2, L.h * 0.4, wall.w * 0.2, wall.w / 2, L.h * 0.45, Math.max(wall.w, L.h) * 0.8);
    vg.addColorStop(0, 'rgba(18,19,21,0)');
    vg.addColorStop(1, 'rgba(18,19,21,0.85)');
    g.fillStyle = vg;
    g.fillRect(wall.x, 0, wall.w, L.h);
    g.restore();

    this.drawMeters(g, L, run);
    this.drawPopups(g, L);
  }

  drawAnchor(g, L, a) {
    g.fillStyle = '#9aa0a6';
    g.beginPath();
    g.arc(a.x, a.y, L.u * 1.4, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#c8ccd0';
    g.lineWidth = L.u * 0.6;
    g.beginPath();
    g.arc(a.x, a.y + L.u * 2.2, L.u * 1.4, 0, Math.PI * 2);
    g.stroke();
  }

  drawHold(g, L, p, s, state, run) {
    const r = L.u * 3.4 * s.size;
    g.save();
    g.translate(p.x, p.y);
    if (state === 'now') {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 260);
      g.shadowColor = run.inBand ? C.ok : C.amber;
      g.shadowBlur = L.u * (3 + pulse * 3);
    }
    g.fillStyle = state === 'done' ? '#77706a' : s.colour;
    g.globalAlpha = state === 'next' ? 0.75 : 1;
    g.beginPath();
    g.rotate((s.shape - 0.5) * 0.5);
    if (s.type === 'sloper') {
      // a big round dome
      g.ellipse(0, r * 0.4, r * 1.7, r * 1.2, 0, Math.PI, Math.PI * 2);
      g.closePath();
    } else if (s.type === 'crimp') {
      // a thin rail
      g.moveTo(-r * 1.2, -r * 0.15);
      g.lineTo(r * 1.2, -r * 0.15);
      g.quadraticCurveTo(r * 1.3, r * 0.3, 0, r * 0.35);
      g.quadraticCurveTo(-r * 1.3, r * 0.3, -r * 1.2, -r * 0.15);
    } else if (s.type === 'dyno') {
      // a jug far out of reach: a chunky horn
      g.moveTo(-r * 1.1, 0);
      g.quadraticCurveTo(0, -r * 1.3, r * 1.1, 0);
      g.quadraticCurveTo(r * 0.6, r * 1.0, 0, r * 0.9);
      g.quadraticCurveTo(-r * 0.6, r * 1.0, -r * 1.1, 0);
    } else if (s.type === 'blind' || s.type === 'match') {
      // a pocket: a rounded block with a dark hole
      g.ellipse(0, 0, r * 1.25, r * 0.95, 0, 0, Math.PI * 2);
    } else {
      // an edge: flat top, rounded underside
      g.moveTo(-r * 1.3, -r * 0.2);
      g.quadraticCurveTo(0, -r * 0.55, r * 1.3, -r * 0.2);
      g.quadraticCurveTo(r * 1.4, r * 0.7, 0, r * 0.8);
      g.quadraticCurveTo(-r * 1.4, r * 0.7, -r * 1.3, -r * 0.2);
    }
    g.fill();
    if (s.type === 'blind' || s.type === 'match') {
      g.fillStyle = 'rgba(0,0,0,0.55)';
      g.beginPath();
      g.ellipse(0, -r * 0.1, r * 0.6, r * 0.35, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,255,255,0.25)';
    g.beginPath();
    g.ellipse(0, -r * 0.18, r * 1.0, r * 0.14, 0, 0, Math.PI * 2);
    g.fill();
    if (state === 'done') {
      g.fillStyle = 'rgba(241,238,232,0.55)';
      for (let k = 0; k < 6; k++) { g.beginPath(); g.arc((k - 2.5) * r * 0.35, r * 0.1 + (k % 2) * r * 0.2, r * 0.18, 0, Math.PI * 2); g.fill(); }
    }
    g.restore();
  }

  drawJug(g, L, p, state) {
    const r = L.u * 4.2;
    g.save();
    g.translate(p.x, p.y);
    g.fillStyle = state === 'done' ? '#5a554f' : '#8a8178';
    g.beginPath();
    g.moveTo(-r * 1.4, -r * 0.1);
    g.quadraticCurveTo(0, r * 0.7, r * 1.4, -r * 0.1);
    g.quadraticCurveTo(r * 1.2, r * 0.9, 0, r * 1.0);
    g.quadraticCurveTo(-r * 1.2, r * 0.9, -r * 1.4, -r * 0.1);
    g.fill();
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.ellipse(0, r * 0.15, r * 1.0, r * 0.22, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  drawClimber(g, L, run, anchor) {
    const c = this.climber;
    const k = ease(c.k);
    const a = this.stopXY(L, Math.floor(lerp(c.from, c.stop, 0)));
    const b = this.stopXY(L, c.stop);
    const from = this.stopXY(L, c.from);
    const sp = this.spacing(L);
    const hx = lerp(from.x, b.x, k);
    const hy = lerp(from.y, b.y, k) + c.fall * sp - L.u * 0.8; // hands sit on top of the hold
    void a;
    const t = performance.now() / 1000;
    const shake = c.shake * L.u * 0.8 * Math.sin(t * 40);
    const U = L.u * 1.15;
    const phase = phaseAt(this.tl, run.t);
    const resting = phase.kind !== 'hold';
    const reach = c.k < 1 ? Math.sin(c.k * Math.PI) : 0; // mid-move the body swings in
    const pump = run.pump;
    // body hangs below the hands
    const hands = { x: hx + shake, y: hy };
    const shoulder = { x: hands.x - U * 1.2 * reach, y: hands.y + U * 8 };
    const hip = { x: shoulder.x + U * (1.5 + reach), y: shoulder.y + U * 9.5 };
    const footY = hip.y + U * 8.5;
    const cut = c.fall > 0 || (run.grip < 0.35 && !resting);
    const swing = cut ? Math.sin(t * 6) * U * 3 : 0;
    const footL = { x: hip.x - U * 4 + swing, y: cut ? footY + U * 2 : footY - U * 1.5 };
    const footR = { x: hip.x + U * 4 + swing * 0.7, y: cut ? footY + U * 1 : footY - U * 3 };

    // rope: from the harness up to the anchor
    g.strokeStyle = '#e94f37';
    g.lineWidth = Math.max(2, U * 0.45);
    g.beginPath();
    g.moveTo(hip.x, hip.y);
    g.quadraticCurveTo(hip.x + U * 6, (hip.y + anchor.y) / 2, anchor.x, anchor.y + L.u * 2.2);
    g.stroke();

    const limb = (p1, p2, p3, colour, w) => {
      g.strokeStyle = colour;
      g.lineWidth = w;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(p1.x, p1.y);
      g.quadraticCurveTo(p2.x, p2.y, p3.x, p3.y);
      g.stroke();
    };
    const skin = '#e8c4a0';
    const forearm = `rgb(${232}, ${Math.round(196 - pump * 90)}, ${Math.round(160 - pump * 90)})`;
    // legs
    limb(hip, { x: hip.x - U * 3.5, y: hip.y + U * 3 }, footL, '#2c3e66', U * 2.1);
    limb(hip, { x: hip.x + U * 3.8, y: hip.y + U * 2 }, footR, '#2c3e66', U * 2.1);
    g.fillStyle = '#1b1b1b';
    [footL, footR].forEach((f) => { g.beginPath(); g.ellipse(f.x, f.y, U * 1.4, U * 0.8, 0, 0, Math.PI * 2); g.fill(); });
    // torso
    limb(shoulder, { x: (shoulder.x + hip.x) / 2 + U * 0.8, y: (shoulder.y + hip.y) / 2 }, hip, C.amber, U * 3.6);
    // harness
    g.fillStyle = '#222';
    g.fillRect(hip.x - U * 1.9, hip.y - U * 0.9, U * 3.8, U * 1.5);
    // arms: both on the hold, or one shaking out on a jug
    const lHand = { x: hands.x - U * 1.4, y: hands.y };
    const rHand = resting && c.k >= 1 ? { x: shoulder.x + U * 3 + Math.sin(t * 9) * U * 1.2, y: shoulder.y + U * 7 } : { x: hands.x + U * 1.4, y: hands.y };
    limb(shoulder, { x: shoulder.x - U * 2.2, y: shoulder.y - U * 4 }, lHand, forearm, U * 1.6);
    limb(shoulder, { x: shoulder.x + U * 2.2, y: shoulder.y - (rHand.y < shoulder.y ? U * 4 : -U * 2) }, rHand, forearm, U * 1.6);
    g.fillStyle = skin;
    [lHand, rHand].forEach((h) => { g.beginPath(); g.arc(h.x, h.y, U * 0.95, 0, Math.PI * 2); g.fill(); });
    // head, looking up at the hold
    g.fillStyle = skin;
    g.beginPath();
    g.arc(shoulder.x - U * 0.3, shoulder.y - U * 2.3, U * 2.1, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#3b2a1e';
    g.beginPath();
    g.arc(shoulder.x - U * 0.1, shoulder.y - U * 2.1, U * 2.15, Math.PI * 0.05, Math.PI * 1.15);
    g.fill();
    // chalk bag
    g.fillStyle = '#d8d2c6';
    g.beginPath();
    g.arc(hip.x - U * 2.2, hip.y + U * 1.2, U * 1.1, 0, Math.PI * 2);
    g.fill();
  }

  drawMeters(g, L, run) {
    const { u, wall } = L;
    const pad = u * 3;
    const w = Math.min(wall.w - pad * 2, u * 46);
    const bar = (y, label, v, colour, warn) => {
      g.font = `600 ${u * 3}px 'Barlow Condensed', sans-serif`;
      g.fillStyle = C.muted;
      g.textBaseline = 'alphabetic';
      g.fillText(label, pad, y - u * 0.8);
      g.fillStyle = 'rgba(0,0,0,0.5)';
      round(g, pad, y, w, u * 2.2, u * 1.1);
      g.fill();
      g.fillStyle = warn ? C.danger : colour;
      round(g, pad, y, Math.max(u * 2.2, w * v), u * 2.2, u * 1.1);
      g.fill();
    };
    bar(pad + u * 3, 'GRIP', run.grip, C.ok, run.grip < 0.35);
    bar(pad + u * 10, 'PUMP', run.pump, '#ff8a3d', run.pump > 0.8);
  }

  drawPopups(g, L) {
    for (const p of this.popups) {
      const k = p.age / p.life;
      const y = L.h * 0.62 - k * L.u * 8;
      g.globalAlpha = k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.6) / 0.4);
      g.textAlign = 'center';
      g.fillStyle = p.colour;
      g.font = `700 ${L.u * 11}px 'Barlow Condensed', sans-serif`;
      g.fillText(p.text, L.wall.w / 2, y);
      g.font = `600 ${L.u * 4.5}px 'Barlow Condensed', sans-serif`;
      g.fillStyle = C.chalk;
      g.fillText(p.sub.toUpperCase(), L.wall.w / 2, y + L.u * 6);
      g.textAlign = 'left';
      g.globalAlpha = 1;
    }
  }

  // ---- the force panel ----------------------------------------------------------------------------
  drawPanel(g, L, run, f) {
    const { panel: P, u } = L;
    g.fillStyle = C.bg;
    g.fillRect(P.x, P.y, P.w, P.h);
    const pad = u * 4;
    const phase = phaseAt(this.tl, run.t);
    const left = Math.max(0, phase.end - run.t);
    const holding = phase.kind === 'hold';

    // header: what to do now
    const big = Math.min(u * 17, P.w * 0.16);
    const headH = big + u * 9;
    const top0 = P.y + pad;
    g.textBaseline = 'alphabetic';
    g.fillStyle = C.muted;
    g.font = `600 ${u * 4}px 'Barlow Condensed', sans-serif`;
    const n = this.route.holds.length;
    const typeName = holding ? HOLD_TYPES[phase.type].label.toUpperCase() : '';
    const label = phase.kind === 'start' ? 'GET READY' : holding ? `${typeName} · HOLD ${phase.index + 1} OF ${n}` : `JUG · NEXT ${phase.index + 2} OF ${n}`;
    g.fillText(label, P.x + pad, top0 + u * 4);
    g.font = `700 ${big}px 'Barlow Condensed', sans-serif`;
    if (holding) {
      const tgt = targetAt(phase, run.t, run);
      g.fillStyle = TYPE_COLOURS[phase.type] === TYPE_COLOURS.edge ? C.amber : TYPE_COLOURS[phase.type];
      const text = phase.type === 'match' ? `= Hold ${phase.ref + 1}` : phase.type === 'dyno' ? `${Math.round(tgt * 100)}%+` : `${Math.round(tgt * 100)}%`;
      g.fillText(text, P.x + pad, top0 + u * 4 + big);
    } else {
      g.fillStyle = C.chalk;
      g.fillText(phase.kind === 'start' ? 'Hands on' : 'Shake out', P.x + pad, top0 + u * 4 + big);
    }
    // countdown ring
    const R = Math.min(u * 9, headH * 0.42);
    const cx = P.x + P.w - pad - R, cy = top0 + headH * 0.42;
    g.strokeStyle = C.line;
    g.lineWidth = u * 1.6;
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = holding ? (run.inBand ? C.ok : C.amber) : C.glacier;
    g.beginPath();
    g.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (left / (phase.end - phase.start)));
    g.stroke();
    g.fillStyle = C.chalk;
    g.textAlign = 'center';
    g.font = `700 ${R * 1.1}px 'Barlow Condensed', sans-serif`;
    g.fillText(String(Math.ceil(left - 1e-6)), cx, cy + R * 0.38);
    g.textAlign = 'left';

    // the trace: past force on the left of "now", the coming band on the right
    const T = { x: P.x + pad, y: top0 + headH, w: P.w - pad * 2 - u * 6, h: P.h - headH - pad * 2.5 };
    const nowX = T.x + T.w * 0.42;
    const past = 3, ahead = 4.2;
    const X = (t) => nowX + ((t - run.t) / (t > run.t ? ahead : past)) * (t > run.t ? T.x + T.w - nowX : nowX - T.x);
    const Y = (v) => T.y + T.h - (clamp(v, 0, this.top) / this.top) * T.h;
    g.fillStyle = C.bg2;
    round(g, T.x, T.y, T.w, T.h, u * 2);
    g.fill();
    // grid lines every 10 %
    g.font = `600 ${u * 3}px 'Barlow Condensed', sans-serif`;
    for (let v = 0.1; v < this.top; v += 0.1) {
      const y = Y(v);
      g.strokeStyle = 'rgba(255,255,255,0.05)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(T.x, y);
      g.lineTo(T.x + T.w, y);
      g.stroke();
      if (Math.round(v * 100) % 20 === 0) { g.fillStyle = C.muted; g.fillText(`${Math.round(v * 100)}`, T.x + T.w + u * 1.2, y + u * 1); }
    }
    // band over time
    g.save();
    g.beginPath();
    g.rect(T.x, T.y, T.w, T.h);
    g.clip();
    // hidden: a blind or match hold's target and trace stay hidden until the hold is over
    const hiddenAt = (t) => { const q = phaseAt(this.tl, Math.max(0, t)); return q.kind === 'hold' && q.hidden && run.t < q.end && t >= q.start + q.reveal; };
    const band = (inner, alpha) => {
      const top = [], bot = [];
      let colour = null;
      for (let t = run.t - past; t <= run.t + ahead; t += 0.05) {
        const p = phaseAt(this.tl, Math.max(0, t));
        if (p.kind !== 'hold' || hiddenAt(t) || (p.type === 'match' && run.t < p.start)) { flush(); continue; }
        const c = rgba(TYPE_COLOURS[p.type] === TYPE_COLOURS.edge ? C.amber : TYPE_COLOURS[p.type], alpha);
        if (colour && c !== colour) flush();
        colour = c;
        const v = targetAt(p, t, run);
        const lo = p.type === 'dyno' ? (inner ? -0.02 : -0.02) : -(inner ? Math.min(TUNING.perfectHalf, p.half * 0.4) : p.half);
        const hi = p.type === 'dyno' ? (inner ? 0.02 : 0.08) : -lo;
        top.push([X(t), Y(v + hi)]);
        bot.push([X(t), Y(v + lo)]);
      }
      flush();
      function flush() {
        if (top.length > 1) {
          g.fillStyle = colour;
          g.beginPath();
          top.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
          for (let i = bot.length - 1; i >= 0; i--) g.lineTo(bot[i][0], bot[i][1]);
          g.closePath();
          g.fill();
        }
        top.length = 0;
        bot.length = 0;
      }
    };
    band(false, 0.22);
    band(true, 0.45);
    // rest stretches: a soft blue floor zone
    for (const p of this.tl) {
      if (p.kind === 'hold' || p.end < run.t - past || p.start > run.t + ahead) continue;
      const x0 = X(Math.max(p.start, run.t - past)), x1 = X(Math.min(p.end, run.t + ahead));
      g.fillStyle = 'rgba(108,184,255,0.12)';
      g.fillRect(x0, Y(0.08), x1 - x0, Y(0) - Y(0.08));
      if (x1 - x0 > u * 12 && p.start > run.t) { g.fillStyle = C.glacier; g.font = `600 ${u * 3.4}px 'Barlow Condensed', sans-serif`; g.fillText('REST', x0 + u * 1.5, Y(0.08) - u * 1.2); }
    }
    // past trace
    g.strokeStyle = C.chalk;
    g.lineWidth = u * 0.9;
    g.lineJoin = 'round';
    g.beginPath();
    let pen = false;
    for (const [t, v] of this.trace) {
      if (hiddenAt(t)) { pen = false; continue; }
      if (pen) g.lineTo(X(t), Y(v)); else g.moveTo(X(t), Y(v));
      pen = true;
    }
    g.stroke();
    g.restore();
    // now line and puck
    g.strokeStyle = 'rgba(241,238,232,0.25)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(nowX, T.y);
    g.lineTo(nowX, T.y + T.h);
    g.stroke();
    if (isHidden(phase, run.t)) {
      // by feel: no puck, no number, nothing that gives the answer away
      g.textAlign = 'center';
      g.fillStyle = TYPE_COLOURS[phase.type];
      g.font = `700 ${u * 9}px 'Barlow Condensed', sans-serif`;
      g.fillText('BY FEEL', T.x + T.w / 2, T.y + T.h / 2);
      g.font = `600 ${u * 3.6}px 'Barlow Condensed', sans-serif`;
      g.fillStyle = C.muted;
      g.fillText(phase.type === 'match' ? `Pull what you pulled on hold ${phase.ref + 1}` : 'Keep the same force', T.x + T.w / 2, T.y + T.h / 2 + u * 6);
      g.textAlign = 'left';
      return;
    }
    if (!holding) {
      // on a jug: what's coming next
      const next = this.tl.find((q) => q.kind === 'hold' && q.start >= run.t);
      if (next) {
        const ty = HOLD_TYPES[next.type];
        g.fillStyle = TYPE_COLOURS[next.type];
        g.font = `700 ${u * 4.4}px 'Barlow Condensed', sans-serif`;
        g.fillText(`NEXT: ${ty.label.toUpperCase()}`, T.x + u * 2.5, T.y + u * 6);
        g.fillStyle = C.muted;
        g.font = `600 ${u * 3.4}px 'Barlow Condensed', sans-serif`;
        g.fillText(ty.blurb, T.x + u * 2.5, T.y + u * 10.5);
      }
    }
    const err = holding ? f - targetAt(phase, run.t, run) : 0;
    const dyno = holding && phase.type === 'dyno';
    const stuck = dyno && run.holds[phase.index].stuck;
    const good = dyno ? stuck : holding ? Math.abs(err) <= phase.half : f < 0.15;
    const puck = good ? C.ok : holding ? C.danger : C.chalk;
    g.save();
    g.shadowColor = puck;
    g.shadowBlur = u * 4;
    g.fillStyle = puck;
    g.beginPath();
    g.arc(nowX, Y(f), u * 2.4, 0, Math.PI * 2);
    g.fill();
    g.restore();
    // live % beside the puck, and an arrow telling you which way to go
    g.font = `700 ${u * 8}px 'Barlow Condensed', sans-serif`;
    g.fillStyle = C.chalk;
    const live = `${Math.round(clamp(f, 0, 9.99) * 100)}%`;
    const ly = clamp(Y(f) - u * 3, T.y + u * 8, T.y + T.h - u * 1);
    g.fillText(live, nowX - u * 4 - g.measureText(live).width, ly);
    if (dyno && !stuck) {
      g.fillStyle = TYPE_COLOURS.dyno;
      g.font = `700 ${u * 5}px 'Barlow Condensed', sans-serif`;
      g.fillText('▲ BURST', nowX + u * 4, Y(f) - u * 2);
    } else if (holding && !dyno && !good && run.t - phase.start > 0.3) {
      const up = err < 0;
      g.fillStyle = C.danger;
      g.font = `700 ${u * 5}px 'Barlow Condensed', sans-serif`;
      g.fillText(up ? '▲ PULL' : '▼ EASE', nowX + u * 4, Y(f) + u * (up ? -2 : 5));
    }
  }

  tag(g, L, text, colour) {
    g.font = `600 ${L.u * 3.2}px 'Barlow Condensed', sans-serif`;
    const w = g.measureText(text).width + L.u * 4;
    g.fillStyle = 'rgba(0,0,0,0.6)';
    round(g, L.panel.x + L.u * 4, L.h - L.u * 6.5, w, L.u * 5, L.u * 2.5);
    g.fill();
    g.fillStyle = colour;
    g.fillText(text, L.panel.x + L.u * 6, L.h - L.u * 3);
  }

  veil(g, L, text) {
    g.fillStyle = 'rgba(18,19,21,0.78)';
    g.fillRect(0, 0, L.w, L.h);
    g.fillStyle = C.chalk;
    g.textAlign = 'center';
    g.font = `700 ${L.u * 9}px 'Barlow Condensed', sans-serif`;
    g.fillText(text[0], L.w / 2, L.h / 2);
    g.font = `600 ${L.u * 4.5}px 'Barlow Condensed', sans-serif`;
    g.fillStyle = C.muted;
    g.fillText(text[1] || '', L.w / 2, L.h / 2 + L.u * 8);
    g.textAlign = 'left';
  }
}

function round(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}
