// The home screen: Portland in 3D, built from the Environment Agency's LIDAR heights and a
// Sentinel-2 satellite pass (tools/portland/build.py makes the files). A drone camera loops the
// island past the crags; tap a crag and it flies in and holds on that cliff.
import * as THREE from './vendor/three.module.min.js';
import { renderer } from './world3d.js';
import { LANDMARKS } from './crags.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const damp = (dt, tau) => 1 - Math.exp(-dt / tau);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const LOOP_SECS = 95;

async function pixels(url) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  return g.getImageData(0, 0, bmp.width, bmp.height).data;
}

export class PortlandView {
  constructor(crags) {
    this.crags = crags;
    this.gl = renderer();
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 0.5, 5, 40000);
    this.t = 0;
    this.focus = null;
    this.ready = false;
    this.onPick = null;
    window.__portland = this; // for poking at in the console
    this.pins = document.createElement('div');
    this.pins.id = 'pins';
    document.body.insertBefore(this.pins, document.getElementById('app'));
  }

  async load(base = './portland/') {
    const [meta, hp, cp] = await Promise.all([fetch(base + 'meta.json').then((r) => r.json()), pixels(base + 'height.png'), pixels(base + 'colour.jpg')]);
    this.meta = meta;
    const { nx, nz } = meta;
    const H = new Float32Array(nx * nz);
    for (let i = 0; i < nx * nz; i++) H[i] = (hp[i * 4] * 256 + hp[i * 4 + 1]) / meta.hScale - meta.hOff;
    this.H = H;
    this.buildTerrain(H, cp);
    this.buildSky();
    this.buildLandmarks();
    this.placeCrags();
    this.buildPath();
    this.ready = true;
  }

  // metres east (x) and south (z) of the origin
  xz(lat, lon) { const m = this.meta; return { x: (lon - m.lon0) * m.kx, z: -(lat - m.lat0) * m.ky }; }
  hAt(x, z) {
    const m = this.meta;
    const gx = clamp((x - m.x0) / m.step, 0, m.nx - 1.001), gz = clamp((z - m.z0) / m.step, 0, m.nz - 1.001);
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j, H = this.H, n = m.nx;
    return (H[j * n + i] * (1 - fx) + H[j * n + i + 1] * fx) * (1 - fz) + (H[(j + 1) * n + i] * (1 - fx) + H[(j + 1) * n + i + 1] * fx) * fz;
  }

  buildTerrain(H, cp) {
    const { nx, nz, step, x0, z0 } = this.meta;
    const LAND = 0.3;
    const at = (i, j) => H[j * nx + i];
    // land: full resolution, only cells that touch land
    const map = new Int32Array(nx * nz).fill(-1);
    let nv = 0;
    const cells = [];
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        if (Math.max(at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)) <= LAND) continue;
        cells.push(j * nx + i);
        for (const k of [j * nx + i, j * nx + i + 1, (j + 1) * nx + i, (j + 1) * nx + i + 1]) if (map[k] < 0) map[k] = nv++;
      }
    }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
    for (let k = 0; k < nx * nz; k++) {
      const v = map[k];
      if (v < 0) continue;
      const i = k % nx, j = (k - i) / nx;
      let h = H[k];
      if (h <= LAND) h = -4; // the coast drops into the water instead of skimming it
      pos[v * 3] = x0 + i * step; pos[v * 3 + 1] = h; pos[v * 3 + 2] = z0 + j * step;
      const hx = (at(Math.min(nx - 1, i + 1), j) - at(Math.max(0, i - 1), j)) / (2 * step);
      const hz = (at(i, Math.min(nz - 1, j + 1)) - at(i, Math.max(0, j - 1))) / (2 * step);
      const len = Math.hypot(hx, 1, hz);
      nor[v * 3] = -hx / len; nor[v * 3 + 1] = 1 / len; nor[v * 3 + 2] = -hz / len;
      // satellite colour, lifted a little; steep ground becomes bare pale limestone, which the
      // satellite can't see because it looks straight down
      let r = cp[k * 4] / 255, g = cp[k * 4 + 1] / 255, b = cp[k * 4 + 2] / 255;
      const lum = (r + g + b) / 3;
      r = lum + (r - lum) * 1.15; g = lum + (g - lum) * 1.15; b = lum + (b - lum) * 1.15;
      const slope = Math.hypot(hx, hz);
      const rock = smooth(0.85, 1.7, slope) * (h > 1 ? 0.85 : 0);
      const n = ((Math.sin(i * 12.9898 + j * 78.233) * 43758.5453) % 1 + 1) % 1;
      const lr = 0.7 + n * 0.08, lg = 0.68 + n * 0.08, lb = 0.61 + n * 0.07;
      // cheap ambient occlusion from the local curvature: hollows darker, ridges a touch lighter
      const R = 3, ii = clamp(i, R, nx - 1 - R), jj = clamp(j, R, nz - 1 - R);
      const lap = (at(ii - R, jj) + at(ii + R, jj) + at(ii, jj - R) + at(ii, jj + R)) / 4 - at(ii, jj);
      const ao = clamp(1 - lap * 0.035, 0.7, 1.12);
      col[v * 3] = (r + (lr - r) * rock) * ao; col[v * 3 + 1] = (g + (lg - g) * rock) * ao; col[v * 3 + 2] = (b + (lb - b) * rock) * ao;
    }
    const idx = new Uint32Array(cells.length * 6);
    cells.forEach((k, c) => {
      const a = map[k], b = map[k + 1], d = map[k + nx], e = map[k + nx + 1];
      idx.set([a, d, b, b, d, e], c * 6);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    // The satellite is 10 m a pixel, so up close it's soft. Add detail in the shader from world
    // position: speckle in the fields, and bedding lines and streaks on steep rock.
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWNorm;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNorm = normalize(mat3(modelMatrix) * objectNormal);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWPos; varying vec3 vWNorm;
          float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float flatG = smoothstep(0.6, 0.9, vWNorm.y);
          float rockF = 1.0 - smoothstep(0.4, 0.75, vWNorm.y);
          float sp = vn(vWPos.xz * 0.45) * 0.6 + vn(vWPos.xz * 1.9) * 0.4;
          diffuseColor.rgb *= mix(1.0, 0.84 + 0.32 * sp, flatG);
          float bed = 0.5 + 0.5 * sin(vWPos.y * 1.3 + vn(vWPos.xz * 0.05) * 7.0);
          float streak = vn(vec2((vWPos.x + vWPos.z) * 0.8, vWPos.y * 0.04));
          diffuseColor.rgb *= mix(1.0, 0.74 + 0.2 * bed + 0.2 * streak, rockF);`);
    };
    this.land = new THREE.Mesh(geo, mat);
    this.scene.add(this.land);

    // the sea inside the data: a coarser grid coloured from the satellite (shallows, harbour, weed)
    const S = 4, sx = Math.floor((nx - 1) / S) + 1, sz = Math.floor((nz - 1) / S) + 1;
    const deep = new THREE.Color('#1d4f66');
    const sp = new Float32Array(sx * sz * 3), sc = new Float32Array(sx * sz * 3);
    for (let j = 0; j < sz; j++) {
      for (let i = 0; i < sx; i++) {
        const v = j * sx + i, k = j * S * nx + i * S;
        sp.set([x0 + i * S * step, 0, z0 + j * S * step], v * 3);
        const edge = smooth(0, 40, Math.min(i, j, sx - 1 - i, sz - 1 - j));
        const r = cp[k * 4] / 255, g = cp[k * 4 + 1] / 255, b = cp[k * 4 + 2] / 255;
        sc.set([deep.r + (r * 0.9 - deep.r) * edge * 0.75, deep.g + (g * 0.95 - deep.g) * edge * 0.75, deep.b + (b * 1.1 - deep.b) * edge * 0.75], v * 3);
      }
    }
    const si = [];
    for (let j = 0; j < sz - 1; j++) for (let i = 0; i < sx - 1; i++) { const a = j * sx + i; si.push(a, a + sx, a + 1, a + 1, a + sx, a + sx + 1); }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    sg.setAttribute('color', new THREE.BufferAttribute(sc, 3));
    sg.setIndex(si);
    sg.computeVertexNormals();
    this.seaMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.05 });
    this.scene.add(new THREE.Mesh(sg, this.seaMat));
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(80000, 80000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: deep, roughness: 0.22 }));
    outer.position.y = -0.6;
    this.scene.add(outer);
  }

  buildSky() {
    const S = this.scene;
    this.sunDir = new THREE.Vector3(-0.55, 0.32, 0.35).normalize(); // late afternoon, over the sea to the south west
    const hor = new THREE.Color('#e9dcc4');
    S.fog = new THREE.Fog(hor.clone().lerp(new THREE.Color('#a9c4dc'), 0.55), 3000, 16000);
    const sky = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { zen: { value: new THREE.Color('#3d73bd') }, hor: { value: hor }, sunD: { value: this.sunDir } },
      vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 zen; uniform vec3 hor; uniform vec3 sunD; varying vec3 vD;
        void main(){ float h = max(vD.y, 0.0); vec3 c = mix(hor, zen, pow(h, 0.5));
        float s = max(dot(normalize(vD), sunD), 0.0); c += vec3(1.0,0.93,0.8) * (pow(s, 600.0) * 2.0 + pow(s, 10.0) * 0.3);
        gl_FragColor = vec4(c, 1.0); }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(30000, 32, 16), sky);
    S.add(this.sky);
    S.add(new THREE.HemisphereLight('#c3daf7', '#5f5a45', 1.0));
    const sun = new THREE.DirectionalLight('#ffe0b8', 2.4);
    sun.position.copy(this.sunDir).multiplyScalar(10000);
    S.add(sun);
  }

  buildLandmarks() {
    const S = this.scene;
    // Portland Bill lighthouse: a white tower with a red band, 41 m tall
    const b = LANDMARKS.find((l) => l.id === 'bill');
    const p = this.xz(b.lat, b.lon);
    const g = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({ color: '#f4f2ee', roughness: 0.6 });
    const red = new THREE.MeshStandardMaterial({ color: '#c8262a', roughness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: '#202428', roughness: 0.4, metalness: 0.5 });
    const add = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; g.add(m); };
    add(new THREE.CylinderGeometry(3.2, 4.6, 14, 20), white, 7);
    add(new THREE.CylinderGeometry(2.9, 3.2, 10, 20), red, 19);
    add(new THREE.CylinderGeometry(2.6, 2.9, 10, 20), white, 29);
    add(new THREE.CylinderGeometry(3.4, 3.4, 1, 20), dark, 34.5);
    add(new THREE.CylinderGeometry(2.0, 2.0, 4, 16), new THREE.MeshStandardMaterial({ color: '#ffe9a8', emissive: '#ffcf6a', emissiveIntensity: 0.6, roughness: 0.2 }), 37);
    add(new THREE.ConeGeometry(2.4, 3, 16), dark, 40.5);
    g.position.set(p.x, this.hAt(p.x, p.z) - 0.5, p.z);
    S.add(g);
    this.bill = g.position.clone();
  }

  // Put each crag on its cliff: the steepest ground within 120 m of the grid reference, with the
  // direction the face looks (downhill) for the camera.
  placeCrags() {
    const { step } = this.meta;
    for (const c of this.crags) {
      const p = this.xz(c.lat, c.lon);
      let best = null;
      for (let dz = -120; dz <= 120; dz += step) {
        for (let dx = -120; dx <= 120; dx += step) {
          const x = p.x + dx, z = p.z + dz, h = this.hAt(x, z);
          if (h < 4) continue;
          const gx = (this.hAt(x + step, z) - this.hAt(x - step, z)) / (2 * step), gz = (this.hAt(x, z + step) - this.hAt(x, z - step)) / (2 * step);
          const s = Math.hypot(gx, gz) - Math.hypot(dx, dz) / 600;
          if (best && s <= best.s) continue;
          // a sea cliff: the ground keeps falling to the sea within 400 m, so not a quarry face inland
          const l = Math.hypot(gx, gz) || 1;
          let sea = false;
          for (let d = 20; d <= 400 && !sea; d += 20) sea = this.hAt(x - (gx / l) * d, z - (gz / l) * d) < 1;
          if (sea) best = { x, z, h, s, nx: -gx, nz: -gz };
        }
      }
      const len = Math.hypot(best.nx, best.nz) || 1;
      const n = { x: best.nx / len, z: best.nz / len };
      // the cliff top: walk inland until the ground levels out
      let tx = best.x, tz = best.z;
      for (let k = 0; k < 20; k++) {
        const s = Math.hypot(this.hAt(tx + step, tz) - this.hAt(tx - step, tz), this.hAt(tx, tz + step) - this.hAt(tx, tz - step)) / (2 * step);
        if (s < 0.35) break;
        tx -= n.x * step * 0.6; tz -= n.z * step * 0.6;
      }
      c.view = { face: new THREE.Vector3(best.x, best.h, best.z), top: new THREE.Vector3(tx, this.hAt(tx, tz), tz), n };
      // a light on the cliff top
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 70, 8), new THREE.MeshBasicMaterial({ color: '#ffb21e', transparent: true, opacity: 0.55, fog: false, depthWrite: false }));
      beam.position.set(tx, c.view.top.y + 35, tz);
      this.scene.add(beam);
      c.beam = beam;
      const el = document.createElement('button');
      el.className = 'pin';
      el.type = 'button';
      el.innerHTML = '<b></b><span></span>';
      el.querySelector('b').textContent = c.name;
      // pick on press, not click: the label moves with the flyby, so the release can land off it
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); this.onPick?.(c.id); });
      el.addEventListener('click', (e) => { if (e.detail === 0) this.onPick?.(c.id); }); // keyboard
      this.pins.append(el);
      c.pin = el;
    }
  }

  setPinInfo(id, text) { const c = this.crags.find((x) => x.id === id); if (c?.pin) c.pin.querySelector('span').textContent = text; }

  // The drone's loop: north over Chesil, down the West Cliffs past each crag, round the Bill, up the
  // east side and back over the Verne. Eye and target each follow a closed spline.
  buildPath() {
    const eyes = [], looks = [];
    const at = (x, z, up) => new THREE.Vector3(x, Math.max(this.hAt(x, z), 0) + up, z);
    const lm = (id) => { const l = LANDMARKS.find((x) => x.id === id); return this.xz(l.lat, l.lon); };
    const ch = lm('chesil'), ve = lm('verne');
    eyes.push(at(ch.x - 500, ch.z - 400, 520)); looks.push(at(ch.x + 900, ch.z + 1500, 60));
    const west = ['blacknor-south', 'battleship', 'wallsend', 'coastguard'];
    const east = ['cheyne', 'cuttings'];
    const viewOf = (c, out, up) => {
      const v = c.view;
      eyes.push(new THREE.Vector3(v.face.x + v.n.x * out, v.top.y + up, v.face.z + v.n.z * out));
      looks.push(v.face.clone());
    };
    for (const id of west) { const c = this.crags.find((x) => x.id === id); if (c) viewOf(c, 520, 260); }
    const bill = this.bill;
    eyes.push(new THREE.Vector3(bill.x - 380, 190, bill.z + 480)); looks.push(bill.clone().add(new THREE.Vector3(0, 30, 0)));
    eyes.push(new THREE.Vector3(bill.x + 550, 230, bill.z + 250)); looks.push(at(bill.x, bill.z - 800, 30));
    for (const id of east) { const c = this.crags.find((x) => x.id === id); if (c) viewOf(c, 520, 270); }
    eyes.push(at(ve.x + 800, ve.z - 800, 480)); looks.push(at(ve.x, ve.z, 40));
    this.eyePath = new THREE.CatmullRomCurve3(eyes, true, 'centripetal');
    this.lookPath = new THREE.CatmullRomCurve3(looks, true, 'centripetal');
    this.camPos = this.eyePath.getPointAt(0);
    this.camLook = this.lookPath.getPointAt(0);
    this.u = 0;
  }

  select(id) { this.focus = id ? this.crags.find((c) => c.id === id) : null; }

  /** Card elements ({ id, el }) whose windows each show a small looping flyby of their crag. */
  setCards(cards) { this.cards = cards; }

  // A slow orbit in front of a crag: swings along the cliff and back, so you see the face and its neighbours
  orbit(c, t, dist, up, out = new THREE.Vector3()) {
    const v = c.view;
    const a = Math.sin(t * 0.16 + v.face.x * 0.01) * 0.75;
    const nx = v.n.x * Math.cos(a) - v.n.z * Math.sin(a), nz = v.n.x * Math.sin(a) + v.n.z * Math.cos(a);
    out.set(v.face.x + nx * dist, v.top.y + up + Math.sin(t * 0.23) * up * 0.15, v.face.z + nz * dist);
    out.y = Math.max(out.y, this.hAt(out.x, out.z) + 40);
    return out;
  }

  frame(dt, w, h) {
    if (!this.ready) return;
    const { r, canvas } = this.gl;
    canvas.hidden = false;
    canvas.classList.remove('behind');
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    if (r.getPixelRatio() !== dpr) r.setPixelRatio(dpr);
    const size = r.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) { r.setSize(w, h, false); }
    if (this.camera.aspect !== w / h) { this.camera.aspect = w / h; this.camera.fov = w > h ? 42 : 58; this.camera.updateProjectionMatrix(); }
    this.t += dt;
    let eye, look, tau;
    if (this.focus) {
      // the picked crag's own flyby: a slow orbit out at sea in front of the face
      eye = this.orbit(this.focus, this.t, 560, 210);
      look = this.focus.view.face.clone();
      tau = 1.4;
    } else {
      this.u = (this.u + dt / LOOP_SECS) % 1;
      eye = this.eyePath.getPointAt(this.u);
      look = this.lookPath.getPointAt(this.u);
      eye.y = Math.max(eye.y, this.hAt(eye.x, eye.z) + 60);
      tau = 0.9;
    }
    this.camPos.lerp(eye, damp(dt, tau));
    this.camLook.lerp(look, damp(dt, tau * 0.8));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    // the panel covers the bottom of the screen, so the picture's centre sits higher: the crag
    // lands in the top third when picked, a little above middle on the flyby
    this.shift = (this.shift ?? 0.14) + ((this.focus ? 0.3 : 0.14) - (this.shift ?? 0.14)) * damp(dt, 0.8);
    this.camera.setViewOffset(w, h, 0, Math.round(h * this.shift), w, h);
    this.sky.position.copy(this.camPos);
    for (const c of this.crags) c.beam.material.opacity = (this.focus ? (c === this.focus ? 0.75 : 0.15) : 0.5) * (0.8 + 0.2 * Math.sin(this.t * 2 + c.view.top.x));
    r.render(this.scene, this.camera);
    this.renderCards(w, h);
    // labels follow their cliff tops
    const v = new THREE.Vector3();
    for (const c of this.crags) {
      v.copy(c.view.top).add(new THREE.Vector3(0, 75, 0)).project(this.camera);
      const dist = this.camPos.distanceTo(c.view.top);
      const show = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && !this.focus && dist < 6000;
      c.pin.hidden = !show;
      if (show) {
        c.pin.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -100%) scale(${clamp(1.6 - dist / 4000, 0.7, 1.15).toFixed(3)})`;
        c.pin.classList.toggle('active', c === this.focus);
      }
    }
  }

  // Each card's window is a hole in the page: render that crag's flyby into the same canvas there
  renderCards(w, h) {
    if (!this.cards?.length) return;
    const r = this.gl.r;
    const cam = this.cardCam || (this.cardCam = new THREE.PerspectiveCamera(48, 1.5, 5, 40000));
    r.setScissorTest(true);
    for (const { id, el } of this.cards) {
      if (!el.isConnected) continue;
      const b = el.getBoundingClientRect();
      if (b.width < 8 || b.right < 0 || b.left > w || b.bottom < 0 || b.top > h) continue;
      const c = this.crags.find((x) => x.id === id);
      if (!c?.view) continue;
      this.orbit(c, this.t + 7, 340, 130, cam.position);
      cam.aspect = b.width / b.height;
      cam.updateProjectionMatrix();
      cam.lookAt(c.view.face);
      this.sky.position.copy(cam.position);
      const x = Math.round(b.left), y = Math.round(h - b.bottom), cw = Math.round(b.width), ch = Math.round(b.height);
      r.setViewport(x, y, cw, ch);
      r.setScissor(x, y, cw, ch);
      r.render(this.scene, cam);
    }
    r.setScissorTest(false);
    r.setViewport(0, 0, w, h);
    this.sky.position.copy(this.camPos);
  }

  hide() { this.pins.hidden = true; }
  show() { this.pins.hidden = false; }
}
