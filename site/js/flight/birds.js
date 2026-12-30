// The birds you can fly: British, faceted like folded paper, built from a few measurements each. Pure geometry.
// Body frame: +x forward, +y up, +z to the bird's right. Wings bend in the vertex shader (scene.js) from the
// `wing` attribute: [side (−1, 1, or 0 for the body), distance out along the wing 0–1].

const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/**
 * size: whole-bird scale. plump, head: thickness of body and head. span: one wing. chord: wing depth.
 * tip: 'fingers' (spread feathers), 'round' or 'point'. tail: [length, half width, fork]. bill: [length, depth, hook].
 * skin(t, up, side): colour at t (0 tail … 1 face), up (−1 belly … 1 back). top/under(u, v): wing colours, u out, v back.
 */
const c = Object.fromEntries(Object.entries({
  white: '#fbf7ee', cream: '#f2e2c0', gold: '#d9a559', tawny: '#b9813f', black: '#1c2028', ink: '#2a3040', sheen: '#3a4668',
  brown: '#8a6a4a', olive: '#7c6848', robin: '#f0692c', grey: '#8d9bb0', pale: '#b9c4d2', slate: '#4d5b75', pink: '#d9a0a4', dark: '#3b4252',
  azure: '#1fa3d8', teal: '#1580ab', bright: '#6fe0f0', rust: '#e2702a', rufous: '#b5552e', chestnut: '#8c3f26', ash: '#d8d3c8', yellow: '#f5b83d', red: '#e8502e', bone: '#d8c9a8',
}).map(([k, v]) => [k, hex(v)]));

export const BIRDS = {
  owl: {
    name: 'Barn owl', size: 1.12, plump: 1.05, head: 1.42, span: 1.18, chord: 0.46, tip: 'round', tail: [0.24, 0.13, 0], bill: [0.05, 0.03, 1], beat: 0.85, eye: 0.03, face: true,
    skin: (t, up) => (t > 0.86 ? c.white : up > 0.15 ? (t > 0.7 ? c.gold : mix(c.gold, c.grey, up > 0.8 ? 0.25 : 0)) : c.white),
    top: (u, v) => (v > 0.62 ? c.cream : u * 9 % 2 < 0.5 ? c.tawny : c.gold), under: () => c.white, tailCol: c.cream, billCol: c.bone,
  },
  crow: {
    name: 'Carrion crow', size: 1.08, plump: 0.95, head: 1, span: 1.12, chord: 0.42, tip: 'fingers', tail: [0.3, 0.15, 0], bill: [0.17, 0.045, 0.3], beat: 1, eye: 0.018,
    skin: (t, up) => (up > 0.5 ? c.sheen : up > -0.2 ? c.ink : c.black),
    top: (u, v) => (v < 0.4 ? c.sheen : c.ink), under: () => c.black, tailCol: c.ink, billCol: c.dark,
  },
  robin: {
    name: 'Robin', size: 0.84, plump: 1.28, head: 1.22, span: 0.78, chord: 0.36, tip: 'round', tail: [0.26, 0.08, 0.1], bill: [0.09, 0.025, 0], beat: 1.7, eye: 0.03,
    skin: (t, up) => (t > 0.5 && up < 0.62 && t < 0.99 ? c.robin : up > 0.05 ? c.olive : t > 0.42 && up > -0.35 ? c.pale : c.white),
    top: (u, v) => (v > 0.6 ? c.brown : c.olive), under: () => c.cream, tailCol: c.brown, billCol: c.dark,
  },
  pigeon: {
    name: 'Wood pigeon', size: 1.04, plump: 1.16, head: 0.8, span: 1.04, chord: 0.38, tip: 'fingers', tail: [0.36, 0.14, 0], bill: [0.08, 0.03, 0], beat: 1.25, eye: 0.02,
    skin: (t, up) => (t > 0.6 && t < 0.74 && Math.abs(up) < 0.6 ? c.white : t > 0.38 && t <= 0.6 && up < 0.2 ? c.pink : up > -0.3 ? c.grey : c.pale),
    top: (u, v) => (u > 0.36 && u < 0.5 ? c.white : u >= 0.5 ? c.dark : v > 0.7 ? c.slate : c.grey), under: () => c.pale, tailCol: c.slate, tailTip: c.black, billCol: c.yellow,
  },
  kingfisher: {
    name: 'Kingfisher', size: 0.82, plump: 1.1, head: 1.25, span: 0.72, chord: 0.33, tip: 'round', tail: [0.14, 0.07, 0], bill: [0.36, 0.045, 0], beat: 1.9, eye: 0.024,
    skin: (t, up) => (up > 0.55 ? (t < 0.6 ? c.bright : c.azure) : t > 0.66 && t < 0.78 && up > -0.1 ? c.white : t >= 0.78 && up > 0.1 ? c.azure : up > 0.3 ? c.teal : c.rust),
    top: (u, v) => (v < 0.35 ? c.azure : c.teal), under: () => c.rust, tailCol: c.teal, billCol: c.black,
  },
  puffin: {
    name: 'Puffin', size: 0.92, plump: 1.22, head: 1.22, span: 0.74, chord: 0.24, tip: 'point', tail: [0.12, 0.07, 0], bill: [0.17, 0.12, 0.2], beat: 1.9, eye: 0.024,
    skin: (t, up) => (t > 0.76 && up < 0.72 ? c.white : up > -0.05 || (t > 0.62 && t < 0.76) ? c.black : c.white),
    top: () => c.ink, under: () => c.pale, tailCol: c.black, billCol: c.red, billBase: c.slate,
  },
  kite: {
    name: 'Red kite', size: 1.16, plump: 0.82, head: 0.88, span: 1.42, chord: 0.38, tip: 'fingers', tail: [0.52, 0.17, 0.42], bill: [0.09, 0.04, 1], beat: 0.75, eye: 0.016,
    skin: (t, up) => (t > 0.74 ? c.ash : up > 0.3 ? c.chestnut : c.rufous),
    top: (u, v) => (u > 0.62 ? c.black : v > 0.55 ? c.ink : v < 0.3 ? c.rufous : c.chestnut), under: (u) => (u > 0.72 ? c.black : u > 0.48 ? c.white : c.rufous), tailCol: c.rufous, billCol: c.yellow,
  },
  peregrine: {
    name: 'Peregrine', size: 1.02, plump: 1.04, head: 1, span: 1.08, chord: 0.35, tip: 'point', tail: [0.28, 0.11, 0], bill: [0.06, 0.04, 1], beat: 1.25, eye: 0.022,
    skin: (t, up, s) => (t > 0.78 ? (up > 0.05 || (t > 0.84 && t < 0.9) ? c.ink : c.white) : up > 0.1 ? c.slate : (Math.round(t * 14) + s) % 2 ? c.white : c.pale),
    top: (u, v) => (v > 0.6 ? c.dark : u > 0.7 ? c.ink : c.slate), under: (u, v) => (Math.round(u * 10 + v * 3) % 2 ? c.white : c.pale), tailCol: c.slate, tailTip: c.ink, billCol: c.yellow,
  },
};
export const BIRD_KEYS = Object.keys(BIRDS);

// Body profile, tail to face: [x, centre height, radius]
const PROFILE = [[-0.52, 0.02, 0.035], [-0.38, 0.01, 0.1], [-0.2, -0.015, 0.175], [0, -0.03, 0.215], [0.17, -0.02, 0.21], [0.3, 0.025, 0.165], [0.4, 0.07, 0.15], [0.5, 0.085, 0.152], [0.58, 0.08, 0.12], [0.635, 0.07, 0.06]];
const SIDES = 10;

/** → { data: Float32Array of [x y z, top rgb, under rgb, side, out], count (vertices) } */
export function birdMesh(key) {
  const b = BIRDS[key];
  const out = [];
  const vert = (p, a, u = a, side = 0, far = 0) => out.push(...p, ...a, ...u, side, far);
  const tri = (p, q, r, col) => { vert(p, col); vert(q, col); vert(r, col); };
  const quad = (p, q, r, s, col) => { tri(p, q, r, col); tri(p, r, s, col); };

  // Body: rings of facets.
  const rings = PROFILE.map(([x, y, r], k) => {
    const headed = k >= 6;
    const R = r * (headed ? b.head : b.plump);
    return Array.from({ length: SIDES }, (_, s) => {
      const a = ((s + 0.5) / SIDES) * 2 * Math.PI;
      return [x + (headed ? (b.head - 1) * 0.12 : 0), y + (headed ? (b.head - 1) * 0.05 : 0) + Math.cos(a) * R, Math.sin(a) * R * (b.face && headed ? 1.08 : 0.94)];
    });
  });
  for (let k = 0; k < rings.length - 1; k++) {
    for (let s = 0; s < SIDES; s++) {
      const n = (s + 1) % SIDES;
      const up = Math.cos(((s + 1) / SIDES) * 2 * Math.PI);
      quad(rings[k][s], rings[k + 1][s], rings[k + 1][n], rings[k][n], b.skin((k + 0.5) / (rings.length - 1), up, s));
    }
  }
  const face = rings[rings.length - 1];
  const nose = [face[0][0] + 0.012, 0.07 + (b.head - 1) * 0.05, 0];
  for (let s = 0; s < SIDES; s++) tri(face[s], nose, face[(s + 1) % SIDES], b.skin(0.99, Math.cos(((s + 1) / SIDES) * 2 * Math.PI), s));

  // Bill, eyes.
  const [bl, bd, hook] = b.bill;
  const bx = nose[0] - 0.02;
  const tip = [bx + bl, nose[1] - 0.01 - hook * bd * 0.8, 0];
  const base = [[bx, nose[1] + bd * 0.6, 0], [bx, nose[1] - bd * 0.1, bd * 0.55], [bx, nose[1] - bd * 0.75, 0], [bx, nose[1] - bd * 0.1, -bd * 0.55]];
  base.forEach((p, k) => {
    const q = base[(k + 1) % 4];
    if (b.billBase) {
      const m = (v) => v.map((x, i) => x + (tip[i] - x) * 0.42);
      quad(p, m(p), m(q), q, b.billBase);
      tri(m(p), tip, m(q), b.billCol);
    } else tri(p, tip, q, b.billCol);
  });
  for (const side of [-1, 1]) {
    const e = b.eye;
    const h = 0.152 * b.head;
    const at = b.face ? [nose[0] - 0.012, nose[1] + 0.035, side * h * 0.36] : [0.505 + (b.head - 1) * 0.12, 0.105 + (b.head - 1) * 0.07, side * h * 0.93];
    const o = [[0, e, 0], [e, 0, 0], [0, -e, 0], [-e, 0, 0]].map((v) => (b.face ? [at[0], at[1] + v[1], at[2] + v[0]] : [at[0] + v[0], at[1] + v[1], at[2]]));
    const pop = b.face ? [at[0] + e * 0.8, at[1], at[2]] : [at[0], at[1], at[2] + side * e * 0.7];
    o.forEach((v, k) => tri(v, pop, o[(k + 1) % 4], c.black));
    const g = e * 0.35;
    const lift = b.face ? [pop[0] + 0.002, at[1] + e * 0.4, at[2]] : [at[0] + e * 0.25, at[1] + e * 0.4, pop[2] + side * 0.002];
    if (b.face) tri([lift[0], lift[1] + g, lift[2]], [lift[0], lift[1] - g, lift[2] - g], [lift[0], lift[1] - g, lift[2] + g], c.white);
    else tri([lift[0], lift[1] + g, lift[2]], [lift[0] - g, lift[1] - g, lift[2]], [lift[0] + g, lift[1] - g, lift[2]], c.white);
  }

  // Tail: a fan of feathers. fork > 0 draws the middle in.
  const [tl, tw, fork] = b.tail;
  const F = 6;
  for (let k = 0; k < F; k++) {
    const at = (q) => q / F * 2 - 1;
    const len = (s) => tl * (1 - fork * (1 - Math.abs(s)) - (fork ? 0 : 0.12 * s * s));
    const p = (s, m) => [-0.4 - len(s) * m, 0.02 - 0.015 * m, s * tw * (0.3 + 0.7 * m)];
    const col = mix(b.tailCol, c.black, k % 2 ? 0.1 : 0);
    quad(p(at(k), 0), p(at(k), 0.78), p(at(k + 1), 0.78), p(at(k + 1), 0), col);
    quad(p(at(k), 0.78), p(at(k), 1), p(at(k + 1), 1), p(at(k + 1), 0.78), b.tailTip || col);
  }

  // Wings, flat in the x–z plane; the shader raises them. Slightly cambered so the facets catch the light.
  const N = 11;
  const M = 4;
  const ROOT = 0.1;
  const webEnd = b.tip === 'fingers' ? 0.7 : 1;
  const lead = (u) => (b.tip === 'point' ? 0.2 + 0.1 * Math.sin(Math.min(1, u / 0.45) * Math.PI / 2) - 0.42 * Math.max(0, u - 0.4) ** 1.35 : 0.2 + 0.09 * Math.sin(u * Math.PI * 0.85) - 0.12 * u * u);
  const depth = (u) => b.chord * (b.tip === 'point' ? Math.max(0.04, (1 - u ** 1.7) ** 0.8) : b.tip === 'round' ? Math.max(0.06, (1 - u ** 4.2) ** 0.6) * (1 - 0.12 * u) : 1 - 0.18 * u) * (u < 0.12 ? 0.86 + u : 1);
  for (const side of [-1, 1]) {
    const P = (u, v) => [lead(u) - depth(u) * v, 0.05 * Math.sin(v * Math.PI) * (1 - 0.6 * u) + 0.03, side * (ROOT + u * b.span)];
    const face4 = (p, q, r, s, top, under, us) => {
      const v = [p, q, r, p, r, s];
      const w = [us[0], us[1], us[2], us[0], us[2], us[3]];
      const order = side > 0 ? [0, 1, 2, 3, 4, 5] : [0, 2, 1, 3, 5, 4]; // keep the top as the front face on both sides
      for (const k of order) vert(v[k], top, under, side, w[k]);
    };
    for (let i = 0; i < N; i++) {
      const u0 = (i / N) * webEnd;
      const u1 = ((i + 1) / N) * webEnd;
      for (let j = 0; j < M; j++) {
        const v0 = j / M;
        const v1 = (j + 1) / M;
        const um = (u0 + u1) / 2;
        const vm = (v0 + v1) / 2;
        // A ragged trailing edge: every other feather a little longer.
        const rag = j === M - 1 ? 0.06 * (i % 2) : 0;
        face4(P(u0, v0), P(u0, v1 + rag), P(u1, v1 + rag), P(u1, v0), b.top(um, vm), b.under(um, vm), [u0, u0, u1, u1]);
      }
    }
    if (b.tip === 'fingers') {
      const K = 6;
      for (let k = 0; k < K; k++) {
        const v0 = k / K;
        const v1 = (k + 0.86) / K;
        const reach = 1 - 0.05 * k - 0.028 * k * k * 0.5;
        const spread = 0.07 * (k / (K - 1) - 0.25);
        const a = P(webEnd, v0);
        const d = P(webEnd, v1);
        const e = P(reach, 0);
        const x0 = a[0] - spread * 1.6 - 0.05;
        const y = 0.03 + 0.018 * (K - k) / K;
        const w = b.chord / K * 0.5;
        face4(a, d, [x0 - w, y, e[2]], [x0, y, e[2]], b.top(0.9, 0.5), b.under(0.9, 0.5), [webEnd, webEnd, reach, reach]);
      }
    }
  }
  return { data: new Float32Array(out), count: out.length / 11 };
}
