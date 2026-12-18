// The climb in 3D: a Portland-style limestone sea cliff, a rigged climber and a chase camera.
// There's no force band. Your pull drives the climber up the wall: on target they move, off
// target they stall and lose grip. The only gauge is a ring around the hands. Rules live in
// rules.js; this file only draws them. Same interface as draw.js's Scene, so game.js can fall back
// to the 2D scene if WebGL isn't there.
import * as THREE from './vendor/three.module.min.js';
import { Rig3D } from './rig3d.js';
import { rockMaterial } from './rock.js';
import { phaseAt, targetAt, isHidden, TUNING, HOLD_TYPES } from './rules.js';
import { solvePose } from './climber.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (dt, tau) => 1 - Math.exp(-dt / tau);
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const UI = { chalk: '#f4efe6', amber: '#ffb21e', cold: '#7cc8ff', hot: '#ff5a4e', ok: '#62d69e', muted: 'rgba(244,239,230,0.55)' };
const TYPE_COLOURS = { edge: '#ff8a3d', crimp: '#ff5d6c', sloper: '#62d69e', blind: '#b38cff', dyno: '#ffd23d', match: '#5fd4d8' };
const FONT = "'Barlow Condensed', sans-serif";

// ---- noise for the rock --------------------------------------------------------------------------
function hash(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + s * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(hash(xi, yi, s), hash(xi + 1, yi, s), u), lerp(hash(xi, yi + 1, s), hash(xi + 1, yi + 1, s), u), v);
}
function fbm(x, y, s, oct = 4) {
  let a = 0, amp = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { a += amp * vnoise(x * f, y * f, s + i * 17); f *= 2.03; amp *= 0.5; }
  return a;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const seedOf = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

// ---- one renderer for the whole session (phones run out of WebGL contexts if we make one per climb)
let shared = null;
export function webglOK() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}
export function renderer() {
  if (shared) return shared;
  const canvas = document.createElement('canvas');
  canvas.id = 'world';
  canvas.hidden = true;
  document.body.prepend(canvas);
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 0.92;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  shared = { r, canvas };
  return shared;
}
export const worldCanvas = () => shared?.canvas || null;

// a soft round dot for chalk and dust
let dotTex = null;
function dotTexture() {
  if (dotTex) return dotTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.4, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  dotTex = new THREE.CanvasTexture(c);
  return dotTex;
}

// ---- the wall ------------------------------------------------------------------------------------
// Portland limestone is horizontally bedded: pale cream rock in beds about a metre and a half deep,
// each with a small lip, grey water streaks and patches of orange lichen. z is out of the wall.
function makeWallZ(seed, bend = true) {
  return (x, y) => {
    const near = clamp(Math.abs(x) / 3, 0, 1); // the line itself is kept fairly smooth so limbs don't sink into it
    const s = y / 1.6 + (fbm(x * 0.12, y * 0.05, seed) - 0.5) * 0.9;
    const fr = s - Math.floor(s);
    const bed = 0.12 * fr + (fr > 0.94 ? -0.12 * (fr - 0.94) / 0.06 : 0);
    const rough = (fbm(x * 0.45, y * 0.45, seed + 3) - 0.5) * lerp(0.22, 0.9, near) + (fbm(x * 2.2, y * 2.2, seed + 9) - 0.5) * 0.06;
    const bay = bend ? 0.006 * x * x : 0; // the cliff bends forward on both sides, so the shot is framed
    return bed + rough + bay;
  };
}

function rockColour(x, y, z, seed, top) {
  const n = fbm(x * 0.3, y * 0.3, seed + 21);
  const s = y / 1.6 + (fbm(x * 0.12, y * 0.05, seed) - 0.5) * 0.9;
  const fr = s - Math.floor(s);
  let r = 0.72 + (n - 0.5) * 0.26, g = 0.67 + (n - 0.5) * 0.24, b = 0.57 + (n - 0.5) * 0.2;
  // the underside of each bed's lip is darker
  if (fr > 0.9) { const k = (fr - 0.9) * 4; r -= k * 0.28; g -= k * 0.28; b -= k * 0.24; }
  // grey water streaks run down from the top
  const streak = fbm(x * 1.1, y * 0.05, seed + 33);
  if (streak > 0.56) { const k = clamp((streak - 0.56) * 4, 0, 0.5); r -= k * 0.35; g -= k * 0.33; b -= k * 0.28; }
  // orange and black lichen
  const lich = fbm(x * 0.7 + 40, y * 0.7, seed + 41);
  if (lich > 0.64) { const k = clamp((lich - 0.64) * 5, 0, 0.7); r = lerp(r, 0.86, k); g = lerp(g, 0.52, k); b = lerp(b, 0.18, k); }
  if (y > top - 3 && fbm(x * 0.9, y * 0.9, seed + 51) > 0.6) { r *= 0.55; g *= 0.55; b *= 0.55; }
  // a green tint near the foot of the cliff
  if (y < 1.5) { const k = (1.5 - y) / 2.5; g += k * 0.06; r -= k * 0.08; }
  return [clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1)];
}

// A curve through a polyline, evenly by index (the points are already dense)
class PolyCurve extends THREE.Curve {
  constructor() { super(); this.pts = []; }
  getPoint(u, out = new THREE.Vector3()) {
    const n = this.pts.length - 1;
    const f = Math.min(n - 1e-6, Math.max(0, u * n));
    const i = Math.floor(f);
    return out.lerpVectors(this.pts[i], this.pts[i + 1], f - i);
  }
}

export class World {
  // opts.cliff: the real face from PortlandView.cliff(), to climb the actual rock with the island round it
  constructor(route, run, opts = {}) {
    this.route = route;
    this.run = run;
    this.tl = run.tl;
    const seed = seedOf(route.id);
    this.seed = seed;
    this.rand = rng(seed);
    this.real = opts.cliff || null;
    window.__world = this; // for poking at in the console
    // on the real cliff, the LIDAR face plus a little fine relief of beds and edges near the line
    this.fineZ = makeWallZ(seed % 1000, !this.real);
    this.wallZ = this.real ? (x, y) => this.real.depth(x, y) + this.fineZ(x, y) * 0.6 : this.fineZ;
    this.flowEvents = [];
    this.top = Math.max(0.8, Math.max(...route.holds.map((h) => Math.max(h.from, h.to ?? h.from) + (h.wave || 0) + (h.type === 'sloper' ? HOLD_TYPES.sloper.drift : 0) + (h.type === 'dyno' ? 0.08 : 0))) + 0.2);
    this.buildRoute();
    this.gl = renderer();
    this.scene = new THREE.Scene();
    this.camera = this.real ? new THREE.PerspectiveCamera(62, 0.5, 0.1, 40000) : new THREE.PerspectiveCamera(62, 0.5, 0.05, 900);
    this.disposables = [];
    this.buildWorld();
    this.buildClimber();
    this.buildParticles();
    // climber and game state
    this.pos = 0; // position along the hand holds (a float: whole numbers are on a hold)
    this.vis = 0; // the hold the climber is actually on: it moves in committed moves, not a glide
    this.vel = 0; // how fast the body is moving along the holds
    this.sw = { x: 0, z: 0, vx: 0, vz: 0 }; // the body's swing after each latch, a damped spring
    this.lastRunT = 0;
    this.force = 0;
    this.shake = 0;
    this.shakeAmp = 0;
    this.cut = 0;
    this.fall = null;
    this.topped = 0;
    this.lockPulse = 0;
    this.stuckPulse = 0;
    this.chalked = -1;
    this.flow = { t: 0, level: 0, pulse: 0 };
    this.popups = [];
    this.banner = null;
    this.flash = null;
    this.offFor = 0;
    this.ringA = 0;
    this.clock = 0;
    this.camPos = null;
    this.camLook = null;
    this.intro = 0;
  }

  // ---- the line: hand holds, footholds, jugs and bolts ---------------------------------------------
  buildRoute() {
    const r = this.rand;
    const pts = [{ x: 0, y: 2.0, kind: 'start' }];
    this.sections = [];
    let x = 0, y = 2.0;
    this.route.holds.forEach((h, i) => {
      const type = h.type || 'edge';
      const m = type === 'dyno' ? 1 : clamp(Math.round(h.secs / 2.3), 2, 7);
      const a = pts.length - 1;
      for (let j = 0; j < m; j++) {
        y += type === 'dyno' ? 1.25 : 0.42 + r() * 0.08;
        x = clamp(x + (r() - 0.5) * 0.5, -0.9, 0.9);
        pts.push({ x: x + (j % 2 ? 0.12 : -0.12), y, kind: 'hold', type, section: i });
      }
      y += 0.45;
      x = clamp(x + (r() - 0.5) * 0.4, -0.8, 0.8);
      pts.push({ x, y, kind: i < this.route.holds.length - 1 ? 'jug' : 'anchor', section: i });
      this.sections.push({ a, m, b: pts.length - 1, p: 0, type });
    });
    if (this.real) {
      // stretch the moves so the climb tops out at the real height of this bit of cliff
      const k = clamp((this.real.H - 1.2 - 2) / (y - 2), 0.75, 2.2);
      for (const p of pts) p.y = 2 + (p.y - 2) * k;
      y = 2 + (y - 2) * k;
    }
    for (const p of pts) p.z = this.wallZ(p.x, p.y);
    this.pts = pts;
    this.topY = y;
    this.cliffTop = y + 2.2;
    // bolts every couple of metres, just right of the line
    this.bolts = [];
    for (let by = 3.2; by < y - 0.6; by += 2.1 + r() * 0.5) {
      const near = pts.reduce((best, p) => (Math.abs(p.y - by) < Math.abs(best.y - by) ? p : best), pts[0]);
      const bx = near.x + 0.38;
      this.bolts.push({ x: bx, y: by, z: this.wallZ(bx, by), clipped: false });
    }
  }

  feetFor(i) {
    const p = this.pts[i];
    const fy = Math.max(0.12, p.y - 1.36);
    return [{ x: p.x - 0.19, y: fy }, { x: p.x + 0.2, y: fy + 0.1 }];
  }

  // ---- the place ---------------------------------------------------------------------------------
  buildWorld() {
    const S = this.scene;
    const top = this.cliffTop;
    const sky = { zenith: new THREE.Color('#3f78c4'), horizon: new THREE.Color('#f3d9b2'), sun: new THREE.Color('#fff1d0') };
    S.fog = new THREE.Fog(sky.horizon.clone().lerp(new THREE.Color('#bcd3e8'), 0.5), 40, 260);
    this.sunDir = new THREE.Vector3(-0.45, 0.38, 0.8).normalize();
    // on the real cliff the island draws the sky, sea and haze, and the sun comes from where it is there
    if (this.real) { S.fog = null; this.sunDir.copy(this.real.sunDir); }

    // sky dome with a soft sun glow
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { zen: { value: sky.zenith }, hor: { value: sky.horizon }, sunC: { value: sky.sun }, sunD: { value: this.sunDir } },
      vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 zen; uniform vec3 hor; uniform vec3 sunC; uniform vec3 sunD; varying vec3 vD;
        void main(){ float h = clamp(vD.y, -0.2, 1.0); vec3 c = mix(hor, zen, pow(max(h,0.0), 0.55));
        if (h < 0.0) c = mix(hor, vec3(0.16,0.33,0.42), clamp(-h*6.0,0.0,1.0));
        float s = max(dot(normalize(vD), sunD), 0.0); c += sunC * (pow(s, 400.0) * 1.5 + pow(s, 12.0) * 0.25);
        gl_FragColor = vec4(c, 1.0); }`,
    });
    const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 16), skyMat);
    if (!this.real) S.add(skyMesh);
    this.keep(skyMesh);

    // light: low afternoon sun over the sea onto the west-facing cliff
    // (on the real cliff, the island's light, so the climb's rock and the island's match)
    const hemi = this.real ? new THREE.HemisphereLight('#c3daf7', '#5f5a45', 1.0) : new THREE.HemisphereLight('#b9d3f5', '#6d5f48', 0.75);
    S.add(hemi);
    const sun = this.real ? new THREE.DirectionalLight('#ffe0b8', 2.6) : new THREE.DirectionalLight('#ffd6a0', 2.3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = -2.2; sc.right = 2.2; sc.top = 2.4; sc.bottom = -2.4; sc.near = 0.5; sc.far = 30;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.02;
    S.add(sun, sun.target);
    this.sun = sun;

    // the cliff: made up, or on the real cliff a detailed skin over the LIDAR face round the line,
    // fading back into the island's own rock at its edges
    const real = this.real, W = real ? 26 : 64, y0 = -1.5, H = (real ? real.H + 3 : top) - y0, sx = real ? 104 : 128, sy = Math.ceil(H * 2.6);
    const geo = new THREE.PlaneGeometry(W, H, sx, sy);
    geo.translate(0, H / 2 + y0, 0);
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const edge = (x, y) => Math.max(smooth(8, 13, Math.abs(x)), smooth(real.H, real.H + 3, y), smooth(0, y0, y));
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i);
      let z;
      if (real) { const e = edge(x, y); z = real.depth(x, y) + this.fineZ(x, y) * 0.6 * (1 - e) - e * 0.8; }
      else {
        z = this.wallZ(x, y);
        // the top lip rolls back into the grass
        if (y > top - 0.6) z -= (y - (top - 0.6)) * 1.4;
      }
      pos.setZ(i, z);
      const [r, g, b] = rockColour(x, y, z, this.seed % 1000, real ? real.H : top);
      col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const cliff = new THREE.Mesh(geo, real ? rockMaterial({ vertexColors: true, toWorld: real.matrix, bump: 1 }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true }));
    cliff.receiveShadow = true;
    S.add(cliff);
    this.keep(cliff);
    if (!real) this.buildCove(W, top);
    this.buildHolds();
  }

  // the made-up crag's surroundings: grass on top, the boulder slope and the sea
  buildCove(W, top) {
    const S = this.scene;
    // grass on top, running back inland
    const grassG = new THREE.PlaneGeometry(W, 60, 64, 24);
    grassG.rotateX(-Math.PI / 2);
    grassG.translate(0, top - 0.1, -30 + 0.2);
    const gp = grassG.attributes.position, gc = new Float32Array(gp.count * 3);
    for (let i = 0; i < gp.count; i++) {
      const x = gp.getX(i), z = gp.getZ(i);
      gp.setY(i, gp.getY(i) + fbm(x * 0.1, z * 0.1, 5) * 1.6 + 0.006 * x * x);
      gp.setZ(i, z + 0.006 * x * x - 0.9);
      const n = fbm(x * 0.4, z * 0.4, 7);
      gc[i * 3] = 0.36 + n * 0.12; gc[i * 3 + 1] = 0.5 + n * 0.12; gc[i * 3 + 2] = 0.24 + n * 0.06;
    }
    grassG.setAttribute('color', new THREE.BufferAttribute(gc, 3));
    grassG.computeVertexNormals();
    const grass = new THREE.Mesh(grassG, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }));
    grass.receiveShadow = true;
    S.add(grass);
    this.keep(grass);

    // the boulder slope under the cliff, down to the sea
    const slopeG = new THREE.PlaneGeometry(W, 34, 64, 30);
    slopeG.rotateX(-Math.PI / 2);
    const sp = slopeG.attributes.position, scol = new Float32Array(sp.count * 3);
    for (let i = 0; i < sp.count; i++) {
      const x = sp.getX(i), z = sp.getZ(i) + 17; // 0 at the cliff foot, 34 at the water
      const k = z / 34;
      const y = -Math.pow(k, 1.3) * 16 + (fbm(x * 0.5, z * 0.5, 13) - 0.5) * 1.2 * k + (z < 0.5 ? 0.1 : 0);
      sp.setXYZ(i, x, y, z + this.wallZ(x, 0) - 0.1);
      const n = fbm(x * 0.6, z * 0.6, 17);
      const g0 = k > 0.85 ? 0.42 : 0.5;
      scol[i * 3] = g0 + n * 0.14; scol[i * 3 + 1] = g0 + 0.02 + n * 0.16; scol[i * 3 + 2] = g0 - 0.08 + n * 0.1;
    }
    slopeG.setAttribute('color', new THREE.BufferAttribute(scol, 3));
    slopeG.computeVertexNormals();
    const slope = new THREE.Mesh(slopeG, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }));
    slope.receiveShadow = true;
    S.add(slope);
    this.keep(slope);
    // boulders
    const bGeo = new THREE.IcosahedronGeometry(1, 0);
    const bMat = new THREE.MeshStandardMaterial({ color: '#cfc4ad', roughness: 0.95, flatShading: true });
    const r = rng(this.seed + 5);
    const boulders = new THREE.InstancedMesh(bGeo, bMat, 70);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < 70; i++) {
      const z = 2 + r() * 28, x = (r() - 0.5) * 50, k = z / 34;
      const s = 0.3 + r() * r() * 1.8;
      q.setFromEuler(e.set(r() * 3, r() * 3, r() * 3));
      m4.compose(new THREE.Vector3(x, -Math.pow(k, 1.3) * 16 + s * 0.3, z + this.wallZ(x, 0)), q, new THREE.Vector3(s, s * (0.6 + r() * 0.4), s));
      boulders.setMatrixAt(i, m4);
    }
    boulders.castShadow = boulders.receiveShadow = true;
    S.add(boulders);
    this.keep(boulders, bGeo, bMat);

    // the sea, gently moving
    const seaG = new THREE.PlaneGeometry(700, 700, 90, 90);
    seaG.rotateX(-Math.PI / 2);
    seaG.translate(0, -15.5, 340);
    this.seaBase = Float32Array.from(seaG.attributes.position.array);
    const sea = new THREE.Mesh(seaG, new THREE.MeshStandardMaterial({ color: '#2a7590', roughness: 0.28, metalness: 0.15, flatShading: true }));
    S.add(sea);
    this.sea = sea;
    this.keep(sea);
  }

  buildHolds() {
    const S = this.scene;
    // holds: rock-coloured, chalked, with a tint of the hold type so the line reads from below
    const holdGeo = new THREE.DodecahedronGeometry(1, 0);
    this.holdMeshes = [];
    if (this.real) {
      // On real rock the holds are the rock's own features: shallow lips and edges in the same stone,
      // barely proud of the face, so the line reads as natural rock. Chalk marks show where hands go.
      const stone = rockMaterial({ toWorld: this.real.matrix, bump: 1 });
      const lip = (x, y, w, h, d) => {
        const m = new THREE.Mesh(holdGeo, stone);
        m.scale.set(w, h, d);
        m.position.set(x, y - h * 0.6, this.wallZ(x, y) - d * 0.35);
        m.rotation.set(0.15, (this.rand() - 0.5) * 0.4, (this.rand() - 0.5) * 0.25);
        m.castShadow = m.receiveShadow = true;
        S.add(m);
        this.keep(m);
        return m;
      };
      for (const p of this.pts) {
        const big = p.kind !== 'hold';
        const w = big ? 0.3 : p.type === 'crimp' ? 0.16 : p.type === 'sloper' ? 0.2 : 0.2;
        this.holdMeshes.push(lip(p.x, p.y, w + this.rand() * 0.1, big ? 0.06 : 0.035, big ? 0.09 : p.type === 'crimp' ? 0.04 : 0.06));
      }
      for (let i = 0; i < this.pts.length; i++) for (const f of this.feetFor(i)) lip(f.x, f.y, 0.1 + this.rand() * 0.06, 0.03, 0.05);
      const chalk = new THREE.SpriteMaterial({ map: dotTexture(), color: '#ffffff', transparent: true, opacity: 0.35, depthWrite: false });
      this.chalkMarks = this.pts.map((p) => { const c = new THREE.Sprite(chalk); c.scale.set(0.16, 0.08, 1); c.position.set(p.x, p.y - 0.01, this.wallZ(p.x, p.y) + 0.03); c.visible = false; S.add(c); this.keep(c); return c; });
      this.keep(stone, chalk);
    }
    for (const p of this.real ? [] : this.pts) {
      const big = p.kind !== 'hold';
      const c = new THREE.Color(big ? '#efe8da' : TYPE_COLOURS[p.type]).lerp(new THREE.Color('#f4efe4'), big ? 0 : 0.45);
      const mat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, flatShading: true, emissive: c, emissiveIntensity: 0 });
      const m = new THREE.Mesh(holdGeo, mat);
      if (big) m.scale.set(0.24, 0.07, 0.13); else if (p.type === 'sloper') m.scale.set(0.13, 0.07, 0.1); else if (p.type === 'crimp') m.scale.set(0.08, 0.025, 0.045); else m.scale.set(0.09, 0.04, 0.06);
      m.position.set(p.x, p.y - 0.02, p.z + 0.02);
      m.rotation.set(0.25, 0, (this.rand() - 0.5) * 0.3);
      m.castShadow = true;
      S.add(m);
      this.holdMeshes.push(m);
      this.keep(m);
    }
    // footholds: small chalky nubs
    const footMat = new THREE.MeshStandardMaterial({ color: '#ddd3c0', roughness: 0.9, flatShading: true });
    for (let i = 0; i < (this.real ? 0 : this.pts.length); i++) {
      for (const f of this.feetFor(i)) {
        const m = new THREE.Mesh(holdGeo, footMat);
        m.scale.set(0.06, 0.03, 0.05);
        m.position.set(f.x, f.y - 0.03, this.wallZ(f.x, f.y) + 0.02);
        S.add(m);
        this.keep(m);
      }
    }
    // the next hold glows softly
    this.marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTexture(), color: '#ffd27a', transparent: true, depthWrite: false, opacity: 0.0, fog: false }));
    this.marker.scale.set(0.45, 0.45, 1);
    S.add(this.marker);
    this.keep(this.marker);

    // bolts and quickdraws
    const metal = new THREE.MeshStandardMaterial({ color: '#b9bcc0', roughness: 0.35, metalness: 0.8 });
    const sling = new THREE.MeshStandardMaterial({ color: '#2f2f35', roughness: 0.8 });
    const gate = new THREE.MeshStandardMaterial({ color: '#e94f37', roughness: 0.4, metalness: 0.4 });
    const hanger = new THREE.BoxGeometry(0.035, 0.05, 0.012);
    const dog = new THREE.BoxGeometry(0.022, 0.1, 0.008);
    const krab = new THREE.TorusGeometry(0.03, 0.006, 6, 12);
    for (const b of this.bolts) {
      const g = new THREE.Group();
      g.position.set(b.x, b.y, b.z + 0.01);
      g.add(new THREE.Mesh(hanger, metal));
      const draw = new THREE.Group();
      const top = new THREE.Mesh(krab, metal); top.position.set(0, -0.03, 0.01);
      const d = new THREE.Mesh(dog, sling); d.position.set(0, -0.09, 0.012);
      const bot = new THREE.Mesh(krab, gate); bot.position.set(0, -0.16, 0.014);
      draw.add(top, d, bot);
      draw.visible = false;
      g.add(draw);
      b.draw = draw;
      b.group = g;
      S.add(g);
      this.keep(g);
    }
    // lower-off at the top
    const a = this.pts[this.pts.length - 1];
    for (const dx of [-0.14, 0.14]) {
      const m = new THREE.Mesh(krab, metal);
      m.position.set(a.x + dx, a.y + 0.35, this.wallZ(a.x + dx, a.y + 0.35) + 0.02);
      S.add(m);
      this.keep(m);
    }

    // rope
    this.ropeMat = new THREE.MeshStandardMaterial({ color: '#e7442f', roughness: 0.7 });
    this.rope = new THREE.Mesh(new THREE.BufferGeometry(), this.ropeMat);
    this.rope.castShadow = true;
    S.add(this.rope);

    // gulls: simple flapping V shapes over the sea
    this.gulls = [];
    const gullMat = new THREE.MeshBasicMaterial({ color: '#f5f5f2', side: THREE.DoubleSide, fog: true });
    const wing = new THREE.BufferGeometry();
    wing.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, -0.5, 0.12, -0.1, -0.05, 0, 0.18, 0, 0, 0, 0.5, 0.12, -0.1, 0.05, 0, 0.18]), 3));
    const r = rng(this.seed + 7);
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Mesh(wing.clone(), gullMat);
      g.userData = { r: 14 + r() * 20, h: 2 + r() * 14, sp: 0.05 + r() * 0.05, ph: r() * 6.28, cx: (r() - 0.5) * 20, cz: 18 + r() * 14 };
      S.add(g);
      this.gulls.push(g);
      this.keep(g);
    }
    this.keep(holdGeo, footMat, metal, sling, gate, hanger, dog, krab, gullMat, wing);
  }

  keep(...things) { this.disposables.push(...things); }

  // ---- the climber: a skeleton with fixed bone lengths and 3D IK (rig3d.js) ----------------------
  buildClimber() {
    this.rig = new Rig3D(this.scene, (...x) => this.keep(...x));
    this.mats = this.rig.mats;
  }

  // ---- particles: chalk, grit and gold dust ------------------------------------------------------
  buildParticles() {
    const N = 360;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    geo.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({ size: 0.07, map: dotTexture(), vertexColors: true, transparent: true, depthWrite: false, opacity: 0.9 });
    this.pointsObj = new THREE.Points(geo, mat);
    this.pointsObj.frustumCulled = false;
    this.scene.add(this.pointsObj);
    this.parts = [];
    this.keep(geo, mat);
  }

  puff(at, n, colour = '#f4f1ea', speed = 0.6, up = 0.4) {
    const c = new THREE.Color(colour);
    for (let i = 0; i < n && this.parts.length < 360; i++) {
      const r = this.rand;
      this.parts.push({ x: at.x + (r() - 0.5) * 0.1, y: at.y + (r() - 0.5) * 0.1, z: at.z + 0.05 + r() * 0.05, vx: (r() - 0.5) * speed, vy: (r() - 0.3) * speed + up, vz: r() * speed * 0.6, age: 0, life: 0.7 + r() * 1.1, c });
    }
  }

  // ---- events from the rules -----------------------------------------------------------------------
  onEvent(e, run) {
    const hand = this.handsWorld();
    if (e.type === 'hold' || e.type === 'rest') this.offFor = 0;
    if (e.type === 'lock') { this.lockPulse = 1; this.puff(hand, 6); }
    if (e.type === 'stick') { this.stuckPulse = 1; this.shakeAmp = 1.2; this.flash = { colour: TYPE_COLOURS.dyno, a: 0.3, decay: 2 }; this.dynoLaunch = 0.0001; }
    if (e.type === 'slip') { this.shake = 1; this.shakeAmp = Math.max(this.shakeAmp, 0.6); this.puff(hand, 10, '#a89a86', 0.4, -0.8); }
    if (e.type === 'holdDone') {
      const pct = Math.round(e.accuracy * 100);
      this.popups.push({ text: e.accuracy >= 0.88 ? 'Clean' : e.accuracy >= 0.75 ? 'Solid' : e.accuracy >= 0.6 ? 'Scrappy' : 'Hanging on', sub: `${pct}%`, colour: e.accuracy >= 0.75 ? UI.amber : UI.chalk, life: 1.8, age: 0 });
      this.puff(hand, e.accuracy >= 0.88 ? 30 : 12, e.accuracy >= 0.88 ? '#ffd27a' : '#f4f1ea');
    }
    if (e.type === 'fell') {
      const hip = this.hipWorld();
      const below = this.bolts.filter((b) => b.clipped).pop();
      const catchY = below ? below.y - (hip.y - below.y) - 0.8 : Math.max(0.6, hip.y - 1.2);
      this.fall = { y: hip.y, v: 0, catchY: Math.min(hip.y - 0.3, catchY), t: 0, x0: hip.x, base: hip.y };
      this.flash = { colour: UI.hot, a: 0.5, decay: 1 };
      this.shakeAmp = 2.5;
      this.banner = { text: 'Off!', colour: UI.hot, age: 0, life: 2.4 };
    }
    if (e.type === 'top') {
      this.topped = 0.0001;
      this.puff(this.handsWorld(), 60, '#ffd27a', 1.1, 0.6);
      this.flash = { colour: UI.amber, a: 0.3, decay: 1.2 };
      this.banner = { text: 'Topped out', colour: UI.amber, sub: this.route.name.toUpperCase(), age: 0, life: 3 };
    }
    if (e.type === 'newMax') this.popups.push({ text: 'New max', sub: 'Over 100 %', colour: UI.cold, life: 2.2, age: 0 });
  }

  hipWorld() { return this.pose3 ? this.pose3.hip : { x: 0, y: 1, z: 0.3 }; }
  handsWorld() {
    if (!this.pose3) return { x: 0, y: 2, z: 0.1 };
    const { hL, hR } = this.pose3;
    return { x: (hL.x + hR.x) / 2, y: (hL.y + hR.y) / 2, z: (hL.z + hR.z) / 2 };
  }

  // ---- per frame ---------------------------------------------------------------------------------
  update(dt, run, f) {
    this.clock += dt;
    const t = this.clock;
    const runDt = Math.max(0, run.t - this.lastRunT);
    this.lastRunT = run.t;
    this.force += (f - this.force) * damp(dt, 0.1);
    const ph = phaseAt(this.tl, run.t);
    const settled = ph.kind === 'hold' && run.t - ph.start > TUNING.settle;

    // where the climber should be: on target they move up through the hold's moves; off target they stall
    let goal = 0, rate = 1 / 0.6;
    if (ph.kind === 'hold') {
      const sec = this.sections[ph.index];
      if (ph.type === 'dyno') {
        if (run.holds[ph.index].stuck) { sec.p = 1; rate = 1 / 0.32; }
      } else if (settled && (run.inBand || ph.hidden)) {
        const eff = Math.max(1, ph.end - ph.start - TUNING.settle - 0.7);
        sec.p = Math.min(1, sec.p + runDt / eff);
      }
      goal = sec.a + sec.p * sec.m;
    } else if (ph.kind === 'rest') {
      goal = this.sections[ph.index].b;
      if (goal - this.pos > 1.2) rate = 1 / 0.38; // scramble to the jug
    }
    if (run.done && !run.fell) goal = this.pts.length - 1;
    if (!this.fall) this.pos = Math.min(goal, this.pos + rate * dt) > this.pos ? Math.min(goal, this.pos + rate * dt) : this.pos;

    // off target: wobble, then cue words after a moment
    const off = settled && !run.inBand && !ph.hidden && ph.type !== 'dyno';
    this.offFor = off ? this.offFor + dt : 0;
    if (off) this.shake = Math.max(this.shake, 0.5);
    this.shake = Math.max(0, this.shake - dt * 1.5);
    this.cut = clamp(this.cut + ((run.grip < 0.35 && ph.kind === 'hold') ? 1 : -1) * dt * 3, 0, 1);
    this.lockPulse = Math.max(0, this.lockPulse - dt * 2);
    this.stuckPulse = Math.max(0, this.stuckPulse - dt * 1.2);
    this.shakeAmp = Math.max(0, this.shakeAmp - dt * 3);
    this.ringA += ((ph.kind === 'hold' && !run.done ? 1 : 0) - this.ringA) * damp(dt, 0.15);
    if (this.topped) this.topped += dt;

    // flow: unbroken time on target across holds (cosmetic, as in the 2D scene)
    const fl = this.flow;
    if (settled && !ph.hidden && ph.type !== 'dyno') {
      if (run.inBand) fl.t += runDt;
      else if (fl.t > 0) { if (fl.level > 0) this.flowEvents.push({ type: 'flowLost' }); fl.t = 0; fl.level = 0; }
    }
    const lvl = Math.min(5, Math.floor(fl.t / 5));
    if (lvl > fl.level) { fl.level = lvl; fl.pulse = 1; this.flowEvents.push({ type: 'flow', level: lvl }); this.popups.push({ text: `Flow ×${lvl + 1}`, sub: 'Locked in', colour: UI.amber, life: 1.4, age: 0 }); }
    fl.pulse = Math.max(0, fl.pulse - dt * 1.5);

    // the pose
    const last = this.pts.length - 1;
    // One flowing cycle per hand move, as real climbers move (feet up, stand up over the foot, a quick
    // reach on a long arm, settle back onto straight arms), its phases overlapping. The pull earns
    // progress (this.pos); the body follows it smoothly (this.vis), easing to a stop off target.
    const want = clamp((this.pos - this.vis) * 3, 0, this.pos - this.vis > 1.2 ? 2.8 : 1.4);
    this.vel = (this.vel || 0) + (want - (this.vel || 0)) * damp(dt, 0.22);
    if (this.fall) { this.vis = this.pos; this.vel = 0; }
    else this.vis = Math.min(this.pos, last, this.vis + this.vel * dt);
    let from = Math.min(last, Math.floor(this.vis + 1e-6));
    const u = from >= last ? 0 : this.vis - from;
    const lead = from % 2 ? 'l' : 'r', side = lead === 'l' ? -1 : 1;
    const stand = smooth(0.12, 0.58, u) * (1 - smooth(0.82, 1, u));
    const limbs = {
      kLead: smooth(0.55, 0.8, u), kTrail: smooth(0.8, 1, u),
      kFootL: lead === 'l' ? smooth(0, 0.3, u) : smooth(0.25, 0.52, u),
      kFootR: lead === 'r' ? smooth(0, 0.3, u) : smooth(0.25, 0.52, u),
    };
    // the hand lands: a soft settle, a little chalk and a sway
    if (u >= 0.8 && (this.lastU ?? 0) < 0.8 && this.vel > 0.05) {
      this.sw.vx += side * 0.35; this.sw.vz += 0.25;
      this.lockPulse = Math.max(this.lockPulse, 0.6);
      this.latchPuff = true;
      this.flowEvents.push({ type: 'latch' });
    }
    this.lastU = u;
    let k = 0;
    if (from >= last) { from = last; k = 1; }
    const to = Math.min(last, from + 1);
    const S = this.sw;
    S.vx += (-S.x * 38 - S.vx * 5.5) * dt; S.vz += (-S.z * 38 - S.vz * 5.5) * dt;
    S.x += S.vx * dt; S.z += S.vz * dt;
    const P = (p) => ({ x: p.x, y: -p.y });
    const feetA = this.feetFor(from).map(P), feetB = this.feetFor(to).map(P);
    const resting = (ph.kind === 'rest' || ph.kind === 'start' || (run.done && !run.fell)) && this.pos >= goal - 0.001 && this.vis >= this.pos - 0.02;
    const pose = solvePose({
      U: 0.058, t, k, from: P(this.pts[from]), to: P(this.pts[to]), fromFeet: feetA, toFeet: feetB,
      lead, f: ph.kind === 'hold' ? this.force : 0.15, pump: run.pump, resting,
      ...(from < last && !this.fall ? limbs : {}),
      // long arms by default; they bend at the top of a push and when over-gripping
      bend: resting ? 0.04 : 0.06 + stand * 0.12 + (this.over || 0) * 0.32,
      restAge: ph.kind === 'rest' ? run.t - ph.start - 0.6 : 0, restHand: ph.index % 2 ? 'l' : 'r',
      cut: this.cut > 0.5, fall: !!this.fall, shake: this.shake,
    });
    // chalk puff from the bag on each jug
    if (ph.kind === 'rest' && resting && run.t - ph.start > 0.8 && this.chalked !== ph.index) {
      this.chalked = ph.index;
      this.puff({ x: pose.hip.x, y: -pose.hip.y - 0.1, z: this.wallZ(pose.hip.x, -pose.hip.y) + 0.45 }, 24, '#ffffff', 0.5, 0.3);
    }
    // a dyno crouches as you load it, then launches
    let lift = 0;
    if (ph.kind === 'hold' && ph.type === 'dyno' && !run.holds[ph.index].stuck) lift = -clamp(this.force / Math.max(0.3, ph.from), 0, 1) * 0.18;

    // the fall: drop, catch on the rope with stretch, bounce, swing
    let fallDY = 0, fallDX = 0;
    if (this.fall) {
      const F = this.fall;
      F.t += dt;
      const depth = F.base - F.catchY;
      const y = F.base - F.y;
      F.v += (y < depth ? 9.8 : -(y - depth) * 60 - F.v * 6) * dt;
      F.y -= F.v * dt;
      fallDY = F.y - F.base;
      fallDX = Math.sin(F.t * 2.4) * 0.35 * Math.exp(-F.t * 0.6);
    }

    // 2D targets (y down) into 3D: hands and feet on the rock, the body out from it; rig3d keeps bone lengths
    const W = (p, out) => { const x = p.x + fallDX, y = -p.y + fallDY + lift; return new THREE.Vector3(x, y, this.wallZ(x, y) + out + (this.fall ? 0.25 : 0)); };
    const Wl = (p, out) => { const x = p.x + fallDX, y = -p.y + fallDY; return new THREE.Vector3(x, y, this.wallZ(x, y) + out + (this.fall ? 0.25 : 0)); };
    const pull = clamp(this.force, 0, 1);
    const feetOff = this.cut > 0.5 || !!this.fall;
    // the pull shows in the body: too light and the hips sag off the rock, too hard and it locks up
    // and shakes; on target the body is tight to the wall
    let under = 0, over = 0;
    if (ph.kind === 'hold' && settled && !ph.hidden && ph.type !== 'dyno') {
      const err = this.force - targetAt(ph, run.t, run);
      under = clamp(-err / Math.max(0.04, ph.half * 3), 0, 1);
      over = clamp(err / Math.max(0.04, ph.half * 3), 0, 1);
    }
    this.under = lerp(this.under || 0, under, damp(dt, 0.2));
    this.over = lerp(this.over || 0, over, damp(dt, 0.2));
    const tremor = this.over * 0.02 * Math.sin(t * 53);
    // standing up: hips rise over the stepping foot and come in to the wall; hanging: low and out
    const swing = new THREE.Vector3(S.x * 0.12 + side * stand * 0.12, stand * 0.16 - this.under * 0.05, S.z * 0.1 - stand * 0.09 + this.under * 0.16);
    const look = this.pts[Math.min(last, to + 1)];
    const R = this.rig.pose({
      hands: { l: Wl(pose.armL.end, 0.06), r: Wl(pose.armR.end, 0.06) },
      feet: { l: W(pose.legL.end, feetOff ? 0.4 : 0.11), r: W(pose.legR.end, feetOff ? 0.4 : 0.11) },
      pelvis: W(pose.hip, lerp(0.36, 0.26, pull) + this.cut * 0.14).add(swing),
      chest: W(pose.shoulderC, lerp(0.4, 0.33, pull) - this.over * 0.05).add(swing.clone().multiplyScalar(0.5)).add(new THREE.Vector3(tremor, -this.over * 0.04, 0)),
      look: new THREE.Vector3(look.x, look.y, look.z),
      wall: this.wallZ, feetOff, pump: run.pump, time: t,
    });
    const hip = { x: R.hip.x, y: R.hip.y, z: R.hip.z };
    this.pose3 = { hL: R.hL.clone(), hR: R.hR.clone(), hip, sC: R.sC.clone() };
    // chalk off the hand that just latched
    if (this.latchPuff) {
      this.latchPuff = false;
      const h = from % 2 ? R.hL : R.hR;
      this.puff({ x: h.x, y: h.y, z: h.z + 0.05 }, 10, '#ffffff', 0.35, 0.25);
    }

    // clip bolts as the harness passes them
    for (const b of this.bolts) {
      if (!b.clipped && !this.fall && hip.y > b.y + 0.15) { b.clipped = true; b.draw.visible = true; this.flowEvents.push({ type: 'clip' }); }
    }
    this.updateRope(hip);

    // next hold marker and hold glow
    const nextI = Math.min(last, Math.ceil(this.pos + 0.001));
    const np = this.pts[nextI];
    this.marker.position.set(np.x, np.y + 0.02, np.z + 0.12);
    const showMarker = !run.done && nextI !== from && !(ph.kind === 'hold' && ph.hidden);
    const mk = this.real ? 0.28 + 0.1 * Math.sin(t * 4) : 0.55 + 0.2 * Math.sin(t * 5);
    this.marker.material.opacity += ((showMarker ? mk : 0) - this.marker.material.opacity) * damp(dt, 0.15);
    if (this.real) { if (this.chalkMarks[from]) this.chalkMarks[from].visible = true; } // chalk where hands have been
    else this.holdMeshes.forEach((m, i) => { m.material.emissiveIntensity = i === from || i === to ? (run.inBand ? 0.25 + this.lockPulse * 0.6 : 0.05) : 0; });

    // particles
    for (const p of this.parts) { p.age += dt; p.vy -= 0.6 * dt; p.vx *= 0.98; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; }
    this.parts = this.parts.filter((p) => p.age < p.life);
    const pa = this.pointsObj.geometry.attributes.position, ca = this.pointsObj.geometry.attributes.color;
    this.parts.forEach((p, i) => { const a = 1 - p.age / p.life; pa.setXYZ(i, p.x, p.y, p.z); ca.setXYZ(i, p.c.r * a, p.c.g * a, p.c.b * a); });
    pa.needsUpdate = ca.needsUpdate = true;
    this.pointsObj.geometry.setDrawRange(0, this.parts.length);

    // sea swell
    if (this.sea) this.swell(t);
    for (const g of this.gulls) {
      const u = g.userData, a = u.ph + t * u.sp;
      g.position.set(u.cx + Math.cos(a) * u.r, this.hipWorld().y + u.h + Math.sin(t * 0.5 + u.ph) * 0.8, u.cz + Math.sin(a) * u.r * 0.5);
      g.rotation.set(0, -a, Math.sin(t * 6 + u.ph) * 0.35);
    }

    this.updateCamera(dt, run, ph, hip);

    // shadows follow the climber
    this.sun.target.position.set(hip.x, hip.y, hip.z);
    this.sun.position.set(hip.x + this.sunDir.x * 12, hip.y + this.sunDir.y * 12, hip.z + this.sunDir.z * 12);

    for (const p of this.popups) p.age += dt;
    this.popups = this.popups.filter((p) => p.age < p.life);
    if (this.banner) { this.banner.age += dt; if (this.banner.age > this.banner.life) this.banner = null; }
    if (this.flash) { this.flash.a -= dt * this.flash.decay * this.flash.a + dt * 0.05; if (this.flash.a <= 0) this.flash = null; }
  }

  // The rope runs straight-ish between fixed points (harness, each clipped draw, the belayer) with a
  // little sag, and never through the rock. Built as a dense polyline, so no spline overshoot or loops.
  updateRope(hip) {
    const anchors = [new THREE.Vector3(hip.x, hip.y + 0.04, hip.z - 0.1)];
    for (const b of this.bolts.filter((b) => b.clipped).reverse()) anchors.push(new THREE.Vector3(b.x, b.y - 0.17, b.z + 0.05));
    anchors.push(new THREE.Vector3(1.2, -0.2, 2.6));
    const pts = this.ropePts || (this.ropePts = []);
    pts.length = 0;
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i], b = anchors[i + 1];
      const len = a.distanceTo(b);
      const n = Math.max(2, Math.ceil(len / 0.12));
      // slack hangs more on the first span (climber to last draw), the rest is fairly tight
      const sag = (i === 0 ? 0.06 : 0.025) * Math.min(len, 6);
      for (let j = i === 0 ? 0 : 1; j <= n; j++) {
        const q = j / n;
        const p = new THREE.Vector3().lerpVectors(a, b, q);
        p.y -= sag * 4 * q * (1 - q);
        p.z = Math.max(p.z, this.wallZ(p.x, p.y) + 0.035);
        pts.push(p);
      }
    }
    const curve = this.ropeCurve || (this.ropeCurve = new PolyCurve());
    curve.pts = pts;
    const old = this.rope.geometry;
    this.rope.geometry = new THREE.TubeGeometry(curve, pts.length * 2, 0.0105, 6, false);
    old.dispose();
  }

  swell(t) {
    const sp = this.sea.geometry.attributes.position, base = this.seaBase;
    for (let i = 0; i < sp.count; i++) {
      const x = base[i * 3], z = base[i * 3 + 2];
      sp.setY(i, base[i * 3 + 1] + Math.sin(x * 0.08 + t * 0.9) * 0.35 + Math.sin(z * 0.11 - t * 1.3) * 0.3);
    }
    sp.needsUpdate = true;
    this.sea.geometry.computeVertexNormals();
  }

  updateCamera(dt, run, ph, hip) {
    const cam = this.camera;
    const t = this.clock;
    let off, look, tau = 0.45;
    const R = this.real ? 1 : 0; // on a real cliff the wide shots go wider, to show where you are
    // establishing shot at the start, swooping in over the lead-in
    const intro = clamp(run.t / TUNING.lead, 0, 1);
    if (ph.kind === 'start' && !run.done) {
      const k = ease(intro);
      off = new THREE.Vector3(lerp(R ? 16 : 9, 1.5, k), lerp(R ? 12 : 1, -0.9, k), lerp(R ? 42 : 22, 5.6, k));
      look = new THREE.Vector3(lerp(-3, -0.2, k), lerp(5, 1.1, k), 0);
      tau = 0.25;
    } else if (this.fall) {
      off = new THREE.Vector3(1.6, 0.6, 5.4);
      look = new THREE.Vector3(0, 0.2, 0);
      tau = 0.12;
    } else if (this.topped) {
      const a = Math.min(1, this.topped / 3) * 1.2;
      const rad = R ? 8 : 4.5;
      off = new THREE.Vector3(Math.sin(a) * rad + 0.8, 0.8 + a * (R ? 2 : 1), Math.cos(a) * rad + 1);
      look = new THREE.Vector3(-1.5 * a, 0.5, 2 * a);
      tau = 0.6;
    } else if (ph.kind === 'rest') {
      // pull wide along the cliff with the sea in shot
      off = R ? new THREE.Vector3(5, 2.5, 11) : new THREE.Vector3(2.6, 1.5, 3.4);
      look = R ? new THREE.Vector3(-0.8, -1.5, 0.5) : new THREE.Vector3(-0.3, -0.5, 0.4);
      tau = 0.9;
    } else if (ph.kind === 'hold' && ph.type === 'dyno' && !run.holds[ph.index].stuck) {
      off = new THREE.Vector3(-1.5, -0.9, 2.8);
      look = new THREE.Vector3(0.2, 1.4, 0);
      tau = 0.35;
    } else {
      const fl = this.flow.level;
      const drift = clamp(this.offFor / 1.5, 0, 1);
      off = new THREE.Vector3(1.5 + Math.sin(t * 0.3) * 0.3, -0.9 - drift * 0.4, 5.6 - fl * 0.25 + drift * 1.2);
      look = new THREE.Vector3(-0.2, 1.1, 0);
      if (this.dynoLaunch) tau = 0.12;
    }
    const wantPos = new THREE.Vector3(hip.x, hip.y, hip.z).add(off);
    const wantLook = new THREE.Vector3(hip.x, hip.y, hip.z).add(look);
    if (this.real) {
      // keep the camera out of the island: above the ground and off the rock
      wantPos.y = Math.max(wantPos.y, this.real.groundAt(wantPos.x, wantPos.z) + 1.2);
      wantPos.z = Math.max(wantPos.z, this.wallZ(wantPos.x, wantPos.y) + 1.5);
    }
    if (!this.camPos) { this.camPos = wantPos.clone(); this.camLook = wantLook.clone(); }
    this.camPos.lerp(wantPos, damp(dt, tau));
    this.camLook.lerp(wantLook, damp(dt, tau * 0.7));
    cam.position.copy(this.camPos);
    const sh = this.shakeAmp * 0.05 + (run.pump > 0.6 && ph.kind === 'hold' ? (run.pump - 0.6) * 0.03 : 0);
    if (sh > 0) cam.position.add(new THREE.Vector3(Math.sin(t * 41) * sh, Math.cos(t * 37) * sh, 0));
    cam.lookAt(this.camLook);
    const baseFov = this.aspect > 1 ? 48 : 62;
    const fov = baseFov + this.flow.level * 1.6 + this.flow.pulse * 3 + this.stuckPulse * 6;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov += (fov - cam.fov) * damp(dt, 0.25); cam.updateProjectionMatrix(); }
    if (this.dynoLaunch && (this.dynoLaunch += dt) > 0.8) this.dynoLaunch = 0;
  }

  // ---- drawing -----------------------------------------------------------------------------------
  render(g, L, run, f, { paused = null, practice = false } = {}) {
    const { r, canvas } = this.gl;
    const w = L.w, h = L.h;
    // the whole island behind a real cliff costs more to draw, so a touch fewer pixels there
    const dpr = Math.min(this.real ? 1.5 : 1.75, window.devicePixelRatio || 1);
    if (r.getPixelRatio() !== dpr) r.setPixelRatio(dpr);
    const size = r.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) { r.setSize(w, h, false); this.camera.aspect = w / h; this.aspect = w / h; this.camera.updateProjectionMatrix(); }
    canvas.hidden = false;
    if (this.real) {
      // Portland first, then the climb over it into the same depth buffer, so the two meet properly
      const dt = Math.max(0, this.clock - (this.drawnAt ?? this.clock));
      this.drawnAt = this.clock;
      this.real.view.renderBackdrop(this.camera, this.real.matrix, dt, [9, 0.3, this.real.H + 1, 5]);
      r.autoClear = false;
      r.render(this.scene, this.camera);
      r.autoClear = true;
    } else r.render(this.scene, this.camera);
    g.clearRect(0, 0, w, h);
    this.drawHud(g, w, h, run, f, { paused, practice });
  }

  project(p) {
    const v = new THREE.Vector3(p.x, p.y, p.z).project(this.camera);
    return { x: v.x * 0.5 + 0.5, y: 0.5 - v.y * 0.5, behind: v.z > 1 };
  }

  drawHud(g, w, h, run, f, { paused, practice }) {
    const u = Math.min(w, h) / 100;
    const ph = phaseAt(this.tl, run.t);
    const safeTop = 14;
    // edge glows: red when pumped, dark when grip is going, the flash on events
    const edge = (colour, a) => {
      if (a <= 0.01) return;
      const grad = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, colour);
      g.save(); g.globalAlpha = clamp(a, 0, 1); g.fillStyle = grad; g.fillRect(0, 0, w, h); g.restore();
    };
    edge('#000', 0.35);
    if (ph.kind === 'hold') edge('#ff2a1a', (run.pump - 0.45) * 1.1);
    if (ph.kind === 'hold') edge('#05070c', (0.45 - run.grip) * 2);
    if (this.flash) edge(this.flash.colour, this.flash.a);

    // top: what this bit of the climb is and how long is left
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    const left = Math.max(0, Math.ceil(ph.end - run.t));
    g.shadowColor = 'rgba(0,0,0,0.55)';
    g.shadowBlur = 12;
    let label, sub = null, colour = UI.chalk;
    if (ph.kind === 'start') { label = 'Get on'; sub = 'Start jug'; }
    else if (ph.kind === 'rest') {
      label = 'Shake out'; colour = UI.ok;
      const next = this.tl.find((p) => p.kind === 'hold' && p.index === ph.index + 1);
      if (next) sub = `Next: ${HOLD_TYPES[next.type].label}`;
    } else { label = HOLD_TYPES[ph.type].label; colour = TYPE_COLOURS[ph.type]; sub = this.route.name; }
    if (!run.done) {
      g.font = `700 ${u * 18}px ${FONT}`;
      g.fillStyle = colour;
      g.fillText(String(left), w / 2, safeTop + u * 17);
      g.font = `700 ${u * 6}px ${FONT}`;
      g.fillStyle = UI.chalk;
      g.fillText(label.toUpperCase(), w / 2, safeTop + u * 24);
      if (sub) { g.font = `600 ${u * 4}px ${FONT}`; g.fillStyle = UI.muted; g.fillText(sub, w / 2, safeTop + u * 29); }
    }
    // flow badge
    if (this.flow.level > 0 && !run.done) {
      g.font = `700 ${u * (5 + this.flow.pulse * 2)}px ${FONT}`;
      g.fillStyle = UI.amber;
      g.textAlign = 'right';
      g.fillText(`FLOW ×${this.flow.level + 1}`, w - u * 4, safeTop + u * 8);
      g.textAlign = 'center';
    }
    g.shadowBlur = 0;

    // the ring around the hands
    if (this.ringA > 0.02 && this.pose3) this.drawRing(g, w, h, u, run, ph, f);

    // popups and banner
    for (const p of this.popups) {
      const k = p.age / p.life;
      g.save();
      g.globalAlpha = k < 0.15 ? k / 0.15 : k > 0.75 ? (1 - k) / 0.25 : 1;
      g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 14;
      g.font = `700 ${u * 9}px ${FONT}`; g.fillStyle = p.colour;
      const y = h * 0.8 - k * u * 6;
      g.fillText(p.text.toUpperCase(), w / 2, y);
      g.font = `600 ${u * 4.5}px ${FONT}`; g.fillStyle = UI.chalk;
      g.fillText(p.sub, w / 2, y + u * 5.5);
      g.restore();
    }
    if (this.banner) {
      const b = this.banner, k = b.age / b.life;
      g.save();
      g.globalAlpha = k > 0.8 ? (1 - k) / 0.2 : 1;
      const s = 1 + Math.max(0, 0.25 - b.age) * 2;
      g.translate(w / 2, h * 0.3);
      g.scale(s, s);
      g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 20;
      g.font = `700 ${u * 16}px ${FONT}`; g.fillStyle = b.colour;
      g.fillText(b.text.toUpperCase(), 0, 0);
      if (b.sub) { g.font = `600 ${u * 5}px ${FONT}`; g.fillStyle = UI.chalk; g.fillText(b.sub, 0, u * 7); }
      g.restore();
    }
    if (practice) {
      g.font = `600 ${u * 4}px ${FONT}`; g.fillStyle = UI.cold;
      g.fillText('Practice: drag up and down to pull', w / 2, h - u * 6);
    }
    if (paused) {
      g.fillStyle = 'rgba(10,11,13,0.72)';
      g.fillRect(0, 0, w, h);
      g.fillStyle = UI.chalk; g.font = `700 ${u * 8}px ${FONT}`;
      g.fillText(paused[0], w / 2, h / 2);
      g.font = `600 ${u * 4}px ${FONT}`; g.fillStyle = UI.muted;
      g.fillText(paused[1], w / 2, h / 2 + u * 6);
    }
  }

  // The gauge lives on the hands. The gold arc at the top is the target: the dot is your pull, left
  // when too light, right when too hard. On a sloper the target wanders, so the dot does too unless
  // you follow it. Blind and match holds show only the ring.
  drawRing(g, w, h, u, run, ph, f) {
    const c = this.project(this.handsWorld());
    if (c.behind) return;
    const cx = c.x * w, cy = c.y * h;
    const R = u * 11;
    const span = 0.3; // fraction of max across half the ring
    const A = (Math.PI * 5) / 6; // ±150°
    const ang = (a) => -Math.PI / 2 + a; // 0 = straight up
    g.save();
    g.globalAlpha = this.ringA;
    g.lineCap = 'round';
    // grip: a thin outer arc
    g.strokeStyle = run.grip < 0.35 ? UI.hot : 'rgba(244,239,230,0.5)';
    g.lineWidth = u * 0.7;
    g.beginPath(); g.arc(cx, cy, R + u * 2.2, ang(-A), ang(-A + 2 * A * run.grip)); g.stroke();
    // track
    g.strokeStyle = 'rgba(15,16,18,0.45)';
    g.lineWidth = u * 2.6;
    g.beginPath(); g.arc(cx, cy, R, ang(-A), ang(A)); g.stroke();
    g.strokeStyle = 'rgba(244,239,230,0.28)';
    g.lineWidth = u * 1.1;
    g.beginPath(); g.arc(cx, cy, R, ang(-A), ang(A)); g.stroke();
    if (ph.kind === 'hold') {
      const hidden = isHidden(ph, run.t) || (ph.type === 'match');
      if (ph.type === 'dyno') {
        const st = run.holds[ph.index].stuck;
        const k = st ? 1 : clamp(f / ph.from, 0, 1.15);
        g.strokeStyle = st ? UI.amber : TYPE_COLOURS.dyno;
        g.lineWidth = u * (1.8 + this.stuckPulse * 2);
        g.beginPath(); g.arc(cx, cy, R, ang(-A), ang(-A + 2 * A * Math.min(1, k))); g.stroke();
        g.fillStyle = UI.chalk;
        const mx = cx + Math.cos(ang(A)) * R, my = cy + Math.sin(ang(A)) * R;
        g.beginPath(); g.arc(mx, my, u * 1.6, 0, Math.PI * 2); g.fill();
        this.cue(g, cx, cy + R + u * 6, u, st ? 'STUCK' : 'BURST', st ? UI.amber : TYPE_COLOURS.dyno);
      } else if (hidden) {
        this.cue(g, cx, cy + R + u * 6, u, 'BY FEEL', TYPE_COLOURS[ph.type]);
      } else {
        const target = targetAt(ph, run.t, run);
        const half = ph.half / span * A;
        const perfect = Math.min(ph.half, TUNING.perfectHalf) / span * A;
        g.strokeStyle = 'rgba(255,178,30,0.55)';
        g.lineWidth = u * 2.4;
        g.beginPath(); g.arc(cx, cy, R, ang(-half), ang(half)); g.stroke();
        g.strokeStyle = UI.amber;
        g.lineWidth = u * (2.4 + this.lockPulse * 1.5);
        g.beginPath(); g.arc(cx, cy, R, ang(-perfect), ang(perfect)); g.stroke();
        const err = f - target;
        const a = clamp(err / span, -1, 1) * A;
        const inBand = Math.abs(err) <= ph.half;
        const col = inBand ? UI.amber : err < 0 ? UI.cold : UI.hot;
        const dx = cx + Math.cos(ang(a)) * R, dy = cy + Math.sin(ang(a)) * R;
        g.shadowColor = col; g.shadowBlur = u * 3;
        g.fillStyle = col;
        g.beginPath(); g.arc(dx, dy, u * (2 + (inBand ? this.lockPulse : 0)), 0, Math.PI * 2); g.fill();
        g.shadowBlur = 0;
        if (this.offFor > 0.4) this.cue(g, cx, cy + R + u * 6, u, err < 0 ? 'PULL' : 'EASE', col);
      }
    }
    g.restore();
  }

  cue(g, x, y, u, text, colour) {
    g.font = `700 ${u * 6}px ${FONT}`;
    g.textAlign = 'center';
    g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 10;
    g.fillStyle = colour;
    g.fillText(text, x, y);
    g.shadowBlur = 0;
  }

  dispose() {
    for (const d of this.disposables) {
      if (d.isObject3D) { this.scene.remove(d); d.geometry?.dispose?.(); }
      else d.dispose?.();
    }
    this.rope.geometry.dispose();
    this.ropeMat.dispose();
    this.marker.material.dispose();
    this.sea?.material.dispose();
    this.scene.clear();
  }
}
