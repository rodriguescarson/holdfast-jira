import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  logGamma, binomCdf, poissonCdf, binomUpperBound, binomLowerBound, pReduction, rateRatio, verdict, VERDICTS,
  zeroRecurrenceDays, naivePassChance, planWindow, maxPassingRecurrences, validateRule,
} from '../src/engine/stats.js';

const RULE = { alpha: 0.05, minReduction: 0.5, minBaselineEvents: 3 };
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a}`);

test('logGamma matches known values', () => {
  close(logGamma(1), 0, 1e-12);
  close(logGamma(5), Math.log(24), 1e-12);
  close(logGamma(0.5), Math.log(Math.sqrt(Math.PI)), 1e-12);
  close(logGamma(101), 363.73937555556347, 1e-9);
});

test('binomial and Poisson CDFs', () => {
  close(binomCdf(5, 10, 0.5), 0.623046875, 1e-12);
  close(binomCdf(0, 10, 0.5), 2 ** -10, 1e-15);
  assert.equal(binomCdf(10, 10, 0.3), 1);
  assert.equal(binomCdf(-1, 10, 0.3), 0);
  close(poissonCdf(0, 1.5), Math.exp(-1.5), 1e-15);
  close(poissonCdf(3, 2), Math.exp(-2) * (1 + 2 + 2 + 4 / 3), 1e-12);
});

test('Clopper-Pearson bounds match their closed forms at the edges', () => {
  close(binomUpperBound(0, 12, 0.05), 1 - 0.05 ** (1 / 12), 1e-9);
  close(binomLowerBound(12, 12, 0.05), 0.05 ** (1 / 12), 1e-9);
  assert.equal(binomUpperBound(12, 12, 0.05), 1);
  assert.equal(binomLowerBound(0, 12, 0.05), 0);
  // An interior case: the bound's tail probability equals alpha.
  const u = binomUpperBound(3, 20, 0.05);
  close(binomCdf(3, 20, u), 0.05, 1e-9);
  const l = binomLowerBound(3, 20, 0.05);
  close(1 - binomCdf(2, 20, l), 0.05, 1e-9);
});

test('zero recurrences: the closed-form window is where the verdict flips', () => {
  const base = { kb: 12, tb: 365 };
  const t0 = zeroRecurrenceDays(base, 0.05);
  close(t0, 365 * (0.05 ** (-1 / 12) - 1), 1e-9);
  assert.ok(t0 > 103 && t0 < 104, `t0 = ${t0}`);
  assert.equal(verdict({ ...base, ka: 0, ta: 103 }, RULE).verdict, VERDICTS.INCONCLUSIVE);
  assert.equal(verdict({ ...base, ka: 0, ta: 104 }, RULE).verdict, VERDICTS.EFFECTIVE);
  close(pReduction({ ...base, ka: 0, ta: 104 }), (365 / 469) ** 12, 1e-12);
});

test('the naive 90-day check passes 22% of the time for a defect seen 6 times a year', () => {
  close(naivePassChance({ kb: 6, tb: 365 }, 90), Math.exp(-6 * 90 / 365), 1e-12);
  assert.ok(Math.abs(naivePassChance({ kb: 6, tb: 365 }, 90) - 0.228) < 0.001);
  const days = zeroRecurrenceDays({ kb: 6, tb: 365 }, 0.05);
  assert.ok(days > 236 && days < 237, `days = ${days}`);
});

test('an unchanged rate with plenty of data reads NOT_EFFECTIVE', () => {
  const v = verdict({ kb: 60, tb: 365, ka: 60, ta: 365 }, RULE);
  assert.equal(v.verdict, VERDICTS.NOT_EFFECTIVE);
  assert.ok(v.ratio.lower > 0.5 && v.ratio.lower < 1 && v.ratio.upper > 1);
});

test('a large, clear reduction reads EFFECTIVE; a small significant one does not', () => {
  assert.equal(verdict({ kb: 60, tb: 365, ka: 5, ta: 180 }, RULE).verdict, VERDICTS.EFFECTIVE);
  // 25% lower with lots of data: significant, but short of the 50% target and shown to be short.
  const v = verdict({ kb: 400, tb: 365, ka: 300, ta: 365 }, RULE);
  assert.ok(v.pReduction < 0.05);
  assert.equal(v.verdict, VERDICTS.NOT_EFFECTIVE);
});

test('a thin baseline is VOID and cannot be planned', () => {
  assert.equal(verdict({ kb: 2, tb: 365, ka: 0, ta: 400 }, RULE).verdict, VERDICTS.VOID);
  assert.equal(planWindow({ kb: 2, tb: 365 }, RULE).feasible, false);
});

test('rate ratio bounds bracket the estimate', () => {
  const r = rateRatio({ kb: 30, tb: 365, ka: 8, ta: 180, alpha: 0.05 });
  assert.ok(r.lower < r.estimate && r.estimate < r.upper);
});

test('planner: with a fix that removes the cause, the plan is the zero-recurrence window', () => {
  const plan = planWindow({ kb: 12, tb: 365 }, RULE, { assumedRatio: 0, power: 0.8 });
  assert.equal(plan.feasible, true);
  assert.equal(plan.days, 104);
  assert.equal(plan.maxRecurrences, 0);
  // A fix that only halves the rate needs a longer window for 80% power.
  const half = planWindow({ kb: 12, tb: 365 }, RULE, { assumedRatio: 0.25, power: 0.8 });
  assert.equal(half.feasible, true);
  assert.ok(half.days > plan.days);
  assert.ok(maxPassingRecurrences({ kb: 12, tb: 365 }, half.days, RULE) === half.maxRecurrences);
});

test('rule validation', () => {
  assert.deepEqual(validateRule(RULE), []);
  assert.equal(validateRule({ alpha: 0.7, minReduction: 1.2, minBaselineEvents: 0 }).length, 3);
});

// Seeded PRNG so the simulation is reproducible.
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
function poissonDraw(mu, rand) {
  const l = Math.exp(-mu);
  let k = 0;
  let p = 1;
  do { k += 1; p *= rand(); } while (p > l);
  return k - 1;
}

test('simulation: when the fix does nothing, EFFECTIVE stays under alpha; the naive check does not', () => {
  const rand = mulberry32(20261121);
  const ratePerDay = 6 / 365;
  const tb = 365;
  const plannedDays = 240;
  let effective = 0;
  let naivePass = 0;
  const runs = 20000;
  for (let i = 0; i < runs; i += 1) {
    const kb = poissonDraw(ratePerDay * tb, rand);
    const ka = poissonDraw(ratePerDay * plannedDays, rand);
    if (verdict({ kb, tb, ka, ta: plannedDays }, RULE).verdict === VERDICTS.EFFECTIVE) effective += 1;
    const ka90 = poissonDraw(ratePerDay * 90, rand);
    if (ka90 === 0) naivePass += 1;
  }
  const falsePass = effective / runs;
  const naive = naivePass / runs;
  assert.ok(falsePass <= 0.05 + 0.005, `false EFFECTIVE rate ${falsePass}`);
  assert.ok(Math.abs(naive - 0.228) < 0.01, `naive pass rate ${naive}`);
});
