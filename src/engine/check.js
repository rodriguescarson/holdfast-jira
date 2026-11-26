// Holdfast's domain logic, free of Forge APIs so it can be unit-tested: plan a check, build the sealed body,
// evaluate a sealed check against today's data, and derive the workflow gate.
import {
  verdict as statVerdict, VERDICTS, planWindow, zeroRecurrenceDays, naivePassChance, maxPassingRecurrences,
  rateRatio, validateRule,
} from './stats.js';
import { keysHash } from './canonical.js';

export { VERDICTS };
export const SCHEMA = 'holdfast.check/1';
export const DEFAULT_RULE = Object.freeze({ alpha: 0.05, minReduction: 0.5, minBaselineEvents: 3 });

const DAY_MS = 86400000;

export function toDay(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}
export function fromDay(n) {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}
export function addDays(iso, n) {
  return fromDay(toDay(iso) + n);
}
export function daysInclusive(start, end) {
  return toDay(end) - toDay(start) + 1;
}
export function isIsoDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fromDay(toDay(s)) === s;
}

// events: [{ key, date: 'YYYY-MM-DD' }]
export function eventsIn(events, start, end) {
  const a = toDay(start);
  const b = toDay(end);
  return events.filter((e) => {
    const d = toDay(e.date);
    return d >= a && d <= b;
  });
}

export function defaultBaseline(fixDate, days = 365) {
  const end = addDays(fixDate, -1);
  return { start: addDays(end, -(days - 1)), end };
}

export function diffKeys(sealedKeys, currentKeys) {
  const sealedSet = new Set(sealedKeys);
  const currentSet = new Set(currentKeys);
  const removed = sealedKeys.filter((k) => !currentSet.has(k));
  const added = currentKeys.filter((k) => !sealedSet.has(k));
  return { same: removed.length === 0 && added.length === 0, added, removed };
}

// Weekly counts from `start` through `end` (inclusive), each bucket tagged with the phase it falls in.
export function weeklySeries(events, start, end, marks = {}) {
  const out = [];
  const s = toDay(start);
  const e = toDay(end);
  const counts = new Map();
  for (const ev of events) {
    const d = toDay(ev.date);
    if (d < s || d > e) continue;
    const bucket = Math.floor((d - s) / 7);
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  const fix = marks.fixDate ? toDay(marks.fixDate) : null;
  const ws = marks.windowStart ? toDay(marks.windowStart) : null;
  const today = marks.today ? toDay(marks.today) : null;
  for (let b = 0; s + b * 7 <= e; b += 1) {
    const day = s + b * 7;
    let phase = 'baseline';
    if (fix !== null && day >= fix) phase = 'settle';
    if (ws !== null && day >= ws) phase = 'window';
    if (today !== null && day > today) phase = 'future';
    out.push({ start: fromDay(day), count: counts.get(b) ?? 0, phase });
  }
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const PHASES = Object.freeze({ BASELINE: 'Baseline', SETTLE: 'Before the window', WINDOW: 'In the watch window' });

// Monthly counts for a stacked bar chart: each event is coloured by the phase its own date falls in.
// Months after `today` are left out; every month up to it appears, so the axis has no gaps.
export function monthlySeries(events, { baseline, window, today }) {
  const first = baseline.start.slice(0, 7);
  const lastDay = window?.end && toDay(window.end) < toDay(today) ? window.end : today;
  const last = lastDay.slice(0, 7);
  const phaseOf = (date) => {
    const d = toDay(date);
    if (d >= toDay(baseline.start) && d <= toDay(baseline.end)) return PHASES.BASELINE;
    if (window && d >= toDay(window.start) && d <= toDay(window.end)) return PHASES.WINDOW;
    if (d > toDay(baseline.end) && (!window || d < toDay(window.start))) return PHASES.SETTLE;
    return null;
  };
  const counts = new Map();
  for (const e of events) {
    if (!e.date || toDay(e.date) > toDay(today)) continue;
    const phase = phaseOf(e.date);
    if (!phase) continue;
    const k = `${e.date.slice(0, 7)}|${phase}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const out = [];
  let [y, m] = first.split('-').map(Number);
  for (let guard = 0; guard < 240; guard += 1) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    if (ym > last) break;
    const label = `${MONTHS[m - 1]} ${String(y).slice(2)}`;
    const here = Object.values(PHASES).filter((p) => counts.has(`${ym}|${p}`));
    if (here.length === 0) out.push({ month: label, phase: PHASES.BASELINE, count: 0 });
    for (const p of here) out.push({ month: label, phase: p, count: counts.get(`${ym}|${p}`) });
    m += 1;
    if (m === 13) { m = 1; y += 1; }
  }
  return out;
}

// The current state of a check, read from its record chain (records in seq order).
export function deriveState(records) {
  const state = { terms: null, seal: null, amendments: [], decided: null, decidedRecord: null, override: null, afterData: false };
  for (const r of records) {
    if (r.kind === 'SEAL') {
      state.terms = r.body;
      state.seal = r;
      state.afterData = !r.body.sealedBeforeData;
    } else if (r.kind === 'AMEND') {
      state.terms = r.body.terms;
      state.amendments.push(r);
      if (r.body.afterData) state.afterData = true;
      state.decided = null;
      state.decidedRecord = null;
    } else if (r.kind === 'VERDICT') {
      state.decided = r.body;
      state.decidedRecord = r;
    } else if (r.kind === 'OVERRIDE') {
      state.override = r.body;
    }
  }
  return state;
}

// Terms for a window extended by `days` after an INCONCLUSIVE verdict. Always "after data".
export function extendTerms(terms, days) {
  if (!Number.isInteger(days) || days < 1) throw new Error('the extension must be a whole number of days');
  return {
    ...terms,
    window: { start: terms.window.start, end: addDays(terms.window.end, days), days: terms.window.days + days },
  };
}

// Plan a check from the metric's events. Pure: the caller supplies the events it fetched.
export function previewPlan({ events, baseline, fixDate, settleDays = 0, rule = DEFAULT_RULE, assumedRatio = 0, power = 0.8, today }) {
  const ruleErrors = validateRule(rule);
  const base = eventsIn(events, baseline.start, baseline.end);
  const kb = base.length;
  const tb = daysInclusive(baseline.start, baseline.end);
  const windowStart = addDays(fixDate, settleDays);
  const plan = ruleErrors.length
    ? { feasible: false, reason: ruleErrors.join('; ') }
    : planWindow({ kb, tb }, rule, { assumedRatio, power });
  const windowEnd = plan.feasible ? addDays(windowStart, plan.days - 1) : null;
  const zeroDays = zeroRecurrenceDays({ kb, tb }, rule.alpha);
  return {
    kb,
    tb,
    ratePerYear: tb > 0 ? (kb / tb) * 365 : 0,
    baselineKeys: base.map((e) => e.key).sort(),
    windowStart,
    windowEnd,
    plan,
    zeroRecurrenceDays: Number.isFinite(zeroDays) ? zeroDays : null,
    naive90PassChance: naivePassChance({ kb, tb }, 90),
    weekly: weeklySeries(events, baseline.start, windowEnd ?? addDays(windowStart, 90), {
      fixDate, windowStart, today,
    }),
  };
}

const round = (x, digits) => (x === null || x === undefined ? null : Number(x.toFixed(digits)));

// The body that gets sealed. Everything the verdict depends on is in here, so the verdict can be recomputed later.
export function buildSealBody({ capa, metric, baseline, fixDate, settleDays, rule, assumedRatio, power, preview, sealedOn }) {
  if (!preview.plan.feasible) throw new Error(`cannot seal: ${preview.plan.reason}`);
  return {
    schema: SCHEMA,
    capa,
    metric,
    baseline: {
      start: baseline.start,
      end: baseline.end,
      days: preview.tb,
      events: preview.kb,
      keys: preview.baselineKeys,
      keysHash: keysHash(preview.baselineKeys),
    },
    fix: { date: fixDate, settleDays },
    window: { start: preview.windowStart, end: preview.windowEnd, days: preview.plan.days },
    rule: { alpha: rule.alpha, minReduction: rule.minReduction, minBaselineEvents: rule.minBaselineEvents },
    plan: {
      assumedRatio,
      power,
      maxRecurrences: preview.plan.maxRecurrences,
      zeroRecurrenceDays: round(preview.zeroRecurrenceDays, 1),
      naive90PassChance: round(preview.naive90PassChance, 4),
    },
    // Sealed before the first counted day of the watch window: no outcome data existed yet.
    sealedBeforeData: toDay(sealedOn) < toDay(preview.windowStart),
    sealedOn,
  };
}

// If nothing else recurs, how many more days the window needs before it reads EFFECTIVE (0 if it already does,
// null if no extension up to maxDays would). EFFECTIVE is monotone in the window length at a fixed count.
export function extraDaysIfQuiet({ kb, tb, ka, ta }, rule, maxDays = 1825) {
  const ok = (t) => statVerdict({ kb, tb, ka, ta: t }, rule).verdict === VERDICTS.EFFECTIVE;
  if (ok(ta)) return 0;
  let lo = ta;
  let hi = ta + maxDays;
  if (!ok(hi)) return null;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (ok(mid)) hi = mid;
    else lo = mid;
  }
  return hi - ta;
}

// Evaluate a sealed check against freshly fetched data.
// current: { baselineKeys, windowEvents } where windowEvents are [{ key, date }] in or around the window.
export function evaluate(sealed, current, today) {
  const { window: w, baseline, rule } = sealed;
  const integrity = diffKeys(baseline.keys, [...current.baselineKeys].sort());
  const started = toDay(today) >= toDay(w.start);
  const finished = toDay(today) > toDay(w.end);
  const lastCounted = finished ? w.end : today;
  const ta = started ? daysInclusive(w.start, lastCounted) : 0;
  const inWindow = started ? eventsIn(current.windowEvents, w.start, lastCounted) : [];
  const ka = inWindow.length;
  const counts = { kb: baseline.events, tb: baseline.days, ka, ta };
  const maxPassing = maxPassingRecurrences({ kb: baseline.events, tb: baseline.days }, w.days, rule);
  const out = {
    phase: !started ? 'WAITING' : finished ? 'ENDED' : 'RUNNING',
    today,
    elapsedDays: ta,
    windowDays: w.days,
    daysLeft: finished ? 0 : toDay(w.end) - toDay(today),
    daysUntilStart: started ? 0 : toDay(w.start) - toDay(today),
    recurrences: inWindow.map((e) => ({ key: e.key, date: e.date })),
    ka,
    maxPassing,
    canStillPass: ka <= maxPassing,
    integrity,
    ratio: started ? rateRatio({ ...counts, alpha: rule.alpha }) : null,
    result: null,
  };
  if (finished) {
    if (!integrity.same) {
      out.result = {
        ...counts,
        verdict: VERDICTS.VOID,
        reason: `the baseline changed after sealing (${integrity.removed.length} removed, ${integrity.added.length} added)`,
      };
    } else {
      out.result = statVerdict({ ...counts, ta: w.days }, rule);
      if (out.result.verdict === VERDICTS.INCONCLUSIVE) {
        out.result.extraDaysIfQuiet = extraDaysIfQuiet({ ...counts, ta: w.days }, rule);
      }
    }
  }
  return out;
}

// What the workflow validator reads from the CAPA's issue property.
export function gateFor({ sealed, evaluation, decided, override }) {
  if (override) return { pass: true, state: 'OVERRIDE', message: `Holdfast: closure allowed by an override recorded ${override.overriddenOn}, not by evidence.` };
  if (!sealed) return { pass: false, state: 'NO_CHECK', message: 'Holdfast: no effectiveness check has been sealed for this CAPA.' };
  if (decided) {
    if (decided.verdict === VERDICTS.EFFECTIVE) return { pass: true, state: decided.verdict, message: 'Holdfast: effectiveness shown.' };
    const words = {
      NOT_EFFECTIVE: 'judged NOT EFFECTIVE',
      INCONCLUSIVE: 'INCONCLUSIVE (extend the window by amendment or record an override)',
      VOID: 'VOID',
    }[decided.verdict] ?? decided.verdict;
    return { pass: false, state: decided.verdict, message: `Holdfast: the effectiveness check was ${words}.` };
  }
  const e = evaluation;
  if (!e || e.phase === 'WAITING') {
    return { pass: false, state: 'WAITING', message: `Holdfast: the watch window starts ${sealed.window.start}; effectiveness is not shown yet.` };
  }
  return {
    pass: false,
    state: 'RUNNING',
    message: `Holdfast: effectiveness not shown yet. Watch window ends ${sealed.window.end} (day ${e.elapsedDays} of ${e.windowDays}, ${e.ka} recurrence${e.ka === 1 ? '' : 's'} so far).`,
  };
}
