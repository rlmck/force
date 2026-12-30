// Headless ARC session through the real pipeline: simulated adverts → parseWHC06 → software tare → analyzeArc.
// Usage (repo root): node tools/sim-arc.mjs [seed] [minutes] [target kg] [B|LR|ALT]
import { parseWHC06, analyzeArc, arcPlan, arcOptions } from '../site/js/core.js';
import { SimModel, SimStream } from '../site/js/sim.js';

/** opts: { options (arcOptions), miss: pull indexes skipped in every block } */
export function runSimulatedArc(seed = 1, { options = {}, miss = [] } = {}) {
  const o = arcOptions(options);
  const plan = arcPlan(o);
  const model = new SimModel(seed);
  const stream = new SimStream(model, seed * 17 + 5);
  const samples = [];
  let block = -1;
  for (let t = -o.countdown; t < plan.total + 1.5; t += stream.nextDelay()) {
    const b = plan.blocks.find((x) => t < x.end + 1) ?? plan.blocks.at(-1);
    if (b.index !== block) {
      block = b.index;
      model.startSet(b.start, plan.protocol, o.target, { accuracy: 0.05, targets: Array.from({ length: plan.protocol.reps }, (_, i) => (miss.includes(i) ? 0 : o.target)) });
    }
    samples.push([t, parseWHC06(stream.sample(t)).kg - model.offset]);
  }
  return { plan, samples, analysis: analyzeArc(samples, o) };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/sim-arc.mjs')) {
  const [seed = 1, minutes = 20, target = 5, hands = 'B'] = process.argv.slice(2);
  const { analysis: a, plan, samples } = runSimulatedArc(Number(seed), { options: { minutes: Number(minutes), target: Number(target), hands }, miss: [3] });
  console.log(`${plan.pulls} pulls over ${(plan.total / 60).toFixed(1)} min, ${samples.length} samples`);
  console.log(`Counted ${a.counted}/${a.planned}, average ${a.meanForce.toFixed(2)} kg, ${(a.time / 60).toFixed(1)} min under tension`);
  if (a.counted < a.planned * 0.85 || Math.abs(a.meanForce - target) / target > 0.15) {
    console.error('Too few pulls counted, or the average force is off.');
    process.exit(1);
  }
}
