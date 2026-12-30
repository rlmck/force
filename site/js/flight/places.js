// The journey: six British places from first light to night, and the shape of the land in each. Pure maths, no DOM.
// The bird flies along +x at a steady SPEED, so a place in the world and a moment in the session are the same thing.
// z is across the path (negative = left), y is up, all in metres.

export const SPEED = 15; // m per second of session time
export const CLIMB = 6; // m between gliding low and flying at the target: low enough to stay among the trees
export const SKIM = 2.5; // m between the ground and the lowest glide

const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
/**
 * sky: top, middle, horizon. sun: [degrees from straight ahead towards the left, height in degrees].
 * light and shade colour the land; haze is how quickly distance fades. shot: camera for this place (SHOTS in scene.js).
 */
export const PLACES = {
  sea: {
    name: 'The sea cliffs', line: 'First light. You leave before the others wake.', shots: ['side', 'rear'],
    sky: ['#2c3a6e', '#b57c96', '#ffc793'], sun: [62, 7], sunCol: '#fff0cf', light: '#ffcaa0', shade: '#6a5f96', haze: 1,
    ground: '#7f8f5e', ground2: '#a19a62', rock: '#ecdccb', tree: '#4d6048', silk: '#fff1de', water: ['#d99a94', '#3d4a80'],
    wind: 0.8, sea: 1, clouds: 0.5, motes: 0.15,
  },
  pines: {
    name: 'Rain in the pines', line: 'Keep low. It will pass.', shots: ['chase', 'side'],
    sky: ['#3a565c', '#6f918f', '#b4c5b6'], sun: [15, 24], sunCol: '#e6eedd', light: '#c3d3c4', shade: '#56767a', haze: 1.75,
    ground: '#4b6b4c', ground2: '#5d7a50', rock: '#6d7c76', tree: '#1f4a40', silk: '#eef7ef', water: ['#9fb5ab', '#35545a'],
    wind: 0.35, rain: 1, clouds: 1, motes: 0,
  },
  valley: {
    name: 'The green valley', line: 'Sun on wet grass. You are not the only one going home.', shots: ['front', 'high'],
    sky: ['#2f86a8', '#8fd0c6', '#fdf0c0'], sun: [48, 34], sunCol: '#fffbe0', light: '#ffe6b0', shade: '#5f8f94', haze: 1.1,
    ground: '#6f9a58', ground2: '#a9ad62', rock: '#cfc7b2', tree: '#3c7f4d', silk: '#fffdf0', water: ['#bfe6d8', '#3c8f9a'],
    wind: 0.25, song: 1, clouds: 0.75, motes: 1,
  },
  tops: {
    name: 'The high tops', line: 'Snow, and no sound at all.', shots: ['rear', 'chase'],
    sky: ['#4f69a6', '#a6b9e2', '#f6e6ee'], sun: [118, 26], sunCol: '#ffffff', light: '#fff1ee', shade: '#8094c8', haze: 1.15,
    ground: '#eef2ff', ground2: '#dfe6fa', rock: '#66719a', tree: '#3a4a74', silk: '#ffffff', water: ['#cfd8f2', '#6479aa'],
    wind: 0.55, snow: 1, clouds: 0.35, motes: 0,
  },
  edge: {
    name: 'The gritstone edge', line: 'The rock is still warm from the day.', shots: ['side', 'high'],
    sky: ['#45286a', '#d9586a', '#ffb868'], sun: [70, 6], sunCol: '#fff2b8', light: '#ffa86e', shade: '#6d4378', haze: 1.05,
    ground: '#9a5478', ground2: '#b9764a', rock: '#5d4650', tree: '#4b2c46', silk: '#ffeccb', water: ['#f09a72', '#5a2f62'],
    wind: 1, clouds: 0.6, motes: 0.8,
  },
  lake: {
    name: 'The lake at night', line: 'Lights on the shore. Nearly home.', shots: ['low', 'side'],
    sky: ['#070d28', '#143a66', '#3f8d94'], sun: [58, 24], sunCol: '#f6f3e0', light: '#a9d3da', shade: '#24486a', haze: 0.9,
    ground: '#27505a', ground2: '#2f5d5c', rock: '#35586a', tree: '#12323c', silk: '#c9f7e8', water: ['#2f7f8c', '#0a2140'],
    wind: 0.15, night: 1, clouds: 0.15, motes: 0.8,
  },
};
const COLOURS = ['sunCol', 'light', 'shade', 'ground', 'ground2', 'rock', 'tree', 'silk'];
const AMOUNTS = ['haze', 'wind', 'sea', 'rain', 'song', 'snow', 'night', 'clouds', 'motes'];
for (const p of Object.values(PLACES)) {
  p.rgb = Object.fromEntries(COLOURS.map((k) => [k, hex(p[k])]));
  p.skyRgb = p.sky.map(hex);
  p.waterRgb = p.water.map(hex);
}

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
export const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const hash = (n, seed = 0) => { const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s); };
const hash2 = (i, j, seed) => { const s = Math.sin(i * 127.1 + j * 269.5 + seed * 74.7) * 43758.5453; return s - Math.floor(s); };
const n1 = (x, seed) => { const i = Math.floor(x); const f = x - i; return lerp(hash(i, seed), hash(i + 1, seed), f * f * (3 - 2 * f)); };
export function n2(x, z, seed) {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const u = x - i;
  const v = z - j;
  const a = u * u * (3 - 2 * u);
  const b = v * v * (3 - 2 * v);
  return lerp(lerp(hash2(i, j, seed), hash2(i + 1, j, seed), a), lerp(hash2(i, j + 1, seed), hash2(i + 1, j + 1, seed), a), b);
}
const ridge = (x, z, seed) => 1 - Math.abs(2 * n2(x, z, seed) - 1);

// Shorter sessions visit fewer places, so none of them flashes by.
const ROUTES = { 2: ['sea', 'lake'], 3: ['sea', 'valley', 'lake'], 4: ['sea', 'pines', 'tops', 'lake'], 5: ['sea', 'pines', 'valley', 'edge', 'lake'], 6: ['sea', 'pines', 'valley', 'tops', 'edge', 'lake'] };
const CROSS = 15; // s either side of a border over which one place turns into the next

/** The route for a session of `total` seconds: stops in order, and what is where. */
export function journey(total) {
  const route = ROUTES[clamp(Math.round(total / 130), 2, 6)];
  const each = total / route.length;
  const cross = Math.min(CROSS, each / 4);
  /** Blend at session time t: place a, the next place b, and how far across we are. */
  const at = (t) => {
    const x = clamp(t / each, 0, route.length - 1e-6);
    let i = Math.floor(x);
    const into = (x - i) * each;
    let f = 0;
    if (into < cross && i > 0) { i--; f = 0.5 + 0.5 * (into / cross); } else if (each - into < cross && i < route.length - 1) f = 0.5 - 0.5 * ((each - into) / cross);
    return { i, a: PLACES[route[i]], b: PLACES[route[Math.min(route.length - 1, i + 1)]], keyA: route[i], keyB: route[Math.min(route.length - 1, i + 1)], f: smooth(0, 1, f) };
  };
  /** Colours and weather amounts at time t. */
  const mood = (t) => {
    const { a, b, f } = at(t);
    const m = { sky: a.skyRgb.map((c, k) => mix3(c, b.skyRgb[k], f)), water: a.waterRgb.map((c, k) => mix3(c, b.waterRgb[k], f)), sun: [lerp(a.sun[0], b.sun[0], f), lerp(a.sun[1], b.sun[1], f)] };
    for (const k of COLOURS) m[k] = mix3(a.rgb[k], b.rgb[k], f);
    for (const k of AMOUNTS) m[k] = lerp(a[k] || 0, b[k] || 0, f);
    return m;
  };
  return { route, each, total, at, mood };
}

/** The path wanders left and right as it goes, with a quicker weave on top for slipping between the trees. */
export const pathZ = (x) => 46 * (n1(x / 260, 3) - 0.5) + 16 * (n1(x / 90, 4) - 0.5) + 1.6 * Math.sin(x / 13 + 2.2 * Math.sin(x / 71));
/** Which way the path heads around x, without the quick weave: what the camera turns with. */
export const heading = (x) => Math.atan2(pathZ(x + 41) - pathZ(x - 41), 82);

// ---- camera views ----------------------------------------------------------------------------------------
// az: 0 looks across from the right, 90 follows from behind, negative is ahead looking back. aim: metres ahead, up.
// drift: degrees the view slowly swings to either side while a place lasts.
export const SHOTS = {
  side: { az: 26, up: 6, dist: 11, aim: [3.4, 0.7], fov: 48, drift: 22 },
  rear: { az: 58, up: 9, dist: 12, aim: [6.5, 0.5], fov: 52, follow: 0.4, drift: 24 },
  chase: { az: 88, up: 11, dist: 12, aim: [10, 0.6], fov: 58, follow: 0.5, drift: 24 },
  high: { az: 52, up: 17, dist: 15, aim: [8, 0.7], fov: 52, follow: 0.4, drift: 26 },
  front: { az: -48, up: 6, dist: 11, aim: [-1.8, 0.8], fov: 48, drift: 22 },
  low: { az: 34, up: -4, dist: 10.5, aim: [4, 1.8], fov: 58, drift: 24 },
  portrait: { az: -28, up: 9, dist: 7.4, aim: [0.2, 0.1], fov: 42, follow: 1, drift: 5 },
  wide: { az: 16, up: 24, dist: 36, aim: [8, 1], fov: 40, drift: 8 },
};
const SWEEP = 14; // s for the camera to travel between views

/** When each view starts: every place opens with its own, and a long stay changes about every 5 minutes. */
export function shotPlan(trip) {
  const out = [];
  trip.route.forEach((key, i) => {
    const n = Math.max(1, Math.round(trip.each / 300));
    for (let k = 0; k < n; k++) out.push({ t: i * trip.each + (k * trip.each) / n, shot: PLACES[key].shots[k % PLACES[key].shots.length] });
  });
  return out;
}
const between = (a, b, q) => ({ az: lerp(a.az, b.az, q), up: lerp(a.up, b.up, q), dist: lerp(a.dist, b.dist, q), aim: [lerp(a.aim[0], b.aim[0], q), lerp(a.aim[1], b.aim[1], q)], fov: lerp(a.fov, b.fov, q), follow: lerp(a.follow || 0, b.follow || 0, q), drift: lerp(a.drift, b.drift, q) });
/**
 * The camera at session time el: the view for that moment, slowly drifting round, nearer and further, so a place never looks
 * the same for long. It depends only on the time, so the trees can be planted clear of where the camera will go.
 * calm: 0-1 towards the wide view. fixed: always this one (previews).
 */
export function viewAt(shots, el, calm = 0, fixed = null) {
  let k = shots.length - 1;
  while (k > 0 && shots[k].t - SWEEP / 2 > el) k--;
  const to = SHOTS[fixed || shots[k].shot];
  const from = k && !fixed ? SHOTS[shots[k - 1].shot] : to;
  const x = clamp((el - (shots[k].t - SWEEP / 2)) / SWEEP);
  const s = between(between(from, to, x * x * x * (x * (6 * x - 15) + 10)), SHOTS.wide, calm);
  const round = 0.8 * Math.sin(el / 19) + 0.2 * Math.sin(el / 7.3 + 1); // about 2 minutes there and back, a degree or so a second
  return { ...s, az: s.az + s.drift * round, up: s.up + 0.12 * s.drift * Math.sin(el / 13.7 + 2), dist: s.dist * (1 + 0.004 * s.drift * Math.sin(el / 23.9 + 4)) };
}
/** Where the camera hangs, seen from the bird: metres along x and z. */
export function hang(view, x) {
  const a = (view.az * Math.PI) / 180 - heading(x);
  const r = view.dist * Math.cos((view.up * Math.PI) / 180);
  return [-Math.sin(a) * r, Math.cos(a) * r];
}
const ROOM = 3.4; // m kept clear beside the path, before the branches start
/**
 * How far from the path (sideways, signed) something with radius r can stand so that neither the birds nor the camera
 * fly through it: pushed out if it is too near the path, null if it would come between the camera and the bird.
 */
export function clearOf(shots, x, d, r, fixed = null) {
  const side = Math.sign(d) || 1;
  const out = side * Math.max(Math.abs(d), ROOM + r);
  let el = x / SPEED;
  let at = [0, 0];
  for (let k = 0; k < 2; k++) { at = hang(viewAt(shots, el, 0, fixed), el * SPEED); el = (x - at[0]) / SPEED; }
  const cam = pathZ(el * SPEED) + at[1] - pathZ(x);
  if (cam * side > 0 && Math.abs(out) < Math.abs(cam) + r + 2.6 && Math.abs(cam) > 1.5) return null;
  return Math.abs(cam - out) < r + 2.6 ? null : out;
}

// ---- the shape of the land: height at distance d from the path -------------------------------------
const cell = (v, size) => Math.floor(v / size);
const LAND = {
  sea(x, over) {
    const d = -over;
    // Chalk cliffs along the right, sea stacks standing off them, open water and the sunrise to the left.
    const line = -40 - 40 * n1(x / 120, 11) - 9 * n1(x / 21, 12);
    const top = 34 + 26 * n1(x / 170, 13) + 9 * n2(x / 40, d / 40, 14) + 0.02 * Math.max(0, line - d);
    let h = lerp(-9, top, smooth(line + 7, line - 3, d));
    for (const side of [-1, 1]) {
      const k = cell(x, 150);
      for (let q = k - 1; q <= k + 1; q++) {
        if (hash(q, side * 7 + 20) > (side < 0 ? 0.3 : 0.85)) continue;
        const cx = (q + 0.2 + 0.6 * hash(q, side * 7 + 21)) * 150;
        const r = 6 + 7 * hash(q, side * 7 + 23);
        const cd = side * ((side < 0 ? 26 : 9 + r) + (side < 0 ? 12 : 46) * hash(q, side * 7 + 22) ** 1.4);
        const dist = Math.hypot(x - cx, (d - cd) * 1.15) + 2.5 * n2(x / 5, d / 5, 25);
        h = Math.max(h, lerp(-9, 15 + 24 * hash(q, side * 7 + 24) + 3 * n2(x / 6, d / 6, 26), smooth(r + 2, r - 2.5, dist)));
      }
    }
    // A far headland on the open side.
    return Math.max(h, -9 + 58 * smooth(330, 520, d) * n1(x / 300, 27));
  },
  pines(x, d) {
    const a = Math.abs(d);
    return 7 + 30 * n2(x / 130, d / 130, 31) * smooth(8, 90, a) + 0.16 * Math.max(0, a - 20) + 7 * n2(x / 34, d / 34, 32) * smooth(6, 40, a) + 70 * smooth(160, 520, a) * n2(x / 210, d / 210, 33);
  },
  valley(x, d) {
    const a = Math.abs(d);
    return 6 + 20 * n2(x / 190, d / 170, 41) * smooth(10, 120, a) + 0.05 * a + 3 * n2(x / 45, d / 45, 42) * smooth(10, 50, a) + 78 * smooth(180, 560, a) * n2(x / 260, d / 260, 43);
  },
  tops(x, d) {
    const a = Math.abs(d);
    const r = ridge(x / 175, d / 175, 51);
    return 14 + 14 * n2(x / 60, d / 60, 52) * smooth(10, 60, a) + smooth(34, 210, a) * (r * r * 165 + 38 * ridge(x / 58, d / 58, 53) * r + 9 * n2(x / 15, d / 15, 54));
  },
  edge(x, over) {
    const d = -over;
    // A gritstone escarpment on the right, heather moor all round, a few tors, the sunset to the left.
    const line = -27 - 26 * n1(x / 140, 61) - 5 * n1(x / 13, 62);
    const moor = 7 + 9 * n2(x / 110, d / 110, 63) * smooth(8, 70, Math.abs(d)) + 48 * smooth(140, 520, Math.abs(d)) * n2(x / 240, d / 240, 64);
    const buttress = 3.4 * Math.round(3 * n1(x / 9, 65)) / 3;
    let h = moor + smooth(line + 4 + buttress, line + 1 + buttress, d) * (21 + 9 * n1(x / 90, 66)) + 8 * smooth(line + 40, line, d);
    const k = cell(x, 130);
    if (hash(k, 67) < 0.6) {
      const dist = Math.hypot(x - (k + 0.5) * 130, (d - 23 - 30 * hash(k, 68)) * 1.2);
      h += (8 + 7 * hash(k, 69)) * smooth(13, 8, dist + 4 * n2(x / 6, d / 6, 70));
    }
    return h;
  },
  lake(x, d) {
    const shore = (d < 0 ? 15 : 24) + 62 * n1(x / 170, 71 + (d < 0 ? 0 : 5));
    const a = Math.abs(d) - shore;
    const isle = hash(cell(x, 420), 73) < 0.7 ? smooth(24, 8, Math.hypot(x - (cell(x, 420) + 0.5) * 420, (d + 30) * 1.5) + 5 * n2(x / 9, d / 9, 74)) * 9 : 0;
    return Math.max(-7 + isle, lerp(-7, 2.4, smooth(-14, 5, a)) + Math.max(0, a) * 0.13 + smooth(20, 330, a) * (46 + 125 * ridge(x / 230, d / 230, 75)) * n2(x / 150, d / 150, 76));
  },
};
/** Ground height at world (x, z). Below 0 is under water. */
export function ground(trip, x, z) {
  const d = z - pathZ(x);
  const { keyA, keyB, f } = trip.at(x / SPEED);
  return f <= 0 ? LAND[keyA](x, d) : f >= 1 ? LAND[keyB](x, d) : lerp(LAND[keyA](x, d), LAND[keyB](x, d), f);
}

const WET = 0;
/** Height of the lowest line the bird glides along: smoothed over what is under and beside the path, with room to spare. */
export function pathFloor(trip, x) {
  const STEP = 16;
  const memo = (trip.floor ??= new Map());
  const point = (k) => {
    if (!memo.has(k)) {
      if (memo.size > 4000) memo.clear();
      let top = WET;
      for (let q = -1; q <= 1; q++) for (const dz of [-6, 0, 6]) top = Math.max(top, ground(trip, (k + q * 0.5) * STEP, pathZ((k + q * 0.5) * STEP) + dz));
      memo.set(k, top);
    }
    return memo.get(k);
  };
  let sum = 0;
  let w = 0;
  const c = Math.floor(x / STEP);
  for (let k = c - 3; k <= c + 4; k++) {
    const g = Math.max(0, 1 - Math.abs(k * STEP - x) / (4 * STEP)) ** 2;
    sum += g * point(k);
    w += g;
  }
  return sum / w + SKIM;
}
