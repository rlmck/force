// The flight, drawn in WebGL2 with no libraries or image files: faceted land, a painted sky, weather, your bird,
// the birds that join you, and a camera that sweeps from one view to the next.
// What the bird and the air do comes from the live force. See places.js for the world and birds.js for the birds.
import { arcFlight, arcWave, followForce } from '../core.js';
import { SPEED, CLIMB, journey, ground, pathZ, pathFloor, heading, shotPlan, viewAt, hang, clearOf, smooth, mix3, hash, n2, PLACES } from './places.js';
import { BIRDS, BIRD_KEYS, birdMesh } from './birds.js';

const TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

// ---- shaders -------------------------------------------------------------------------------------
const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform vec3 uSky0, uSky1, uSky2, uSun, uSunCol, uLight, uShade;
uniform float uHaze, uTime, uNight, uGlow;
float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash2(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}
vec3 skyTone(vec3 d) {
  float e = max(d.y, 0.0);
  vec3 c = mix(uSky2, uSky1, smoothstep(0.0, 0.26, e));
  c = mix(c, uSky0, smoothstep(0.14, 0.72, e));
  float s = max(dot(d, uSun), 0.0);
  return c + uSunCol * uGlow * (pow(s, 7.0) * 0.13 + pow(s, 50.0) * 0.2);
}
vec3 hazed(vec3 c, vec3 rel) {
  float dist = length(rel);
  vec3 d = rel / max(dist, 0.001);
  float f = 1.0 - exp(-pow(dist * uHaze / 430.0, 1.35));
  return mix(c, skyTone(normalize(vec3(d.x, max(d.y, 0.0) * 0.6 + 0.015, d.z))), f);
}
vec3 lit(vec3 col, vec3 n) {
  float k = smoothstep(-0.3, 0.85, dot(n, uSun));
  vec3 amb = mix(uShade, uSky1, 0.3 + 0.2 * n.y);
  return col * (amb * 0.82 + uLight * k * 0.72);
}
`;
const SHADOW = `uniform vec4 uMark[8];
float shadow(vec3 p) {
  float k = 1.0;
  if (dot(p, p) < 3600.0) for (int i = 0; i < 8; i++) k *= 1.0 - uMark[i].w * smoothstep(1.0, 0.25, length(p.xz - uMark[i].xy) / max(uMark[i].z, 0.01));
  return k;
}
`;
const FLAT_N = `vec3 facet(vec3 p) { return normalize(cross(dFdx(p), dFdy(p))); }
`;

const SRC = {
  sky: [`out vec3 vDir; uniform mat4 uInv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
  vec4 w = uInv * vec4(p, 1.0, 1.0);
  vDir = w.xyz / w.w;
  gl_Position = vec4(p, 1.0, 1.0);
}`, `in vec3 vDir; out vec4 o; uniform float uClouds, uPull; uniform vec3 uMoonShade;
void main() {
  vec3 d = normalize(vDir);
  vec3 c = skyTone(d);
  float up = max(d.y, 0.0);
  if (uNight > 0.01) {
    // Stars on a grid that follows the sky, thinning towards the horizon.
    vec2 g = vec2(atan(d.z, d.x) * 34.0, asin(clamp(d.y, -1.0, 1.0)) * 40.0);
    vec2 id = floor(g);
    float r = hash2(id + 7.0);
    vec2 at = fract(g) - 0.5 - (vec2(hash2(id + 3.0), hash2(id + 5.0)) - 0.5) * 0.7;
    at.x *= max(0.25, cos(asin(clamp(d.y, -1.0, 1.0))));
    float tw = 0.65 + 0.35 * sin(uTime * (0.7 + 2.0 * r) + r * 40.0);
    c += vec3(0.95, 0.97, 1.0) * uNight * step(0.72, r) * tw * smoothstep(0.075 * (0.4 + r), 0.0, length(at)) * smoothstep(0.02, 0.35, up);
    // Aurora: three hanging curtains that brighten as you pull.
    float az = atan(d.z, d.x);
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      float base = 0.2 + 0.13 * fk + 0.05 * sin(az * 3.0 + uTime * 0.05 + fk * 2.0) + 0.02 * sin(az * 11.0 - uTime * 0.13 + fk);
      float rays = 0.45 + 0.55 * noise(vec2(az * (26.0 + 9.0 * fk) + fk * 17.0, uTime * 0.12 + fk));
      float y = (up - base) / (0.2 + 0.07 * uPull);
      float curtain = smoothstep(-0.07, 0.03, y) * exp(-max(y, 0.0) * 3.4);
      vec3 hue = mix(vec3(0.25, 1.0, 0.66), mix(vec3(0.25, 0.62, 1.0), vec3(0.72, 0.36, 1.0), fk * 0.5), clamp(y * 1.3 + fk * 0.22, 0.0, 1.0));
      c += hue * curtain * rays * uNight * (0.17 + 0.2 * uPull) * (0.55 + 0.45 * noise(vec2(az * 2.3 + fk * 5.0, uTime * 0.03)));
    }
  }
  // The sun or moon: a clean disc with a soft edge.
  float s = dot(d, uSun);
  float disc = smoothstep(0.9971, 0.9975, s);
  c = mix(c, uSunCol, disc * clamp(0.3 + uGlow, 0.0, 1.0));
  c = mix(c, uSunCol * vec3(0.86, 0.9, 0.94), disc * uNight * 0.5 * smoothstep(0.5, 0.75, noise(d.yz * 48.0)));
  c += uSunCol * uGlow * (1.0 - disc) * pow(max(s, 0.0), 320.0) * (0.35 + 0.15 * uPull);
  // Long flat clouds, cut from paper in two tones.
  if (uClouds > 0.01 && d.y > 0.0) {
    vec2 q = d.xz / (d.y + 0.16);
    q = vec2(q.x * 0.9 + uTime * 0.006, q.y * 2.1);
    float n = noise(q * 1.5) * 0.62 + noise(q * vec2(4.1, 5.2) + 9.0) * 0.26 + noise(q * vec2(10.0, 13.0)) * 0.12;
    float edge = 0.72 - 0.3 * uClouds;
    float a = smoothstep(edge, edge + 0.05, n);
    float b = smoothstep(edge + 0.07, edge + 0.17, n);
    vec3 cl = mix(mix(uSky2, vec3(1.0), 0.35 * (1.0 - uNight)), uSky1, b * 0.35);
    cl += uSunCol * uGlow * pow(max(s, 0.0), 10.0) * 0.25;
    c = mix(c, cl, a * (0.5 + 0.18 * b) * smoothstep(0.015, 0.13, d.y) * (1.0 - 0.6 * uNight));
  }
  o = vec4(c, 1.0);
}`],

  land: [`layout(location=0) in vec3 aPos; layout(location=1) in vec3 aCol; uniform mat4 uVP; uniform vec3 uOff; out vec3 vP; flat out vec3 vC; out float vY;
void main() { vP = aPos + uOff; vC = aCol; vY = aPos.y; gl_Position = uVP * vec4(vP, 1.0); }`,
  `${FLAT_N}${SHADOW}in vec3 vP; flat in vec3 vC; in float vY; out vec4 o;
void main() {
  vec3 n = facet(vP);
  n = normalize(mix(n, vec3(0.0, 1.0, 0.0), 0.75 * smoothstep(140.0, 460.0, length(vP)))); // soft far hills, no saw teeth
  vec3 c = lit(vC * (1.0 - 0.3 * smoothstep(1.6, 0.0, vY)), n);
  float lap = 0.28 + 0.16 * sin(uTime * 0.8 + vY * 2.0);
  c = mix(c, uSky2, 0.5 * smoothstep(lap, lap - 0.16, vY)); // the edge of the water, lapping
  o = vec4(hazed(c * shadow(vP), vP), 1.0);
}`],

  prop: [`layout(location=0) in vec3 aPos; layout(location=1) in vec4 aCol; layout(location=2) in vec4 iPos; layout(location=3) in vec4 iTint;
uniform mat4 uVP; uniform vec3 uOff, uBird; uniform vec2 uWorld; uniform vec4 uSway; out vec3 vP; flat out vec4 vC;
void main() {
  float c = cos(iTint.w), s = sin(iTint.w);
  vec3 p = vec3(aPos.x * c - aPos.z * s, aPos.y, aPos.x * s + aPos.z * c) * iPos.w;
  // Each plant sways at its own pace. Gusts roll over the land, and the bird's wake stirs only what it passes.
  // uSway: wind, wake, how far the gusts have travelled, sway clock. The last two are added up on the way, so a
  // change of wind never makes the trees jump.
  float bend = aPos.y * aPos.y * (iPos.w < 3.0 ? iPos.w : 2.6 + iPos.w * 0.13) * step(aCol.a, 0.5);
  float own = hash2(iPos.xz + 3.0);
  float gust = noise((iPos.xz + uWorld) * 0.028 + vec2(uSway.z * 0.03, own * 0.4));
  float beat = uSway.w * (0.75 + 0.6 * own) + own * 40.0;
  float wake = uSway.y * smoothstep(38.0, 4.0, distance(iPos.xyz + uOff, uBird));
  float lean = uSway.x * (0.25 + 1.5 * gust) + wake;
  float rock = (0.012 + 0.25 * lean) * (sin(beat) + 0.35 * sin(beat * 2.3 + 1.0));
  p.x += bend * (lean + rock);
  p.z += bend * (0.012 + 0.2 * lean) * sin(beat * 0.8 + 2.0);
  p.y -= bend * lean * 0.2;
  vP = p + iPos.xyz + uOff;
  vC = vec4(aCol.a > 0.5 ? aCol.rgb : aCol.rgb * iTint.rgb, aCol.a);
  gl_Position = uVP * vec4(vP, 1.0);
}`, `${FLAT_N}in vec3 vP; flat in vec4 vC; out vec4 o;
void main() {
  vec3 c = lit(vC.rgb, facet(vP));
  if (vC.a > 1.5) c = mix(c, vec3(1.0, 0.8, 0.46) * 1.15, uNight); // lit windows
  o = vec4(hazed(c, vP * (vC.a > 1.5 ? 0.45 : 1.0)), 1.0);
}`],

  water: [`uniform mat4 uVP; uniform vec3 uCam; out vec3 vP;
void main() {
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vP = vec3(q.x * 2600.0, -uCam.y, q.y * 2600.0);
  gl_Position = uVP * vec4(vP, 1.0);
}`, `${SHADOW}in vec3 vP; out vec4 o; uniform vec3 uCam, uWater0, uWater1; uniform float uPull;
void main() {
  vec3 d = normalize(vP);
  float dist = length(vP);
  vec2 w = vP.xz + uCam.xz;
  float calm = 1.0 / (1.0 + dist * 0.012);
  // The same ripples in every direction: seen low over the water they flatten into bands by themselves, whichever way
  // the camera turns. (Ripples stretched along the flight looked like streaks of wind once the view swung round.)
  float a = noise(w * 0.3 + vec2(uTime * 0.16, uTime * 0.07));
  float b = noise(w * 0.95 - vec2(uTime * 0.17, uTime * 0.23));
  vec3 n = normalize(vec3(((a - 0.5) * 0.05 + (b - 0.5) * 0.05) * calm, 1.0, ((b - 0.5) * 0.06 + (a - 0.5) * 0.05) * calm));
  float fres = pow(1.0 - max(dot(-d, n), 0.0), 3.0);
  vec3 c = mix(uWater1, uWater0, 0.18 + 0.5 * fres);
  vec3 r = reflect(d, n);
  r.y = abs(r.y);
  c = mix(c, skyTone(r), 0.25 + 0.55 * fres);
  // The sun's path as broken dashes.
  // Cut-paper ripples in two close tones.
  float cut = a * 0.6 + b * 0.4;
  c = mix(c, mix(uWater0, skyTone(r), 0.4), 0.3 * smoothstep(0.55, 0.58, cut) * smoothstep(0.004, 0.02, calm));
  c = mix(c, uWater1, 0.16 * smoothstep(0.4, 0.37, cut) * smoothstep(0.004, 0.02, calm));
  vec2 sd = normalize(uSun.xz), fd = normalize(d.xz);
  float along = max(dot(sd, fd), 0.0);
  float path = smoothstep(0.985 - 0.03 * (1.0 - uSun.y), 1.0, along);
  // Fixed to the water, not to the sun: the sun moves between places, and a pattern that turned with it raced across the sea.
  float dash = smoothstep(0.54, 0.59, noise(w * 0.42 + vec2(uTime * 0.25, -uTime * 0.35)) * 0.62 + b * 0.38);
  c += uSunCol * uGlow * path * dash * 0.75 * smoothstep(9.0, 34.0, dist);
  o = vec4(hazed(c * mix(1.0, shadow(vP), 0.7), vP), 1.0);
}`],

  bird: [`layout(location=0) in vec3 aPos; layout(location=1) in vec3 aTop; layout(location=2) in vec3 aUnder; layout(location=3) in vec2 aWing;
uniform mat4 uVP; uniform mat3 uRot; uniform vec3 uOff; uniform float uSpan; uniform vec4 uFlap; out vec3 vP; flat out vec3 vT; flat out vec3 vU;
void main() {
  vec3 p = aPos;
  if (aWing.x != 0.0) {
    // Two joints: shoulder, and wrist at 45 % of the wing. uFlap: shoulder, wrist, fold, twist.
    float far = aWing.y * uSpan, arm = uSpan * 0.45;
    float inner = min(far, arm), outer = max(far - arm, 0.0);
    float a = uFlap.x, b = uFlap.x + uFlap.y;
    vec2 q = vec2(cos(a), sin(a)) * inner + vec2(cos(b), sin(b)) * outer * (1.0 - 0.3 * uFlap.z);
    float back = uFlap.z * aWing.y * aWing.y * uSpan * 0.42;
    p = vec3(p.x - back, p.y * cos(a) + q.y + (p.x - 0.1) * uFlap.w * aWing.y, aWing.x * (0.1 + q.x));
  }
  vP = uRot * p + uOff;
  vT = aTop; vU = aUnder;
  gl_Position = uVP * vec4(vP, 1.0);
}`, `${FLAT_N}in vec3 vP; flat in vec3 vT; flat in vec3 vU; out vec4 o; uniform float uFade;
void main() {
  vec3 col = gl_FrontFacing ? vT : vU;
  vec3 n = facet(vP);
  vec3 v = normalize(-vP);
  float k = smoothstep(-0.45, 0.9, dot(n, uSun));
  vec3 tint = mix(vec3(1.0), uSky2 + 0.3, 0.28);
  vec3 c = col * tint * (0.6 + 0.16 * n.y + 0.5 * k);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 2.6);
  c += (uSunCol * 0.4 + uSky2 * 0.25) * rim * (0.35 + 0.5 * smoothstep(-0.2, 0.8, dot(-v, uSun)));
  o = vec4(mix(c, skyTone(-v), uFade), 1.0);
}`],

  silk: [`layout(location=0) in vec3 aPos; layout(location=1) in vec4 aCol; uniform mat4 uVP; out vec4 vC;
void main() { vC = aCol; gl_Position = uVP * vec4(aPos, 1.0); }`, `in vec4 vC; out vec4 o; void main() { o = vec4(vC.rgb * vC.a, vC.a); }`],

  dots: [`layout(location=0) in vec4 aPos; layout(location=1) in vec4 aCol; uniform mat4 uVP; uniform float uPx; out vec4 vC;
void main() { gl_Position = uVP * vec4(aPos.xyz, 1.0); gl_PointSize = clamp(aPos.w * uPx / gl_Position.w, 1.0, 180.0); vC = aCol; }`,
  `in vec4 vC; out vec4 o; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; float a = (smoothstep(0.34, 0.2, r) * 0.9 + pow(max(1.0 - r, 0.0), 2.4) * 0.55) * vC.a; o = vec4(vC.rgb * a, a * 0.35); }`],

  // Rain, snow and motes wrap round the camera in a box, so a few hundred are enough. No buffers: places come from the vertex number.
  fall: [`uniform mat4 uVP; uniform vec3 uCamBox, uVel, uRush; uniform vec4 uBox; uniform float uCount, uPx; uniform int uKind; out float vA; out float vR;
void main() {
  float id = uKind == 0 ? floor(float(gl_VertexID) / 2.0) : float(gl_VertexID);
  vec3 s = vec3(hash1(id + 0.5), hash1(id * 1.7 + 3.1), hash1(id * 2.3 + 7.7));
  float z = 0.6 + 0.8 * hash1(id + 11.0);
  vec3 move = uVel * z * uBox.w;
  if (uKind > 0) move += vec3(sin(uTime * 0.7 + id), 0.4 * sin(uTime * 0.5 + id * 2.0), cos(uTime * 0.6 + id * 1.3)) * 0.8;
  vec3 p = (fract(s + (move - uCamBox) / uBox.xyz) - 0.5) * uBox.xyz;
  float dist = length(p);
  vA = smoothstep(uBox.x * 0.5, uBox.x * 0.32, dist) * smoothstep(0.8, 3.0, dist);
  vR = hash1(id + 21.0);
  if (uKind == 0 && (gl_VertexID & 1) == 1) { p -= (uVel * z - uRush) * 0.03; vA *= 0.08; }
  gl_Position = uVP * vec4(p, 1.0);
  gl_PointSize = clamp((uKind == 1 ? 0.11 : 0.16) * (0.5 + vR) * uPx / gl_Position.w, 1.5, 40.0);
}`, `in float vA; in float vR; out vec4 o; uniform vec4 uCol; uniform int uKind;
void main() {
  float a = uCol.a * vA;
  if (uKind > 0) {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    a *= uKind == 1 ? smoothstep(1.0, 0.7, r) : pow(max(1.0 - r, 0.0), 1.6) * (0.35 + 0.65 * sin(uTime * (0.8 + vR * 1.5) + vR * 50.0) * 0.5 + 0.3);
  }
  a = max(a, 0.0);
  o = vec4(uCol.rgb * a, a);
}`],
};

// ---- small meshes for what grows and stands on the land: [x y z, r g b, mode] --------------------------
// mode 0: colour × the place's tint, and it sways. 1: its own colour. 2: a window, lit at night.
function propMeshes() {
  const make = (fn) => {
    const v = [];
    const tri = (a, b, c, col, m = 0) => { for (const p of [a, b, c]) v.push(...p, ...col, m); };
    const cone = (y0, y1, r0, r1, sides, col, m = 0, twist = 0) => {
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * TAU + twist;
        const b = ((k + 1) / sides) * TAU + twist;
        const p = [Math.cos(a) * r0, y0, Math.sin(a) * r0];
        const q = [Math.cos(b) * r0, y0, Math.sin(b) * r0];
        const r = [Math.cos(a) * r1, y1, Math.sin(a) * r1];
        const s = [Math.cos(b) * r1, y1, Math.sin(b) * r1];
        tri(p, r, q, col, m);
        if (r1 > 0.001) tri(q, r, s, col, m);
      }
    };
    const blob = (cx, cy, cz, r, squash, col, m = 0, seed = 0) => {
      const R = 6;
      const lat = [-1, -0.45, 0.35, 1];
      const at = (i, k) => {
        const y = lat[i];
        const w = Math.sqrt(Math.max(0, 1 - y * y)) * r * (0.88 + 0.24 * hash(i * 7 + (k % R), seed));
        const a = ((k % R) + (i % 2) * 0.5) / R * TAU;
        return [cx + Math.cos(a) * w, cy + y * r * squash, cz + Math.sin(a) * w];
      };
      for (let i = 0; i < 3; i++) for (let k = 0; k < R; k++) { tri(at(i, k), at(i + 1, k), at(i, k + 1), col, m); tri(at(i, k + 1), at(i + 1, k), at(i + 1, k + 1), col, m); }
    };
    const box = (x0, x1, y0, y1, z0, z1, col, m = 1) => {
      const p = (i) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
      for (const [a, b, c, d] of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 2, 6, 4], [1, 5, 7, 3], [2, 3, 7, 6]]) { tri(p(a), p(b), p(c), col, m); tri(p(a), p(c), p(d), col, m); }
    };
    fn({ tri, cone, blob, box });
    return new Float32Array(v);
  };
  const W = [1, 1, 1];
  return {
    pine: make(({ cone }) => {
      cone(0, 0.2, 0.035, 0.03, 4, [0.32, 0.26, 0.24], 1);
      cone(0.12, 0.52, 0.24, 0.05, 7, [0.86, 0.86, 0.86]);
      cone(0.36, 0.76, 0.18, 0.035, 7, W, 0, 0.4);
      cone(0.6, 1.02, 0.12, 0, 6, [1.14, 1.14, 1.14], 0, 0.9);
    }),
    snowpine: make(({ cone }) => {
      cone(0, 0.2, 0.035, 0.03, 4, [0.3, 0.28, 0.34], 1);
      cone(0.12, 0.5, 0.24, 0.05, 7, W);
      cone(0.3, 0.52, 0.17, 0.05, 7, [0.93, 0.95, 1], 1, 0.2);
      cone(0.42, 0.78, 0.17, 0.03, 7, W, 0, 0.4);
      cone(0.62, 1.02, 0.11, 0, 6, [0.95, 0.97, 1], 1, 0.9);
    }),
    tree: make(({ cone, blob }) => {
      cone(0, 0.45, 0.05, 0.035, 5, [0.36, 0.29, 0.24], 1);
      blob(0, 0.66, 0, 0.32, 0.86, W, 0, 1);
      blob(0.2, 0.52, 0.1, 0.21, 0.85, [0.88, 0.88, 0.88], 0, 2);
      blob(-0.19, 0.55, -0.08, 0.22, 0.85, [1.1, 1.1, 1.1], 0, 3);
    }),
    rock: make(({ blob }) => { blob(0, 0.2, 0, 0.5, 0.75, W, 1.0 * 0, 5); blob(0.3, 0.1, 0.25, 0.28, 0.7, [0.9, 0.9, 0.9], 0, 6); }),
    tuft: make(({ tri }) => {
      for (let k = 0; k < 7; k++) {
        const a = k * 2.4;
        const r = 0.1 + 0.05 * (k % 3);
        const t = 0.7 + 0.3 * hash(k, 9);
        tri([Math.cos(a) * r - 0.05, 0, Math.sin(a) * r], [Math.cos(a) * r * 2.6, t, Math.sin(a) * r * 2.6], [Math.cos(a) * r + 0.05, 0, Math.sin(a) * r + 0.03], k % 2 ? W : [0.86, 0.86, 0.86]);
      }
    }),
    sheep: make(({ blob, box }) => {
      blob(0, 0.62, 0, 0.5, 0.72, [0.98, 0.96, 0.9], 1, 4);
      box(0.42, 0.72, 0.62, 0.9, -0.12, 0.12, [0.16, 0.15, 0.17]);
      for (const [x, z] of [[0.25, 0.16], [0.25, -0.16], [-0.25, 0.16], [-0.25, -0.16]]) box(x - 0.05, x + 0.05, 0, 0.4, z - 0.05, z + 0.05, [0.16, 0.15, 0.17]);
    }),
    house: make(({ tri, box }) => {
      box(-0.6, 0.6, 0, 0.6, -0.4, 0.4, [0.86, 0.84, 0.8]);
      const roof = [0.3, 0.32, 0.4];
      const [a, b, c, d, e, f] = [[-0.68, 0.56, -0.48], [0.68, 0.56, -0.48], [-0.68, 0.56, 0.48], [0.68, 0.56, 0.48], [-0.62, 1, 0], [0.62, 1, 0]];
      tri(a, e, b, roof, 1); tri(b, e, f, roof, 1); tri(c, d, e, roof, 1); tri(d, f, e, roof, 1); tri(a, c, e, [0.86, 0.84, 0.8], 1); tri(b, f, d, [0.86, 0.84, 0.8], 1);
      box(0.3, 0.46, 0.7, 1.16, -0.1, 0.06, [0.5, 0.47, 0.46]);
      for (const z of [-0.41, 0.41]) for (const x of [-0.36, 0.02, 0.36]) box(x - 0.09, x + 0.09, 0.2, 0.44, z - 0.01, z + 0.01, [0.3, 0.36, 0.45], 2);
      for (const x of [-0.61, 0.61]) box(x - 0.01, x + 0.01, 0.2, 0.44, -0.1, 0.1, [0.3, 0.36, 0.45], 2);
    }),
  };
}
const HOUSE = [1, 1, 1];
const WIDE = 5.6; // m from the path to the outermost bird alongside

// ---- land, in strips ahead of the bird -----------------------------------------------------------------
const CHUNK = 96;
const CELLS = 12;
const ACROSS = (() => {
  const d = [0];
  let step = 5;
  while (d[d.length - 1] < 700) {
    const x = d[d.length - 1];
    if (x > 115) step *= 1.2;
    d.push(x + step);
  }
  return [...d.slice(1).reverse().map((x) => -x), ...d];
})();

function landColour(key, x, d, h, slope) {
  const P = PLACES[key].rgb;
  const grain = 0.94 + 0.12 * hash(Math.round(x * 3.7) + Math.round(d * 11.3), 7);
  let g = mix3(P.ground, P.ground2, smooth(0.3, 0.7, n2(x / 55, d / 55, 81)));
  let steep = smooth(0.75, 1.15, slope);
  if (key === 'valley') {
    // Fields with different crops, a patchwork on the lower slopes.
    const i = Math.floor(x / 52 + 0.35 * Math.sin(d / 60));
    const j = Math.floor(d / 40 + 0.3 * Math.sin(x / 75));
    const pick = hash(i * 13 + j * 57, 82);
    if (Math.abs(d) < 330) g = pick < 0.3 ? P.ground : pick < 0.52 ? P.ground2 : pick < 0.68 ? mix3(P.ground, [0.92, 0.8, 0.45], 0.55) : pick < 0.8 ? mix3(P.ground, [0.2, 0.42, 0.28], 0.45) : mix3(P.ground2, P.ground, 0.6);
  } else if (key === 'tops') {
    steep = smooth(1.05, 1.5, slope);
    if (h < 26) g = mix3(g, [0.72, 0.78, 0.92], 0.35 * n2(x / 30, d / 30, 83));
  } else if (key === 'edge') steep = smooth(0.6, 0.95, slope);
  else if (key === 'sea') { steep = smooth(0.6, 1, slope); if (h < 13) steep = 1; }
  steep *= 1 - 0.85 * smooth(200, 380, Math.abs(d)); // far hills in one tone: facets of rock out there read as saw teeth
  const c = mix3(g, P.rock, steep);
  return c.map((v) => v * grain);
}

/**
 * What stands on the land in each place: [mesh, tries per strip, nearest and farthest |d|, size range, test(h, slope, d), tint].
 * The first rows are what the bird threads between; `clearOf` keeps them out of its way and the camera's.
 */
const GROWS = {
  sea: [['rock', 11, 4, 40, 1.6, 5, 'wet', 'rock'], ['tuft', 46, 30, 120, 1.1, 2.4, (h, s) => h > 24 && s < 0.6], ['rock', 14, 26, 110, 1, 4, (h, s) => h > 22 && s < 0.8, 'rock']],
  pines: [['pine', 24, 4, 15, 9, 19, () => true], ['pine', 230, 11, 250, 8, 19, (h, s) => s < 1.2], ['tuft', 60, 0, 30, 0.6, 1.4, () => true], ['rock', 16, 4, 60, 0.8, 2.6, () => true, 'rock']],
  valley: [['tree', 11, 4, 17, 5, 11, () => true], ['tree', 44, 14, 330, 5, 12, (h, s) => s < 0.9], ['sheep', 30, 3, 80, 0.95, 1.3, (h, s) => s < 0.35], ['tuft', 80, 0, 26, 0.5, 1.1, () => true], ['house', 1.4, 24, 180, 6, 8, (h, s) => s < 0.25]],
  tops: [['snowpine', 30, 4, 16, 7, 16, () => true], ['snowpine', 80, 11, 130, 6, 15, (h, s) => h < 52 && s < 0.95], ['rock', 30, 4, 120, 0.9, 4, (h, s) => s < 1.2, 'rock']],
  edge: [['tree', 12, 4, 18, 4, 8, (h, s) => s < 0.6], ['rock', 12, 4, 16, 1.4, 4.5, (h, s) => s < 0.8, 'rock'], ['tuft', 150, 0, 60, 0.6, 1.4, (h, s) => s < 0.7], ['rock', 46, 9, 110, 1, 5, (h, s) => s < 0.8, 'rock'], ['tree', 10, 16, 140, 4, 7, (h, s) => s < 0.4]],
  lake: [['tuft', 34, 3, 22, 1.1, 2.1, 'wet'], ['rock', 5, 4, 26, 1, 3, 'wet', 'rock'], ['pine', 110, 20, 240, 8, 16, (h, s) => h > 2 && s < 1.2], ['house', 13, 24, 150, 6.5, 9.5, (h, s) => h > 2.2 && h < 15 && s < 0.45], ['tuft', 40, 20, 110, 1.2, 2.4, (h) => h > 0.4 && h < 3]],
};
const GIRTH = { pine: 0.24, snowpine: 0.24, tree: 0.42, house: 0.8, rock: 0.6, sheep: 0, tuft: 0 }; // widest reach from the middle, for size 1

export class FlightScene {
  /** Throws if WebGL2 is missing. opts: { bird (key), flock (birds already with you), shot (always this view: the picker) } */
  constructor(canvas, plan, { bird = 'owl', flock = 0, shot = null } = {}) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.plan = plan;
    this.trip = journey(plan.total);
    this.shots = shotPlan(this.trip);
    this.shot = shot;
    this.wave = arcWave(plan);
    this.kind = BIRDS[bird] ? bird : 'owl';
    this.prog = Object.fromEntries(Object.entries(SRC).map(([k, [v, f]]) => [k, this._program(v, f)]));
    this.empty = gl.createVertexArray();
    this.props = Object.fromEntries(Object.entries(propMeshes()).map(([k, d]) => [k, { buf: this._buffer(d), count: d.length / 7 }]));
    this.birds = {};
    this.chunks = new Map();
    this.clock = 0;
    this.pull = 0;
    this.flight = { h: 0, v: 0 };
    this.lead = this._flyer(this.kind, 0);
    const others = BIRD_KEYS.filter((k) => k !== this.kind);
    this.company = others.map((k, i) => ({ ...this._flyer(k, i + 1), born: i < flock ? -99 : null }));
    this.trail = [];
    this.sparks = [];
    this.anchor = null;
    this.scale = Math.min(1.75, window.devicePixelRatio || 1);
    this.slow = 0;
    this.silk = this._stream([[0, 3], [1, 4]], 7, 24000);
    this.dots = this._stream([[0, 4], [1, 4]], 8, 400);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
  }

  // ---- GL plumbing ---------------------------------------------------------------------------------------
  _program(vs, fs) {
    const gl = this.gl;
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, HEAD + src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }
  _buffer(data, usage = this.gl.STATIC_DRAW) {
    const gl = this.gl;
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    return b;
  }
  /** Vertex array from [location, size] pairs over one interleaved buffer. */
  _layout(parts, floats, divisor = 0) {
    const gl = this.gl;
    let at = 0;
    for (const [loc, size] of parts) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, floats * 4, at * 4);
      gl.vertexAttribDivisor(loc, divisor);
      at += size;
    }
  }
  _stream(parts, floats, verts) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const data = new Float32Array(floats * verts);
    const buf = this._buffer(data, gl.DYNAMIC_DRAW);
    this._layout(parts, floats);
    gl.bindVertexArray(null);
    return { vao, buf, data, floats, n: 0 };
  }
  _use(name) {
    const gl = this.gl;
    const { p, u } = this.prog[name];
    gl.useProgram(p);
    const m = this.mood;
    const set3 = (k, v) => u[k] && gl.uniform3fv(u[k], v);
    const set1 = (k, v) => u[k] && gl.uniform1f(u[k], v);
    set3('uSky0', m.sky[0]); set3('uSky1', m.sky[1]); set3('uSky2', m.sky[2]);
    set3('uSun', this.sun); set3('uSunCol', m.sunCol); set3('uLight', m.light); set3('uShade', m.shade);
    set1('uHaze', m.haze); set1('uTime', this.clock); set1('uNight', m.night); set1('uGlow', this.glow); set1('uPull', Math.min(1.6, this.pull));
    if (u.uVP) gl.uniformMatrix4fv(u.uVP, false, this.vp);
    if (u['uMark[0]']) gl.uniform4fv(u['uMark[0]'], this.marks);
    return u;
  }

  // ---- building the world ----------------------------------------------------------------------------------
  _chunk(c) {
    const { gl, trip } = this;
    const x0 = c * CHUNK;
    const R = ACROSS.length;
    const H = new Float32Array((CELLS + 1) * R);
    const step = CHUNK / CELLS;
    const zs = Array.from({ length: CELLS + 1 }, (_, i) => pathZ(x0 + i * step));
    for (let i = 0; i <= CELLS; i++) for (let j = 0; j < R; j++) H[i * R + j] = ground(trip, x0 + i * step, zs[i] + ACROSS[j]);
    const V = new Float32Array((CELLS + 1) * R * 6);
    for (let i = 0; i <= CELLS; i++) {
      const { keyA, keyB, f } = trip.at((x0 + i * step) / SPEED);
      for (let j = 0; j < R; j++) {
        const h = H[i * R + j];
        const [l, r] = [Math.max(0, j - 1), Math.min(R - 1, j + 1)];
        const [n, m] = [Math.max(0, i - 1), Math.min(CELLS, i + 1)];
        const slope = Math.hypot((H[i * R + r] - H[i * R + l]) / (ACROSS[r] - ACROSS[l]), (H[m * R + j] - H[n * R + j]) / ((m - n) * step));
        const x = x0 + i * step;
        let col = f < 1 ? landColour(keyA, x, ACROSS[j], h, slope) : [0, 0, 0];
        if (f > 0) col = mix3(col, landColour(keyB, x, ACROSS[j], h, slope), f);
        V.set([i * step, h, zs[i] + ACROSS[j], ...col], (i * R + j) * 6);
      }
    }
    if (!this.landIndex) {
      const idx = [];
      for (let i = 0; i < CELLS; i++) {
        for (let j = 0; j < R - 1; j++) {
          const [a, b, d, e] = [i * R + j, (i + 1) * R + j, i * R + j + 1, (i + 1) * R + j + 1];
          if ((i + j) % 2) idx.push(a, d, b, b, d, e); else idx.push(a, d, e, a, e, b); // alternate diagonals so facets don't line up
        }
      }
      this.landIndex = gl.createBuffer();
      this.landCount = idx.length;
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.landIndex);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    }
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = this._buffer(V);
    this._layout([[0, 3], [1, 3]], 6);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.landIndex);
    gl.bindVertexArray(null);

    return { c, vao, buf, props: null };
  }
  /** Trees, sheep, houses: where they stand depends only on the world, so they are the same every time. */
  _grow(c) {
    const { gl, trip } = this;
    const x0 = c * CHUNK;
    const lists = {};
    const near = []; // what the birds alongside have to tuck in for
    let seed = c * 1000 + 1;
    const rnd = () => hash(seed++, 5);
    const { keyA, keyB, f } = trip.at((x0 + CHUNK / 2) / SPEED);
    for (const [key, share] of [[keyA, 1 - f], [keyB, f]]) {
      if (share < 0.02) continue;
      for (const [mesh, tries, from, to, small, big, ok, tint = 'tree'] of GROWS[key]) {
        const count = Math.floor(tries * share + rnd());
        for (let k = 0; k < count; k++) {
          const x = x0 + rnd() * CHUNK;
          let d = (from + (to - from) * rnd() ** 1.5) * (rnd() < 0.5 ? -1 : 1);
          const [s, rot, shade] = [lerp(small, big, rnd() ** 1.6), rnd() * TAU, 0.86 + 0.28 * rnd()];
          const girth = GIRTH[mesh] * s;
          if (girth && Math.abs(d) < 40) d = clearOf(this.shots, x, d, girth, this.shot);
          if (d == null) continue;
          const z = pathZ(x) + d;
          const y = ground(trip, x, z);
          const wet = ok === 'wet'; // stands in shallow water
          if (wet ? y > 0 : y < 0.3) continue;
          const slope = Math.hypot(ground(trip, x + 3, z) - y, ground(trip, x, z + 3) - y) / 3;
          if (!wet && !ok(y, slope, d)) continue;
          if (girth && Math.abs(d) < 12) near.push({ x, side: Math.sign(d), room: Math.abs(d) - girth });
          const col = mesh === 'house' ? HOUSE : PLACES[key].rgb[tint].map((v) => v * shade);
          (lists[mesh] ??= []).push(x - x0, (wet ? 0 : y) - (mesh === 'sheep' ? 0 : s * 0.05), z, s, ...col, rot);
        }
      }
    }
    const props = Object.entries(lists).map(([mesh, data]) => {
      const pv = gl.createVertexArray();
      gl.bindVertexArray(pv);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.props[mesh].buf);
      this._layout([[0, 3], [1, 4]], 7);
      const ib = this._buffer(new Float32Array(data));
      this._layout([[2, 4], [3, 4]], 8, 1);
      gl.bindVertexArray(null);
      return { vao: pv, buf: ib, count: this.props[mesh].count, n: data.length / 8, small: ['tuft', 'rock', 'sheep'].includes(mesh) };
    });
    return { props, near };
  }
  _drop(ch) {
    const { gl } = this;
    gl.deleteVertexArray(ch.vao);
    gl.deleteBuffer(ch.buf);
    for (const p of ch.props || []) { gl.deleteVertexArray(p.vao); gl.deleteBuffer(p.buf); }
    this.chunks.delete(ch.c);
  }
  /** Keep strips from behind the camera to the haze. Builds one a frame, or all of them after a jump. */
  _world(x) {
    const from = Math.floor((x - 420) / CHUNK);
    const to = Math.floor((x + 900) / CHUNK);
    for (const ch of [...this.chunks.values()]) if (ch.c < from - 1 || ch.c > to + 1) this._drop(ch);
    const missing = [];
    for (let c = from; c <= to; c++) if (!this.chunks.has(c)) missing.push(c);
    const here = x / CHUNK;
    missing.sort((a, b) => Math.abs(a - here) - Math.abs(b - here));
    const many = missing.length > 4;
    for (const c of many ? missing : missing.slice(0, 1)) this.chunks.set(c, this._chunk(c));
    // What grows on a new strip waits for the next frame, so neither frame runs long.
    for (const ch of this.chunks.values()) if (!ch.props && (many || !missing.length)) { Object.assign(ch, this._grow(ch.c)); if (!many) break; }
  }

  // ---- birds -------------------------------------------------------------------------------------------------
  _flyer(kind, seed) {
    return { kind, seed, phase: seed * 1.7, deep: 0, mesh: null };
  }
  _mesh(kind) {
    return (this.birds[kind] ??= (() => {
      const { gl } = this;
      const m = birdMesh(kind);
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buf = this._buffer(m.data);
      this._layout([[0, 3], [1, 3], [2, 3], [3, 2]], 11);
      gl.bindVertexArray(null);
      return { vao, buf, count: m.count };
    })());
  }
  /** pull: how hard this bird is working (0 glides). pos relative to the camera. */
  _bird(u, f, pull, pos, { pitch = 0, roll = 0, yaw = 0, size = 1, fade = 0 }, dt) {
    const { gl } = this;
    const b = BIRDS[f.kind];
    f.deep += (Math.min(1.25, pull) - f.deep) * ease(dt, 0.16);
    f.phase += dt * TAU * b.beat * (0.35 + 1.5 * Math.min(1.8, pull));
    const flap = clamp(f.deep * 1.15);
    const sin = Math.sin(f.phase);
    const late = Math.sin(f.phase - 1.05);
    const glide = 0.22 + 0.03 * Math.sin(this.clock * 1.3 + f.seed);
    const shoulder = lerp(glide, 0.16 + 0.78 * sin, flap);
    const wrist = lerp(-0.1 + 0.02 * Math.sin(this.clock * 2.1 + f.seed), 0.62 * late - 0.1, flap);
    const fold = lerp(0.06, 0.12 + 0.55 * Math.max(0, Math.cos(f.phase)), flap); // tuck the hand on the way up
    const twist = lerp(0, -0.32 * Math.cos(f.phase), flap);
    const s = b.size * size;
    const [cp, sp, cr, sr, cy, sy] = [Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll), Math.cos(yaw), Math.sin(yaw)];
    // columns: where the bird's forward, up and right point
    const F = [cp * cy, sp, cp * sy];
    const R0 = [-sy, 0, cy];
    const U0 = [R0[1] * F[2] - R0[2] * F[1], R0[2] * F[0] - R0[0] * F[2], R0[0] * F[1] - R0[1] * F[0]].map((v) => v);
    const U = U0.map((v, i) => v * cr - R0[i] * sr);
    const R = R0.map((v, i) => v * cr + U0[i] * sr);
    gl.uniformMatrix3fv(u.uRot, false, [...F, ...U, ...R].map((v) => v * s));
    gl.uniform3f(u.uOff, pos[0], pos[1] - lerp(0, 0.12 * sin, flap) * s, pos[2]);
    gl.uniform1f(u.uSpan, b.span);
    gl.uniform4f(u.uFlap, shoulder, wrist, fold, twist);
    gl.uniform1f(u.uFade, fade);
    const m = this._mesh(f.kind);
    gl.bindVertexArray(m.vao);
    gl.drawArrays(gl.TRIANGLES, 0, m.count);
  }

  /** Fly as another bird (the picker). */
  setBird(kind) {
    if (this.kind === kind) return;
    this.kind = kind;
    this.lead = this._flyer(kind, 0);
    this.trail.length = 0;
  }

  /** Another bird joins you. Returns its key, or null when all are here. */
  join() {
    const next = this.company.find((b) => b.born == null);
    if (!next) return null;
    next.born = this.clock;
    return next.kind;
  }
  get flock() {
    return this.company.filter((b) => b.born != null).length;
  }

  resize() {
    const w = this.canvas.clientWidth || 640;
    const h = this.canvas.clientHeight || 320;
    const W = Math.max(2, Math.round(w * this.scale));
    const H = Math.max(2, Math.round(h * this.scale));
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
  }

  // ---- camera -------------------------------------------------------------------------------------------------
  /**
   * One frame. el: session time (s), which also places the bird in the world. dt: real seconds since the last frame.
   * force: live kg. frozen: session paused, so the bird hovers and the camera sways. calm: 0–1 towards the wide view (long rests).
   */
  render({ el, dt, force, target, frozen = false, calm = 0 }) {
    const { gl, trip } = this;
    if (gl.isContextLost()) return;
    dt = clamp(dt, 0, 0.25);
    this.clock += dt;
    this.resize();
    this.live = followForce(this.live || { h: 0, v: 0 }, force, dt);
    this.pull = this.live.h / target;
    const pull = Math.min(2, this.pull);
    const over = smooth(1.15, 1.7, this.pull);
    this.flight = frozen ? { h: this.flight.h, v: 0 } : arcFlight(this.flight, force, target, this.plan.protocol, dt);
    // Mostly the smooth climb, plus a little that answers the scale at once.
    const wants = Math.max(-0.08, this.flight.h + 0.12 * (Math.min(1.7, pull) - this.flight.h));
    // Paused: everyone stays at the height they were, and eases back into the flight afterwards.
    this.kept = frozen && this.height != null ? this.height - wants : (this.kept || 0) * Math.exp(-dt / 0.6);
    const height = wants + this.kept;
    this.height = height;
    this.held = (this.held || 0) + ((frozen ? 1 : 0) - (this.held || 0)) * ease(dt, 0.8);
    this.calm = (this.calm ?? calm) + (calm - (this.calm ?? calm)) * ease(dt, 2.2);

    const m = (this.mood = trip.mood(el));
    const az = (m.sun[0] * Math.PI) / 180;
    const alt = (m.sun[1] * Math.PI) / 180;
    this.sun = [Math.cos(alt) * Math.cos(az), Math.sin(alt), -Math.cos(alt) * Math.sin(az)];
    this.glow = clamp(1 - 0.72 * m.rain) * (0.85 + 0.22 * Math.min(1.5, pull));

    // The bird.
    const px = el * SPEED;
    this._world(px);
    this.surge = (this.surge || 0) + ((frozen ? 0 : 2.6 * (Math.min(1.6, pull) - 0.35)) - (this.surge || 0)) * ease(dt, 0.55);
    const wob = (k, q) => Math.sin(this.clock * k + q);
    const bx = px + this.surge;
    const by = pathFloor(trip, px) + height * CLIMB + 0.14 * wob(0.9, 0) + over * 0.16 * wob(19, 1);
    const bend = pathZ(px + 12) - 2 * pathZ(px) + pathZ(px - 12);
    const bz = pathZ(px) + 0.5 * wob(0.37, 2);
    const yaw = Math.atan2(pathZ(px + 7) - pathZ(px - 7), 14);
    const wantPitch = frozen ? 0.12 : clamp(Math.atan2(this.flight.v * CLIMB, SPEED) * 2.6 + 0.1 * Math.min(1.4, pull) - 0.05, -0.55, 0.6);
    this.pitch = (this.pitch ?? 0) + (wantPitch - (this.pitch ?? 0)) * ease(dt, 0.22);
    const roll = clamp(bend * 0.13, -0.6, 0.6) + 0.05 * wob(0.7, 1) + over * 0.05 * wob(23, 0);

    // The camera hangs near the bird but follows its climb only in part, so rising looks like rising.
    const base = pathFloor(trip, px);
    const S = viewAt(this.shots, el, smooth(0, 1, this.calm), this.shot);
    const goal = [px + this.surge * S.follow, lerp(base + CLIMB * (0.2 + 0.6 * height), by, S.follow), pathZ(px + 5)]; // looks a little ahead through the weave
    if (!this.anchor || Math.abs(goal[0] - this.anchor[0]) > 60) this.anchor = goal;
    this.anchor = [goal[0], this.anchor[1] + (goal[1] - this.anchor[1]) * ease(dt, 0.5), this.anchor[2] + (goal[2] - this.anchor[2]) * ease(dt, 0.45)];
    const aspect = this.canvas.width / this.canvas.height;
    const tall = aspect < 1 ? 1.25 : 1;
    // Paused: the view keeps breathing, but stays out of the trees.
    this.sway = (this.sway || 0) + (frozen ? dt : 0);
    const V = { ...S, az: S.az + 9 * this.held * Math.sin(this.sway * 0.3), up: S.up + 7 * this.held, dist: S.dist * tall };
    const turn = heading(px);
    const [cx, cz] = hang(V, px);
    this.behind = Math.max(0, -cx / V.dist); // 1: seen from right behind
    this.across = cz / V.dist; // 1: seen from the right, -1: from the left, 0: from behind or ahead
    const [fx, fz] = [Math.cos(turn), Math.sin(turn)];
    const aimF = S.aim[0] * (aspect < 1 ? 0.35 : 1);
    const aim = [this.anchor[0] + fx * aimF, this.anchor[1] + S.aim[1], this.anchor[2] + fz * aimF];
    const cam = [this.anchor[0] + cx, this.anchor[1] + Math.sin((V.up * Math.PI) / 180) * V.dist, this.anchor[2] + cz];
    cam[1] = Math.max(cam[1], Math.max(0, ground(trip, cam[0], cam[2]), ground(trip, cam[0] + 5, cam[2])) + 1.5);
    this.cam = cam;
    this._view(cam, aim, S.fov * (1 + 0.012 * this.surge) * (aspect < 1 ? 1.2 : 1), aspect);
    const was = this.bird;
    this.bird = [bx, by, bz];

    // Where the bird has been, for the silk and for the birds behind.
    const tr = this.trail;
    if (frozen && was) for (const q of tr) { q.x += bx - was[0]; q.y += by - was[1]; q.z += bz - was[2]; } // hovering: the line you drew drifts with you
    if (tr.length && (tr[tr.length - 1].el > el + 0.01 || el - tr[tr.length - 1].el > 3)) tr.length = 0;
    if (!tr.length || el > tr[tr.length - 1].el) tr.push({ el, x: bx, y: by, z: bz, pull, h: height, roll, pitch: this.pitch, yaw });
    while (tr.length > 2 && tr[0].el < el - 7) tr.shift();

    // Draw: land and water, birds, sky behind them, then everything see-through.
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    let u = this._use('bird');
    const rel = (p) => [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]];
    this._bird(u, this.lead, frozen ? 0.42 : pull, rel(this.bird), { pitch: this.pitch, roll, yaw, size: 2.05 }, dt);
    // Everyone's soft shadow on what is right below: the nearer the ground, the smaller and darker.
    const marks = new Float32Array(32);
    [this.bird, ...this._company(u, el, rel, dt, frozen)].slice(0, 8).forEach((p, i) => {
      const up = Math.max(0.5, p[1] - Math.max(0, ground(trip, p[0], p[2])));
      marks.set([p[0] - cam[0], p[2] - cam[2], (i ? 0.9 : 1.25) + 0.12 * up, (0.5 - 0.2 * m.night) / (1 + 0.16 * up)], i * 4);
    });
    this.marks = marks;
    u = this._use('land');
    for (const ch of this.chunks.values()) {
      if (!this._seen(ch.c)) continue;
      gl.uniform3f(u.uOff, ch.c * CHUNK - cam[0], -cam[1], -cam[2]);
      gl.bindVertexArray(ch.vao);
      gl.drawElements(gl.TRIANGLES, this.landCount, gl.UNSIGNED_SHORT, 0);
    }
    u = this._use('prop');
    const w = m.wind + 0.5 * m.rain;
    this.wake = (this.wake || 0) + ((frozen ? 0 : Math.min(1.6, pull)) - (this.wake || 0)) * ease(dt, 0.9);
    this.gusts = (this.gusts || 0) + dt * (4 + 10 * w);
    this.rock = (this.rock || 0) + dt * (0.9 + 0.8 * w);
    gl.uniform4f(u.uSway, 0.03 + 0.11 * w, 0.09 * this.wake, this.gusts, this.rock);
    gl.uniform3fv(u.uBird, rel(this.bird));
    for (const ch of this.chunks.values()) {
      if (!ch.props || !this._seen(ch.c)) continue;
      gl.uniform3f(u.uOff, ch.c * CHUNK - cam[0], -cam[1], -cam[2]);
      gl.uniform2f(u.uWorld, (ch.c * CHUNK) % 6144, 0);
      const far = ch.c * CHUNK - cam[0] > 260; // too small to see from here
      for (const p of ch.props) if (!far || !p.small) { gl.bindVertexArray(p.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, p.count, p.n); }
    }
    gl.bindVertexArray(this.empty);
    u = this._use('water');
    gl.uniform3fv(u.uCam, cam);
    gl.uniform3fv(u.uWater0, m.water[0]);
    gl.uniform3fv(u.uWater1, m.water[1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.depthFunc(gl.LEQUAL);
    u = this._use('sky');
    gl.uniformMatrix4fv(u.uInv, false, this.inv);
    gl.uniform1f(u.uClouds, m.clouds);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    this._silk(el, m, over, frozen);
    this._lights(el, m, frozen, dt);
    this._weather(m, pull, over, dt, frozen);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.bindVertexArray(null);
    this._pace(dt);
  }

  /** Drop the resolution a step if the phone can't keep up. */
  _pace(dt) {
    if (document.visibilityState !== 'visible' || dt >= 0.25) return;
    this.slow += (dt > 0.027 ? 1 : -0.5) * dt;
    this.slow = Math.max(0, this.slow);
    if (this.slow > 2.5 && this.scale > 0.8) { this.scale = Math.max(0.75, this.scale * 0.82); this.slow = 0; }
  }

  _view(cam, aim, fov, aspect) {
    const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const f = norm(aim.map((v, i) => v - cam[i]));
    const r = norm(cross(f, [0, 1, 0]));
    const up = cross(r, f);
    const t = Math.tan((fov * Math.PI) / 360);
    const [n, far] = [0.4, 3000];
    const [sx, sy, A, B] = [1 / (t * aspect), 1 / t, -(far + n) / (far - n), (-2 * far * n) / (far - n)];
    // projection × rotation (the camera is the origin, so big distances keep their precision)
    this.vp = new Float32Array([sx * r[0], sy * up[0], -A * f[0], f[0], sx * r[1], sy * up[1], -A * f[1], f[1], sx * r[2], sy * up[2], -A * f[2], f[2], 0, 0, B, 0]);
    // screen corner → direction
    this.inv = new Float32Array([r[0] / sx, r[1] / sx, r[2] / sx, 0, up[0] / sy, up[1] / sy, up[2] / sy, 0, 0, 0, 0, 0, f[0], f[1], f[2], 1]);
    Object.assign(this, { fwd: f, right: r, px: (this.canvas.height * sy) / 2, spread: Math.atan(t * Math.max(1, aspect)) + 0.1 });
  }
  /** Is any of this strip in front of the camera? A coarse test on its ends. */
  _seen(c) {
    const [x0, x1] = [c * CHUNK - this.cam[0], (c + 1) * CHUNK - this.cam[0]];
    if (x0 <= 0 && x1 >= 0) return true;
    return [x0, x1].some((x) => [-700, -200, 0, 200, 700].some((z) => x * this.fwd[0] + z * this.fwd[2] > -40 && Math.abs(x * this.right[0] + z * this.right[2]) < (x * this.fwd[0] + z * this.fwd[2]) * Math.tan(this.spread) + 160));
  }

  _back(el, s) {
    const tr = this.trail;
    const t = el - s;
    let k = tr.length - 1;
    while (k > 0 && tr[k - 1].el > t) k--;
    const b = tr[k];
    const a = tr[Math.max(0, k - 1)];
    const q = b.el > a.el ? clamp((t - a.el) / (b.el - a.el), 0, 1) : 0;
    const out = {};
    for (const key of ['x', 'y', 'z', 'pull', 'h', 'roll', 'pitch', 'yaw']) out[key] = lerp(a[key], b[key], q);
    out.x -= Math.max(0, a.el - t) * SPEED; // before the trail starts: straight back
    return out;
  }
  /** 0-1: how far the birds alongside can spread at x before they'd clip a branch. */
  _room(x) {
    let room = 1;
    for (let c = Math.floor((x - 24) / CHUNK); c <= Math.floor((x + 24) / CHUNK); c++) for (const t of this.chunks.get(c)?.near || []) room = Math.min(room, (t.room - 1.1 + (Math.max(0, Math.abs(t.x - x) - 3) / 7) ** 2) / WIDE);
    return clamp(room, 0.4, 1);
  }
  /** The others fly your line a moment later, so your pull runs back through them. They tuck in where the trees are close. */
  _company(u, el, rel, dt, frozen) {
    let k = 0;
    const spots = [];
    for (const b of this.company) {
      if (b.born == null) continue;
      const side = k % 2 ? 1 : -1;
      const rank = Math.floor(k / 2) + 1;
      k++;
      const inn = smooth(0, 6, this.clock - b.born);
      // Those between you and the camera drop back and slide in behind you, so they don't hide your bird.
      const front = Math.max(0, side * this.across);
      const s = this._back(el, (0.08 + rank * 0.11 + 0.14 * Math.abs(this.across) + (0.2 + 0.05 * rank) * front) * (1 - 0.5 * this.behind));
      b.room = (b.room ?? 1) + (this._room(s.x + 5) - (b.room ?? 1)) * ease(dt, 0.35);
      const w = (q, r) => Math.sin(this.clock * q + b.seed * r);
      const p = [s.x - 0.4 * w(0.5, 2) - (1 - inn) * 30, lerp(s.y, this.bird[1], this.held) + 0.35 * w(0.8, 1.9) + rank * 0.25 + (1 - b.room) * 0.5 * (rank % 2 ? 1 : 2) + (1 - inn) * 5, s.z + side * (WIDE - 3.3 + rank * 0.95) * (1 - 1.45 * front) * b.room + 0.25 * w(0.43, 3.1) + side * (1 - inn) * 2];
      // Nobody flies into the camera.
      const off = rel(p);
      const near = Math.hypot(...off);
      const push = (near ** 4 + 5 ** 4) ** 0.25 / Math.max(0.1, near) - 1;
      for (let i = 0; i < 3; i++) p[i] += off[i] * push * (i === 1 ? 0.3 : 1);
      spots.push(p);
      this._bird(u, b, frozen ? 0.4 : Math.max(s.pull, (1 - inn) * 0.9), rel(p), { pitch: s.pitch, roll: s.roll + 0.06 * w(0.6, 1), yaw: s.yaw, size: 1.4, fade: 0.05 + 0.6 * (1 - inn) ** 3 }, dt);
    }
    return spots;
  }

  // ---- the wind you make ------------------------------------------------------------------------------------------
  /** Threads of silk from the wings. How far they spread, shine and ripple is the pull at the moment they were made. */
  _silk(el, m, over, frozen) {
    const { gl, silk, cam, clock } = this;
    const N = 11;
    const LONG = 4.4;
    const STEPS = 54;
    const D = silk.data;
    let n = 0;
    const span = BIRDS[this.kind].span * BIRDS[this.kind].size * 2.05;
    const pts = Array.from({ length: STEPS + 1 }, (_, i) => ({ ...this._back(el, LONG * (i / STEPS) ** 1.25), age: (i / STEPS) ** 1.25 }));
    const col = (hot) => mix3(m.silk, [1, 0.62, 0.3], hot * 0.8);
    for (let j = 0; j < N; j++) {
      const q = (j / (N - 1)) * 2 - 1;
      let last = null;
      const edge = 1 - Math.abs(q) * 0.45;
      const long = 0.55 + 0.45 * hash(j, 31);
      for (let i = 0; i <= STEPS; i++) {
        const p = pts[i];
        const pull = Math.min(1.8, p.pull);
        const wide = span * (0.5 + 0.55 * pull) * (1 + p.age * 1.5 * (0.35 + pull));
        const lift = Math.sin(clock * 2.2 - p.age * 9 + j * 0.55) * (0.1 + 0.42 * pull) * (0.25 + p.age * 1.6) + Math.sin(clock * 13 - p.age * 34 + j * 2) * Math.max(0, pull - 1.1) * 0.55 * (0.3 + p.age);
        const x = p.x - cam[0] - 0.5 - (frozen ? p.age * 12 : 0);
        const y = p.y - cam[1] + lift - q * q * 0.15 * pull;
        const drift = Math.sin(clock * 0.9 - p.age * 5 + j * 0.9) * p.age * (0.7 + 1.1 * pull) + Math.sin(clock * 2.6 - p.age * 13 + j * 1.7) * p.age * 0.35 * pull;
        const z = p.z - cam[2] + q * wide + drift;
        // Face the camera; width in pixels, so far threads stay fine.
        const far = Math.hypot(x, y, z);
        const w = (far / this.px) * (0.55 + 1.15 * Math.min(1.3, pull) * edge) * (1 - 0.5 * p.age) * this.scale;
        const a = (0.1 + 0.62 * Math.min(1.25, pull)) * edge * Math.max(0, 1 - p.age / long) ** 1.3 * Math.min(1, i / 3);
        const c = col(smooth(1.15, 1.7, p.pull));
        let dx = -1;
        let dy = 0;
        let dz = 0;
        if (last) { dx = x - last[0]; dy = y - last[1]; dz = z - last[2]; }
        let [nx, ny, nz] = [dy * z - dz * y, dz * x - dx * z, dx * y - dy * x];
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        const put = (s) => { D.set([x + nx * w * s, y + ny * w * s, z + nz * w * s, c[0], c[1], c[2], a], n * 7); n++; };
        if (i === 0) { if (n) { D.copyWithin(n * 7, (n - 1) * 7, n * 7); n++; } put(1); if (n > 1) { D.copyWithin(n * 7, (n - 1) * 7, n * 7); n++; } put(-1); } else { put(1); put(-1); }
        last = [x, y, z];
      }
    }
    this._use('silk');
    gl.bindVertexArray(silk.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, silk.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, D.subarray(0, n * 7));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, n);
  }

  /** A string of small lights along the line ahead: it rises before each pull and dips for each rest. Fly through them and they scatter. */
  _lights(el, m, frozen, dt) {
    const { gl, dots, cam, trip } = this;
    const D = dots.data;
    let n = 0;
    const add = (x, y, z, size, c, a) => { if (n < 400) { D.set([x - cam[0], y - cam[1], z - cam[2], size, c[0], c[1], c[2], a], n * 8); n++; } };
    const gap = 0.5;
    const first = Math.ceil(el / gap);
    const at = (k) => { const t = k * gap; const x = t * SPEED; return [x, pathFloor(trip, x) + this.wave(t) * CLIMB, pathZ(x)]; };
    const warm = mix3(m.sunCol, [1, 1, 1], 0.2);
    for (let k = first; k < first + 20; k++) {
      if (k * gap > this.plan.total) break;
      const p = at(k);
      const away = (k * gap - el) / (20 * gap);
      add(p[0] + 1.5, p[1], p[2], 0.5 + 0.12 * Math.sin(this.clock * 3 + k), warm, 0.85 * (1 - away) * smooth(0, 0.04, away));
    }
    if (!frozen && this.nextLight != null && first > this.nextLight && first - this.nextLight < 4) {
      const p = at(this.nextLight);
      if (Math.abs(p[1] - this.bird[1]) < 2) for (let q = 0; q < 9; q++) this.sparks.push({ p: [this.bird[0] + 1, this.bird[1], this.bird[2]], v: [SPEED * 0.75 + 5 * (hash(q + first, 1) - 0.5), 5 * (hash(q + first, 2) - 0.4), 6 * (hash(q + first, 3) - 0.5)], t: 0 });
    }
    this.nextLight = first;
    this.sparks = this.sparks.filter((s) => (s.t += dt) < 1.1);
    for (const s of this.sparks) {
      for (let i = 0; i < 3; i++) s.p[i] += s.v[i] * dt;
      s.v[1] -= 3 * dt;
      add(...s.p, 0.3, warm, (1 - s.t / 1.1) ** 2 * 0.9);
    }
    const u = this._use('dots');
    gl.uniform1f(u.uPx, this.px);
    gl.bindVertexArray(dots.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, dots.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, D.subarray(0, n * 8));
    gl.drawArrays(gl.POINTS, 0, n);
  }

  _weather(m, pull, over, dt, frozen) {
    const { gl, cam } = this;
    // The wind blows back past the bird, harder as you pull. Its travel is added up so changes never jump.
    const rush = 1 + 3 * m.wind + 4 * Math.min(1.6, pull) + 3 * over;
    this.blown = (this.blown || 0) + dt * rush;
    gl.bindVertexArray(this.empty);
    const fall = (kind, amount, count, box, vel, drift, col) => {
      if (amount < 0.02) return;
      const u = this._use('fall');
      gl.uniform1i(u.uKind, kind);
      gl.uniform3f(u.uCamBox, cam[0] % box[0] + drift, cam[1] % box[1], cam[2] % box[2]);
      gl.uniform4f(u.uBox, ...box, this.clock);
      gl.uniform3fv(u.uVel, vel);
      gl.uniform3f(u.uRush, rush + (frozen ? 0 : SPEED), 0, 0); // drops streak the way they cross the view
      gl.uniform1f(u.uPx, this.px);
      gl.uniform4f(u.uCol, ...col);
      const n = Math.round(count * amount);
      gl.drawArrays(kind === 0 ? gl.LINES : gl.POINTS, 0, kind === 0 ? n * 2 : n);
    };
    const d = this.blown;
    const wrap = (box) => d % box;
    fall(0, m.rain, 900, [44, 30, 44], [-3, -24, 1], wrap(44), [...mix3(m.silk, m.sky[2], 0.3), 0.42 * smooth(0, 0.6, m.rain)]);
    fall(1, m.snow, 900, [46, 30, 46], [0, -1.9, 0], wrap(46), [1, 1, 1, 0.95]);
    fall(2, m.motes, 150, [40, 22, 40], [0, 0.25, 0], wrap(40) * 0.999, [...(m.night > 0.4 ? [0.85, 1, 0.5] : mix3(m.sunCol, [1, 1, 1], 0.3)), 0.95]);
  }

  destroy() {
    for (const ch of [...this.chunks.values()]) this._drop(ch);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
