// The climber in 3D: a proper skeleton with fixed bone lengths and two-bone IK with pole vectors,
// so limbs never stretch or fold the wrong way. climber.js still decides *where* hands, feet,
// hips and shoulders want to be (it knows the moves); this turns those targets into a body.
import * as THREE from './vendor/three.module.min.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// Proportions for a climber about 1.75 m tall (metres)
export const BODY = {
  spine: 0.5, // pelvis centre to the base of the neck
  neck: 0.1,
  shoulder: 0.19, // half the shoulder width
  hipW: 0.095, // half the hip width
  upperArm: 0.29, foreArm: 0.27,
  thigh: 0.41, shin: 0.4,
};

/** Two-bone IK in 3D: where the middle joint goes, for root A, target T, lengths a and b, bent towards pole P. */
export function ik3(A, T, a, b, P, outJoint, outEnd) {
  const d = V().subVectors(T, A);
  let len = d.length() || 1e-6;
  const max = (a + b) * 0.998, min = Math.abs(a - b) + 1e-3;
  const dir = d.multiplyScalar(1 / len);
  len = clamp(len, min, max);
  const cosA = clamp((a * a + len * len - b * b) / (2 * a * len), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  const toP = V().subVectors(P, A);
  const perp = toP.sub(dir.clone().multiplyScalar(toP.dot(dir)));
  if (perp.lengthSq() < 1e-8) perp.set(0, 0, 1);
  perp.normalize();
  outJoint.copy(A).addScaledVector(dir, a * cosA).addScaledVector(perp, a * sinA);
  outEnd.copy(A).addScaledVector(dir, len);
  return outJoint;
}

const UP = V(0, 1, 0);

export class Rig3D {
  constructor(scene, keep) {
    const mat = (color, rough = 0.75, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra });
    const m = this.mats = {
      skin: mat('#d9a07c', 0.62),
      fore: mat('#d9a07c', 0.62, { emissive: '#ff2a00', emissiveIntensity: 0 }),
      shirt: mat('#e8741c', 0.85),
      shirtDark: mat('#b8541a', 0.85),
      pants: mat('#33405f', 0.9),
      shoe: mat('#c8382e', 0.55),
      sole: mat('#18181b', 0.9),
      black: mat('#1b1c22', 0.6),
      webbing: mat('#2f6fd0', 0.7),
      helmet: mat('#f2f0ea', 0.35, { metalness: 0.05 }),
      hair: mat('#4a2f1e', 0.95),
      bag: mat('#e9e1d2', 0.95),
      metal: mat('#c7ccd2', 0.3, { metalness: 0.8 }),
    };
    this.geos = [];
    const g = (geo) => { this.geos.push(geo); return geo; };
    const mesh = (geo, material) => { const o = new THREE.Mesh(geo, material); o.castShadow = true; o.receiveShadow = true; scene.add(o); return o; };
    // A capsule built along +Y from 0 to len, so it can be placed by its root and aimed
    const capsule = (r, len, material, rTop = r) => {
      const geo = g(rTop === r ? new THREE.CapsuleGeometry(r, Math.max(0.001, len - 2 * r), 6, 12) : taper(r, rTop, len));
      if (rTop === r) geo.translate(0, len / 2, 0);
      return mesh(geo, material);
    };
    const B = BODY;
    this.parts = {
      upperArmL: capsule(0.046, B.upperArm, m.skin, 0.04), upperArmR: capsule(0.046, B.upperArm, m.skin, 0.04),
      sleeveL: capsule(0.056, B.upperArm * 0.42, m.shirt, 0.052), sleeveR: capsule(0.056, B.upperArm * 0.42, m.shirt, 0.052),
      foreArmL: capsule(0.042, B.foreArm, m.fore, 0.031), foreArmR: capsule(0.042, B.foreArm, m.fore, 0.031),
      handL: mesh(g(new THREE.SphereGeometry(1, 12, 8)), m.skin), handR: null,
      thighL: capsule(0.072, B.thigh, m.pants, 0.055), thighR: capsule(0.072, B.thigh, m.pants, 0.055),
      shinL: capsule(0.054, B.shin, m.pants, 0.04), shinR: capsule(0.054, B.shin, m.pants, 0.04),
      shoeL: capsule(0.042, 0.2, m.shoe), shoeR: capsule(0.042, 0.2, m.shoe),
      soleL: capsule(0.03, 0.2, m.sole), soleR: capsule(0.03, 0.2, m.sole),
      torso: mesh(g(torsoGeometry()), m.shirt),
      pelvis: mesh(g(new THREE.SphereGeometry(1, 16, 10)), m.pants),
      belt: mesh(g(new THREE.TorusGeometry(1, 0.11, 6, 22)), m.webbing),
      loopL: mesh(g(new THREE.TorusGeometry(1, 0.1, 6, 16)), m.webbing), loopR: null,
      belay: mesh(g(new THREE.TorusGeometry(0.03, 0.009, 6, 12)), m.webbing),
      bag: mesh(g(new THREE.CylinderGeometry(0.05, 0.058, 0.12, 12)), m.bag),
      neck: capsule(0.048, B.neck + 0.04, m.skin),
      head: mesh(g(new THREE.SphereGeometry(0.098, 18, 14)), m.skin),
      hair: mesh(g(new THREE.SphereGeometry(0.1, 18, 14, 0, Math.PI * 2, Math.PI * 0.42, Math.PI * 0.2)), m.hair),
      helmet: mesh(g(new THREE.SphereGeometry(0.118, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52)), m.helmet),
      helmetRim: mesh(g(new THREE.TorusGeometry(0.113, 0.009, 6, 24)), m.black),
    };
    const p = this.parts;
    p.handR = mesh(p.handL.geometry, m.skin);
    p.loopR = mesh(p.loopL.geometry, m.webbing);
    p.hair.material = m.hair;
    // gear on the harness: a few quickdraws on each side
    this.gear = [];
    const krab = g(new THREE.TorusGeometry(0.022, 0.004, 4, 10));
    for (let i = 0; i < 4; i++) { const k = mesh(krab, m.metal); k.scale.set(0.8, 1.3, 1); this.gear.push(k); }
    keep(...Object.values(m), ...this.geos);

    // working vectors
    this.v = {};
    for (const k of ['pelvis', 'chest', 'neck', 'head', 'sL', 'sR', 'eL', 'eR', 'hL', 'hR', 'hipL', 'hipR', 'kL', 'kR', 'fL', 'fR', 'side', 'out', 'spine', 'tmp', 'tmp2', 'pole']) this.v[k] = V();
    this._q = new THREE.Quaternion();
    this._m = new THREE.Matrix4();
  }

  /** Aim a part built along +Y from `a` towards `b` (no stretching: the mesh keeps its length). */
  aim(o, a, b, roll = null) {
    const d = this.v.tmp.subVectors(b, a);
    const len = d.length() || 1e-6;
    o.position.copy(a);
    o.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / len));
    if (roll) o.quaternion.premultiply(roll);
  }

  /**
   * Pose the body. `t` has world-space targets: hands { l, r }, feet { l, r }, pelvis, chest (the
   * centre of the shoulders), wall (x, y) → z of the rock, look (a point the head turns to),
   * feetOff (dangling), pump (0..1), time.
   */
  pose(t) {
    const B = BODY, v = this.v, p = this.parts;
    // body frame: out is away from the rock, side is the climber's right, spine runs pelvis → chest
    v.pelvis.copy(t.pelvis);
    v.spine.subVectors(t.chest, t.pelvis);
    if (v.spine.lengthSq() < 1e-6) v.spine.set(0, 1, 0);
    v.spine.normalize();
    v.out.set(0, 0, 1);
    v.side.crossVectors(v.spine, v.out).normalize().negate(); // +x when upright
    if (v.side.x < 0) v.side.negate();
    v.out.crossVectors(v.side, v.spine).normalize();

    // keep the hands reachable: if a hand is out of reach, the body moves towards it (a straight arm hangs)
    const reach = (B.upperArm + B.foreArm) * 0.985;
    for (let pass = 0; pass < 3; pass++) {
      v.chest.copy(v.pelvis).addScaledVector(v.spine, B.spine);
      let worst = 0, wx = 0, wy = 0, wz = 0;
      for (const [hand, s] of [[t.hands.l, -1], [t.hands.r, 1]]) {
        const sh = v.tmp2.copy(v.chest).addScaledVector(v.side, s * B.shoulder).addScaledVector(v.spine, -0.04);
        const dx = hand.x - sh.x, dy = hand.y - sh.y, dz = hand.z - sh.z;
        const d = Math.hypot(dx, dy, dz);
        if (d - reach > worst) { worst = d - reach; wx = dx / d; wy = dy / d; wz = dz / d; }
      }
      if (worst <= 0) break;
      v.pelvis.x += wx * worst; v.pelvis.y += wy * worst; v.pelvis.z += wz * worst;
    }
    // ...and keep the pelvis off the rock
    v.pelvis.z = Math.max(v.pelvis.z, t.wall(v.pelvis.x, v.pelvis.y) + 0.16);
    v.chest.copy(v.pelvis).addScaledVector(v.spine, B.spine);
    v.chest.z = Math.max(v.chest.z, t.wall(v.chest.x, v.chest.y) + 0.2);
    v.spine.subVectors(v.chest, v.pelvis).normalize();
    v.chest.copy(v.pelvis).addScaledVector(v.spine, B.spine);
    v.out.crossVectors(v.side, v.spine).normalize();

    // shoulders sit a little below the neck base and shrug up when the arm reaches high
    v.sL.copy(v.chest).addScaledVector(v.side, -B.shoulder).addScaledVector(v.spine, -0.04);
    v.sR.copy(v.chest).addScaledVector(v.side, B.shoulder).addScaledVector(v.spine, -0.04);
    for (const [S, H] of [[v.sL, t.hands.l], [v.sR, t.hands.r]]) {
      const up = clamp((H.y - S.y) / (B.upperArm + B.foreArm), 0, 1);
      S.addScaledVector(v.spine, up * 0.035);
    }
    // arms: elbows point down, out to the side and back from the rock
    for (const [S, H, E, s] of [[v.sL, t.hands.l, v.eL, -1], [v.sR, t.hands.r, v.eR, 1]]) {
      v.pole.copy(S).addScaledVector(v.side, s * 0.45).addScaledVector(v.spine, -0.35).addScaledVector(v.out, 0.25);
      ik3(S, H, B.upperArm, B.foreArm, v.pole, E, s < 0 ? v.hL : v.hR);
    }
    // legs: knees out to the sides and away from the rock (frogged), as on small footholds
    v.hipL.copy(v.pelvis).addScaledVector(v.side, -B.hipW).addScaledVector(v.spine, -0.05);
    v.hipR.copy(v.pelvis).addScaledVector(v.side, B.hipW).addScaledVector(v.spine, -0.05);
    for (const [Hp, F, K, s] of [[v.hipL, t.feet.l, v.kL, -1], [v.hipR, t.feet.r, v.kR, 1]]) {
      v.pole.copy(Hp).addScaledVector(v.side, s * (t.feetOff ? 0.1 : 0.5)).addScaledVector(v.out, t.feetOff ? 0.6 : 0.42).addScaledVector(v.spine, t.feetOff ? 0 : -0.1);
      ik3(Hp, F, B.thigh, B.shin, v.pole, K, s < 0 ? v.fL : v.fR);
    }
    // the neck and head: the head tips back to look up at the next hold
    v.neck.copy(v.chest);
    const look = v.tmp2.subVectors(t.look, v.chest).normalize();
    const nodUp = clamp(look.y, -0.3, 0.9);
    v.head.copy(v.chest).addScaledVector(v.spine, B.neck + 0.07).addScaledVector(v.out, 0.02 - nodUp * 0.035).addScaledVector(v.side, look.x * 0.03);

    // ---- place the meshes ----
    const legs = [[p.thighL, p.shinL, v.hipL, v.kL, v.fL, p.shoeL, p.soleL, p.loopL, -1], [p.thighR, p.shinR, v.hipR, v.kR, v.fR, p.shoeR, p.soleR, p.loopR, 1]];
    for (const [th, sh, Hp, K, F, shoe, sole, loop, s] of legs) {
      this.aim(th, Hp, K);
      this.aim(sh, K, F);
      // shoes: toe into the rock, heel out; dangling feet point down
      const toe = this.v.tmp2.copy(F).add(V(s * 0.03, t.feetOff ? -0.12 : 0.01, t.feetOff ? -0.05 : -0.14));
      const heel = V().copy(F).add(V(-s * 0.01, t.feetOff ? 0.04 : 0.01, t.feetOff ? 0.03 : 0.06));
      this.aim(shoe, heel, toe);
      this.aim(sole, heel.add(V(0, -0.022, 0)), toe.add(V(0, -0.02, 0)));
      // leg loop round the top of the thigh
      const q = this.v.tmp.copy(K).sub(Hp).normalize();
      loop.position.copy(Hp).addScaledVector(q, 0.09);
      loop.quaternion.setFromUnitVectors(V(0, 0, 1), q);
      loop.scale.setScalar(0.078);
    }
    const arms = [[p.upperArmL, p.sleeveL, p.foreArmL, p.handL, v.sL, v.eL, v.hL], [p.upperArmR, p.sleeveR, p.foreArmR, p.handR, v.sR, v.eR, v.hR]];
    for (const [ua, sl, fa, hand, S, E, H] of arms) {
      this.aim(ua, S, E);
      this.aim(sl, S, E);
      this.aim(fa, E, H);
      const d = this.v.tmp.subVectors(H, E).normalize();
      hand.position.copy(H).addScaledVector(d, 0.03);
      hand.quaternion.setFromUnitVectors(UP, d);
      hand.scale.set(0.045, 0.06, 0.03);
    }
    // torso: built along +Y, faces out from the rock
    this._m.makeBasis(v.side, v.spine, v.out);
    p.torso.quaternion.setFromRotationMatrix(this._m);
    p.torso.position.copy(v.pelvis);
    p.pelvis.position.copy(v.pelvis).addScaledVector(v.spine, -0.01);
    p.pelvis.quaternion.copy(p.torso.quaternion);
    p.pelvis.scale.set(0.155, 0.11, 0.115);
    p.belt.position.copy(v.pelvis).addScaledVector(v.spine, 0.06);
    p.belt.quaternion.copy(p.torso.quaternion).multiply(this._q.setFromAxisAngle(V(1, 0, 0), Math.PI / 2));
    p.belt.scale.set(0.15, 0.115, 0.15);
    p.belay.position.copy(v.pelvis).addScaledVector(v.spine, 0.01).addScaledVector(v.out, -0.12);
    p.belay.quaternion.copy(p.torso.quaternion);
    p.bag.position.copy(v.pelvis).addScaledVector(v.spine, -0.03).addScaledVector(v.out, 0.13);
    p.bag.quaternion.copy(p.torso.quaternion);
    this.gear.forEach((k, i) => {
      const s = i < 2 ? -1 : 1, a = (i % 2 ? 0.55 : 0.85);
      k.position.copy(v.pelvis).addScaledVector(v.side, s * 0.15 * Math.sin(a + 0.6)).addScaledVector(v.out, 0.15 * Math.cos(a + 0.6) - 0.02).addScaledVector(v.spine, 0.02);
      k.quaternion.copy(p.torso.quaternion);
    });
    this.aim(p.neck, v.chest.clone().addScaledVector(v.spine, -0.03), v.head);
    p.head.position.copy(v.head);
    p.head.quaternion.copy(p.torso.quaternion);
    p.head.scale.set(0.95, 1.08, 1);
    // helmet tips back with the look
    this._q.setFromAxisAngle(V(1, 0, 0), -nodUp * 0.45);
    p.helmet.quaternion.copy(p.torso.quaternion).multiply(this._q);
    p.helmet.position.copy(v.head).addScaledVector(v.spine, 0.018);
    p.helmetRim.quaternion.copy(p.helmet.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), Math.PI / 2));
    p.helmetRim.position.copy(p.helmet.position).addScaledVector(v.spine, -0.004);
    p.hair.position.copy(v.head).addScaledVector(v.spine, -0.01);
    p.hair.quaternion.copy(p.helmet.quaternion);

    this.mats.fore.emissiveIntensity = clamp((t.pump - 0.2) * 0.9, 0, 0.7) * (0.75 + 0.25 * Math.sin(t.time * 9));
    return { hL: v.hL, hR: v.hR, hip: v.pelvis, sC: v.chest, fL: v.fL, fR: v.fR };
  }
}

// A tapered capsule from y = 0 (radius r0) to y = len (radius r1)
function taper(r0, r1, len) {
  const pts = [];
  const n = 6;
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI / 2; pts.push(new THREE.Vector2(Math.cos(a) * r0, Math.sin(a) * r0)); }
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI / 2; pts.push(new THREE.Vector2(Math.cos(a) * r1, len + Math.sin(a) * r1)); }
  return new THREE.LatheGeometry(pts, 12);
}

// The torso from the pelvis (y = 0) to the shoulders (y = 0.5): narrow waist, broad back, flattened
function torsoGeometry() {
  const prof = [[0, -0.02], [0.13, 0.0], [0.142, 0.06], [0.128, 0.16], [0.135, 0.24], [0.158, 0.34], [0.172, 0.41], [0.16, 0.455], [0.11, 0.49], [0.05, 0.5], [0, 0.5]];
  const geo = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 22);
  geo.scale(1, 1, 0.62);
  geo.computeVertexNormals();
  return geo;
}
