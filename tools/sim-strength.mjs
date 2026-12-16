// Headless max strength session through the real pipeline:
// simulated adverts → parseWHC06 → software tare → analyzeStrengthSet → strengthProgress.
// Usage (repo root): node tools/sim-strength.mjs [seed] [level: beginner|intermediate|advanced] [baseline kg] [hands: LR|B]
import { parseWHC06, analyzeStrengthSet, strengthPlan, strengthProgress, strengthOptions } from '../site/js/core.js';
import { SimModel, simulatePackets } from '../site/js/sim.js';

/** opts: { level, hands, grips: [{ name, targets }], fail: { item, from } (plan item index, rep it falls short from), options, stream } */
export function runSimulatedStrengthSession(seed = 1, opts = {}) {
  const o = strengthOptions(opts.options);
  const hands = opts.hands ?? 'LR';
  const grips = opts.grips ?? [{ name: '20 mm edge', targets: hands === 'B' ? { B: 40 } : { L: 20, R: 21 } }];
  const plan = strengthPlan({ level: opts.level ?? 'advanced', hands, grips }, o);
  const model = new SimModel(seed);
  const sets = [];
  for (const [i, it] of plan.entries()) {
    const from = opts.fail?.item === i ? opts.fail.from : it.reps;
    const targets = Array.from({ length: it.reps }, (_, k) => it.target * (k >= from ? 0.8 : 1.04));
    model.startSet(0, it.protocol, it.target, { targets });
    const end = (it.reps - 1) * (it.protocol.work + it.protocol.rest) + it.protocol.work + 1.5;
    const packets = simulatePackets(model, -8, end, seed * 31 + i, opts.stream);
    const pre = packets.filter((q) => q.t > -6.5 && q.t < -5).map((q) => parseWHC06(q.bytes).kg);
    const tare = pre.length ? pre.reduce((a, b) => a + b) / pre.length : 0; // re-zero when Start is pressed
    const samples = packets.filter((q) => q.t >= -5).map((q) => [q.t, parseWHC06(q.bytes).kg - tare]);
    const a = analyzeStrengthSet(samples, { ...opts.options, target: it.target, protocol: it.protocol, repsCompleted: it.reps });
    sets.push({ grip: it.grip, gripName: it.gripName, set: it.set, hand: it.hand, target: it.target, protocol: it.protocol, samples, repsCompleted: it.reps, repsHit: a.hits, allHit: a.allHit, analysis: a });
    model.stopCF();
  }
  const progress = strengthProgress({ plan, sets, grips, hands }, opts.options);
  return { plan, sets, progress };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/sim-strength.mjs')) {
  const seed = Number(process.argv[2] || 1);
  const level = process.argv[3] || 'advanced';
  const base = Number(process.argv[4] || 20);
  const hands = process.argv[5] || 'LR';
  const grips = [{ name: '20 mm edge', targets: hands === 'B' ? { B: base } : { L: base, R: base + 1 } }];
  // The last set fades on its last 2 reps, on purpose.
  const plan = strengthPlan({ level, hands, grips }, strengthOptions());
  const last = plan.length - 1;
  const run = runSimulatedStrengthSession(seed, { level, hands, grips, fail: { item: last, from: plan[last].reps - 2 } });
  console.log(`seed ${seed}: ${level}, ${hands === 'B' ? 'both hands' : 'left then right'}, baseline ${base} kg (the last set fades on its last 2 reps)`);
  for (const [i, s] of run.sets.entries()) {
    const a = s.analysis;
    console.log(`\n${s.gripName} set ${s.set + 1} ${s.hand}: target ${s.target} kg, ${a.hits}/${a.planned} reps done, ${s.samples.length} samples, rest after ${run.plan[i].restAfter} s`);
    console.log('rep  peak   mean  at target  cov');
    for (const r of a.reps) console.log(`${String(r.index + 1).padStart(3)} ${r.peak.toFixed(1).padStart(5)} ${r.mean.toFixed(1).padStart(6)} ${(r.timeAtTarget * 100).toFixed(0).padStart(8)}% ${(r.coverage * 100).toFixed(0).padStart(4)}%  ${r.hit ? 'done' : 'miss'} ${r.flags.join(' ')}`);
  }
  console.log('');
  for (const p of run.progress) console.log(`grip ${p.grip + 1} ${p.hand}: ${p.repsHit}/${p.planned} → ${p.action} ${p.base} → ${p.next} kg. ${p.reason}`);
}
