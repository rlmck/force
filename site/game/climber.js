// The climber, seen from behind on the wall: a small rig with two-bone IK for arms and legs.
// The pose follows the game: arms bend as you pull harder, forearms shake when pumped,
// hands move one at a time between holds, and on a jug one hand chalks up then shakes out.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const add = (p, x, y) => ({ x: p.x + x, y: p.y + y });
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const lerpP = (a, b, k) => ({ x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k) });

/** Two-bone IK: the joint between root and target for bone lengths a and b. bend = ±1 picks the side. */
function ik(root, target, a, b, bend) {
  let dx = target.x - root.x, dy = target.y - root.y;
  let d = Math.hypot(dx, dy) || 1e-6;
  const max = (a + b) * 0.999;
  if (d > max) { dx *= max / d; dy *= max / d; d = max; }
  const cos = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const ang = Math.atan2(dy, dx) + bend * Math.acos(cos);
  return { joint: { x: root.x + Math.cos(ang) * a, y: root.y + Math.sin(ang) * a }, end: { x: root.x + dx, y: root.y + dy } };
}

const COL = {
  skin: '#e2ad87', skinShade: '#b9805f', hair: '#2b1d15', shirt: '#ff9f1c', shirtShade: '#c46b0a',
  pants: '#2f3d5e', pantsShade: '#1f2940', shoe: '#d9453a', sole: '#1a1a1a', harness: '#1c1d24', bag: '#ece6da', rope: '#e94f37',
};

/**
 * Work out every joint. `s` has: from / to hold points and footholds (with `k` the move's progress),
 * `lead` ('l' or 'r'), f (force, fraction of max), pump, resting, restAge, cut (feet off), fall
 * ({ y, x } offset in px, or null), t (seconds), U (size unit), shake (slip wobble 0..1).
 */
export function solvePose(s) {
  const { U, t } = s;
  const A1 = U * 4.9, A2 = U * 4.6; // upper arm, forearm
  const L1 = U * 6.2, L2 = U * 6.0; // thigh, shin
  const k = s.k;
  // the 3D climb times each limb itself (kLead, kTrail, kFootL, kFootR); the 2D scene uses k alone
  const kl = s.kLead ?? ease(clamp(k / 0.55, 0, 1));
  const kt = s.kTrail ?? ease(clamp((k - 0.45) / 0.55, 0, 1));
  const slot = (hold, side) => add(hold, side === 'l' ? -U * 1.25 : U * 1.25, -U * 0.5);
  const arc = (a, b, q) => add(lerpP(a, b, q), 0, -Math.sin(q * Math.PI) * U * 2.6);
  const lead = s.lead, trail = lead === 'l' ? 'r' : 'l';
  const hands = {};
  hands[lead] = arc(slot(s.from, lead), slot(s.to, lead), kl);
  hands[trail] = arc(slot(s.from, trail), slot(s.to, trail), kt);
  // pumped forearms tremble while holding
  if (!s.resting && s.pump > 0.15) {
    const a = U * 0.45 * s.pump;
    hands.l = add(hands.l, Math.sin(t * 47) * a, Math.cos(t * 39) * a * 0.6);
    hands.r = add(hands.r, Math.sin(t * 43 + 1) * a, Math.cos(t * 51) * a * 0.6);
  }
  const grip = mid(hands.l, hands.r);
  // pulling harder bends the arms and lifts the body; a slip wobbles it
  const bend = s.bend ?? (s.resting ? 0.04 : clamp(s.f, 0, 1.1) * 0.42);
  const wob = s.shake * Math.sin(t * 22) * U * 0.9;
  const sway = Math.sin(t * 0.9) * U * 0.35;
  const shoulderC = add(grip, wob + sway, (A1 + A2) * (0.93 - bend));
  const breath = 1 + Math.sin(t * 2.3) * 0.018;
  const lS = add(shoulderC, -U * 2.1, 0), rS = add(shoulderC, U * 2.1, 0);
  const hip = add(shoulderC, sway * 1.6 + wob * 0.5, U * 8.6 * breath);
  const lH = add(hip, -U * 1.25, U * 0.3), rH = add(hip, U * 1.25, U * 0.3);

  // on a jug: chalk up with one hand, then shake it out
  if (s.resting && k >= 1) {
    const hand = s.restHand;
    const shoulder = hand === 'l' ? lS : rS;
    if (s.restAge < 1.4) {
      const dip = Math.sin(clamp(s.restAge / 1.4, 0, 1) * Math.PI);
      hands[hand] = lerpP(hands[hand], add(hip, hand === 'l' ? -U * 0.6 : U * 0.6, U * 1.6 + Math.sin(t * 14) * U * 0.4), dip);
    } else {
      hands[hand] = add(shoulder, (hand === 'l' ? -1 : 1) * (U * 1.4 + Math.sin(t * 13) * U * 1.1), (A1 + A2) * 0.9);
    }
  }
  // falling: arms up and out
  if (s.fall) {
    const flail = Math.sin(t * 7) * U * 1.2;
    hands.l = add(lS, -U * 3 + flail, -(A1 + A2) * 0.7);
    hands.r = add(rS, U * 3 - flail, -(A1 + A2) * 0.7);
  }

  // feet on footholds, moving after the hands; dangling when cut loose
  const kf = ease(clamp((k - 0.5) / 0.5, 0, 1));
  const kfL = s.kFootL ?? kf, kfR = s.kFootR ?? kf;
  let lF = lerpP(s.fromFeet[0], s.toFeet[0], kfL), rF = lerpP(s.fromFeet[1], s.toFeet[1], kfR);
  if (kfL > 0 && kfL < 1) lF = add(lF, 0, -Math.sin(kfL * Math.PI) * U * 2);
  if (kfR > 0 && kfR < 1) rF = add(rF, 0, -Math.sin(kfR * Math.PI) * U * 2);
  if (s.cut || s.fall) {
    const swing = Math.sin(t * 3.1) * U * 2.2;
    lF = add(lH, -U * 1.5 + swing, (L1 + L2) * 0.92);
    rF = add(rH, U * 1.8 + swing * 0.8, (L1 + L2) * 0.88);
  }
  const armL = ik(lS, hands.l, A1, A2, 1), armR = ik(rS, hands.r, A1, A2, -1);
  // knees out, like a climber frogging on small footholds
  const legL = ik(lH, lF, L1, L2, 1), legR = ik(rH, rF, L1, L2, -1);
  const head = add(shoulderC, 0, -U * 2.6);
  return { U, lS, rS, shoulderC, hip, lH, rH, armL, armR, legL, legR, head, hands, t, pump: s.pump, sunLeft: s.sunLeft };
}

function limb(g, a, j, b, w1, w2, colour, shade) {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = shade;
  g.lineWidth = w1 + 1.5;
  g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(j.x, j.y); g.stroke();
  g.lineWidth = w2 + 1.5;
  g.beginPath(); g.moveTo(j.x, j.y); g.lineTo(b.x, b.y); g.stroke();
  g.strokeStyle = colour;
  g.lineWidth = w1;
  g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(j.x, j.y); g.stroke();
  g.lineWidth = w2;
  g.beginPath(); g.moveTo(j.x, j.y); g.lineTo(b.x, b.y); g.stroke();
}

export function drawClimber(g, P) {
  const { U } = P;
  const rim = P.sunLeft ? -1 : 1;
  // legs first (behind the body)
  const leg = (L, hipP) => {
    limb(g, hipP, L.joint, L.end, U * 2.3, U * 1.8, COL.pants, COL.pantsShade);
    // shoe: points at the wall, so it's seen from behind as a rounded heel
    g.fillStyle = COL.shoe;
    g.beginPath(); g.ellipse(L.end.x, L.end.y + U * 0.4, U * 1.05, U * 1.3, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = COL.sole;
    g.beginPath(); g.ellipse(L.end.x, L.end.y + U * 1.2, U * 0.9, U * 0.45, 0, 0, Math.PI * 2); g.fill();
  };
  leg(P.legL, P.lH);
  leg(P.legR, P.rH);
  // torso: a tapered back, lit on the sun's side
  const { lS, rS, hip } = P;
  const grad = g.createLinearGradient(lS.x, 0, rS.x, 0);
  grad.addColorStop(rim < 0 ? 0 : 1, COL.shirt);
  grad.addColorStop(rim < 0 ? 1 : 0, COL.shirtShade);
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(lS.x - U * 0.8, lS.y - U * 0.6);
  g.quadraticCurveTo(P.shoulderC.x, lS.y - U * 1.4, rS.x + U * 0.8, rS.y - U * 0.6);
  g.quadraticCurveTo(rS.x + U * 0.5, (rS.y + hip.y) / 2, hip.x + U * 1.8, hip.y);
  g.lineTo(hip.x - U * 1.8, hip.y);
  g.quadraticCurveTo(lS.x - U * 0.5, (lS.y + hip.y) / 2, lS.x - U * 0.8, lS.y - U * 0.6);
  g.fill();
  // spine shadow and shoulder blades
  g.strokeStyle = 'rgba(0,0,0,0.18)';
  g.lineWidth = U * 0.35;
  g.beginPath(); g.moveTo(P.shoulderC.x, P.shoulderC.y); g.lineTo(hip.x, hip.y - U * 1); g.stroke();
  // harness and chalk bag
  g.fillStyle = COL.harness;
  g.beginPath();
  g.moveTo(hip.x - U * 2.1, hip.y - U * 0.9);
  g.lineTo(hip.x + U * 2.1, hip.y - U * 0.9);
  g.lineTo(hip.x + U * 2.0, hip.y + U * 0.5);
  g.lineTo(hip.x - U * 2.0, hip.y + U * 0.5);
  g.closePath();
  g.fill();
  g.fillStyle = COL.bag;
  g.beginPath(); g.ellipse(hip.x, hip.y + U * 1.2, U * 1.05, U * 1.25, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.beginPath(); g.ellipse(hip.x, hip.y + U * 0.35, U * 0.95, U * 0.35, 0, 0, Math.PI * 2); g.fill();
  // arms: forearms flush red as pump rises
  const p = P.pump;
  const fore = `rgb(${Math.round(226 + p * 20)},${Math.round(173 - p * 70)},${Math.round(135 - p * 70)})`;
  const arm = (A, S) => {
    limb(g, S, A.joint, A.end, U * 1.9, U * 1.55, fore, COL.skinShade);
    // short sleeve over the upper arm
    g.strokeStyle = COL.shirt;
    g.lineWidth = U * 2.2;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(S.x, S.y); g.lineTo(lerp(S.x, A.joint.x, 0.45), lerp(S.y, A.joint.y, 0.45)); g.stroke();
    g.fillStyle = COL.skin;
    g.beginPath(); g.arc(A.end.x, A.end.y, U * 0.95, 0, Math.PI * 2); g.fill();
  };
  arm(P.armL, lS);
  arm(P.armR, rS);
  // head from behind: neck, hair, ears
  const hd = P.head;
  g.fillStyle = COL.skinShade;
  g.fillRect(hd.x - U * 0.7, hd.y + U * 1.2, U * 1.4, U * 1.4);
  g.fillStyle = COL.skin;
  g.beginPath(); g.ellipse(hd.x - U * 1.75, hd.y + U * 0.2, U * 0.45, U * 0.7, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(hd.x + U * 1.75, hd.y + U * 0.2, U * 0.45, U * 0.7, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = COL.hair;
  g.beginPath(); g.ellipse(hd.x, hd.y, U * 1.85, U * 2.1, 0, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.12)';
  g.lineWidth = U * 0.4;
  g.beginPath(); g.arc(hd.x, hd.y, U * 1.5, rim < 0 ? Math.PI * 1.05 : Math.PI * 1.55, rim < 0 ? Math.PI * 1.45 : Math.PI * 1.95); g.stroke();
}

/** A quickdraw hanging from a bolt: two krabs and a dogbone. `clipped` shows the rope running through it. */
export function drawDraw(g, p, U, clipped) {
  g.fillStyle = '#9aa0a6';
  g.beginPath(); g.arc(p.x, p.y, U * 0.55, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#c9ced4';
  g.lineWidth = U * 0.35;
  g.beginPath(); g.ellipse(p.x, p.y + U * 1.1, U * 0.5, U * 0.85, 0, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = clipped ? '#ffb21e' : '#6cb8ff';
  g.lineWidth = U * 0.6;
  g.beginPath(); g.moveTo(p.x, p.y + U * 1.9); g.lineTo(p.x, p.y + U * 3.4); g.stroke();
  g.strokeStyle = '#c9ced4';
  g.lineWidth = U * 0.35;
  g.beginPath(); g.ellipse(p.x, p.y + U * 4.2, U * 0.55, U * 0.9, 0, 0, Math.PI * 2); g.stroke();
}

export function drawRope(g, pts, U) {
  if (pts.length < 2) return;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const path = () => {
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      // a little sag between points
      g.quadraticCurveTo((a.x + b.x) / 2 + U * 0.8, (a.y + b.y) / 2 + U * 1.2, b.x, b.y);
    }
  };
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = U * 0.75;
  path(); g.stroke();
  g.strokeStyle = COL.rope;
  g.lineWidth = U * 0.5;
  path(); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = U * 0.15;
  g.setLineDash([U * 0.6, U * 0.6]);
  path(); g.stroke();
  g.setLineDash([]);
}
