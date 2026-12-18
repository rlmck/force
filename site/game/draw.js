// Canvas drawing for the climb: the wall and climber on one side, the force trace on the other.
// Everything is sized from the screen's short side so it reads from about 2 m away.
import { phaseAt, targetAt, isHidden, HOLD_TYPES, TUNING } from './rules.js';
import { Backdrop, paintCliff, themeFor } from './scenery.js';
import { solvePose, drawClimber, drawDraw, drawRope } from './climber.js';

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
const add = (p, x, y) => ({ x: p.x + x, y: p.y + y });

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
  // portrait (the main layout): the wall on top, the force trace below it at full width
  const wallH = Math.round(h * 0.56);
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
    this.stops.forEach((s, i) => { s.x = i === 0 ? 0.5 : 0.34 + this.rand() * 0.32; s.y = i; s.fx = this.rand(); s.fy = this.rand(); });
    this.theme = themeFor(route);
    this.backdrop = new Backdrop(this.theme, seedOf(route.id));
    this.top = Math.max(0.8, Math.max(...route.holds.map((h) => Math.max(h.from, h.to ?? h.from) + (h.wave || 0) + (h.type === 'sloper' ? HOLD_TYPES.sloper.drift : 0) + (h.type === 'dyno' ? 0.08 : 0))) + 0.2);
    this.cam = 0;
    this.climber = { stop: 0, from: 0, k: 1, shake: 0, cut: 0, fallen: false, fallY: 0, fallV: 0, fallX: 0, fallT: 0 };
    this.force = 0;
    this.shakeAmp = 0;
    this.banner = null;
    this.chalked = -1;
    this.flow = { t: 0, level: 0, pulse: 0 };
    this.flowEvents = [];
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
      c.from = c.k >= 0.5 ? c.stop : c.from;
      c.stop = this.stopIndex(p);
      c.k = 0;
      this.dust(c.stop, 14);
    }
    if (e.type === 'lock') this.flash = { colour: C.ok, a: 0.22, decay: 2.5 };
    if (e.type === 'stick') { this.flash = { colour: TYPE_COLOURS.dyno, a: 0.35, decay: 2 }; this.dust(this.climber.stop, 30, true); this.shakeAmp = 1.4; }
    if (e.type === 'slip') { c.shake = 1; this.flash = { colour: C.danger, a: 0.3, decay: 2 }; this.shakeAmp = 0.7; }
    if (e.type === 'holdDone') {
      const pct = Math.round(e.accuracy * 100);
      this.popups.push({ text: `${pct}%`, sub: e.accuracy >= 0.88 ? 'Clean' : e.accuracy >= 0.75 ? 'Solid' : e.accuracy >= 0.6 ? 'Scrappy' : 'Hanging on', colour: e.accuracy >= 0.75 ? C.amber : C.chalk, life: 1.8, age: 0 });
      this.dust(this.climber.stop, e.accuracy >= 0.88 ? 40 : 18);
    }
    if (e.type === 'fell') { c.fallen = true; c.fallV = 0; c.fallT = 0; this.flash = { colour: C.danger, a: 0.5, decay: 1 }; this.shakeAmp = 3; this.banner = { text: 'Off!', colour: C.danger, age: 0, life: 2.4 }; }
    if (e.type === 'top') { this.dust(this.climber.stop, 80, true); this.flash = { colour: C.amber, a: 0.35, decay: 1.2 }; this.banner = { text: 'Topped out', colour: C.amber, sub: this.route.name.toUpperCase(), age: 0, life: 3 }; }
    if (e.type === 'newMax') this.popups.push({ text: 'New max', sub: 'Over 100 %', colour: C.glacier, life: 2.2, age: 0 });
  }

  dust(stop, n, gold = false) {
    const r = this.rand;
    for (let i = 0; i < n; i++) {
      this.particles.push({ stop, dx: (r() - 0.5) * 0.12, dy: (r() - 0.5) * 0.12, vx: (r() - 0.5) * 0.5, vy: -r() * 0.7 + 0.1, life: 0.8 + r() * 1.2, age: 0, size: 0.4 + r() * 1.1, gold: gold && r() < 0.6 });
    }
  }

  update(dt, run, f, L) {
    const c = this.climber;
    this.force += (f - this.force) * (1 - Math.exp(-dt / 0.12));
    c.k = Math.min(1, c.k + dt / 0.9);
    c.shake = Math.max(0, c.shake - dt * 1.5);
    const ph = phaseAt(this.tl, run.t);
    const off = !run.inBand && ph.kind === 'hold' && !ph.hidden && ph.type !== 'dyno' && run.t - ph.start > TUNING.settle;
    if (off) c.shake = Math.max(c.shake, 0.6);
    // feet cut loose when grip runs low
    c.cut += ((run.grip < 0.35 && ph.kind === 'hold') ? 1 : -1) * dt * 3;
    c.cut = clamp(c.cut, 0, 1);
    const sp = L ? this.spacing(L) : 100;
    if (c.fallen) {
      // a lead fall: drop, catch on the rope with a little stretch and bounce, then swing
      c.fallT += dt;
      const target = sp * 1.5;
      c.fallV += ((target - c.fallY) * 60 - c.fallV * 5) * dt + (c.fallY < target * 0.6 ? 900 * dt : 0);
      c.fallY += c.fallV * dt;
      c.fallX = Math.sin(c.fallT * 3.2) * sp * 0.25 * Math.exp(-c.fallT * 0.8);
    }
    // chalk puff from the bag once per jug
    if (ph.kind === 'rest' && c.k >= 1 && run.t - ph.start > 0.7 && this.chalked !== ph.index && this.pose) {
      this.chalked = ph.index;
      const hip = add(this.pose.hip, 0, this.pose.U * 1.4);
      for (let i = 0; i < 22; i++) this.particles.push({ stop: 0, at: hip, dx: (this.rand() - 0.5) * 0.03, dy: (this.rand() - 0.5) * 0.02, vx: (this.rand() - 0.5) * 0.4, vy: -this.rand() * 0.5, life: 0.9 + this.rand() * 1.2, age: 0, size: 0.5 + this.rand() * 1.4 });
    }
    // flow: unbroken time in the band across holds (jugs pause it, slipping out ends it). Cosmetic.
    const fl = this.flow;
    if (ph.kind === 'hold' && !ph.hidden && ph.type !== 'dyno' && run.t - ph.start > TUNING.settle) {
      if (run.inBand) fl.t += dt;
      else if (fl.t > 0) { if (fl.level > 0) this.flowEvents.push({ type: 'flowLost' }); fl.t = 0; fl.level = 0; }
    }
    const lvl = Math.min(5, Math.floor(fl.t / 5));
    if (lvl > fl.level) { fl.level = lvl; fl.pulse = 1; this.flowEvents.push({ type: 'flow', level: lvl }); this.popups.push({ text: `Flow ×${lvl + 1}`, sub: 'Locked in', colour: C.amber, life: 1.4, age: 0 }); }
    fl.pulse = Math.max(0, fl.pulse - dt * 1.5);
    this.shakeAmp = Math.max(0, this.shakeAmp - dt * 4);
    if (this.banner) { this.banner.age += dt; if (this.banner.age > this.banner.life) this.banner = null; }
    const pos = lerp(c.from, c.stop, ease(c.k)) - c.fallY / sp;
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
  unit(L) { return L.u * (L.landscape ? 1.15 : 1.45); } // the climber is bigger in portrait, where the wall is tall
  stopXY(L, i) {
    const s = this.stops[i];
    const sp = this.spacing(L);
    const baseY = L.h * 0.36; // the climber's hands sit at this height on screen
    return { x: L.wall.x + L.wall.w * s.x, y: baseY - (i - this.cam) * sp };
  }
  feetAt(L, i) {
    const p = this.stopXY(L, i), U = this.unit(L), s = this.stops[i];
    if (i === 0) { const fy = p.y + this.spacing(L) * 1.3; return [{ x: p.x - U * 3, y: fy - U * 1.2 }, { x: p.x + U * 3, y: fy - U * 1.2 }]; }
    return [{ x: p.x - U * (4 + s.fx * 2), y: p.y + U * (21 + s.fy * 2) }, { x: p.x + U * (3.5 + s.fy * 2), y: p.y + U * (19.5 + s.fx * 2) }];
  }

  drawWall(g, L, run) {
    const { wall } = L;
    const sp = this.spacing(L), U = this.unit(L);
    const t = performance.now() / 1000;
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const scroll = this.cam * sp;
    g.save();
    g.beginPath();
    g.rect(0, 0, wall.w, L.h);
    g.clip();
    if (this.shakeAmp > 0.01) g.translate((Math.random() - 0.5) * this.shakeAmp * U, (Math.random() - 0.5) * this.shakeAmp * U);
    this.backdrop.drawBack(g, wall.w, L.h, scroll, t, dpr);

    // the cliff: painted once, tall enough for the whole route, scrolled with the camera
    const topIdx = this.stops.length + 3, botIdx = -5;
    const hgt = Math.ceil((topIdx - botIdx) * sp);
    if (!this.rock || this.rock.w !== wall.w || this.rock.hgt !== hgt || this.rock.dpr !== dpr) {
      this.rock = { w: wall.w, hgt, dpr, cv: paintCliff(this.theme, seedOf(this.route.id), wall.w, hgt, dpr) };
    }
    const rockTop = this.stopXY(L, 0).y - topIdx * sp;
    g.drawImage(this.rock.cv, 0, rockTop, wall.w, hgt);

    // ground: scree, grass and a couple of boulders at the foot of the route
    const floorY = this.stopXY(L, 0).y + sp * 1.3;
    if (floorY < L.h + 10) this.drawGround(g, L, floorY, U);

    // top anchor: two bolts and a chain
    const last = this.stopXY(L, this.stops.length - 1);
    const anchor = { x: last.x + U * 2, y: last.y - sp * 0.85 };
    this.drawAnchor(g, L, anchor);

    const c = this.climber;
    const here = c.stop;
    // footholds, then holds, then quickdraws
    this.stops.forEach((s, i) => {
      if (i === 0 || s.kind === 'start') return;
      const p = this.stopXY(L, i);
      if (p.y < -sp * 2 || p.y > L.h + sp * 2) return;
      for (const f of this.feetAt(L, i)) {
        g.fillStyle = this.theme.rock.dark;
        g.beginPath(); g.ellipse(f.x, f.y + U * 0.5, U * 1.3, U * 0.55, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = s.kind === 'hold' ? s.colour : '#8a8178';
        g.globalAlpha = 0.7;
        g.beginPath(); g.ellipse(f.x, f.y + U * 0.2, U * 1.1, U * 0.5, 0, Math.PI, Math.PI * 2); g.fill();
        g.globalAlpha = 1;
      }
    });
    this.stops.forEach((s, i) => {
      const p = this.stopXY(L, i);
      if (p.y < -sp || p.y > L.h + sp || s.kind === 'start') return;
      const state = i < here ? 'done' : i === here ? 'now' : 'next';
      if (s.kind === 'hold') this.drawHold(g, L, p, s, state, run);
      else this.drawJug(g, L, p, state);
    });
    const draws = this.draws(L);
    for (const d of draws) drawDraw(g, d, U * 0.9, d.clipped);

    // climber pose from the game state
    const ph = phaseAt(this.tl, run.t);
    const from = this.stopXY(L, c.from), to = this.stopXY(L, c.stop);
    const fallY = c.fallY, fallX = c.fallX;
    const pose = solvePose({
      U, t, k: c.k, lead: c.stop % 2 ? 'r' : 'l',
      from: add(from, fallX, fallY), to: add(to, fallX, fallY),
      fromFeet: this.feetAt(L, c.from).map((q) => add(q, fallX, fallY)), toFeet: this.feetAt(L, c.stop).map((q) => add(q, fallX, fallY)),
      f: this.force, pump: run.pump, resting: ph.kind !== 'hold', restAge: run.t - ph.start, restHand: ph.index % 2 ? 'l' : 'r',
      cut: c.cut > 0.5, fall: c.fallen, shake: c.shake, sunLeft: this.theme.sun.x < 0.5,
    });
    this.pose = pose;
    // rope: harness, down through every clipped draw, to the belayer below
    const clipped = draws.filter((d) => d.clipped).sort((a, b) => a.y - b.y);
    const rope = [add(pose.hip, 0, U * 0.2), ...clipped.map((d) => add(d, 0, U * 3.8)), { x: this.stopXY(L, 0).x - U * 6, y: floorY + sp * 3 }];
    drawRope(g, rope, U);
    drawClimber(g, pose);

    for (const pt of this.particles) {
      const p = this.stopXY(L, pt.stop);
      const k = 1 - pt.age / pt.life;
      g.globalAlpha = k * 0.85;
      g.fillStyle = pt.gold ? C.amber : C.chalk;
      g.beginPath();
      const px = pt.at ? pt.at.x : p.x, py = pt.at ? pt.at.y : p.y;
      g.arc(px + pt.dx * wall.w * 2, py + pt.dy * sp * 3, pt.size * L.u * (0.6 + k * 0.6), 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;

    this.backdrop.drawFront(g, wall.w, L.h, t, scroll);
    // vignette so the climber reads against the rock
    const vg = g.createRadialGradient(wall.w / 2, L.h * 0.42, Math.min(wall.w, L.h) * 0.35, wall.w / 2, L.h * 0.45, Math.max(wall.w, L.h) * 0.85);
    vg.addColorStop(0, 'rgba(10,10,14,0)');
    vg.addColorStop(1, 'rgba(10,10,14,0.7)');
    g.fillStyle = vg;
    g.fillRect(0, 0, wall.w, L.h);
    this.drawBanner(g, L);
    g.restore();

    this.drawMeters(g, L, run);
    this.drawPopups(g, L);
  }

  /** Bolts beside every other hold; clipped once the climber's hands are past them. */
  draws(L) {
    const U = this.unit(L), c = this.climber;
    const out = [];
    this.stops.forEach((s, i) => {
      if (s.kind !== 'hold' || s.index % 2) return;
      const p = this.stopXY(L, i);
      const side = s.x > 0.5 ? -1 : 1;
      out.push({ x: p.x + side * U * 5.5, y: p.y + U * 2.5, clipped: c.stop > i || (c.stop === i && c.k > 0.8) });
    });
    return out;
  }

  drawGround(g, L, y, U) {
    const w = L.wall.w;
    const [a, b] = this.theme.ground;
    const grad = g.createLinearGradient(0, y - U * 3, 0, y + L.h);
    grad.addColorStop(0, b);
    grad.addColorStop(1, a);
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(0, y + U * 2);
    for (let x = 0; x <= w; x += w / 16) g.lineTo(x, y + Math.sin(x * 0.07 + 1) * U * 1.2 - (x / w > 0.6 ? U * 2 : 0));
    g.lineTo(w, L.h + 400);
    g.lineTo(0, L.h + 400);
    g.closePath();
    g.fill();
    // boulders
    g.fillStyle = this.theme.rock.dark;
    [[0.12, 5], [0.82, 7], [0.9, 4]].forEach(([fx, s]) => { g.beginPath(); g.ellipse(w * fx, y + U * 1.5, U * s, U * s * 0.55, 0, Math.PI, Math.PI * 2); g.fill(); });
    // grass tufts
    g.strokeStyle = this.theme.rock.moss;
    g.lineWidth = 1.5;
    const r = rng(5);
    for (let i = 0; i < w / 14; i++) {
      const x = r() * w, h = U * (0.8 + r() * 1.6), lean = (r() - 0.5) * U;
      g.beginPath(); g.moveTo(x, y + U); g.quadraticCurveTo(x + lean * 0.3, y + U - h * 0.6, x + lean, y + U - h); g.stroke();
    }
  }

  drawAnchor(g, L, a) {
    const U = this.unit(L);
    g.fillStyle = '#9aa0a6';
    [[-1.6, 0], [1.6, 0.4]].forEach(([dx, dy]) => { g.beginPath(); g.arc(a.x + dx * U, a.y + dy * U, U * 0.7, 0, Math.PI * 2); g.fill(); });
    g.strokeStyle = '#c8ccd0';
    g.lineWidth = U * 0.35;
    g.beginPath(); g.moveTo(a.x - 1.6 * U, a.y); g.lineTo(a.x, a.y + U * 2.4); g.lineTo(a.x + 1.6 * U, a.y + 0.4 * U); g.stroke();
    g.beginPath(); g.arc(a.x, a.y + U * 3.1, U * 0.75, 0, Math.PI * 2); g.stroke();
  }

  drawBanner(g, L) {
    const b = this.banner;
    if (!b) return;
    const k = clamp(b.age / 0.5, 0, 1);
    const fade = b.age > b.life - 0.6 ? clamp((b.life - b.age) / 0.6, 0, 1) : 1;
    g.save();
    g.globalAlpha = fade;
    g.textAlign = 'center';
    const size = L.u * 13 * (1.4 - 0.4 * ease(k));
    g.font = `700 ${size}px 'Barlow Condensed', sans-serif`;
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillText(b.text, L.wall.w / 2 + 3, L.h * 0.2 + 4);
    g.fillStyle = b.colour;
    g.fillText(b.text, L.wall.w / 2, L.h * 0.2);
    if (b.sub) {
      g.font = `600 ${L.u * 4.5}px 'Barlow Condensed', sans-serif`;
      g.fillStyle = C.chalk;
      g.fillText(b.sub, L.wall.w / 2, L.h * 0.2 + L.u * 7);
    }
    g.restore();
  }

  drawHold(g, L, p, s, state, run) {
    const r = this.unit(L) * 2.8 * s.size;
    g.save();
    g.translate(p.x, p.y);
    if (state === 'now') {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 260);
      g.shadowColor = run.inBand ? C.ok : C.amber;
      g.shadowBlur = L.u * (3 + pulse * 3);
    } else {
      // a contact shadow on the rock, away from the light
      g.shadowColor = 'rgba(0,0,0,0.55)';
      g.shadowBlur = L.u * 1.2;
      g.shadowOffsetX = (this.theme.sun.x < 0.5 ? 1 : -1) * L.u * 0.7;
      g.shadowOffsetY = L.u * 0.8;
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
    const r = this.unit(L) * 3.5;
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
      const y = L.h * 0.86 - k * L.u * 8; // below the climber, so it never covers them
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
    const fl = this.flow;
    g.strokeStyle = fl.level ? C.amber : C.chalk;
    g.lineWidth = u * (0.9 + fl.level * 0.15);
    g.lineJoin = 'round';
    if (fl.level) { g.shadowColor = C.amber; g.shadowBlur = u * (1 + fl.level); }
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
    const puck = good ? (this.flow.level ? C.amber : C.ok) : holding ? C.danger : C.chalk;
    g.save();
    g.shadowColor = puck;
    g.shadowBlur = u * (4 + this.flow.level * 1.5 + this.flow.pulse * 8);
    g.fillStyle = puck;
    g.beginPath();
    g.arc(nowX, Y(f), u * (2.4 + this.flow.pulse * 1.6), 0, Math.PI * 2);
    g.fill();
    g.restore();
    this.drawFlow(g, T, u);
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

  /** Flow badge in the trace's top-right: level pips and progress to the next level. */
  drawFlow(g, T, u) {
    const fl = this.flow;
    if (fl.t <= 0.5 && !fl.level) return;
    const w = u * 22, h = u * 7;
    const x = T.x + T.w - w - u * 2, y = T.y + u * 2;
    g.save();
    g.fillStyle = 'rgba(0,0,0,0.45)';
    round(g, x, y, w, h, u * 2);
    g.fill();
    g.fillStyle = fl.level ? C.amber : C.muted;
    g.font = `700 ${u * 4}px 'Barlow Condensed', sans-serif`;
    g.fillText(fl.level ? `FLOW ×${fl.level + 1}` : 'FLOW', x + u * 2, y + u * 4.4);
    const prog = fl.level >= 5 ? 1 : (fl.t % 5) / 5;
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(x + u * 2, y + h - u * 1.6, w - u * 4, u * 0.7);
    g.fillStyle = C.amber;
    g.fillRect(x + u * 2, y + h - u * 1.6, (w - u * 4) * prog, u * 0.7);
    for (let i = 0; i < 5; i++) {
      g.fillStyle = i < fl.level ? C.amber : 'rgba(255,255,255,0.15)';
      g.beginPath(); g.arc(x + w - u * 2.5 - i * u * 2.2, y + u * 3, u * 0.7, 0, Math.PI * 2); g.fill();
    }
    g.restore();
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
