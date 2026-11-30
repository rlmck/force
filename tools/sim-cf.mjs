// Headless full 24-rep CF test through the real pipeline:
// simulated adverts → parseWHC06 → software tare → analyzeCF.
// Usage (repo root): node tools/sim-cf.mjs [seed]
import { parseWHC06, analyzeCF, toHex, rateStats } from '../site/js/core.js';
import { SimModel, simulatePackets } from '../site/js/sim.js';

export function runSimulatedTest(seed = 1, opts = {}) {
  const model = new SimModel(seed, opts.model);
  model.startCF(0);
  // 12 s pre-flight + 240 s test + a little after
  const packets = simulatePackets(model, -12, 242, seed + 100, opts.stream);
  const pre = packets.filter((p) => p.t > -6.5 && p.t < -5).map((p) => parseWHC06(p.bytes).kg);
  const tare = pre.length ? pre.reduce((a, b) => a + b) / pre.length : 0; // re-zero before countdown
  const samples = packets.filter((p) => p.t >= -5).map((p) => [p.t, parseWHC06(p.bytes).kg - tare]);
  const analysis = analyzeCF(samples, { endReps: 6, correction: 100, metric: 'mean', bodyweight: 68 });
  return { model, packets, samples, tare, analysis };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('sim-cf.mjs')) {
  const seed = Number(process.argv[2] || 1);
  const { model, packets, samples, tare, analysis: a } = runSimulatedTest(seed);
  const st = rateStats(packets.map((p) => p.t), 242, 254);
  console.log(`seed ${seed}: model rep-1 mean ${model.p0.toFixed(1)} kg, model CF ${model.cf.toFixed(1)} kg, tau ${model.tau.toFixed(1)} reps`);
  console.log(`packets ${packets.length}, ${st.rate.toFixed(1)} Hz, jitter ${(st.jitter * 1000).toFixed(0)} ms, max gap ${st.maxGap.toFixed(2)} s, tare ${tare.toFixed(2)} kg`);
  console.log(`first advert: ${toHex(packets[0].bytes)}`);
  console.log('rep  peak   mean   cov   gap  flags');
  for (const r of a.reps) {
    console.log(`${String(r.index + 1).padStart(3)} ${r.peak.toFixed(1).padStart(5)} ${r.mean.toFixed(1).padStart(6)} ${(r.coverage * 100).toFixed(0).padStart(4)}% ${r.maxGap.toFixed(2).padStart(5)}  ${a.included.includes(r.index) ? '[CF] ' : ''}${r.flags.join(' ')}`);
  }
  console.log(`\nCF ${a.cf?.toFixed(2)} kg (end-test force ${a.endTestForce?.toFixed(2)}), W′ ${a.wPrime?.toFixed(0)} kg·s, peak ${a.peakForce.toFixed(1)} kg`);
  console.log(`CF %BW ${a.cfPctBW?.toFixed(1)}  CF %rep1 ${a.cfPctRep1?.toFixed(1)}  quality ${a.quality.rating}: ${a.quality.reasons.join(' ')}`);
  console.log(`warnings: ${a.warnings.map((w) => w.text).join(' | ') || 'none'}`);
  console.log(`samples ${samples.length}`);
}
