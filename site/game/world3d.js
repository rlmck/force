// The climb in 3D: a Portland-style limestone sea cliff, a rigged climber and a chase camera.
// There's no force band. Your pull drives the climber up the wall: on target they move, off
// target they stall and lose grip. The only gauge is a ring around the hands. Rules live in
// rules.js; this file only draws them. Same interface as draw.js's Scene, so game.js can fall back
// to the 2D scene if WebGL isn't there.
import * as THREE from './vendor/three.module.min.js';
import { phaseAt, targetAt, isHidden, TUNING, HOLD_TYPES } from './rules.js';
import { solvePose } from './climber.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, k) => a + (b - a) * k;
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
function makeWallZ(seed) {
  return (x, y) => {
    const near = clamp(Math.abs(x) / 3, 0, 1); // the line itself is kept fairly smooth so limbs don't sink into it
    const s = y / 1.6 + (fbm(x * 0.12, y * 0.05, seed) - 0.5) * 0.9;
    const fr = s - Math.floor(s);
    const bed = 0.12 * fr + (fr > 0.94 ? -0.12 * (fr - 0.94) / 0.06 : 0);
    const rough = (fbm(x * 0.45, y * 0.45, seed + 3) - 0.5) * lerp(0.22, 0.9, near) + (fbm(x * 2.2, y * 2.2, seed + 9) - 0.5) * 0.06;
    const bay = 0.006 * x * x; // the cliff bends forward on both sides, so the shot is framed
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

export class World {
  constructor(route, run) {
    this.route = route;
    this.run = run;
    this.tl = run.tl;
    const seed = seedOf(route.id);
    this.seed = seed;
    this.rand = rng(seed);
    this.wallZ = makeWallZ(seed % 1000);
    this.flowEvents = [];
    this.top = Math.max(0.8, Math.max(...route.holds.map((h) => Math.max(h.from, h.to ?? h.from) + (h.wave || 0) + (h.type === 'sloper' ? HOLD_TYPES.sloper.drift : 0) + (h.type === 'dyno' ? 0.08 : 0))) + 0.2);
    this.buildRoute();
    this.gl = renderer();
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 0.5, 0.05, 900);
    this.disposables = [];
    this.buildWorld();
    this.buildClimber();
    this.buildParticles();
    // climber and game state
    this.pos = 0; // position along the hand holds (a float: whole numbers are on a hold)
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
    const fy = Math.max(0.12, p.y - 1.72);
    return [{ x: p.x - 0.19, y: fy }, { x: p.x + 0.2, y: fy + 0.1 }];
  }

  // ---- the place ---------------------------------------------------------------------------------
  buildWorld() {
    const S = this.scene;
    const top = this.cliffTop;
    const sky = { zenith: new THREE.Color('#3f78c4'), horizon: new THREE.Color('#f3d9b2'), sun: new THREE.Color('#fff1d0') };
    S.fog = new THREE.Fog(sky.horizon.clone().lerp(new THREE.Color('#bcd3e8'), 0.5), 40, 260);
    this.sunDir = new THREE.Vector3(-0.45, 0.38, 0.8).normalize();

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
    S.add(skyMesh);
    this.keep(skyMesh);

    // light: low afternoon sun over the sea onto the west-facing cliff
    const hemi = new THREE.HemisphereLight('#b9d3f5', '#6d5f48', 0.75);
    S.add(hemi);
    const sun = new THREE.DirectionalLight('#ffd6a0', 2.3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = -2.2; sc.right = 2.2; sc.top = 2.4; sc.bottom = -2.4; sc.near = 0.5; sc.far = 30;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.02;
    S.add(sun, sun.target);
    this.sun = sun;

    // the cliff
    const W = 64, H = top + 1.5, sx = 128, sy = Math.ceil(H * 2.6);
    const geo = new THREE.PlaneGeometry(W, H, sx, sy);
    geo.translate(0, H / 2 - 1.5, 0);
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i);
      let z = this.wallZ(x, y);
      // the top lip rolls back into the grass
      if (y > top - 0.6) z -= (y - (top - 0.6)) * 1.4;
      pos.setZ(i, z);
      const [r, g, b] = rockColour(x, y, z, this.seed % 1000, top);
      col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const cliff = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true }));
    cliff.receiveShadow = true;
    S.add(cliff);
    this.keep(cliff);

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
    this.keep(boulders);

    // the sea, gently moving
    const seaG = new THREE.PlaneGeometry(700, 700, 90, 90);
    seaG.rotateX(-Math.PI / 2);
    seaG.translate(0, -15.5, 340);
    this.seaBase = Float32Array.from(seaG.attributes.position.array);
    const sea = new THREE.Mesh(seaG, new THREE.MeshStandardMaterial({ color: '#2a7590', roughness: 0.28, metalness: 0.15, flatShading: true }));
    S.add(sea);
    this.sea = sea;
    this.keep(sea);

    // holds: rock-coloured, chalked, with a tint of the hold type so the line reads from below
    const holdGeo = new THREE.DodecahedronGeometry(1, 0);
    this.holdMeshes = [];
    for (const p of this.pts) {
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
    for (let i = 0; i < this.pts.length; i++) {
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
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Mesh(wing.clone(), gullMat);
      g.userData = { r: 14 + r() * 20, h: 2 + r() * 14, sp: 0.05 + r() * 0.05, ph: r() * 6.28, cx: (r() - 0.5) * 20, cz: 18 + r() * 14 };
      S.add(g);
      this.gulls.push(g);
      this.keep(g);
    }
    this.keep(bGeo, bMat, holdGeo, footMat, metal, sling, gate, hanger, dog, krab, gullMat, wing);
  }

  keep(...things) { this.disposables.push(...things); }

  // ---- the climber: limbs are cylinders with ball joints, posed every frame from the 2D rig ---------
  buildClimber() {
    const S = this.scene;
    const mats = {
      skin: new THREE.MeshStandardMaterial({ color: '#e0a986', roughness: 0.7 }),
      fore: new THREE.MeshStandardMaterial({ color: '#e0a986', roughness: 0.7, emissive: '#ff2a00', emissiveIntensity: 0 }),
      shirt: new THREE.MeshStandardMaterial({ color: '#ff8a1c', roughness: 0.8 }),
      pants: new THREE.MeshStandardMaterial({ color: '#2d3a5c', roughness: 0.85 }),
      shoe: new THREE.MeshStandardMaterial({ color: '#d9453a', roughness: 0.6 }),
      black: new THREE.MeshStandardMaterial({ color: '#1b1c22', roughness: 0.6 }),
      hair: new THREE.MeshStandardMaterial({ color: '#2b1d15', roughness: 0.9 }),
      bag: new THREE.MeshStandardMaterial({ color: '#ece6da', roughness: 0.9 }),
    };
    this.mats = mats;
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
    const ball = new THREE.SphereGeometry(1, 12, 8);
    this.keep(cyl, ball, ...Object.values(mats));
    const mk = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; S.add(m); return m; };
    const bone = (r1, mat) => ({ m: mk(cyl, mat), r: r1 });
    const joint = (r, mat) => { const m = mk(ball, mat); m.scale.setScalar(r); return m; };
    this.body = {
      torso: mk(ball, mats.shirt),
      hips: mk(ball, mats.pants),
      head: mk(ball, mats.skin),
      hair: mk(ball, mats.hair),
      harness: mk(new THREE.TorusGeometry(0.15, 0.018, 6, 18), mats.black),
      bag: mk(cyl, mats.bag),
      bones: {
        uaL: bone(0.048, mats.shirt), uaR: bone(0.048, mats.shirt), faL: bone(0.04, mats.fore), faR: bone(0.04, mats.fore),
        thL: bone(0.058, mats.pants), thR: bone(0.058, mats.pants), shL: bone(0.044, mats.pants), shR: bone(0.044, mats.pants),
      },
      joints: {
        sL: joint(0.06, mats.shirt), sR: joint(0.06, mats.shirt), eL: joint(0.042, mats.skin), eR: joint(0.042, mats.skin),
        hL: joint(0.042, mats.skin), hR: joint(0.042, mats.skin), kL: joint(0.05, mats.pants), kR: joint(0.05, mats.pants),
      },
      shoes: [mk(ball, mats.shoe), mk(ball, mats.shoe)],
    };
    this.keep(this.body.harness.geometry);
    this._up = new THREE.Vector3(0, 1, 0);
    this._d = new THREE.Vector3();
  }

  placeBone(b, a, c) {
    const d = this._d.set(c.x - a.x, c.y - a.y, c.z - a.z);
    const len = d.length() || 1e-4;
    b.m.position.set((a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2);
    b.m.quaternion.setFromUnitVectors(this._up, d.multiplyScalar(1 / len));
    b.m.scale.set(b.r, len, b.r);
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
    const from = Math.min(last, Math.floor(this.pos));
    const to = Math.min(last, from + 1);
    const k = from === last ? 1 : this.pos - from;
    const P = (p) => ({ x: p.x, y: -p.y });
    const feetA = this.feetFor(from).map(P), feetB = this.feetFor(to).map(P);
    const resting = (ph.kind === 'rest' || ph.kind === 'start' || (run.done && !run.fell)) && this.pos >= goal - 0.001;
    const pose = solvePose({
      U: 0.066, t, k, from: P(this.pts[from]), to: P(this.pts[to]), fromFeet: feetA, toFeet: feetB,
      lead: from % 2 ? 'l' : 'r', f: ph.kind === 'hold' ? this.force : 0.15, pump: run.pump, resting,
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

    // 2D rig (y down) into 3D: hands on the rock, body out from it, elbows and knees pushed out
    const W = (p, out) => { const x = p.x + fallDX, y = -p.y + fallDY + lift * (out > 0.2 ? 1 : 0); return { x, y, z: this.wallZ(x, y) + out + (this.fall ? 0.3 : 0) }; };
    const bodyOut = lerp(0.44, 0.3, clamp(this.force, 0, 1));
    const hL = W(pose.armL.end, 0.07), hR = W(pose.armR.end, 0.07);
    const sL = W(pose.lS, bodyOut), sR = W(pose.rS, bodyOut);
    const eL = W(pose.armL.joint, (bodyOut + 0.07) / 2 + 0.1), eR = W(pose.armR.joint, (bodyOut + 0.07) / 2 + 0.1);
    const hip = W(pose.hip, 0.3 + this.cut * 0.12), lH = W(pose.lH, 0.3), rH = W(pose.rH, 0.3);
    const kL = W(pose.legL.joint, 0.44), kR = W(pose.legR.joint, 0.44);
    const fL = W(pose.legL.end, this.cut > 0.5 ? 0.35 : 0.09), fR = W(pose.legR.end, this.cut > 0.5 ? 0.35 : 0.09);
    const head = W(pose.head, bodyOut + 0.05);
    const sC = { x: (sL.x + sR.x) / 2, y: (sL.y + sR.y) / 2, z: (sL.z + sR.z) / 2 };
    this.pose3 = { hL, hR, hip, sC };

    const B = this.body, bn = B.bones, j = B.joints;
    this.placeBone(bn.uaL, sL, eL); this.placeBone(bn.uaR, sR, eR);
    this.placeBone(bn.faL, eL, hL); this.placeBone(bn.faR, eR, hR);
    this.placeBone(bn.thL, lH, kL); this.placeBone(bn.thR, rH, kR);
    this.placeBone(bn.shL, kL, fL); this.placeBone(bn.shR, kR, fR);
    j.sL.position.copy(sL); j.sR.position.copy(sR); j.eL.position.copy(eL); j.eR.position.copy(eR);
    j.hL.position.copy(hL); j.hR.position.copy(hR); j.kL.position.copy(kL); j.kR.position.copy(kR);
    // torso: an ellipsoid from hips to shoulders
    const tc = { x: (sC.x + hip.x) / 2, y: (sC.y + hip.y) / 2 + 0.03, z: (sC.z + hip.z) / 2 };
    B.torso.position.set(tc.x, tc.y, tc.z);
    const tlen = Math.hypot(sC.x - hip.x, sC.y - hip.y, sC.z - hip.z);
    B.torso.quaternion.setFromUnitVectors(this._up, this._d.set(sC.x - hip.x, sC.y - hip.y, sC.z - hip.z).normalize());
    B.torso.scale.set(0.135, tlen * 0.6, 0.095);
    B.hips.position.set(hip.x, hip.y + 0.02, hip.z);
    B.hips.scale.set(0.13, 0.09, 0.095);
    B.harness.position.set(hip.x, hip.y + 0.03, hip.z);
    B.harness.rotation.set(Math.PI / 2, 0, 0);
    B.bag.position.set(hip.x, hip.y - 0.02, hip.z + 0.14);
    B.bag.scale.set(0.055, 0.09, 0.055);
    // head looks up at the next hold
    B.head.position.set(head.x, head.y, head.z);
    B.head.scale.set(0.1, 0.115, 0.1);
    B.hair.position.set(head.x, head.y + 0.025, head.z + 0.02);
    B.hair.scale.set(0.105, 0.105, 0.1);
    B.shoes[0].position.set(fL.x, fL.y - 0.02, fL.z + 0.03); B.shoes[0].scale.set(0.05, 0.045, 0.1);
    B.shoes[1].position.set(fR.x, fR.y - 0.02, fR.z + 0.03); B.shoes[1].scale.set(0.05, 0.045, 0.1);
    // pumped forearms glow
    this.mats.fore.emissiveIntensity = clamp((run.pump - 0.2) * 0.9, 0, 0.7) * (0.75 + 0.25 * Math.sin(t * 9));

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
    this.marker.material.opacity += ((showMarker ? 0.55 + 0.2 * Math.sin(t * 5) : 0) - this.marker.material.opacity) * damp(dt, 0.15);
    this.holdMeshes.forEach((m, i) => { m.material.emissiveIntensity = i === from || i === to ? (run.inBand ? 0.25 + this.lockPulse * 0.6 : 0.05) : 0; });

    // particles
    for (const p of this.parts) { p.age += dt; p.vy -= 0.6 * dt; p.vx *= 0.98; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; }
    this.parts = this.parts.filter((p) => p.age < p.life);
    const pa = this.pointsObj.geometry.attributes.position, ca = this.pointsObj.geometry.attributes.color;
    this.parts.forEach((p, i) => { const a = 1 - p.age / p.life; pa.setXYZ(i, p.x, p.y, p.z); ca.setXYZ(i, p.c.r * a, p.c.g * a, p.c.b * a); });
    pa.needsUpdate = ca.needsUpdate = true;
    this.pointsObj.geometry.setDrawRange(0, this.parts.length);

    // sea swell
    const sp = this.sea.geometry.attributes.position, base = this.seaBase;
    for (let i = 0; i < sp.count; i++) {
      const x = base[i * 3], z = base[i * 3 + 2];
      sp.setY(i, base[i * 3 + 1] + Math.sin(x * 0.08 + t * 0.9) * 0.35 + Math.sin(z * 0.11 - t * 1.3) * 0.3);
    }
    sp.needsUpdate = true;
    this.sea.geometry.computeVertexNormals();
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

  updateRope(hip) {
    const pts = [new THREE.Vector3(hip.x, hip.y + 0.02, hip.z + 0.02)];
    const clipped = this.bolts.filter((b) => b.clipped).reverse();
    for (const b of clipped) pts.push(new THREE.Vector3(b.x, b.y - 0.16, b.z + 0.03));
    // down to the belayer at the foot of the cliff
    pts.push(new THREE.Vector3(0.6, 0.9, 1.2), new THREE.Vector3(0.7, 1.0, 1.6));
    if (pts.length === 3) pts.splice(1, 0, new THREE.Vector3((hip.x + 0.6) / 2, (hip.y + 0.9) / 2 - 0.4, (hip.z + 1.2) / 2 + 0.1));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const old = this.rope.geometry;
    this.rope.geometry = new THREE.TubeGeometry(curve, Math.min(120, pts.length * 14), 0.011, 5, false);
    old.dispose();
  }

  updateCamera(dt, run, ph, hip) {
    const cam = this.camera;
    const t = this.clock;
    let off, look, tau = 0.45;
    // establishing shot at the start, swooping in over the lead-in
    const intro = clamp(run.t / TUNING.lead, 0, 1);
    if (ph.kind === 'start' && !run.done) {
      const k = ease(intro);
      off = new THREE.Vector3(lerp(9, 1.5, k), lerp(1, -0.9, k), lerp(22, 5.6, k));
      look = new THREE.Vector3(lerp(-3, -0.2, k), lerp(5, 1.1, k), 0);
      tau = 0.25;
    } else if (this.fall) {
      off = new THREE.Vector3(1.6, 0.6, 5.4);
      look = new THREE.Vector3(0, 0.2, 0);
      tau = 0.12;
    } else if (this.topped) {
      const a = Math.min(1, this.topped / 3) * 1.2;
      off = new THREE.Vector3(Math.sin(a) * 4.5 + 0.8, 0.8 + a, Math.cos(a) * 4.5 + 1);
      look = new THREE.Vector3(-1.5 * a, 0.5, 2 * a);
      tau = 0.6;
    } else if (ph.kind === 'rest') {
      // pull wide along the cliff with the sea in shot
      off = new THREE.Vector3(2.6, 1.5, 3.4);
      look = new THREE.Vector3(-0.3, -0.5, 0.4);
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
    const dpr = Math.min(1.75, window.devicePixelRatio || 1);
    if (r.getPixelRatio() !== dpr) r.setPixelRatio(dpr);
    const size = r.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) { r.setSize(w, h, false); this.camera.aspect = w / h; this.aspect = w / h; this.camera.updateProjectionMatrix(); }
    canvas.hidden = false;
    r.render(this.scene, this.camera);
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
    this.sea.material.dispose();
    this.scene.clear();
  }
}
