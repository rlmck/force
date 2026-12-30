import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arcPlan, arcLift, arcFlight, arcWave, glideStep, arcSpeeds, followForce } from '../site/js/core.js';
import { PLACES, SPEED, CLIMB, SHOTS, journey, ground, pathFloor, pathZ, shotPlan, viewAt, hang, clearOf } from '../site/js/flight/places.js';
import { BIRDS, BIRD_KEYS, birdMesh } from '../site/js/flight/birds.js';

test('lift follows the pull: nothing at rest, 1 on target, a little more when too hard', () => {
  assert.equal(arcLift(0, 5), 0);
  assert.ok(Math.abs(arcLift(5, 5) - 1) < 1e-9);
  assert.ok(arcLift(2.5, 5) > 0.35 && arcLift(2.5, 5) < 0.65);
  assert.ok(arcLift(8, 5) > arcLift(6, 5) && arcLift(500, 5) <= 1.6);
  assert.equal(arcLift(-1, 5), 0);
});

test('the glide does not depend on the frame rate', () => {
  const fly = (fps, s0 = 3) => { let s = { h: 0, v: 0 }; for (let i = 0; i < s0 * fps; i++) s = arcFlight(s, 5, 5, { work: 7, rest: 3 }, 1 / fps); return s.h; };
  assert.ok(Math.abs(fly(20) - fly(120)) < 0.01, `${fly(20)} ${fly(120)}`);
  assert.ok(fly(60, 7) > 0.9, 'up by the end of the pull');
  const s = glideStep({ h: 1, v: 0 }, 0, arcSpeeds({ work: 7, rest: 3 }).down, 10);
  assert.ok(Math.abs(s.h) < 0.05, 'a long frame settles instead of overshooting');
});

test('the live bar glides between readings that come 6 times a second', () => {
  // A steady ramp to 5 kg over 1 s, read every 1/6 s and drawn at 60 frames a second.
  let s = { h: 0, v: 0 };
  let last = 0;
  let biggest = 0;
  let caught = null;
  for (let f = 1; f <= 150; f++) {
    const t = f / 60;
    s = followForce(s, Math.min(5, (Math.floor(t * 6) / 6) * 5), 1 / 60);
    biggest = Math.max(biggest, Math.abs(s.v - last)); // change of speed from one frame to the next
    last = s.v;
    if (caught == null && s.h > 4.5) caught = t;
  }
  assert.ok(biggest < 1.6, `speed jumps by ${biggest.toFixed(2)} kg/s`);
  assert.ok(caught < 1.35, `reaches 90 % at ${caught} s`);
  assert.ok(Math.abs(s.h - 5) < 0.01);
  assert.equal(followForce({ h: 0, v: 0 }, -2, 0.1).h, 0);
});

test('the guide line rises for pulls, falls for rests and never jumps', () => {
  const w = arcWave(arcPlan({ minutes: 2 }));
  assert.ok(w(6.5) > 0.85 && w(10) < 0.3);
  for (let t = 0.05; t < 240; t += 0.05) assert.ok(Math.abs(w(t) - w(t - 0.05)) < 0.06, `at ${t}`);
});

test('the journey starts at sea, ends at the lake, and fits any session', () => {
  for (const total of [60, 120, 600, 1200, 2400, 7200]) {
    const j = journey(total);
    assert.equal(j.route[0], 'sea');
    assert.equal(j.route.at(-1), 'lake');
    assert.ok(j.route.every((k) => PLACES[k]));
    // The sky changes gradually, borders included.
    let last = j.mood(0);
    for (let t = 0.25; t <= total; t += 0.25) {
      const m = j.mood(t);
      assert.ok(Math.abs(m.sky[2][0] - last.sky[2][0]) < 0.03 && Math.abs(m.rain - last.rain) < 0.05, `${total} at ${t}`);
      last = m;
    }
  }
  assert.equal(journey(2400).route.length, 6);
});

test('the bird always has room below it', () => {
  for (const total of [120, 2400]) {
    const j = journey(total);
    for (let x = 0; x < total * SPEED; x += 7) {
      const low = pathFloor(j, x) - 0.08 * CLIMB;
      for (const side of [-2, 0, 2]) assert.ok(low - Math.max(0, ground(j, x, pathZ(x) + side)) > 1, `${total} s, x ${x}`);
    }
  }
});

test('the camera keeps drifting round, but slowly and without a jump', () => {
  const j = journey(1200);
  const shots = shotPlan(j);
  assert.ok(shots.every((s) => SHOTS[s.shot]));
  let last = viewAt(shots, 0);
  for (let t = 0.1; t <= 1200; t += 0.1) {
    const v = viewAt(shots, t);
    assert.ok(Math.abs(v.az - last.az) < 3 && Math.abs(v.dist - last.dist) < 0.2, `at ${t}`);
    last = v;
  }
  const inside = Array.from({ length: 120 }, (_, i) => viewAt(shots, 40 + i).az); // two minutes in the first place
  assert.ok(Math.max(...inside) - Math.min(...inside) > 25, 'the view changes within a place');
});

test('trees stand close, but never in the way of the bird or the camera', () => {
  const j = journey(1200);
  const shots = shotPlan(j);
  let close = 0;
  for (let x = 200; x < 17500; x += 37) {
    for (const d of [-12, -5, 5, 12]) {
      const out = clearOf(shots, x, d, 2.5);
      if (out == null) continue;
      assert.equal(Math.sign(out), Math.sign(d));
      assert.ok(Math.abs(out) - 2.5 >= 3.39, 'room for the bird');
      if (Math.abs(out) < 7) close++;
      for (let el = x / SPEED - 1.5; el < x / SPEED + 1.5; el += 0.05) {
        const [cx, cz] = hang(viewAt(shots, el), el * SPEED);
        assert.ok(Math.hypot(el * SPEED + cx - x, pathZ(el * SPEED) + cz - pathZ(x) - out) > 2.5 + 1, `camera at ${el}`);
      }
    }
  }
  assert.ok(close > 300, `only ${close} close by`);
});

test('every bird has a name, a clean mesh and two wings', () => {
  for (const k of ['owl', 'crow', 'robin', 'pigeon']) assert.ok(BIRD_KEYS.includes(k));
  for (const k of BIRD_KEYS) {
    const m = birdMesh(k);
    assert.equal(m.data.length, m.count * 11);
    assert.equal(m.count % 3, 0);
    assert.ok(m.data.every(Number.isFinite), k);
    let wings = 0;
    for (let i = 0; i < m.count; i++) wings += m.data[i * 11 + 9];
    assert.equal(wings, 0, `${BIRDS[k].name} is lopsided`);
  }
});
