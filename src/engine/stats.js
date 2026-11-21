// Holdfast statistics engine: exact, deterministic, dependency-free.
//
// The model: events (nonconformances) arrive as a Poisson process. A baseline period of tb days held kb events;
// the watch window after the fix (and its settle period) has run ta days and holds ka events. The rate ratio
// rho = (ka / ta) / (kb / tb). Conditional on n = kb + ka, ka ~ Binomial(n, q) with q = rho*ta / (rho*ta + tb),
// which gives exact tests and confidence bounds on rho without assuming the baseline rate is known.
//
// The sealed rule: minReduction R (0..1) and alpha.
//   EFFECTIVE      the rate fell significantly (one-sided p < alpha against rho >= 1) and the estimated
//                  reduction is at least R.
//   NOT_EFFECTIVE  the data shows, at level alpha, that the reduction is smaller than R (rho > 1 - R).
//   INCONCLUSIVE   neither.
//   VOID           the baseline is too thin to judge anything.

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

export function logGamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = LANCZOS[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i += 1) a += LANCZOS[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

function logChoose(n, k) {
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

// P(X <= k) for X ~ Binomial(n, p).
export function binomCdf(k, n, p) {
  if (k < 0) return 0;
  if (k >= n) return 1;
  if (p <= 0) return 1;
  if (p >= 1) return 0;
  const lp = Math.log(p);
  const lq = Math.log1p(-p);
  let sum = 0;
  for (let i = 0; i <= k; i += 1) sum += Math.exp(logChoose(n, i) + i * lp + (n - i) * lq);
  return Math.min(1, sum);
}

// P(X <= k) for X ~ Poisson(mu).
export function poissonCdf(k, mu) {
  if (k < 0) return 0;
  if (mu <= 0) return 1;
  let term = Math.exp(-mu);
  let sum = term;
  for (let i = 1; i <= k; i += 1) {
    term *= mu / i;
    sum += term;
  }
  return Math.min(1, sum);
}

function bisect(f, lo, hi, iterations = 200) {
  // f is decreasing on [lo, hi]; returns x with f(x) ~ 0.
  let a = lo;
  let b = hi;
  for (let i = 0; i < iterations; i += 1) {
    const m = (a + b) / 2;
    if (f(m) > 0) a = m;
    else b = m;
    if (b - a < 1e-13) break;
  }
  return (a + b) / 2;
}

// One-sided Clopper-Pearson bounds on a binomial proportion.
export function binomUpperBound(k, n, alpha) {
  if (k >= n) return 1;
  return bisect((p) => binomCdf(k, n, p) - alpha, 0, 1);
}

export function binomLowerBound(k, n, alpha) {
  if (k <= 0) return 0;
  // P(X >= k) rises with p; the bound is where it equals alpha.
  return bisect((p) => alpha - (1 - binomCdf(k - 1, n, p)), 0, 1);
}

function qToRho(q, ta, tb) {
  if (q >= 1) return Infinity;
  return (q * tb) / ((1 - q) * ta);
}

function rhoToQ(rho, ta, tb) {
  return (rho * ta) / (rho * ta + tb);
}

// p-value for H0: rho >= 1 against H1: rho < 1 (the fix lowered the rate).
export function pReduction({ kb, tb, ka, ta }) {
  return binomCdf(ka, kb + ka, rhoToQ(1, ta, tb));
}

// p-value for H0: rho <= rhoTarget against H1: rho > rhoTarget (the reduction fell short of the target).
export function pShortfall({ kb, tb, ka, ta }, rhoTarget) {
  if (ka <= 0) return 1;
  return 1 - binomCdf(ka - 1, kb + ka, rhoToQ(rhoTarget, ta, tb));
}

export function rateRatio({ kb, tb, ka, ta, alpha }) {
  const n = kb + ka;
  const estimate = kb > 0 && ta > 0 ? (ka / ta) / (kb / tb) : null;
  if (n === 0 || ta <= 0) return { estimate, lower: 0, upper: Infinity };
  const upper = qToRho(binomUpperBound(ka, n, alpha), ta, tb);
  const lower = qToRho(binomLowerBound(ka, n, alpha), ta, tb);
  return { estimate, lower, upper };
}

export const VERDICTS = Object.freeze({
  EFFECTIVE: 'EFFECTIVE',
  NOT_EFFECTIVE: 'NOT_EFFECTIVE',
  INCONCLUSIVE: 'INCONCLUSIVE',
  VOID: 'VOID',
});

export function validateRule(rule) {
  const errors = [];
  if (!(rule.alpha > 0 && rule.alpha < 0.5)) errors.push('alpha must be between 0 and 0.5');
  if (!(rule.minReduction > 0 && rule.minReduction < 1)) errors.push('minReduction must be between 0 and 1');
  if (!Number.isInteger(rule.minBaselineEvents) || rule.minBaselineEvents < 1) {
    errors.push('minBaselineEvents must be a positive integer');
  }
  return errors;
}

// The deterministic verdict. Inputs are counts and exposures in days; rule is the sealed rule.
export function verdict({ kb, tb, ka, ta }, rule) {
  const { alpha, minReduction, minBaselineEvents } = rule;
  const rhoTarget = 1 - minReduction;
  const ratio = rateRatio({ kb, tb, ka, ta, alpha });
  const base = { kb, tb, ka, ta, alpha, minReduction, rhoTarget, ratio };
  if (kb < minBaselineEvents) {
    return { ...base, verdict: VERDICTS.VOID, reason: `baseline holds ${kb} events; the rule needs at least ${minBaselineEvents}` };
  }
  if (ta <= 0) {
    return { ...base, verdict: VERDICTS.INCONCLUSIVE, reason: 'the watch window has not started' };
  }
  const p1 = pReduction({ kb, tb, ka, ta });
  const p2 = pShortfall({ kb, tb, ka, ta }, rhoTarget);
  const meetsTarget = ratio.estimate !== null && ratio.estimate <= rhoTarget;
  if (p1 < alpha && meetsTarget) {
    return { ...base, verdict: VERDICTS.EFFECTIVE, pReduction: p1, pShortfall: p2, reason: 'significant reduction that meets the target' };
  }
  if (p2 < alpha) {
    return { ...base, verdict: VERDICTS.NOT_EFFECTIVE, pReduction: p1, pShortfall: p2, reason: 'the reduction is shown to fall short of the target' };
  }
  return { ...base, verdict: VERDICTS.INCONCLUSIVE, pReduction: p1, pShortfall: p2, reason: 'not enough evidence either way' };
}

// Largest number of recurrences in a window of `days` that still yields EFFECTIVE (or -1 if none does).
export function maxPassingRecurrences({ kb, tb }, days, rule) {
  let k = -1;
  for (let ka = 0; ka <= kb * 10 + 50; ka += 1) {
    const v = verdict({ kb, tb, ka, ta: days }, rule);
    if (v.verdict !== VERDICTS.EFFECTIVE) break;
    k = ka;
  }
  return k;
}

// Days of zero recurrences needed before the data can call the fix effective: (tb/(T+tb))^kb < alpha.
export function zeroRecurrenceDays({ kb, tb }, alpha) {
  if (kb <= 0) return Infinity;
  return tb * (Math.pow(alpha, -1 / kb) - 1);
}

// Chance that a naive "no recurrence in N days" check passes when the fix did nothing.
export function naivePassChance({ kb, tb }, days) {
  if (tb <= 0) return 1;
  return Math.exp(-(kb / tb) * days);
}

// Smallest whole-day window giving at least `power` chance of EFFECTIVE if the true rate ratio is assumedRatio.
export function planWindow({ kb, tb }, rule, { assumedRatio = 0, power = 0.8, maxDays = 1825 } = {}) {
  if (kb < rule.minBaselineEvents) {
    return { feasible: false, reason: `baseline holds ${kb} events; the rule needs at least ${rule.minBaselineEvents}` };
  }
  const rate = kb / tb;
  let kStar = -1;
  for (let days = 1; days <= maxDays; days += 1) {
    // kStar never decreases as the window grows; probe upward from the last value.
    while (verdict({ kb, tb, ka: kStar + 1, ta: days }, rule).verdict === VERDICTS.EFFECTIVE) kStar += 1;
    if (kStar < 0) continue;
    const pw = poissonCdf(kStar, assumedRatio * rate * days);
    if (pw >= power) {
      return { feasible: true, days, maxRecurrences: kStar, power: pw, assumedRatio };
    }
  }
  return { feasible: false, reason: `no window up to ${maxDays} days reaches ${Math.round(power * 100)}% power` };
}
