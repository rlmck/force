// Headless full rehab session through the real pipeline:
// simulated adverts → parseWHC06 → software tare → analyzeRehabSet → summarizeRehabSession → nextTarget.
// One warm-up set (3 reps at 50 %) and 3 working sets (6 × 10 s / 5 s) at the target.
// Usage (repo root): node tools/sim-rehab.mjs [seed] [target kg] [pain per set, e.g. 1,2,2]
import { parseWHC06, analyzeRehabSet, summarizeRehabSession, nextTarget, rehabOptions } from '../site/js/core.js';
import { SimModel, simulatePackets } from '../site/js/sim.js';

/**
 * opts: { target, pains: [per working set], sharpAt: {set, rep} (working set index from 0), overshoot: {set, rep},
 *         prevDrops, options (Inferred overrides), stream }
 */
export function runSimulatedRehabSession(seed = 1, opts = {}) {
  const o = rehabOptions(opts.options);
  const target = opts.target ?? 8;
  const pains = opts.pains ?? [1, 1, 2];
  const model = new SimModel(seed);
  const plan = [{ kind: 'warmup', reps: o.warmupReps, target: Math.round(target * o.warmupPct * 10) / 1000 }];
  for (let k = 0; k < o.workSets; k++) plan.push({ kind: 'work', reps: o.protocol.reps, target });
  const sets = [];
  let w = -1;
  for (const [i, p] of plan.entries()) {
    if (p.kind === 'work') w++;
    const protocol = { ...o.protocol, reps: p.reps };
    const sharp = p.kind === 'work' && opts.sharpAt?.set === w;
    const stopAfter = sharp ? opts.sharpAt.rep : p.reps;
    const overshootReps = p.kind === 'work' && opts.overshoot?.set === w ? [opts.overshoot.rep] : [];
    model.startSet(0, protocol, p.target, { overshootReps, stopAfter });
    const end = (p.reps - 1) * (protocol.work + protocol.rest) + protocol.work + 1.5;
    const packets = simulatePackets(model, -8, end, seed * 31 + i, opts.stream);
    const pre = packets.filter((q) => q.t > -6.5 && q.t < -5).map((q) => parseWHC06(q.bytes).kg);
    const tare = pre.length ? pre.reduce((a, b) => a + b) / pre.length : 0; // re-zero when Start is pressed
    const samples = packets.filter((q) => q.t >= -5).map((q) => [q.t, parseWHC06(q.bytes).kg - tare]);
    const repsCompleted = sharp ? stopAfter : p.reps;
    const a = analyzeRehabSet(samples, { ...opts.options, target: p.target, protocol, repsCompleted });
    sets.push({
      kind: p.kind, target: p.target, protocol, samples, repsCompleted, analysis: a,
      allHit: a.allHit, repsHit: a.hits, pain: p.kind === 'work' ? pains[w] ?? null : null, sharp,
    });
    model.stopCF();
    if (sharp) break; // skip the rest of the set and the remaining sets (p. 176)
  }
  const summary = summarizeRehabSession(sets, opts.options);
  const decision = nextTarget(target, { ...summary, prevDrops: opts.prevDrops || 0 }, opts.options);
  return { model, sets, summary, decision };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/sim-rehab.mjs')) {
  const seed = Number(process.argv[2] || 1);
  const target = Number(process.argv[3] || 8);
  const pains = (process.argv[4] || '1,1,2').split(',').map(Number);
  const { sets, summary: s, decision: d } = runSimulatedRehabSession(seed, { target, pains, overshoot: { set: 1, rep: 2 } });
  console.log(`seed ${seed}: target ${target} kg, pains ${pains.join(', ')} (set 2 rep 3 spikes over on purpose)`);
  let w = 0;
  for (const set of sets) {
    const a = set.analysis;
    const name = set.kind === 'warmup' ? 'Warm-up' : `Set ${++w}`;
    console.log(`\n${name}: target ${set.target} kg, band ${a.band.lo.toFixed(1)}–${a.band.hi.toFixed(1)} kg, ${a.hits}/${a.planned} reps hit, ${set.samples.length} samples`);
    console.log('rep  peak   mean  in band   cov  flags');
    for (const r of a.reps) {
      console.log(`${String(r.index + 1).padStart(3)} ${r.peak.toFixed(1).padStart(5)} ${r.mean.toFixed(1).padStart(6)} ${(r.timeInBand * 100).toFixed(0).padStart(6)}% ${(r.coverage * 100).toFixed(0).padStart(4)}%  ${r.hit ? 'hit ' : 'miss'} ${r.flags.join(' ')}`);
    }
  }
  console.log(`\nworking reps hit ${s.repsHit}/${s.planned}, all hit: ${s.allHit}, max pain ${s.maxPain}, sharp: ${s.sharp}`);
  console.log(`next session: ${d.action} → ${d.target} kg. ${d.reason}`);
}
