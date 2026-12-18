// The home screen: Portland in 3D, built from the Environment Agency's LIDAR heights and a
// Sentinel-2 satellite pass (tools/portland/build.py makes the files). A drone camera loops the
// island past the crags; tap a crag and it flies in and holds on that cliff.
import * as THREE from './vendor/three.module.min.js';
import { renderer } from './world3d.js';
import { rockMaterial, CLIP } from './rock.js';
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

// Terrain with a top-down colour map; steep faces get Portland stone (bedding, streaks, lichen)
// from world position instead, since a top-down picture stretches down a wall.
// Water: small waves in the normal from world position and time, so the sun glints and the sky
// reflection breaks up, and a pale band of surf where the sea meets the rock (from the terrain
// height under the water, sampled in the vertex colour's alpha would be nicer; here it's depth).
function waterMaterial(mat, view) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = view.timeU || (view.timeU = { value: 0 });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos; uniform float uTime;
        vec2 wave(vec2 p, vec2 d, float k, float sp) { float ph = dot(p, d) * k + uTime * sp; return d * cos(ph) * k; }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 p = vWPos.xz;
        vec2 g = wave(p, normalize(vec2(1.0, 0.35)), 0.09, 1.3) * 0.5 + wave(p, normalize(vec2(-0.4, 1.0)), 0.21, 1.9) * 0.25
               + wave(p, normalize(vec2(0.8, -0.6)), 0.55, 2.7) * 0.08 + wave(p, normalize(vec2(-0.9, -0.2)), 1.3, 3.6) * 0.03;
        float fade = 1.0 - smoothstep(300.0, 4000.0, length(vWPos - cameraPosition));
        normal = normalize((viewMatrix * vec4(normalize(vec3(-g.x * fade, 1.0, -g.y * fade)), 0.0)).xyz);`);
  };
  return mat;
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
    // 1 m patches round the crags (tools/portland/build_ea.py): decoded first, so hAt() and the
    // island mesh (which leaves a hole under each) know about them
    this.patches = await Promise.all((meta.patches || []).map(async (pm) => {
      const px = await pixels(base + `patch-${pm.id}.png`);
      const h = new Float32Array(pm.nx * pm.nz);
      for (let i = 0; i < h.length; i++) h[i] = (px[i * 4] * 256 + px[i * 4 + 1]) / meta.hScale - meta.hOff;
      return { ...pm, h, x1: pm.x0 + (pm.nx - 1) * pm.step, z1: pm.z0 + (pm.nz - 1) * pm.step };
    }));
    // the LIDAR area in 1 km tiles of 2 m heights (build_ea.py), streamed with distance LOD
    this.tiles = await Promise.all((meta.tiles || []).map(async (tm) => {
      const px = await pixels(base + `t/${tm.id}.png`);
      const n = tm.n, h = new Float32Array(n * n);
      for (let i = 0; i < h.length; i++) h[i] = (px[i * 4] * 256 + px[i * 4 + 1]) / meta.hScale - meta.hOff;
      const [ax, bx, cx] = tm.ax, [az, bz, cz] = tm.az, det = bx * cz - cx * bz;
      // inverse of the affine (i, j) -> (x, z), for looking heights up
      return { ...tm, h, inv: (x, z) => { const dx = x - ax, dz = z - az; return [(cz * dx - cx * dz) / det, (-bz * dx + bx * dz) / det]; } };
    }));
    this.buildTerrain(H, cp);
    this.buildPatches(base);
    this.buildTiles(base);
    this.buildSky();
    this.buildLandmarks();
    this.placeCrags();
    this.placeRoutes();
    this.buildPath();
    this.ready = true;
  }

  // metres east (x) and south (z) of the origin
  xz(lat, lon) { const m = this.meta; return { x: (lon - m.lon0) * m.kx, z: -(lat - m.lat0) * m.ky }; }
  hAt(x, z) {
    for (const p of this.patches || []) {
      if (x < p.x0 || x > p.x1 || z < p.z0 || z > p.z1) continue;
      const gx = Math.min((x - p.x0) / p.step, p.nx - 1.001), gz = Math.min((z - p.z0) / p.step, p.nz - 1.001);
      const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j, H = p.h, n = p.nx;
      return (H[j * n + i] * (1 - fx) + H[j * n + i + 1] * fx) * (1 - fz) + (H[(j + 1) * n + i] * (1 - fx) + H[(j + 1) * n + i + 1] * fx) * fz;
    }
    for (const t of this.tiles || []) {
      const [gi, gj] = t.inv(x, z), n = t.n;
      if (gi < 0 || gj < 0 || gi > n - 1 || gj > n - 1) continue;
      const i = Math.min(Math.floor(gi), n - 2), j = Math.min(Math.floor(gj), n - 2), fx = gi - i, fz = gj - j, H = t.h;
      return (H[j * n + i] * (1 - fx) + H[j * n + i + 1] * fx) * (1 - fz) + (H[(j + 1) * n + i] * (1 - fx) + H[(j + 1) * n + i + 1] * fx) * fz;
    }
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
        // leave a hole where a 1 m patch takes over (the patch's outer 15 m matches this grid)
        const cx = x0 + (i + 0.5) * step, cz = z0 + (j + 0.5) * step;
        if (this.patches.some((p) => cx > p.x0 + 6 && cx < p.x1 - 6 && cz > p.z0 + 6 && cz < p.z1 - 6)) continue;
        if (this.tiles.some((t) => { const [a, b] = t.inv(cx, cz); return a > 2 && b > 2 && a < t.n - 3 && b < t.n - 3; })) continue;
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
    this.seaMat = waterMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.16, metalness: 0.05 }), this);
    this.scene.add(new THREE.Mesh(sg, this.seaMat));
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(80000, 80000).rotateX(-Math.PI / 2), waterMaterial(new THREE.MeshStandardMaterial({ color: deep, roughness: 0.16 }), this));
    outer.position.y = -0.6;
    this.scene.add(outer);
  }

  // Each patch: a 1 m grid with its baked 0.5 m colour, and a half-resolution index for when it's far off
  buildPatches(base) {
    const loader = new THREE.TextureLoader();
    this.patchMeshes = [];
    for (const p of this.patches) {
      const { nx, nz, step, h } = p;
      const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2), nor = new Float32Array(nx * nz * 3);
      const at = (i, j) => h[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)];
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const v = j * nx + i;
          pos[v * 3] = p.x0 + i * step; pos[v * 3 + 1] = h[v]; pos[v * 3 + 2] = p.z0 + j * step;
          uv[v * 2] = i / (nx - 1); uv[v * 2 + 1] = 1 - j / (nz - 1);
          const hx = (at(i + 1, j) - at(i - 1, j)) / (2 * step), hz = (at(i, j + 1) - at(i, j - 1)) / (2 * step);
          const l = Math.hypot(hx, 1, hz);
          nor[v * 3] = -hx / l; nor[v * 3 + 1] = 1 / l; nor[v * 3 + 2] = -hz / l;
        }
      }
      const tri = (S) => {
        const out = [];
        for (let j = 0; j + S < nz; j += S) for (let i = 0; i + S < nx; i += S) {
          const a = j * nx + i, b = a + S, d = a + S * nx, e = d + S;
          // split each square along its flatter diagonal, so ridges and block edges stay crisp
          if (Math.abs(h[a] - h[e]) < Math.abs(h[b] - h[d])) out.push(a, d, e, a, e, b); else out.push(a, d, b, b, d, e);
        }
        return new THREE.BufferAttribute(new Uint32Array(out), 1);
      };
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      const full = tri(1), half = tri(2);
      geo.setIndex(half);
      const map = loader.load(base + `patch-${p.id}.jpg`);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
      const mat = rockMaterial({ map, bump: 1 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData = { full, half, centre: new THREE.Vector3((p.x0 + p.x1) / 2, 30, (p.z0 + p.z1) / 2) };
      this.scene.add(mesh);
      this.patchMeshes.push(mesh);
    }
  }

  // Tiles: one vertex every 2 m. The index is built per level of detail (every 1, 2, 4 or 8 vertices)
  // when first needed, leaving holes under the 1 m patches, plus a skirt round the edge that hides
  // cracks where neighbours are at different detail.
  buildTiles(base) {
    const loader = this.loader = new THREE.TextureLoader();
    this.base = base;
    this.tileMeshes = [];
    for (const t of this.tiles) {
      const map = loader.load(base + `t/${t.id}.jpg`);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
      const coarse = this.tileGeometry(t, 4);
      const mesh = new THREE.Mesh(coarse.geo, rockMaterial({ map, bump: 1 }));
      mesh.castShadow = mesh.receiveShadow = true;
      const [ax, bx, cx] = t.ax, [az, bz, cz] = t.az, c = t.n / 2;
      mesh.userData = { t, coarse, fine: null, loTex: map, hiTex: null, centre: new THREE.Vector3(ax + bx * c + cx * c, 20, az + bz * c + cz * c), key: '' };
      this.scene.add(mesh);
      this.tileMeshes.push(mesh);
    }
  }

  // A tile's mesh using every k-th height (k = 1: 2 m, k = 4: 8 m). Indices are made per level of
  // detail when first needed, leaving holes under the 1 m patches, and a skirt round the edge hides
  // cracks where neighbours are at different detail. Normals and UVs are packed small: phones.
  tileGeometry(t, k) {
    const N = t.n, n = Math.floor((N - 1) / k) + 1, H = t.h, [ax, bx, cx] = t.ax, [az, bz, cz] = t.az;
    const h = (i, j) => H[clamp(j * k, 0, N - 1) * N + clamp(i * k, 0, N - 1)];
    const ring = 4 * (n - 1), nv = n * n + ring;
    const pos = new Float32Array(nv * 3), uv = new Uint16Array(nv * 2), nor = new Int8Array(nv * 3);
    const sx = Math.hypot(bx, bz) * k, sz = Math.hypot(cx, cz) * k;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const v = j * n + i, gi = i * k, gj = j * k;
        pos[v * 3] = ax + bx * gi + cx * gj; pos[v * 3 + 1] = h(i, j); pos[v * 3 + 2] = az + bz * gi + cz * gj;
        uv[v * 2] = Math.round((i / (n - 1)) * 65535); uv[v * 2 + 1] = Math.round((1 - j / (n - 1)) * 65535);
        const hi = (h(i + 1, j) - h(i - 1, j)) / (2 * sx), hj = (h(i, j + 1) - h(i, j - 1)) / (2 * sz);
        const l = Math.hypot(hi, 1, hj);
        nor[v * 3] = Math.round((-hi / l) * 127); nor[v * 3 + 1] = Math.round((1 / l) * 127); nor[v * 3 + 2] = Math.round((-hj / l) * 127);
      }
    }
    const edge = [];
    for (let i = 0; i < n - 1; i++) edge.push(i);
    for (let j = 0; j < n - 1; j++) edge.push(j * n + n - 1);
    for (let i = n - 1; i > 0; i--) edge.push((n - 1) * n + i);
    for (let j = n - 1; j > 0; j--) edge.push(j * n);
    edge.forEach((v, e) => {
      const w = n * n + e;
      pos[w * 3] = pos[v * 3]; pos[w * 3 + 1] = pos[v * 3 + 1] - 6; pos[w * 3 + 2] = pos[v * 3 + 2];
      uv[w * 2] = uv[v * 2]; uv[w * 2 + 1] = uv[v * 2 + 1];
      nor[w * 3] = nor[v * 3]; nor[w * 3 + 1] = nor[v * 3 + 1]; nor[w * 3 + 2] = nor[v * 3 + 2];
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
    // cells under a 1 m patch are left out (the patch's outer 15 m matches these heights)
    const hole = new Uint8Array((n - 1) * (n - 1));
    for (const p of this.patches) {
      const [pi0, pj0] = t.inv(p.x0, p.z0), [pi1, pj1] = t.inv(p.x1, p.z1);
      if (Math.max(pi0, pi1) < 0 || Math.min(pi0, pi1) > N || Math.max(pj0, pj1) < 0 || Math.min(pj0, pj1) > N) continue;
      for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
        const gi = (i + 0.5) * k, gj = (j + 0.5) * k;
        const x = ax + bx * gi + cx * gj, z = az + bz * gi + cz * gj;
        if (x > p.x0 + 6 && x < p.x1 - 6 && z > p.z0 + 6 && z < p.z1 - 6) hole[j * (n - 1) + i] = 1;
      }
    }
    const levels = {};
    const index = (S) => {
      if (levels[S]) return levels[S];
      const out = [];
      for (let j = 0; j + S < n; j += S) for (let i = 0; i + S < n; i += S) {
        if (hole[j * (n - 1) + i] || hole[Math.min(n - 2, j + S - 1) * (n - 1) + Math.min(n - 2, i + S - 1)]) continue;
        const a = j * n + i, b = a + S, d = a + S * n, e = d + S;
        if (Math.abs(pos[a * 3 + 1] - pos[e * 3 + 1]) < Math.abs(pos[b * 3 + 1] - pos[d * 3 + 1])) out.push(a, d, e, a, e, b); else out.push(a, d, b, b, d, e);
      }
      for (let e = 0; e < edge.length; e++) {
        const a = edge[e], b = edge[(e + 1) % edge.length], c = n * n + e, d = n * n + (e + 1) % edge.length;
        out.push(a, c, b, b, c, d);
      }
      levels[S] = new THREE.BufferAttribute(new Uint32Array(out), 1);
      return levels[S];
    };
    geo.setIndex(index(1));
    geo.computeBoundingSphere();
    return { geo, index };
  }

  // full 1 m triangles for patches near the camera, half resolution further off
  patchLod(cam) {
    for (const m of this.tileMeshes || []) {
      // distance to the nearest edge of the 1 km square, roughly; the 2 m mesh is made when the
      // camera comes within about 1 km, and dropped again (to save memory) once it's well away
      const u = m.userData, d = Math.max(0, cam.position.distanceTo(u.centre) - 650);
      if (d < 900 && !u.fine) {
        u.fine = this.tileGeometry(u.t, 1);
        // the 50 cm photo for tiles close by, swapped in once it has loaded
        if (u.t.hi) u.hiTex = this.loader.load(this.base + `t/${u.t.id}-hi.jpg`, (tex) => { if (u.hiTex === tex) { m.material.map = tex; m.material.needsUpdate = true; } });
        if (u.hiTex) { u.hiTex.colorSpace = THREE.SRGBColorSpace; u.hiTex.anisotropy = 4; }
      }
      if (d > 2000 && u.fine) {
        u.fine.geo.dispose(); u.fine = null;
        if (u.hiTex) { m.material.map = u.loTex; m.material.needsUpdate = true; u.hiTex.dispose(); u.hiTex = null; }
      }
      const [g, S] = u.fine && d < 1200 ? [u.fine, d < 350 ? 1 : 2] : [u.coarse, d < 3000 ? 1 : 2];
      const key = `${g === u.fine}${S}`;
      if (key !== u.key) { u.key = key; g.geo.setIndex(g.index(S)); m.geometry = g.geo; }
    }
    for (const m of this.patchMeshes || []) {
      const near = cam.position.distanceTo(m.userData.centre) < 1100;
      const want = near ? m.userData.full : m.userData.half;
      if (m.geometry.index !== want) m.geometry.setIndex(want);
    }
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
    const sun = this.sun = new THREE.DirectionalLight('#ffe0b8', 2.6);
    // cliffs and boulders cast real shadows near where the camera is looking
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.6;
    S.add(sun.target);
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

  // Where each climb is: the steepest rock near its sector's position (a sector marked `spot` is one
  // feature, like Fallen Slab, so its climbs stay on it), climbs spread along the face 9 m apart
  // in guidebook order, left to right as you face the rock. Each gets a line from foot to top.
  placeRoutes() {
    const slopeAt = (x, z) => Math.hypot(this.hAt(x + 1.5, z) - this.hAt(x - 1.5, z), this.hAt(x, z + 1.5) - this.hAt(x, z - 1.5)) / 3;
    const normalAt = (x, z) => {
      const gx = this.hAt(x + 3, z) - this.hAt(x - 3, z), gz = this.hAt(x, z + 3) - this.hAt(x, z - 3), l = Math.hypot(gx, gz) || 1;
      return { x: -gx / l, z: -gz / l }; // downhill: out of the rock
    };
    // the band of steep ground through a point: walk out to its foot and in to its top
    const band = (x, z, maxH = Infinity) => {
      if (this.hAt(x, z) < 1 || slopeAt(x, z) < 0.9) return null;
      const n = normalAt(x, z);
      let fx = x, fz = z, tx = x, tz = z;
      // steep in this direction only, so a boulder's crest (the ground drops away behind) ends it
      const rise = (x1, z1, s) => this.hAt(x1 - n.x * s, z1 - n.z * s) - this.hAt(x1, z1);
      for (let k = 0; k < 80 && rise(fx, fz, -0.5) < -0.4; k++) { fx += n.x * 0.5; fz += n.z * 0.5; }
      const fh = this.hAt(fx, fz);
      for (let k = 0; k < 120 && rise(tx, tz, 0.5) > 0.4 && this.hAt(tx, tz) - fh < maxH; k++) { tx -= n.x * 0.5; tz -= n.z * 0.5; }
      return { fx, fz, tx, tz, n, h: this.hAt(tx, tz) - this.hAt(fx, fz) };
    };
    // the crag: the tallest band of cliff near the guidebook spot, not just the steepest metre
    // (that can be a sea-cliff ledge or a boulder in the undercliff)
    const crag = (x0, z0, R, maxH, st) => {
      let best = null;
      for (let dz = -R; dz <= R; dz += st) for (let dx = -R; dx <= R; dx += st) {
        const b = band(x0 + dx, z0 + dz, maxH);
        if (!b) continue;
        const s = b.h - Math.hypot(dx, dz) / R * 6;
        if (!best || s > best.s) best = { ...b, x: x0 + dx, z: z0 + dz, s };
      }
      return best;
    };
    for (const c of this.crags) {
      for (const sec of c.sectors || []) {
        const p = this.xz(sec.lat, sec.lon);
        // guidebook spots are rough, and often given at the path down: look a good way round
        // a spot (one boulder) is placed exactly, and maxH stops a line running on up the slope behind
        const maxH = sec.maxH ?? Infinity; // null: no limit
        const f = sec.spot ? crag(p.x, p.z, 8, maxH, 1) : crag(p.x, p.z, 100, maxH, 3);
        if (!f) continue;
        const side = { x: f.n.z, z: -f.n.x }; // left to right as you face the rock
        const rs = c.routes.filter((r) => r.sector === sec.id);
        rs.forEach((r, k) => {
          // shift: metres along the face, for a line known to be off-centre (Fallen Slab's arête)
          const off = (sec.spot ? (k - (rs.length - 1) / 2) * 3 : (k - (rs.length - 1) / 2) * 9) + (sec.shift || 0);
          const x = f.x + side.x * off, z = f.z + side.z * off;
          // in and out from the sea to the tallest bit of cliff at this spot along the crag
          let b = null;
          const D = sec.spot ? 4 : 24;
          for (let d = -D; d <= D; d += 1) {
            const c2 = band(x + f.n.x * d, z + f.n.z * d, maxH);
            if (c2 && (!b || c2.h - Math.abs(d) * 0.05 > b.h - Math.abs(b.d) * 0.05)) b = { ...c2, d };
          }
          if (!b) b = band(f.x, f.z, maxH);
          const { fx, fz, tx, tz } = b;
          const pts = [];
          const len = Math.hypot(tx - fx, tz - fz), n = Math.max(2, Math.ceil(len / 0.5));
          for (let i = 0; i <= n; i++) {
            const q = i / n, x2 = fx + (tx - fx) * q, z2 = fz + (tz - fz) * q;
            pts.push(new THREE.Vector3(x2 + b.n.x * 0.9, this.hAt(x2, z2) + 0.4, z2 + b.n.z * 0.9));
          }
          // a line drawn straight up the rock: keep it climbing, never stepping back down
          for (let i = 1; i < pts.length; i++) pts[i].y = Math.max(pts[i].y, pts[i - 1].y);
          r.topo = { pts, n: b.n, foot: pts[0], top: pts[pts.length - 1] };
        });
      }
    }
  }

  /** Show one climb: draw its line up the rock and fly the camera to look at it. */
  selectRoute(id) {
    const r = id ? this.crags.flatMap((c) => c.routes).find((x) => x.id === id) : null;
    this.route = r?.topo ? r : null;
    if (this.topoLine) { this.scene.remove(this.topoLine); this.topoLine.geometry.dispose(); this.topoLine = null; }
    if (!this.route) return;
    const pts = this.route.topo.pts;
    const curve = new THREE.CatmullRomCurve3(pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1));
    this.topoMat = this.topoMat || new THREE.MeshBasicMaterial({ color: '#ffb21e', fog: false, depthTest: true, transparent: true, opacity: 0.95 });
    this.topoLine = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length, 0.28, 6, false), this.topoMat);
    this.topoLine.renderOrder = 2;
    this.scene.add(this.topoLine);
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
    const west = ['blacknor', 'battleship', 'wallsend', 'coastguard'];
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

  select(id) {
    const f = id ? this.crags.find((c) => c.id === id) : null;
    if (f !== this.focus) this.selectRoute(null);
    this.focus = f;
  }

  /** Card elements ({ id, el }) whose windows each show a small looping flyby of their crag. */
  setCards(cards) { this.cards = cards; }

  // A slow orbit in front of a crag: swings along the cliff and back, so you see the face and its neighbours
  // A low drone pass along a crag: tracking along the face past its climbs and back, out from
  // the rock about as far as the cliff is tall, then on to the area's next sector.
  passes(c) {
    if (c.passes) return c.passes;
    c.passes = [];
    for (const sec of c.sectors || [{ id: null }]) {
      const rs = c.routes.filter((r) => r.topo && (!sec.id || r.sector === sec.id));
      if (!rs.length) continue;
      const n = rs[0].topo.n, side = { x: n.z, z: -n.x }, o = rs[0].topo.foot;
      const along = rs.map((r) => (r.topo.foot.x - o.x) * side.x + (r.topo.foot.z - o.z) * side.z);
      let lo = Math.min(...along) - 25, hi = Math.max(...along) + 25;
      if (hi - lo < 80) { const m = (hi + lo) / 2; lo = m - 40; hi = m + 40; }
      const mid = rs.reduce((y, r) => y + (r.topo.foot.y + r.topo.top.y) / 2, 0) / rs.length;
      const h = Math.max(10, rs.reduce((y, r) => y + r.topo.top.y - r.topo.foot.y, 0) / rs.length);
      const at = (k) => new THREE.Vector3(o.x + side.x * k, mid, o.z + side.z * k);
      c.passes.push({ a: at(lo), b: at(hi), n, mid, h });
    }
    return c.passes;
  }

  facePass(c, t, far = 1, eye = new THREE.Vector3(), look = new THREE.Vector3()) {
    const ps = this.passes(c);
    if (!ps.length) { this.orbit(c, t, 560 * far, 210 * far, eye); look.copy(c.view.face); return { eye, look }; }
    const PER = 26, P = ps[Math.floor(t / PER) % ps.length];
    const u = (t % PER) / PER, q = 0.5 - 0.5 * Math.cos(u * Math.PI * 2), dir = Math.sin(u * Math.PI * 2) >= 0 ? 1 : -1;
    const d = (38 + P.h * 1.3) * far;
    eye.lerpVectors(P.a, P.b, q).add(new THREE.Vector3(P.n.x * d, P.h * 0.35 + 6 * far, P.n.z * d));
    eye.y = Math.max(eye.y, this.hAt(eye.x, eye.z) + 6);
    // look a little ahead along the way the drone is going, as a pilot would
    look.lerpVectors(P.a, P.b, clamp(q + dir * 0.12, -0.1, 1.1));
    return { eye, look };
  }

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
    this.sun.castShadow = true;
    if (this.topoLine) this.topoLine.visible = true;
    canvas.classList.remove('behind');
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    if (r.getPixelRatio() !== dpr) r.setPixelRatio(dpr);
    const size = r.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) { r.setSize(w, h, false); }
    if (this.camera.aspect !== w / h) { this.camera.aspect = w / h; this.camera.fov = w > h ? 42 : 58; this.camera.updateProjectionMatrix(); }
    this.t += dt;
    if (this.timeU) this.timeU.value = this.t;
    let eye, look, tau;
    if (this.focus && this.route) {
      // a climb: stand off the rock in front of its line, drifting a little side to side
      const T = this.route.topo, mid = T.foot.clone().lerp(T.top, 0.5);
      const height = Math.max(8, T.top.y - T.foot.y);
      const d = 60 + height * 2.4, sway = Math.sin(this.t * 0.25) * d * 0.22;
      eye = new THREE.Vector3(mid.x + T.n.x * d + T.n.z * sway, mid.y + height * 0.5 + 10, mid.z + T.n.z * d - T.n.x * sway);
      eye.y = Math.max(eye.y, this.hAt(eye.x, eye.z) + 4);
      look = mid;
      tau = 1.1;
      this.topoMat.opacity = 0.75 + 0.2 * Math.sin(this.t * 3);
    } else if (this.focus) {
      // the picked crag's own flyby: a low drone pass along the face, past its climbs
      ({ eye, look } = this.facePass(this.focus, this.t));
      tau = 0.7;
    } else {
      this.u = (this.u + dt / LOOP_SECS) % 1;
      eye = this.eyePath.getPointAt(this.u);
      look = this.lookPath.getPointAt(this.u);
      eye.y = Math.max(eye.y, this.hAt(eye.x, eye.z) + 60);
      tau = 0.9;
    }
    if (this.debugCam) { eye = this.debugCam.eye; look = this.debugCam.look; tau = 0.001; } // set from the console to inspect a spot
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
    this.patchLod(this.camera);
    // the shadow box: centred where we look, sized to how far away that is
    const span = clamp(this.camPos.distanceTo(this.camLook) * 0.9, 120, 1800);
    const sc = this.sun.shadow.camera;
    if (sc.right !== span) { sc.left = -span; sc.right = span; sc.top = span; sc.bottom = -span; sc.near = 10; sc.far = 6000; sc.updateProjectionMatrix(); }
    this.sun.target.position.copy(this.camLook);
    this.sun.position.copy(this.camLook).addScaledVector(this.sunDir, 2500);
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
  // Each card's window is a hole in the page. Its crag's flyby is rendered into a small texture,
  // one card per frame in turn (so a card updates every few frames: plenty for a slow orbit), and
  // every visible card's texture is drawn into its hole each frame, which is cheap.
  renderCards(w, h) {
    if (!this.cards?.length) return;
    const r = this.gl.r, dpr = r.getPixelRatio();
    const cam = this.cardCam || (this.cardCam = new THREE.PerspectiveCamera(48, 1.5, 5, 40000));
    this.cardRT = this.cardRT || {};
    if (!this.blit) {
      this.blit = { scene: new THREE.Scene(), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad: new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false })) };
      this.blit.scene.add(this.blit.quad);
    }
    const vis = [];
    for (const { id, el } of this.cards) {
      if (!el.isConnected) continue;
      const b = el.getBoundingClientRect();
      if (b.width < 8 || b.right < 0 || b.left > w || b.bottom < 0 || b.top > h) continue;
      const c = this.crags.find((x) => x.id === id);
      if (c?.view) vis.push({ c, b });
    }
    if (!vis.length) return;
    r.shadowMap.autoUpdate = false; // reuse the main view's shadows
    this.cardTurn = ((this.cardTurn || 0) + 1) % vis.length;
    vis.forEach(({ c, b }, k) => {
      const tw = Math.round(b.width * dpr), th = Math.round(b.height * dpr);
      let rt = this.cardRT[c.id];
      const fresh = !rt || rt.width !== tw || rt.height !== th;
      if (fresh) {
        rt?.dispose();
        rt = this.cardRT[c.id] = new THREE.WebGLRenderTarget(tw, th, { type: THREE.HalfFloatType });
        rt.mat = new THREE.MeshBasicMaterial({ map: rt.texture, depthTest: false, depthWrite: false });
      }
      if (k !== this.cardTurn && !fresh) return;
      const fp = this.facePass(c, this.t + 7 + k * 5, 1.5, cam.position);
      cam.aspect = b.width / b.height;
      cam.updateProjectionMatrix();
      cam.lookAt(fp.look);
      this.sky.position.copy(cam.position);
      r.setRenderTarget(rt);
      r.render(this.scene, cam);
    });
    r.setRenderTarget(null);
    r.shadowMap.autoUpdate = true;
    this.sky.position.copy(this.camPos);
    r.setScissorTest(true);
    r.autoClear = false;
    for (const { c, b } of vis) {
      const x = Math.round(b.left), y = Math.round(h - b.bottom), cw = Math.round(b.width), ch = Math.round(b.height);
      r.setViewport(x, y, cw, ch);
      r.setScissor(x, y, cw, ch);
      this.blit.quad.material = this.cardRT[c.id].mat;
      r.render(this.blit.scene, this.blit.cam);
    }
    r.autoClear = true;
    r.setScissorTest(false);
    r.setViewport(0, 0, w, h);
  }

  /**
   * The real cliff behind a climb: a frame at the foot of the route (x along the rock left to right,
   * y up, z out of it, metres) and the depth of the rock in that frame from the LIDAR, so the climb
   * can be played on the actual face. null when the route isn't on the map.
   */
  cliff(routeId) {
    const r = this.ready && this.crags.flatMap((c) => c.routes).find((x) => x.id === routeId);
    if (!r?.topo) return null;
    const { foot, top } = r.topo;
    let n = new THREE.Vector3(r.topo.n.x, 0, r.topo.n.z).normalize();
    const o = new THREE.Vector3(foot.x - n.x * 0.9, foot.y - 0.4, foot.z - n.z * 0.9);
    const H = Math.min(top.y - 0.4 - o.y, 60);
    if (!(H >= 6)) return null;
    const S = 0.5, X = 14, nxs = (2 * X) / S + 1, y0 = -3, nys = Math.ceil((H + 6 - y0) / S) + 1;
    const grid = (n) => {
      const u = new THREE.Vector3(n.z, 0, -n.x), d = new Float32Array(nxs * nys);
      for (let j = 0; j < nys; j++) for (let i = 0; i < nxs; i++) {
        const lx = -X + i * S, y = o.y + y0 + j * S, bx = o.x + u.x * lx, bz = o.z + u.z * lx;
        // march in from the air towards the rock until the ground is above this height
        let prev = null, hit = -30;
        for (let w = 8; w >= -30; w -= 0.25) {
          const g = this.hAt(bx + n.x * w, bz + n.z * w) - y;
          if (g >= 0) { hit = prev === null ? 2 : w + 0.25 * (prev / (prev - g)); break; }
          prev = g;
        }
        d[j * nxs + i] = Math.min(hit, 2);
      }
      // LIDAR at 1 m is lumpy at arm's length: soften it (the climb adds its own fine detail)
      const blur = () => {
        const c = d.slice();
        for (let j = 1; j < nys - 1; j++) for (let i = 1; i < nxs - 1; i++) {
          let v = 0;
          for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) v += c[(j + b) * nxs + i + a];
          d[j * nxs + i] = v / 9;
        }
      };
      blur(); blur();
      return d;
    };
    let d = grid(n);
    // the sector's normal is for the whole face; turn square on to the rock at this line
    let sx = 0, sxx = 0, sd = 0, sxd = 0, k = 0;
    for (let j = 0; j < nys; j++) for (let i = 0; i < nxs; i++) {
      const lx = -X + i * S, ly = y0 + j * S;
      if (Math.abs(lx) > 8 || ly < 1 || ly > H - 1) continue;
      const v = d[j * nxs + i]; sx += lx; sxx += lx * lx; sd += v; sxd += lx * v; k++;
    }
    const b = k > 2 ? (k * sxd - sx * sd) / (k * sxx - sx * sx) : 0;
    if (Math.abs(b) > 0.05) {
      const u = new THREE.Vector3(n.z, 0, -n.x);
      n = n.sub(u.multiplyScalar(clamp(b, -1.5, 1.5))).normalize();
      d = grid(n);
    }
    const depth = (x, y) => {
      const gx = clamp((x + X) / S, 0, nxs - 1.001), gy = clamp((y - y0) / S, 0, nys - 1.001);
      const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
      return (d[j * nxs + i] * (1 - fx) + d[j * nxs + i + 1] * fx) * (1 - fy) + (d[(j + 1) * nxs + i] * (1 - fx) + d[(j + 1) * nxs + i + 1] * fx) * fy;
    };
    const u = new THREE.Vector3(n.z, 0, -n.x);
    const matrix = new THREE.Matrix4().makeBasis(u, new THREE.Vector3(0, 1, 0), n).setPosition(o);
    const rot = new THREE.Matrix4().makeBasis(u, new THREE.Vector3(0, 1, 0), n).invert();
    // height of the island's ground under a point in the climb's frame, so the camera keeps above it
    const v = new THREE.Vector3();
    const groundAt = (x, z) => { v.set(x, 0, z).applyMatrix4(matrix); return this.hAt(v.x, v.z) - o.y; };
    return { H, depth, groundAt, matrix, sunDir: this.sunDir.clone().applyMatrix4(rot), view: this };
  }

  /** Draw Portland as the climb's backdrop: the climb camera, carried into the island's frame. */
  renderBackdrop(cam, matrix, dt, clip) {
    const c = this.extCam || (this.extCam = new THREE.PerspectiveCamera());
    c.matrixAutoUpdate = false; c.matrixWorldAutoUpdate = false;
    cam.updateMatrixWorld();
    c.projectionMatrix.copy(cam.projectionMatrix); c.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
    c.matrixWorld.multiplyMatrices(matrix, cam.matrixWorld); c.matrixWorldInverse.copy(c.matrixWorld).invert();
    c.position.setFromMatrixPosition(c.matrixWorld);
    if (this.timeU) this.timeU.value += dt;
    // the climb draws its own shadows close up; the island's would cost a second shadow pass
    this.sun.castShadow = false;
    if (this.topoLine) this.topoLine.visible = false;
    this.sky.position.copy(c.position);
    this.patchLod(c);
    // clip: [half width, bottom, top, front] of the box round the route, in the climb's frame
    CLIP.m.value.copy(matrix).invert();
    CLIP.box.value.set(...clip);
    this.gl.r.render(this.scene, c);
    CLIP.box.value.set(0, 0, 0, 0);
  }

  hide() { this.pins.hidden = true; }
  show() { this.pins.hidden = false; }
}
