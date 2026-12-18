// Scenery behind and around the climb: sky, parallax ridges, fog, light, the cliff and the ground.
// Static layers are painted once to offscreen canvases; only cheap overlays are drawn each frame.

export const THEMES = {
  // warm evening light, sandstone
  quarry: {
    sky: ['#1d1530', '#5e3350', '#d9774f', '#ffc47a'],
    sun: { x: 0.82, y: 0.78, r: 0.075, colour: '#fff0c8', glow: 'rgba(255,170,90,0.55)' },
    ridges: ['#a0587a', '#6e3a5a', '#45263f'],
    fog: [255, 196, 150],
    rock: { base: '#6a4b38', light: '#a77b55', dark: '#2a1d16', lichen: '#8d9a52', moss: '#4f5f2c' },
    rim: 'rgba(255,190,120,0.55)',
    ground: ['#2b2019', '#3c2d22'],
    grade: 'rgba(255,140,60,0.07)',
    stars: 0,
  },
  // cold blue dusk, slate
  gully: {
    sky: ['#060d18', '#10223a', '#2c4a6c', '#8aa7c4'],
    sun: { x: 0.2, y: 0.8, r: 0.05, colour: '#eef4ff', glow: 'rgba(150,185,255,0.4)' },
    ridges: ['#4d6787', '#33475f', '#1f2d3e'],
    fog: [175, 205, 240],
    rock: { base: '#3d4652', light: '#6f7f92', dark: '#151a21', lichen: '#7d9b86', moss: '#3e5a48' },
    rim: 'rgba(170,200,255,0.5)',
    ground: ['#141a21', '#1e2730'],
    grade: 'rgba(70,130,255,0.07)',
    stars: 40,
  },
  // the weekly route: night, granite under a big moon
  night: {
    sky: ['#03040b', '#0a0d24', '#1e1b44', '#4b2e5c'],
    sun: { x: 0.75, y: 0.3, r: 0.06, colour: '#f4f1ff', glow: 'rgba(190,170,255,0.4)' },
    ridges: ['#3f2f63', '#2a2047', '#17132d'],
    fog: [190, 170, 255],
    rock: { base: '#45434d', light: '#7c7a8c', dark: '#141319', lichen: '#8d86a8', moss: '#3d3a52' },
    rim: 'rgba(200,190,255,0.5)',
    ground: ['#121119', '#1c1a26'],
    grade: 'rgba(120,90,255,0.08)',
    stars: 140,
  },
};

export function themeFor(route) {
  if (route.weekly) return THEMES.night;
  return (route.crag === 'gully' || /^g/.test(route.id)) ? THEMES.gully : THEMES.quarry;
}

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
const canvas = (w, h) => (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }));
const hex = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const mix = (a, b, k) => { const x = hex(a), y = hex(b); return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(',')})`; };

/** A 1-D ridgeline by midpoint displacement: n+1 heights in 0..1. */
function ridge(r, n, rough) {
  const pts = new Array(n + 1).fill(0);
  pts[0] = r(); pts[n] = r();
  for (let step = n; step > 1; step /= 2) {
    const amp = rough * (step / n);
    for (let i = step / 2; i < n; i += step) pts[i] = (pts[i - step / 2] + pts[i + step / 2]) / 2 + (r() - 0.5) * amp;
  }
  return pts;
}

export class Backdrop {
  constructor(theme, seed) {
    this.th = theme;
    this.seed = seed;
    this.size = null;
    const r = rng(seed + 3);
    this.stars = Array.from({ length: theme.stars }, () => ({ x: r(), y: r() * 0.7, s: 0.3 + r() * 1.1, tw: r() * 6 }));
    this.birds = [];
    this.motes = Array.from({ length: 26 }, () => ({ x: r(), y: r(), v: 0.004 + r() * 0.01, s: 0.5 + r() * 1.4, ph: r() * 6 }));
    this.nextBird = 3 + r() * 6;
    this.r = r;
  }

  /** Paint the sky and ridge layers for this size. Ridges are taller than the screen so they can scroll. */
  build(w, h, dpr) {
    this.size = { w, h, dpr };
    const th = this.th;
    const r = rng(this.seed + 7);
    this.layers = th.ridges.map((colour, i) => {
      const lh = Math.ceil(h * (0.55 + i * 0.12));
      const cv = canvas(Math.ceil(w * dpr), Math.ceil(lh * dpr));
      const g = cv.getContext('2d');
      g.scale(dpr, dpr);
      const pts = ridge(r, 64, 0.9 - i * 0.15);
      const top = lh * (0.18 + i * 0.12);
      const amp = lh * (0.35 - i * 0.06);
      // atmospheric perspective: far ridges fade into the horizon colour
      const far = 1 - i / (th.ridges.length);
      const grad = g.createLinearGradient(0, top, 0, lh);
      grad.addColorStop(0, mix(colour, th.sky[3], far * 0.35));
      grad.addColorStop(1, mix(colour, th.sky[1], 0.25));
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(0, lh);
      pts.forEach((p, k) => g.lineTo((k / 64) * w, top + (1 - p) * amp));
      g.lineTo(w, lh);
      g.closePath();
      g.fill();
      // a lit edge on the side facing the sun
      g.strokeStyle = `rgba(${th.fog.join(',')},${0.18 - i * 0.04})`;
      g.lineWidth = 1.2;
      g.beginPath();
      pts.forEach((p, k) => (k ? g.lineTo((k / 64) * w, top + (1 - p) * amp) : g.moveTo(0, top + (1 - p) * amp)));
      g.stroke();
      // a few pines on the nearest ridge
      if (i === th.ridges.length - 1) {
        g.fillStyle = mix(colour, '#000000', 0.25);
        for (let k = 0; k < w / 9; k++) {
          const x = r() * w;
          const p = pts[Math.round((x / w) * 64)];
          const y = top + (1 - p) * amp + 2;
          const s = 4 + r() * 9;
          g.beginPath();
          g.moveTo(x, y - s * 2.2);
          g.lineTo(x + s * 0.6, y + 1);
          g.lineTo(x - s * 0.6, y + 1);
          g.closePath();
          g.fill();
        }
      }
      return { cv, h: lh, rate: 0.04 + i * 0.07 };
    });
  }

  /** Sky, sun, stars, ridges, fog and birds. `scroll` is how far the camera has climbed, in px. */
  drawBack(g, w, h, scroll, t, dpr) {
    if (!this.size || this.size.w !== w || this.size.h !== h || this.size.dpr !== dpr) this.build(w, h, dpr);
    const th = this.th;
    const sky = g.createLinearGradient(0, 0, 0, h);
    th.sky.forEach((c, i) => sky.addColorStop(i / (th.sky.length - 1), c));
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    for (const s of this.stars) {
      g.globalAlpha = 0.35 + 0.5 * (0.5 + 0.5 * Math.sin(t * 1.3 + s.tw));
      g.fillStyle = '#ffffff';
      g.fillRect(s.x * w, s.y * h, s.s, s.s);
    }
    g.globalAlpha = 1;
    // the sun (or moon) and its glow
    const sx = th.sun.x * w, sy = th.sun.y * h + scroll * 0.02;
    const R = th.sun.r * Math.min(w, h) * 2.2;
    const glow = g.createRadialGradient(sx, sy, 0, sx, sy, R * 5);
    glow.addColorStop(0, th.sun.glow);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
    g.fillStyle = th.sun.colour;
    g.beginPath();
    g.arc(sx, sy, R * 0.45, 0, Math.PI * 2);
    g.fill();
    this.drawBirds(g, w, h, t);
    // ridges scroll down slowly as you climb (parallax)
    this.layers.forEach((L, i) => {
      const y = h - L.h + h * 0.08 + scroll * L.rate;
      g.drawImage(L.cv, 0, y, w, L.h);
      // fog band at the foot of each ridge
      const fy = y + L.h * (0.45 + 0.04 * Math.sin(t * 0.2 + i));
      const fog = g.createLinearGradient(0, fy - h * 0.12, 0, fy + h * 0.12);
      fog.addColorStop(0, `rgba(${th.fog.join(',')},0)`);
      fog.addColorStop(0.5, `rgba(${th.fog.join(',')},${0.13 - i * 0.025})`);
      fog.addColorStop(1, `rgba(${th.fog.join(',')},0)`);
      g.fillStyle = fog;
      g.fillRect(0, fy - h * 0.12, w, h * 0.24);
    });
    this.drawRays(g, w, h, t, scroll);
  }

  drawBirds(g, w, h, t) {
    if (t > this.nextBird) {
      const n = 2 + Math.floor(this.r() * 4);
      const dir = this.r() < 0.5 ? 1 : -1;
      const y = h * (0.12 + this.r() * 0.3);
      for (let i = 0; i < n; i++) this.birds.push({ x: dir > 0 ? -0.05 - i * 0.03 : 1.05 + i * 0.03, y: y + (i % 2) * 8 + i * 3, dir, ph: this.r() * 6, v: 0.025 + this.r() * 0.01, born: t });
      this.nextBird = t + 8 + this.r() * 12;
    }
    g.strokeStyle = 'rgba(20,15,25,0.7)';
    g.lineWidth = 1.4;
    g.lineCap = 'round';
    for (const b of this.birds) {
      const x = (b.x + b.dir * b.v * (t - b.born)) * w;
      const flap = Math.sin(t * 9 + b.ph) * 3;
      g.beginPath();
      g.moveTo(x - 5, b.y - flap);
      g.quadraticCurveTo(x - 2, b.y - 2, x, b.y);
      g.quadraticCurveTo(x + 2, b.y - 2, x + 5, b.y - flap);
      g.stroke();
    }
    this.birds = this.birds.filter((b) => { const x = b.x + b.dir * b.v * (t - b.born); return x > -0.2 && x < 1.2; });
  }

  /** God rays from the sun, behind the cliff. */
  drawRays(g, w, h, t, scroll) {
    const th = this.th;
    const sx = th.sun.x * w, sy = th.sun.y * h + scroll * 0.02;
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 5; i++) {
      const a = Math.PI * (1.05 + i * 0.12) + Math.sin(t * 0.07 + i) * 0.05 + (th.sun.x < 0.5 ? -0.5 : 0);
      const spread = 0.035 + (i % 2) * 0.02;
      const len = Math.max(w, h) * 1.6;
      const grad = g.createLinearGradient(sx, sy, sx + Math.cos(a) * len, sy + Math.sin(a) * len);
      grad.addColorStop(0, `rgba(${th.fog.join(',')},0.08)`);
      grad.addColorStop(1, `rgba(${th.fog.join(',')},0)`);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(sx, sy);
      g.lineTo(sx + Math.cos(a - spread) * len, sy + Math.sin(a - spread) * len);
      g.lineTo(sx + Math.cos(a + spread) * len, sy + Math.sin(a + spread) * len);
      g.closePath();
      g.fill();
    }
    g.restore();
  }

  /** Light over everything: drifting motes and a colour grade. */
  drawFront(g, w, h, t, scroll) {
    const th = this.th;
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (const m of this.motes) {
      const x = ((m.x + Math.sin(t * 0.3 + m.ph) * 0.02) % 1) * w;
      const y = (((m.y - t * m.v) % 1) + 1) % 1 * h;
      g.globalAlpha = 0.25 + 0.25 * Math.sin(t * 1.7 + m.ph);
      g.fillStyle = `rgb(${th.fog.join(',')})`;
      g.beginPath();
      g.arc(x, y, m.s, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    g.fillStyle = th.grade;
    g.fillRect(0, 0, w, h);
  }
}

/**
 * The cliff face, painted once: a ragged buttress with facets, cracks, lichen, moss and light from
 * the sun's side. Transparent outside the face so the sky shows round its edges.
 */
export function paintCliff(theme, seed, w, hgt, dpr) {
  const cv = canvas(Math.ceil(w * dpr), Math.ceil(hgt * dpr));
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  const r = rng(seed + 11);
  const R = theme.rock;
  const leftPts = ridge(r, 32, 0.6), rightPts = ridge(r, 32, 0.6);
  const edgeL = (k) => w * (0.06 + leftPts[k] * 0.1), edgeR = (k) => w * (0.84 + rightPts[k] * 0.1);
  const face = new Path2D();
  face.moveTo(edgeL(0), 0);
  for (let k = 0; k <= 32; k++) face.lineTo(edgeL(k), (k / 32) * hgt);
  for (let k = 32; k >= 0; k--) face.lineTo(edgeR(k), (k / 32) * hgt);
  face.closePath();
  // the shadow the buttress casts on the air behind it reads as depth
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.55)';
  g.shadowBlur = 24;
  g.fillStyle = R.base;
  g.fill(face);
  g.restore();
  g.save();
  g.clip(face);
  const side = theme.sun.x > 0.5 ? 1 : 0;
  const light = g.createLinearGradient(0, 0, w, 0);
  light.addColorStop(side ? 0 : 1, R.dark);
  light.addColorStop(0.55, R.base);
  light.addColorStop(side ? 1 : 0, R.light);
  g.fillStyle = light;
  g.fillRect(0, 0, w, hgt);
  // facets: overlapping polygons, lit on the sun side and shadowed on the other
  const n = (w * hgt) / 1800;
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * hgt, s = 14 + r() * 70;
    const pts = [];
    const m = 4 + Math.floor(r() * 3);
    for (let k = 0; k < m; k++) {
      const a = (k / m) * Math.PI * 2 + r() * 0.6;
      pts.push([x + Math.cos(a) * s * (0.6 + r() * 0.6), y + Math.sin(a) * s * (0.35 + r() * 0.45)]);
    }
    g.beginPath();
    pts.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py)));
    g.closePath();
    const lit = r();
    g.fillStyle = lit < 0.35 ? R.light : lit < 0.7 ? R.base : R.dark;
    g.globalAlpha = 0.12 + r() * 0.2;
    g.fill();
    // top edge catches the light, bottom edge holds a shadow
    g.globalAlpha = 0.25;
    g.strokeStyle = R.light;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(pts[m - 1][0], pts[m - 1][1]);
    g.lineTo(pts[0][0], pts[0][1]);
    g.stroke();
    g.strokeStyle = R.dark;
    g.beginPath();
    g.moveTo(pts[1][0], pts[1][1]);
    g.lineTo(pts[2][0], pts[2][1]);
    g.stroke();
  }
  // horizontal bedding lines
  g.globalAlpha = 0.18;
  g.strokeStyle = R.dark;
  for (let y = r() * 60; y < hgt; y += 40 + r() * 90) {
    g.lineWidth = 1 + r() * 2;
    g.beginPath();
    let x = 0, yy = y;
    g.moveTo(x, yy);
    while (x < w) { x += 10 + r() * 30; yy += (r() - 0.5) * 6; g.lineTo(x, yy); }
    g.stroke();
  }
  // cracks
  g.globalAlpha = 0.6;
  for (let i = 0; i < hgt / 160; i++) {
    let x = w * (0.15 + r() * 0.7), y = r() * hgt;
    g.lineWidth = 1 + r() * 2.5;
    g.strokeStyle = R.dark;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 10; k++) { x += (r() - 0.5) * 22; y += 8 + r() * 22; g.lineTo(x, y); }
    g.stroke();
  }
  // lichen and moss in clumps
  for (let i = 0; i < hgt / 25; i++) {
    const x = r() * w, y = r() * hgt, k = 3 + Math.floor(r() * 8);
    g.fillStyle = r() < 0.6 ? R.lichen : R.moss;
    g.globalAlpha = 0.25 + r() * 0.3;
    for (let j = 0; j < k; j++) { g.beginPath(); g.arc(x + (r() - 0.5) * 14, y + (r() - 0.5) * 8, 0.8 + r() * 2.6, 0, Math.PI * 2); g.fill(); }
  }
  g.globalAlpha = 1;
  // ambient occlusion along the edges, a rim of light on the sun side
  g.lineWidth = 34;
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.filter = 'blur(10px)';
  g.stroke(face);
  g.filter = 'none';
  g.restore();
  g.save();
  g.lineWidth = 2;
  g.strokeStyle = theme.rim;
  g.beginPath();
  for (let k = 0; k <= 32; k++) { const x = side ? edgeR(k) : edgeL(k); const y = (k / 32) * hgt; k ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.stroke();
  g.restore();
  return cv;
}
