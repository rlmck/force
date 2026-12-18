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

// Terrain with a top-down colour map; steep faces get Portland stone (bedding, streaks, lichen)
// from world position instead, since a top-down picture stretches down a wall.
function rockMaterial(map) {
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.93, metalness: 0 });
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
      .replace('#include <map_fragment>', `#include <map_fragment>
        // vertical faces get bedding and vertical streaks from world position, since the
        // colour texture is a top-down bake and stretches down a wall
        float wall = 1.0 - smoothstep(0.35, 0.7, vWNorm.y);
        vec2 fp = vec2(vWPos.x + vWPos.z * 0.7, vWPos.y);
        // Portland stone beds: layers 0.6 to 2 m thick, each its own shade, with a dark seam between
        float wob = vn(fp * vec2(0.06, 0.0)) * 1.6 + vn(fp * vec2(0.4, 0.0)) * 0.25;
        float ly = (vWPos.y + wob) / (1.1 + 0.9 * vn(vec2(fp.x * 0.01, 2.0)));
        float layer = floor(ly), f = fract(ly);
        float tone = h21(vec2(layer, 3.7));
        float seam = 1.0 - smoothstep(0.0, 0.07, f) * smoothstep(1.0, 0.93, f);
        // rain streaks of grey weathering down the face, and blotchy patina
        float streak = smoothstep(0.35, 0.75, vn(vec2(fp.x * 0.45, fp.y * 0.03 + vn(fp * 0.15) * 0.6)));
        float blotch = vn(fp * 0.35) * 0.6 + vn(fp * 1.1) * 0.4;
        float grain = vn(fp * 2.5) * 0.5 + vn(fp * 9.0) * 0.5;
        vec3 stone = mix(vec3(0.86, 0.82, 0.74), vec3(0.70, 0.69, 0.66), tone) * (0.86 + 0.18 * grain);
        stone *= (1.0 - 0.16 * seam * smoothstep(0.3, 0.7, vn(fp * vec2(0.25, 1.0)))) * (0.7 + 0.5 * blotch);
        stone = mix(stone, vec3(0.36, 0.36, 0.35), streak * 0.62);
        stone = mix(stone, vec3(0.78, 0.55, 0.26), smoothstep(0.82, 0.95, vn(fp * 1.3 + 7.0)) * 0.35); // lichen
        diffuseColor.rgb = mix(diffuseColor.rgb, stone, wall * 0.9);`);
  };
  return mat;
}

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
      const mat = rockMaterial(map);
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
    const loader = new THREE.TextureLoader();
    this.tileMeshes = [];
    for (const t of this.tiles) {
      const map = loader.load(base + `t/${t.id}.jpg`);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 4;
      const coarse = this.tileGeometry(t, 4);
      const mesh = new THREE.Mesh(coarse.geo, rockMaterial(map));
      mesh.castShadow = mesh.receiveShadow = true;
      const [ax, bx, cx] = t.ax, [az, bz, cz] = t.az, c = t.n / 2;
      mesh.userData = { t, coarse, fine: null, centre: new THREE.Vector3(ax + bx * c + cx * c, 20, az + bz * c + cz * c), key: '' };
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
      if (d < 900 && !u.fine) u.fine = this.tileGeometry(u.t, 1);
      if (d > 2000 && u.fine) { u.fine.geo.dispose(); u.fine = null; }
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
    const face = (x0, z0, R) => {
      let best = null;
      for (let dz = -R; dz <= R; dz += 2) for (let dx = -R; dx <= R; dx += 2) {
        const x = x0 + dx, z = z0 + dz, h = this.hAt(x, z);
        if (h < 2) continue;
        const s = slopeAt(x, z) - Math.hypot(dx, dz) / (R * 3);
        if (!best || s > best.s) best = { x, z, h, s };
      }
      const gx = this.hAt(best.x + 3, best.z) - this.hAt(best.x - 3, best.z), gz = this.hAt(best.x, best.z + 3) - this.hAt(best.x, best.z - 3);
      const l = Math.hypot(gx, gz) || 1;
      return { ...best, n: { x: -gx / l, z: -gz / l } };
    };
    for (const c of this.crags) {
      for (const sec of c.sectors || []) {
        const p = this.xz(sec.lat, sec.lon);
        const f = face(p.x, p.z, sec.spot ? 14 : 50);
        const side = { x: f.n.z, z: -f.n.x }; // left to right as you face the rock
        const rs = c.routes.filter((r) => r.sector === sec.id);
        rs.forEach((r, k) => {
          const off = sec.spot ? (k - (rs.length - 1) / 2) * 3 : (k - (rs.length - 1) / 2) * 9;
          let x = f.x + side.x * off, z = f.z + side.z * off;
          // slide in and out from the sea to the steepest point at this spot
          let bx = x, bz = z, bs = -1;
          for (let d = -20; d <= 20; d += 1) { const s = slopeAt(x + f.n.x * d, z + f.n.z * d); if (s > bs) { bs = s; bx = x + f.n.x * d; bz = z + f.n.z * d; } }
          // walk down to the foot of the steep ground, then up to the top
          let fx = bx, fz = bz, tx = bx, tz = bz;
          for (let k2 = 0; k2 < 60 && slopeAt(fx, fz) > 0.7; k2++) { fx += f.n.x; fz += f.n.z; }
          for (let k2 = 0; k2 < 80 && slopeAt(tx, tz) > 0.5; k2++) { tx -= f.n.x; tz -= f.n.z; }
          const pts = [];
          const len = Math.hypot(tx - fx, tz - fz), n = Math.max(2, Math.ceil(len / 0.5));
          for (let i = 0; i <= n; i++) {
            const q = i / n, x2 = fx + (tx - fx) * q, z2 = fz + (tz - fz) * q;
            pts.push(new THREE.Vector3(x2 + f.n.x * 0.9, this.hAt(x2, z2) + 0.4, z2 + f.n.z * 0.9));
          }
          // a line drawn straight up the rock: keep it climbing, never stepping back down
          for (let i = 1; i < pts.length; i++) pts[i].y = Math.max(pts[i].y, pts[i - 1].y);
          r.topo = { pts, n: f.n, foot: pts[0], top: pts[pts.length - 1] };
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
  renderCards(w, h) {
    if (!this.cards?.length) return;
    const r = this.gl.r;
    const cam = this.cardCam || (this.cardCam = new THREE.PerspectiveCamera(48, 1.5, 5, 40000));
    r.setScissorTest(true);
    r.shadowMap.autoUpdate = false; // reuse the main view's shadows: cheap, and the cards are small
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
    r.shadowMap.autoUpdate = true;
    r.setViewport(0, 0, w, h);
    this.sky.position.copy(this.camPos);
  }

  hide() { this.pins.hidden = true; }
  show() { this.pins.hidden = false; }
}
