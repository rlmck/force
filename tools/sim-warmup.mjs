// Headless finger warm-up through the real pipeline:
// simulated adverts → parseWHC06 → software tare → analyzeWarmup.
// 7 pulls of 5 s with 30 s rest, ramping 40 → 90 % of the simulated climber's max.
// Usage (repo root): node tools/sim-warmup.mjs [seed] [max kg]
import { parseWHC06, analyzeWarmup, warmupOptions } from '../site/js/core.js';
import { SimModel, simulatePackets } from '../site/js/sim.js';

/** opts: { max (kg), accuracy (SD of each pull vs the effort asked, fraction), options, stream } */
export function runSimulatedWarmup(seed = 1, opts = {}) {
  const o = warmupOptions(opts.options);
  const P = o.protocol;
  const model = new SimModel(seed);
  const max = opts.max ?? 50;
  model.startSet(0, P, max, { targets: o.efforts.map((e) => (max * e) / 100), accuracy: opts.accuracy ?? 0.05 });
  const end = (P.reps - 1) * (P.work + P.rest) + P.work + 1.5;
  const packets = simulatePackets(model, -8, end, seed * 17 + 5, opts.stream);
  const pre = packets.filter((q) => q.t > -6.5 && q.t < -5).map((q) => parseWHC06(q.bytes).kg);
  const tare = pre.length ? pre.reduce((a, b) => a + b) / pre.length : 0; // zero when Start is pressed
  const samples = packets.filter((q) => q.t >= -o.countdown).map((q) => [q.t, parseWHC06(q.bytes).kg - tare]);
  return { max, samples, analysis: analyzeWarmup(samples, opts.options) };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/sim-warmup.mjs')) {
  const seed = Number(process.argv[2] || 1);
  const max = Number(process.argv[3] || 50);
  const { analysis: a, samples } = runSimulatedWarmup(seed, { max });
  console.log(`seed ${seed}: simulated max ${max} kg, ${samples.length} samples`);
  console.log('pull effort  target   peak');
  for (const p of a.pulls) console.log(`${String(p.index + 1).padStart(4)} ${String(p.effort).padStart(5)} % ${(p.target == null ? '—' : p.target.toFixed(1)).padStart(7)} ${(p.peak == null ? '—' : p.peak.toFixed(1)).padStart(6)}${p.over ? '  over' : ''}`);
  console.log(`\nBest pull ${a.best?.toFixed(1)} kg. Rough max ${a.roughMax?.toFixed(1)} kg (true ${max} kg).`);
  if (a.roughMax == null || Math.abs(a.roughMax - max) / max > 0.2) {
    console.error('Rough max is more than 20 % off the simulated max.');
    process.exit(1);
  }
}
