// Reproduces the false-pass numbers in docs/evidence.md: node scripts/sim_false_pass.mjs
// For a defect seen N times a year, if the fix did nothing:
//   - how often a naive "no recurrence in 90 days" check passes, and
//   - how often the sealed rule (alpha 0.05, at least 50% reduction) reads EFFECTIVE at its planned window.
import { verdict, VERDICTS, zeroRecurrenceDays, naivePassChance, planWindow } from '../src/engine/stats.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function poisson(mu, rand) {
  const l = Math.exp(-mu);
  let k = 0;
  let p = 1;
  do { k += 1; p *= rand(); } while (p > l);
  return k - 1;
}

const RULE = { alpha: 0.05, minReduction: 0.5, minBaselineEvents: 3 };
const RUNS = 100000;
console.log('events/yr | zero-recurrence window | naive 90-day pass (theory, sim) | sealed rule false EFFECTIVE');
for (const perYear of [4, 6, 12, 24]) {
  const rand = mulberry32(7);
  const rate = perYear / 365;
  const plan = planWindow({ kb: perYear, tb: 365 }, RULE, { assumedRatio: 0, power: 0.8 });
  let effective = 0;
  let naive = 0;
  for (let i = 0; i < RUNS; i += 1) {
    const kb = poisson(rate * 365, rand);
    const ka = poisson(rate * plan.days, rand);
    if (verdict({ kb, tb: 365, ka, ta: plan.days }, RULE).verdict === VERDICTS.EFFECTIVE) effective += 1;
    if (poisson(rate * 90, rand) === 0) naive += 1;
  }
  const theory = 100 * naivePassChance({ kb: perYear, tb: 365 }, 90);
  console.log(`${perYear} | ${zeroRecurrenceDays({ kb: perYear, tb: 365 }, 0.05).toFixed(1)} d (plan ${plan.days} d) | `
    + `${theory.toFixed(1)}%, ${(100 * naive / RUNS).toFixed(1)}% | ${(100 * effective / RUNS).toFixed(2)}%`);
}
