// Headless max strength session (3-6-9 ladders) through the real pipeline:
// simulated adverts → parseWHC06 → software tare → analyzeStrengthSet → strengthSummary.
// Usage (repo root): node tools/sim-strength.mjs [seed] [session number 1–8] [load kg] [hands: LR|B]
import { parseWHC06, analyzeStrengthSet, strengthPlan, strengthSummary, strengthWeek, strengthOptions, repWindow } from '../site/js/core.js';
import { SimModel, simulatePackets } from '../site/js/sim.js';

/** opts: { index (session, 0-based), hands, grips: [{ name, targets }], fail: { item, from } (ladder index, hang it falls short from), options, stream } */
export function runSimulatedStrengthSession(seed = 1, opts = {}) {
  const o = strengthOptions(opts.options);
  const hands = opts.hands ?? 'LR';
  const grips = opts.grips ?? [{ name: 'Half crimp', targets: hands === 'B' ? { B: 40 } : { L: 20, R: 21 } }];
  const plan = strengthPlan({ index: opts.index ?? 0, hands, grips }, o);
  const model = new SimModel(seed);
  const sets = [];
  for (const [i, it] of plan.entries()) {
    const from = opts.fail?.item === i ? opts.fail.from : it.reps;
    const targets = Array.from({ length: it.reps }, (_, k) => it.target * (k >= from ? 0.8 : 1.04));
    model.startSet(0, it.protocol, it.target, { targets });
    const end = repWindow(it.reps - 1, it.protocol).end + 1.5;
    const packets = simulatePackets(model, -8, end, seed * 31 + i, opts.stream);
    const pre = packets.filter((q) => q.t > -6.5 && q.t < -5).map((q) => parseWHC06(q.bytes).kg);
    const tare = pre.length ? pre.reduce((a, b) => a + b) / pre.length : 0; // re-zero when Start is pressed
    const samples = packets.filter((q) => q.t >= -5).map((q) => [q.t, parseWHC06(q.bytes).kg - tare]);
    const a = analyzeStrengthSet(samples, { ...opts.options, target: it.target, protocol: it.protocol, repsCompleted: it.reps });
    sets.push({ grip: it.grip, gripName: it.gripName, set: it.set, hand: it.hand, target: it.target, protocol: it.protocol, samples, repsCompleted: it.reps, repsHit: a.hits, allHit: a.allHit, analysis: a });
    model.stopCF();
  }
  return { plan, sets, summary: strengthSummary({ plan, sets }) };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/sim-strength.mjs')) {
  const seed = Number(process.argv[2] || 1);
  const index = Number(process.argv[3] || 1) - 1;
  const load = Number(process.argv[4] || 20);
  const hands = process.argv[5] || 'LR';
  const grips = [{ name: 'Half crimp', targets: hands === 'B' ? { B: load } : { L: load, R: load + 1 } }];
  const wk = strengthWeek(index);
  const plan = strengthPlan({ index, hands, grips });
  // The last ladder fades on its last hang, on purpose.
  const run = runSimulatedStrengthSession(seed, { index, hands, grips, fail: { item: plan.length - 1, from: plan.at(-1).reps - 1 } });
  console.log(`seed ${seed}: session ${index + 1} (week ${wk.week + 1}: ${wk.ladders} ladders of ${wk.hangs.join('-')} s), ${hands === 'B' ? 'both hands' : 'left then right'}, load ${load} kg (last hang fades on purpose)`);
  for (const [i, s] of run.sets.entries()) {
    const a = s.analysis;
    console.log(`\n${s.gripName} ladder ${s.set + 1} ${s.hand}: target ${s.target} kg, ${a.hits}/${a.planned} hangs done, ${s.samples.length} samples, rest after ${run.plan[i].restAfter} s`);
    console.log('hang  peak   mean  at target  cov');
    for (const r of a.reps) console.log(`${String(r.work).padStart(3)} s ${r.peak.toFixed(1).padStart(5)} ${r.mean.toFixed(1).padStart(6)} ${(r.timeAtTarget * 100).toFixed(0).padStart(8)}% ${(r.coverage * 100).toFixed(0).padStart(4)}%  ${r.hit ? 'done' : 'miss'} ${r.flags.join(' ')}`);
  }
  console.log('');
  for (const g of run.summary) console.log(`grip ${g.grip + 1} ${g.hand}: ${g.repsHit}/${g.planned} hangs done at ${g.target} kg`);
}
