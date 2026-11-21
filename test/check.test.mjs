import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toDay, fromDay, addDays, daysInclusive, isIsoDate, defaultBaseline, previewPlan, buildSealBody, evaluate, gateFor,
  weeklySeries, diffKeys, extraDaysIfQuiet, DEFAULT_RULE, VERDICTS, monthlySeries, PHASES, deriveState, extendTerms,
} from '../src/engine/check.js';
import { verdict } from '../src/engine/stats.js';

const FIX = '2026-03-01';
const BASE = defaultBaseline(FIX);
// Twelve nonconformances a month apart in the year before the fix.
const EVENTS = Array.from({ length: 12 }, (_, i) => ({ key: `NC-${i + 1}`, date: addDays(BASE.start, 10 + 30 * i) }));
const KEYS = EVENTS.map((e) => e.key).sort();

function sealed(sealedOn = '2026-02-20') {
  const preview = previewPlan({ events: EVENTS, baseline: BASE, fixDate: FIX, settleDays: 14, today: sealedOn });
  return buildSealBody({
    capa: 'CAPA-7', metric: { jql: 'project = NC AND labels = seal-leak', dateField: 'Occurred on' }, baseline: BASE,
    fixDate: FIX, settleDays: 14, rule: DEFAULT_RULE, assumedRatio: 0, power: 0.8, preview, sealedOn,
  });
}

test('date helpers', () => {
  assert.equal(fromDay(toDay('2026-02-28')), '2026-02-28');
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(daysInclusive('2026-03-15', '2026-03-15'), 1);
  assert.ok(isIsoDate('2026-02-28'));
  assert.ok(!isIsoDate('2026-02-30'));
  assert.ok(!isIsoDate('26-02-28'));
  assert.deepEqual(BASE, { start: '2025-03-01', end: '2026-02-28' });
  assert.equal(daysInclusive(BASE.start, BASE.end), 365);
});

test('the plan for twelve events a year is a 104-day window after the settle period', () => {
  const p = previewPlan({ events: EVENTS, baseline: BASE, fixDate: FIX, settleDays: 14, today: '2026-02-20' });
  assert.equal(p.kb, 12);
  assert.equal(p.tb, 365);
  assert.equal(p.plan.feasible, true);
  assert.equal(p.plan.days, 104);
  assert.equal(p.windowStart, '2026-03-15');
  assert.equal(p.windowEnd, '2026-06-26');
  assert.equal(daysInclusive(p.windowStart, p.windowEnd), 104);
  assert.deepEqual(p.baselineKeys, KEYS);
  assert.ok(p.zeroRecurrenceDays > 103 && p.zeroRecurrenceDays < 104);
  assert.equal(p.weekly.reduce((s, w) => s + w.count, 0), 12);
});

test('a thin baseline cannot be sealed', () => {
  const few = EVENTS.slice(0, 2);
  const p = previewPlan({ events: few, baseline: BASE, fixDate: FIX });
  assert.equal(p.plan.feasible, false);
  assert.throws(() => buildSealBody({ baseline: BASE, fixDate: FIX, settleDays: 0, rule: DEFAULT_RULE, preview: p, sealedOn: '2026-02-20' }));
});

test('the seal records whether it came before the data', () => {
  const s = sealed('2026-02-20');
  assert.equal(s.sealedBeforeData, true);
  assert.equal(s.window.days, 104);
  assert.equal(s.plan.maxRecurrences, 0);
  assert.equal(s.baseline.keys.length, 12);
  assert.equal(sealed('2026-03-20').sealedBeforeData, false);
  // Sealing on the window's first day is already "after data".
  assert.equal(sealed('2026-03-15').sealedBeforeData, false);
});

test('evaluation before, during and after the window', () => {
  const s = sealed();
  const quiet = { baselineKeys: KEYS, windowEvents: [] };

  const before = evaluate(s, quiet, '2026-03-01');
  assert.equal(before.phase, 'WAITING');
  assert.equal(before.daysUntilStart, 14);
  assert.equal(before.result, null);

  const mid = evaluate(s, quiet, '2026-04-14');
  assert.equal(mid.phase, 'RUNNING');
  assert.equal(mid.elapsedDays, 31);
  assert.equal(mid.daysLeft, 73);
  assert.equal(mid.canStillPass, true);
  assert.equal(mid.result, null);

  const hit = evaluate(s, { baselineKeys: KEYS, windowEvents: [{ key: 'NC-20', date: '2026-04-01' }] }, '2026-04-14');
  assert.equal(hit.ka, 1);
  assert.equal(hit.canStillPass, false, 'the plan allowed no recurrence, so one ends the chance of EFFECTIVE');

  // Events outside the window (during the settle period) do not count.
  const settle = evaluate(s, { baselineKeys: KEYS, windowEvents: [{ key: 'NC-19', date: '2026-03-05' }] }, '2026-04-14');
  assert.equal(settle.ka, 0);

  const end = evaluate(s, quiet, '2026-06-27');
  assert.equal(end.phase, 'ENDED');
  assert.equal(end.result.verdict, VERDICTS.EFFECTIVE);

  // The last day of the window still counts as running.
  assert.equal(evaluate(s, quiet, '2026-06-26').phase, 'RUNNING');
});

test('recurrences at the end: one is inconclusive, six are not effective', () => {
  const s = sealed();
  const days = (n) => Array.from({ length: n }, (_, i) => ({ key: `NC-${30 + i}`, date: addDays('2026-03-20', 12 * i) }));
  const one = evaluate(s, { baselineKeys: KEYS, windowEvents: days(1) }, '2026-07-10');
  assert.equal(one.result.verdict, VERDICTS.INCONCLUSIVE);
  assert.ok(one.result.extraDaysIfQuiet > 0);
  assert.equal(one.result.verdict, verdict({ kb: 12, tb: 365, ka: 1, ta: 104 }, DEFAULT_RULE).verdict);
  const six = evaluate(s, { baselineKeys: KEYS, windowEvents: days(6) }, '2026-07-10');
  assert.equal(six.ka, 6);
  assert.equal(six.result.verdict, VERDICTS.NOT_EFFECTIVE);
});

test('a changed baseline voids the verdict and names the keys', () => {
  const s = sealed();
  const changed = KEYS.filter((k) => k !== 'NC-3').concat(['NC-99']);
  const e = evaluate(s, { baselineKeys: changed, windowEvents: [] }, '2026-06-27');
  assert.equal(e.result.verdict, VERDICTS.VOID);
  assert.deepEqual(e.integrity.removed, ['NC-3']);
  assert.deepEqual(e.integrity.added, ['NC-99']);
  assert.equal(diffKeys(['a', 'b'], ['b', 'a']).same, true);
});

test('extra days if quiet: zero when already effective, the flip point otherwise', () => {
  assert.equal(extraDaysIfQuiet({ kb: 12, tb: 365, ka: 0, ta: 104 }, DEFAULT_RULE), 0);
  assert.equal(extraDaysIfQuiet({ kb: 12, tb: 365, ka: 0, ta: 100 }, DEFAULT_RULE), 4);
  const extra = extraDaysIfQuiet({ kb: 12, tb: 365, ka: 1, ta: 104 }, DEFAULT_RULE);
  const ta = 104 + extra;
  assert.equal(verdict({ kb: 12, tb: 365, ka: 1, ta }, DEFAULT_RULE).verdict, VERDICTS.EFFECTIVE);
  assert.notEqual(verdict({ kb: 12, tb: 365, ka: 1, ta: ta - 1 }, DEFAULT_RULE).verdict, VERDICTS.EFFECTIVE);
  assert.equal(extraDaysIfQuiet({ kb: 2, tb: 365, ka: 0, ta: 100 }, DEFAULT_RULE), null);
});

test('the gate passes only on EFFECTIVE or an override', () => {
  const s = sealed();
  assert.equal(gateFor({ sealed: null }).state, 'NO_CHECK');
  assert.equal(gateFor({ sealed: null }).pass, false);
  assert.equal(gateFor({ sealed: s, evaluation: evaluate(s, { baselineKeys: KEYS, windowEvents: [] }, '2026-03-01') }).state, 'WAITING');
  const running = gateFor({ sealed: s, evaluation: evaluate(s, { baselineKeys: KEYS, windowEvents: [] }, '2026-04-14') });
  assert.equal(running.pass, false);
  assert.match(running.message, /2026-06-26/);
  assert.match(running.message, /day 31 of 104, 0 recurrences/);
  assert.equal(gateFor({ sealed: s, decided: { verdict: VERDICTS.EFFECTIVE } }).pass, true);
  const inc = gateFor({ sealed: s, decided: { verdict: VERDICTS.INCONCLUSIVE } });
  assert.equal(inc.pass, false);
  assert.match(inc.message, /INCONCLUSIVE/);
  assert.equal(gateFor({ sealed: s, decided: { verdict: VERDICTS.NOT_EFFECTIVE }, override: { by: 'QA manager' } }).pass, true);
});

test('weekly series counts and phases', () => {
  const ev = [{ key: 'a', date: '2026-03-02' }, { key: 'b', date: '2026-03-03' }, { key: 'c', date: '2026-03-20' }];
  const w = weeklySeries(ev, '2026-03-01', '2026-04-01', { fixDate: '2026-03-08', windowStart: '2026-03-15', today: '2026-03-25' });
  assert.equal(w[0].count, 2);
  assert.equal(w[0].phase, 'baseline');
  assert.equal(w[1].phase, 'settle');
  assert.equal(w[2].phase, 'window');
  assert.equal(w[2].count, 1);
  assert.equal(w[4].phase, 'future');
  assert.equal(w.length, 5);
});

test('monthly series colours each event by its own phase and stops at today', () => {
  const s = sealed();
  const ev = [...EVENTS, { key: 'NC-19', date: '2026-03-05' }, { key: 'NC-20', date: '2026-04-01' }, { key: 'NC-21', date: '2026-05-01' }];
  const m = monthlySeries(ev, { baseline: s.baseline, window: s.window, today: '2026-04-14' });
  const sum = (phase) => m.filter((r) => r.phase === phase).reduce((t, r) => t + r.count, 0);
  assert.equal(sum(PHASES.BASELINE), 12);
  assert.equal(sum(PHASES.SETTLE), 1);
  assert.equal(sum(PHASES.WINDOW), 1, 'the May event is after today and is left out');
  assert.equal(m[0].month, 'Mar 25');
  assert.equal(m[m.length - 1].month, 'Apr 26');
  assert.equal(new Set(m.map((r) => r.month)).size, 14);
});

test('state from the record chain: an extension after an inconclusive verdict reopens the check', () => {
  const s = sealed();
  const recs = [
    { seq: 1, kind: 'SEAL', body: s },
    { seq: 2, kind: 'VERDICT', body: { verdict: VERDICTS.INCONCLUSIVE } },
  ];
  const st1 = deriveState(recs);
  assert.equal(st1.decided.verdict, VERDICTS.INCONCLUSIVE);
  assert.equal(st1.afterData, false);
  const ext = extendTerms(s, 30);
  assert.equal(ext.window.end, addDays(s.window.end, 30));
  assert.equal(ext.window.days, 134);
  assert.equal(s.window.days, 104, 'the sealed terms are not mutated');
  recs.push({ seq: 3, kind: 'AMEND', body: { terms: ext, afterData: true, reason: 'extend' } });
  const st2 = deriveState(recs);
  assert.equal(st2.decided, null);
  assert.equal(st2.terms.window.days, 134);
  assert.equal(st2.afterData, true);
  assert.throws(() => extendTerms(s, 0));
});
