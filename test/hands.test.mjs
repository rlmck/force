// Train, hand by hand: what each hand does, as one session.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handsSetup, handsPlan, handsTitle, recordsToCSV } from '../site/js/core.js';

const setup = (L, R) => {
  const s = handsSetup({ L, R });
  for (const x of ['L', 'R']) { s[x].load ??= 20; s[x].rehab ??= 5; }
  return s;
};

test('handsSetup: safe defaults, clamps, and rehab on one hand only', () => {
  const d = handsSetup(undefined);
  assert.deepEqual([d.L.job, d.R.job, d.L.ladders, d.L.load, d.L.plan], ['rest', 'rest', 3, null, null]);
  const s = handsSetup({ L: { job: 'rehab', ladders: 99, load: 'x', grip: 'nope' }, R: { job: 'rehab', rehab: 0 } });
  assert.deepEqual([s.L.job, s.R.job, s.L.ladders, s.L.load, s.L.grip, s.R.rehab], ['rehab', 'rest', 5, null, 'Half crimp', null]);
});

test('rehab with strength: a ladder follows each working set, both hands keep their rest, about 14 min', () => {
  const p = handsPlan(setup({ job: 'rehab' }, { job: 'strength' }));
  assert.equal(p.mode, 'rehab');
  assert.deepEqual([p.hand, p.other], ['L', 'R']);
  assert.deepEqual(p.items.map((i) => i.hand + i.kind), ['Lwarmup', 'Lwork', 'Rother', 'Lwork', 'Rother', 'Lwork', 'Rother']);
  assert.deepEqual(p.items.map((i) => i.target), [2.5, 5, 20, 5, 20, 5, 20]);
  assert.deepEqual(p.items[2].protocol.works, [3, 6, 9]);
  assert.deepEqual(p.items.map((i) => i.ownRest), [60, 180, 180, 180, 180, 180, 180]);
  assert.equal(Math.ceil(p.seconds / 60), 14);
  // The ladder fits in the rehab hand's rest, so the injured hand is never kept waiting.
  const alone = handsPlan(setup({ job: 'rehab' }, { job: 'rest' }));
  assert.equal(p.seconds - alone.seconds, 5 + 78); // only the last ladder adds time
});

test('extra ladders run at the end, and the injured hand can be the right', () => {
  const p = handsPlan(setup({ job: 'strength', ladders: 5 }, { job: 'rehab' }));
  assert.equal(p.hand, 'R');
  assert.deepEqual(p.items.map((i) => i.hand).join(''), 'RRLRLRLLL');
  assert.equal(p.items.at(-1).label, 'Left · ladder 5 of 5');
});

test('strength only: one hand alone gets 3 min between ladders; two hands alternate', () => {
  const one = handsPlan(setup({ job: 'rest' }, { job: 'strength' }));
  assert.equal(one.mode, 'strength');
  assert.deepEqual(one.items.map((i) => i.restAfter), [180, 180, 0]);
  const two = handsPlan(setup({ job: 'strength', ladders: 5 }, { job: 'strength', grip: 'Open hand' }));
  assert.equal(two.items.map((i) => i.hand).join(''), 'LRLRLRLL');
  assert.deepEqual(two.items.map((i) => i.restAfter), [50, 50, 50, 50, 50, 50, 180, 0]);
  assert.deepEqual(two.items.slice(0, 2).map((i) => [i.grip, i.gripName]), [[0, 'Half crimp'], [1, 'Open hand']]);
  assert.equal(handsPlan(setup({}, {})).mode, null);
});

test('handsTitle, and ladders in a rehab session export per pull', () => {
  assert.equal(handsTitle('L', 'R'), 'Left rehab + right strength');
  assert.equal(handsTitle('R'), 'Right rehab');
  const it = handsPlan(setup({ job: 'rehab' }, { job: 'strength' })).items[2];
  const samples = [];
  for (let t = 0; t <= 79; t += 0.15) samples.push([t, 21]);
  const csv = recordsToCSV([{ id: 'x', type: 'rehab-session', createdAt: 0, meta: { hand: 'L' }, sets: [{ kind: 'other', hand: 'R', target: 20, protocol: it.protocol, repsCompleted: 3, samples }] }]);
  const rows = csv.trim().split('\n').slice(1);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.includes(',R,') && r.includes(',OR,')));
});
