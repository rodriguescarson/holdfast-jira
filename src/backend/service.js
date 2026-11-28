// Holdfast's use cases: plan, seal, evaluate, issue verdicts, override, extend, and answer the closure gate.
// The statistics and the record format live in ../engine (pure, unit-tested); this file adds Jira and storage.
import {
  previewPlan, buildSealBody, evaluate, gateFor, deriveState, extendTerms, monthlySeries, defaultBaseline, eventsIn,
  isIsoDate, toDay, VERDICTS,
} from '../engine/check.js';
import { makeRecord, verifyChain } from '../engine/canonical.js';
import { naivePassChance, zeroRecurrenceDays } from '../engine/stats.js';
import * as store from './store.js';
import * as jira from './jira.js';
import { clock } from './clock.js';
import { UserError } from './errors.js';

export const ALPHAS = [0.01, 0.05, 0.1];
export const REDUCTIONS = [0.3, 0.5, 0.75, 0.9];
export const EFFECTS = [0, 0.25, 0.5];
export const SETTLE_DEFAULT = 14;

// JSON-safe copy: non-finite numbers become null, so what is hashed is exactly what is stored.
export const finite = (obj) => JSON.parse(JSON.stringify(obj, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v)));

function toInt(v, min, max, label) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new UserError(`${label} must be a whole number from ${min} to ${max}.`);
  return n;
}
function oneOf(v, allowed, label) {
  const hit = allowed.find((a) => Math.abs(a - Number(v)) < 1e-9);
  if (hit === undefined) throw new UserError(`${label} must be one of ${allowed.join(', ')}.`);
  return hit;
}

// Validate a plan request (from the panel or from Rovo). The baseline ends the day before the earlier of the fix
// date and today, so it never reaches into days that have not happened.
export function parsePlanInput(raw = {}, today) {
  const jql = String(raw.jql ?? '').trim();
  if (!jql) throw new UserError('Enter the JQL that finds the nonconformances this CAPA should prevent.');
  if (jql.length > 2000) throw new UserError('The JQL is longer than 2,000 characters.');
  const dateField = String(raw.dateField ?? 'created');
  if (!jira.isDateFieldId(dateField)) throw new UserError('Pick the date field from the list.');
  const fixDate = String(raw.fixDate ?? '');
  if (!isIsoDate(fixDate)) throw new UserError('Enter the date the fix takes effect.');
  if (Math.abs(toDay(fixDate) - toDay(today)) > 730) throw new UserError('The fix date must be within two years of today.');
  const settleDays = toInt(raw.settleDays ?? SETTLE_DEFAULT, 0, 180, 'Settle days');
  const baselineDays = toInt(raw.baselineDays ?? 365, 90, 1095, 'Baseline days');
  const alpha = oneOf(raw.alpha ?? 0.05, ALPHAS, 'Significance');
  const minReduction = oneOf(raw.minReduction ?? 0.5, REDUCTIONS, 'Required reduction');
  const assumedRatio = oneOf(raw.assumedRatio ?? 0, EFFECTS, 'Expected effect');
  if (assumedRatio >= 1 - minReduction) {
    throw new UserError('The expected effect must be stronger than the required reduction, or no window can show it.');
  }
  const anchor = toDay(fixDate) < toDay(today) ? fixDate : today;
  return {
    jql,
    dateField,
    dateFieldName: String(raw.dateFieldName ?? dateField).slice(0, 100),
    fixDate,
    settleDays,
    baselineDays,
    rule: { alpha, minReduction, minBaselineEvents: 3 },
    assumedRatio,
    power: 0.8,
    baseline: defaultBaseline(anchor, baselineDays),
  };
}

function planFor(p, events, today) {
  return previewPlan({
    events, baseline: p.baseline, fixDate: p.fixDate, settleDays: p.settleDays, rule: p.rule,
    assumedRatio: p.assumedRatio, power: p.power, today,
  });
}

export async function previewCheck(raw, { as = 'user' } = {}) {
  const c = await clock();
  const p = parsePlanInput(raw, c.today);
  const fetched = await jira.searchEvents(as, p.jql, p.dateField);
  const pv = planFor(p, fetched.events, c.today);
  const window = pv.windowEnd ? { start: pv.windowStart, end: pv.windowEnd, days: pv.plan.days } : null;
  return finite({
    plan: p,
    kb: pv.kb,
    tb: pv.tb,
    ratePerYear: pv.ratePerYear,
    feasible: pv.plan.feasible,
    reason: pv.plan.reason ?? null,
    windowStart: pv.windowStart,
    window,
    maxRecurrences: pv.plan.maxRecurrences ?? null,
    power: pv.plan.power ?? null,
    zeroRecurrenceDays: pv.zeroRecurrenceDays,
    naive90PassChance: pv.naive90PassChance,
    sealedBeforeData: toDay(c.today) < toDay(pv.windowStart),
    matched: fetched.events.length,
    fallbacks: fetched.fallbacks,
    capped: fetched.capped,
    chart: monthlySeries(fetched.events, { baseline: p.baseline, window, today: c.today }),
    clock: c,
  });
}

const evaluateTerms = (terms, events, today) => evaluate(
  terms,
  { baselineKeys: eventsIn(events, terms.baseline.start, terms.baseline.end).map((e) => e.key), windowEvents: events },
  today,
);

async function postComment(issueIdOrKey, doc) {
  try {
    await jira.addComment('app', issueIdOrKey, doc);
  } catch (err) {
    console.error(`holdfast: comment on ${issueIdOrKey} failed: ${err.message}`);
  }
}

const pct = (x) => `${Math.round(x * 100)}%`;
const short = (hash) => `${hash.slice(0, 12)}…${hash.slice(-4)}`;

function sealComment(body, record) {
  const { metric, baseline, window, rule, plan } = body;
  return jira.adf([
    [jira.bold('Holdfast sealed the effectiveness check for this CAPA.'),
      body.sealedBeforeData ? ' It was sealed before any watch-window data existed.' : ' It was sealed after the watch window had started (marked "after data").'],
    ['Metric: ', jira.code(metric.jql), ` dated by ${metric.dateFieldName}.`],
    [`Baseline: ${baseline.events} events from ${baseline.start} to ${baseline.end} (${baseline.days} days).`],
    [`Watch window: ${window.start} to ${window.end} (${window.days} days). The fix passes with at most ${plan.maxRecurrences} recurrence${plan.maxRecurrences === 1 ? '' : 's'}: at least ${pct(rule.minReduction)} fewer, alpha ${rule.alpha}.`],
    ['Record 1, hash ', jira.code(record.hash), body.demoClockDays ? ` (demo clock +${body.demoClockDays} days).` : '.'],
  ]);
}

const VERDICT_TEXT = { EFFECTIVE: 'EFFECTIVE', NOT_EFFECTIVE: 'NOT EFFECTIVE', INCONCLUSIVE: 'INCONCLUSIVE', VOID: 'VOID' };

function verdictComment(body, record) {
  const words = VERDICT_TEXT[body.verdict];
  return jira.adf([
    [jira.bold(`Holdfast verdict: ${words}.`), ` ${body.reason.charAt(0).toUpperCase()}${body.reason.slice(1)}.`],
    [`Watch window ${body.window.start} to ${body.window.end}: ${body.counts.ka} recurrence${body.counts.ka === 1 ? '' : 's'}; baseline ${body.counts.kb} in ${body.counts.tb} days.`],
    body.extraDaysIfQuiet ? [`If nothing else recurs, ${body.extraDaysIfQuiet} more days would be needed; an extension is recorded as an amendment after data.`] : null,
    [`Computed by code from the sealed rule on ${body.evaluatedOn}. Record ${record.seq}, hash `, jira.code(record.hash), body.demoClockDays ? ` (demo clock +${body.demoClockDays} days).` : '.'],
  ].filter(Boolean));
}

function overrideComment(body, record) {
  return jira.adf([
    [jira.bold(`Holdfast override recorded by a ${body.role ?? 'project admin'}.`), ' Closure is now allowed by override, not by evidence.'],
    [`Reason: ${body.reason}`],
    [`Verdict at the time: ${VERDICT_TEXT[body.verdictAtOverride] ?? 'none yet'}. Record ${record.seq}, hash `, jira.code(record.hash), '.'],
  ]);
}

function amendComment(body, record) {
  return jira.adf([
    [jira.bold('Holdfast amendment, after data.'), ` ${body.change}.`],
    [`Reason: ${body.reason}`],
    ['Extending a window after seeing the result raises the false-pass risk; this amendment stays on the record. Record ',
      `${record.seq}, hash `, jira.code(record.hash), '.'],
  ]);
}

function recordSummary(r) {
  switch (r.kind) {
    case 'SEAL': return `Sealed: watch ${r.body.window.start} to ${r.body.window.end}; pass with at most ${r.body.plan.maxRecurrences}`;
    case 'VERDICT': return `Verdict ${r.body.verdict}: ${r.body.counts.ka} recurrences in ${r.body.counts.ta} days`;
    case 'AMEND': return `Amendment${r.body.afterData ? ' (after data)' : ''}: ${r.body.change}`;
    case 'OVERRIDE': return `Override: ${r.body.reason}`;
    default: return r.kind;
  }
}
const brief = (r) => ({
  seq: r.seq, kind: r.kind, author: r.author, createdAt: r.createdAt, hash: r.hash, prevHash: r.prevHash,
  summary: recordSummary(r), demoClockDays: r.body?.demoClockDays ?? 0,
});

async function appendAfter(issueId, records, kind, body, author) {
  const record = makeRecord({
    checkId: issueId, kind, body: finite(body), author, createdAt: new Date().toISOString(), prev: records.at(-1),
  });
  await store.appendRecord(issueId, record);
  return record;
}

async function writeSummary(issue, st, evaluation, gate, c) {
  const t = st.terms;
  // Once a verdict is recorded, the list shows the evidence it counted, not today's: the demo clock can move back
  // to before the window, and a late report shows as drift in the panel instead.
  const d = st.decided;
  await store.putSummary(issue.id, finite({
    issueId: issue.id,
    issueKey: issue.key,
    projectId: issue.projectId,
    projectKey: issue.projectKey,
    title: issue.summary ?? null,
    jql: t.metric.jql,
    sealedOn: t.sealedOn,
    sealedBy: st.seal.author,
    sealedBeforeData: t.sealedBeforeData,
    afterData: st.afterData,
    baseline: { start: t.baseline.start, end: t.baseline.end, events: t.baseline.events, days: t.baseline.days },
    window: t.window,
    maxPassing: evaluation.maxPassing,
    phase: d ? 'DECIDED' : evaluation.phase,
    elapsedDays: d ? d.counts?.ta ?? evaluation.elapsedDays : evaluation.elapsedDays,
    windowDays: evaluation.windowDays,
    ka: d ? d.counts?.ka ?? evaluation.ka : evaluation.ka,
    canStillPass: d ? null : evaluation.canStillPass,
    baselineChanged: !evaluation.integrity.same,
    verdict: d?.verdict ?? null,
    verdictOn: d?.evaluatedOn ?? null,
    verdictDemoClockDays: d ? d.demoClockDays ?? 0 : null,
    overridden: Boolean(st.override),
    gate,
    demoClockDays: c.demoDays,
    updatedAt: new Date().toISOString(),
  }));
}

// Seal a plan on a CAPA. The plan is recomputed here from Jira, never taken from the browser.
export async function sealCheck({ issue, raw, accountId, as = 'user', knownEvents = null }) {
  const c = await clock();
  if ((await store.getRecords(issue.id)).length) {
    throw new UserError('This work item already has a sealed check. Changes are made by amendment.');
  }
  const p = parsePlanInput(raw, c.today);
  const fetched = knownEvents
    ? { events: knownEvents, fallbacks: 0, capped: false }
    : await jira.searchEvents(as, p.jql, p.dateField);
  if (fetched.capped) {
    throw new UserError('The JQL matches more than 5,000 work items. Narrow it to the nonconformances this CAPA addresses.');
  }
  const pv = planFor(p, fetched.events, c.today);
  if (!pv.plan.feasible) throw new UserError(`This plan cannot be sealed: ${pv.plan.reason}.`);
  const body = buildSealBody({
    capa: { id: issue.id, key: issue.key },
    metric: { jql: p.jql, dateField: p.dateField, dateFieldName: p.dateFieldName },
    baseline: p.baseline,
    fixDate: p.fixDate,
    settleDays: p.settleDays,
    rule: p.rule,
    assumedRatio: p.assumedRatio,
    power: p.power,
    preview: pv,
    sealedOn: c.today,
  });
  body.demoClockDays = c.demoDays;
  body.fallbackDatesAtSeal = fetched.fallbacks;
  const record = await appendAfter(issue.id, [], 'SEAL', body, accountId);
  const st = deriveState([record]);
  const evaluation = evaluateTerms(st.terms, fetched.events, c.today);
  await writeSummary(issue, st, evaluation, gateFor({ sealed: st.terms, evaluation }), c);
  await postComment(issue.id, sealComment(record.body, record));
  return record;
}

// When the window has ended and no verdict is recorded, compute it as the app (the same data the daily run sees)
// and append it. Safe to call from several places at once: the record's key can only be written once.
async function finalizeIfDue(issue, c) {
  const records = await store.getRecords(issue.id);
  if (!records.length) return { records, finalized: false };
  const st = deriveState(records);
  if (st.decided || toDay(c.today) <= toDay(st.terms.window.end)) return { records, finalized: false };
  const fetched = await jira.searchEvents('app', st.terms.metric.jql, st.terms.metric.dateField);
  const e = evaluateTerms(st.terms, fetched.events, c.today);
  const r = e.result;
  const body = {
    verdict: r.verdict,
    reason: r.reason,
    counts: { kb: r.kb, tb: r.tb, ka: r.ka, ta: r.ta },
    maxPassing: e.maxPassing,
    ratio: r.ratio ?? null,
    pReduction: r.pReduction ?? null,
    pShortfall: r.pShortfall ?? null,
    extraDaysIfQuiet: r.extraDaysIfQuiet ?? null,
    recurrences: e.recurrences,
    integrity: e.integrity,
    window: st.terms.window,
    afterData: st.afterData,
    evaluatedOn: c.today,
    demoClockDays: c.demoDays,
  };
  let record;
  try {
    record = await appendAfter(issue.id, records, 'VERDICT', body, 'holdfast');
  } catch (err) {
    if (err instanceof store.ConflictError) return { records: await store.getRecords(issue.id), finalized: false };
    throw err;
  }
  await postComment(issue.id, verdictComment(record.body, record));
  return { records: [...records, record], finalized: true };
}

// Everything the issue panel and the Rovo actions need about one CAPA's check.
export async function getCheckView({ issue: given, as = 'user' }) {
  // A panel's context carries no summary. Read it, so the project list keeps showing the CAPA's title.
  const issue = given.summary === undefined
    ? { ...given, summary: (await jira.getIssue(as, given.id).catch(() => null))?.summary }
    : given;
  const c = await clock();
  const { records } = await finalizeIfDue(issue, c);
  if (!records.length) {
    return { state: 'NONE', clock: c, issue, suggestion: (await store.getSuggestion(issue.id)) ?? null };
  }
  const st = deriveState(records);
  const chain = verifyChain(records);
  const fetched = await jira.searchEvents(as, st.terms.metric.jql, st.terms.metric.dateField);
  const evaluation = evaluateTerms(st.terms, fetched.events, c.today);
  const gate = chain.ok
    ? gateFor({ sealed: st.terms, evaluation, decided: st.decided, override: st.override })
    : { pass: false, state: 'BROKEN', message: `Holdfast: the record chain does not verify at record ${chain.brokenAt} (${chain.reason}).` };
  // A recorded verdict stands. If today's data would read differently (a late-logged recurrence, an edited date),
  // that is reported as drift for a person to look at; it never rewrites the verdict.
  let drift = null;
  if (st.decided && evaluation.result && (evaluation.result.verdict !== st.decided.verdict
    || evaluation.ka !== st.decided.counts?.ka || !evaluation.integrity.same)) {
    drift = { verdictNow: evaluation.result.verdict, kaNow: evaluation.ka, integrity: evaluation.integrity };
  }
  await writeSummary(issue, st, evaluation, gate, c);
  const { result, ...live } = evaluation;
  return finite({
    state: st.decided ? 'DECIDED' : 'SEALED',
    clock: c,
    issue,
    terms: st.terms,
    seal: { by: st.seal.author, at: st.seal.createdAt, hash: st.seal.hash },
    decided: st.decided,
    decidedRecord: st.decidedRecord ? brief(st.decidedRecord) : null,
    override: st.override ? { ...st.override, by: records.find((r) => r.kind === 'OVERRIDE')?.author } : null,
    amendments: st.amendments.map(brief),
    afterData: st.afterData,
    evaluation: live,
    gate,
    chain,
    records: records.map(brief),
    chart: monthlySeries(fetched.events, { baseline: st.terms.baseline, window: st.terms.window, today: c.today }),
    fallbacks: fetched.fallbacks,
    drift,
  });
}

export async function overrideCheck({ issue, accountId, reason }) {
  const text = String(reason ?? '').trim();
  if (text.length < 20) throw new UserError('Give a reason of at least 20 characters. It is sealed into the record and shown to auditors.');
  const role = await jira.adminRole(issue.projectKey);
  if (!role) throw new UserError('Only project admins or Jira admins can record an override.');
  const c = await clock();
  const records = await store.getRecords(issue.id);
  if (!records.length) throw new UserError('There is no sealed check to override.');
  const st = deriveState(records);
  if (st.override) throw new UserError('An override is already recorded for this check.');
  const record = await appendAfter(issue.id, records, 'OVERRIDE', {
    reason: text.slice(0, 2000),
    role,
    verdictAtOverride: st.decided?.verdict ?? null,
    overriddenOn: c.today,
    demoClockDays: c.demoDays,
  }, accountId);
  await postComment(issue.id, overrideComment(record.body, record));
  return record;
}

export async function extendCheck({ issue, accountId, days, reason }) {
  const n = toInt(days, 1, 730, 'Extra days');
  const text = String(reason ?? '').trim();
  if (text.length < 10) throw new UserError('Give a reason of at least 10 characters for the extension.');
  if (!(await jira.canAdminProject(issue.projectKey))) throw new UserError('Only project admins or Jira admins can extend a sealed window.');
  const c = await clock();
  const records = await store.getRecords(issue.id);
  const st = deriveState(records);
  if (st.decided?.verdict !== VERDICTS.INCONCLUSIVE) throw new UserError('Only an INCONCLUSIVE check can be extended.');
  if (st.override) throw new UserError('This check was closed by override; it cannot be extended.');
  const terms = extendTerms(st.terms, n);
  const record = await appendAfter(issue.id, records, 'AMEND', {
    terms,
    afterData: true,
    change: `Watch window extended by ${n} days to ${terms.window.end}`,
    reason: text.slice(0, 2000),
    amendedOn: c.today,
    demoClockDays: c.demoDays,
  }, accountId);
  await postComment(issue.id, amendComment(record.body, record));
  return record;
}

// The gate guards CAPAs: a work item with a sealed check, of a work type named CAPA, or labelled capa. Other work
// items in the same workflow (the nonconformances, say) pass.
export function isCapa(issue) {
  return /\bcapa\b/i.test(issue.type ?? '') || (issue.labels ?? []).some((l) => String(l).toLowerCase() === 'capa');
}

// The workflow validator's answer. Read-only and fail-closed; it reads Holdfast's own records, not an issue field.
export async function gateForIssue(issueKey) {
  const issue = await jira.getIssue('app', issueKey);
  const records = await store.getRecords(issue.id);
  if (!records.length) {
    if (!isCapa(issue)) {
      return { pass: true, state: 'NOT_A_CAPA', message: 'Holdfast: not a CAPA (no CAPA work type, no capa label, no sealed check), so the gate does not apply.' };
    }
    return gateFor({ sealed: null });
  }
  const chain = verifyChain(records);
  if (!chain.ok) {
    return { pass: false, state: 'BROKEN', message: `Holdfast: this check's record chain does not verify (record ${chain.brokenAt}: ${chain.reason}). Closure stays blocked until it is investigated.` };
  }
  const st = deriveState(records);
  if (st.override || st.decided) return gateFor({ sealed: st.terms, decided: st.decided, override: st.override });
  const c = await clock();
  if (toDay(c.today) > toDay(st.terms.window.end)) {
    return { pass: false, state: 'AWAITING_VERDICT', message: `Holdfast: the watch window ended on ${st.terms.window.end}; the verdict is issued by the daily run (or Run evaluation now on the project page).` };
  }
  const s = await store.getSummary(issue.id);
  const evaluation = s ? { phase: s.phase, elapsedDays: s.elapsedDays, windowDays: s.windowDays, ka: s.ka } : null;
  return gateFor({ sealed: st.terms, evaluation });
}

// The daily run (and "Run evaluation now"): issue due verdicts and refresh every open check's cached status.
export async function runEvaluation({ projectId = null } = {}) {
  const c = await clock();
  const summaries = await store.listSummaries(projectId);
  const out = { finalized: 0, refreshed: 0, failed: 0, missing: 0, today: c.today };
  for (const s of summaries) {
    if (s.verdict || s.missing) continue;
    const issue = { id: s.issueId, key: s.issueKey, projectId: s.projectId, projectKey: s.projectKey, summary: s.title };
    try {
      // A CAPA deleted since it was sealed (or its project moved to the trash): mark it once and stop evaluating it
      // every day. Its records stay; opening its panel after a restore rewrites the summary and brings it back.
      try {
        const live = await jira.getIssue('app', s.issueId);
        issue.summary = live.summary || s.title;
      } catch (err) {
        if (err.status !== 404) throw err;
        await store.putSummary(s.issueId, { ...s, missing: true, missingSince: c.today });
        out.missing += 1;
        continue;
      }
      const { records, finalized } = await finalizeIfDue(issue, c);
      if (finalized) out.finalized += 1;
      const st = deriveState(records);
      const fetched = await jira.searchEvents('app', st.terms.metric.jql, st.terms.metric.dateField);
      const evaluation = evaluateTerms(st.terms, fetched.events, c.today);
      await writeSummary(issue, st, evaluation, gateFor({ sealed: st.terms, evaluation, decided: st.decided, override: st.override }), c);
      out.refreshed += 1;
    } catch (err) {
      out.failed += 1;
      console.error(`holdfast: evaluation of ${s.issueKey} failed: ${err.message}`);
    }
  }
  return out;
}

export function falsePassTable(alpha = 0.05) {
  return [2, 4, 6, 12, 24].map((perYear) => ({
    perYear,
    naive90: naivePassChance({ kb: perYear, tb: 365 }, 90),
    zeroDays: Math.ceil(zeroRecurrenceDays({ kb: perYear, tb: 365 }, alpha)),
  }));
}

export async function getProjectView({ project }) {
  const c = await clock();
  const [checks, sample, isAdmin, isProjectAdmin, proj] = await Promise.all([
    store.listSummaries(project.id).then((all) => all.filter((s) => !s.missing)),
    store.getSample(project.id),
    jira.isJiraAdmin().catch(() => false),
    jira.canAdminProject(project.key).catch(() => false),
    jira.getProject('user', project.key).catch(() => null),
  ]);
  checks.sort((a, b) => (a.window?.end ?? '').localeCompare(b.window?.end ?? ''));
  const sampleView = sample
    ? {
        state: sample.state,
        run: sample.run,
        loadedOn: sample.loadedOn ?? null,
        capas: sample.capas ?? [],
        created: Array.isArray(sample.created) ? sample.created.length : sample.workItems ?? 0,
        total: sample.total ?? sample.workItems ?? 0,
        error: sample.error ?? null,
      }
    : null;
  return finite({
    clock: c, checks, sample: sampleView, isAdmin, isProjectAdmin, teamManaged: jira.isTeamManaged(proj), falsePass: falsePassTable(),
  });
}

// A compact, model-friendly view for Rovo and MCP clients.
export function forAgent(view) {
  if (view.state === 'NONE') {
    return {
      state: 'NONE',
      issueKey: view.issue.key,
      message: 'No effectiveness check is sealed on this work item. Without one, the Holdfast closure gate blocks closure.',
      suggestedPlan: view.suggestion ? { jql: view.suggestion.jql, fixDate: view.suggestion.fixDate } : null,
      today: view.clock.today,
      demoClockDays: view.clock.demoDays,
    };
  }
  const t = view.terms;
  const e = view.evaluation;
  return finite({
    state: view.state,
    issueKey: view.issue.key,
    sealedBy: view.seal.by,
    sealedOn: t.sealedOn,
    sealedBeforeData: t.sealedBeforeData,
    metric: t.metric,
    baseline: { ...t.baseline, keys: undefined, ratePerYear: Number(((t.baseline.events / t.baseline.days) * 365).toFixed(2)) },
    rule: { alpha: t.rule.alpha, minReductionPercent: Math.round(t.rule.minReduction * 100) },
    window: t.window,
    maxRecurrencesToPass: e.maxPassing,
    // A decided check's evidence is the verdict's own; live progress would describe today's data instead.
    progress: view.decided ? null : {
      phase: e.phase,
      day: e.elapsedDays,
      of: e.windowDays,
      daysLeft: e.daysLeft,
      recurrencesSoFar: e.recurrences,
      canStillPass: e.canStillPass,
    },
    verdict: view.decided ? {
      verdict: view.decided.verdict,
      reason: view.decided.reason,
      counts: view.decided.counts,
      recurrences: view.decided.recurrences ?? [],
      rateRatio: view.decided.ratio,
      extraDaysIfQuiet: view.decided.extraDaysIfQuiet,
      evaluatedOn: view.decided.evaluatedOn,
      demoClockDays: view.decided.demoClockDays,
    } : null,
    override: view.override,
    amendments: view.amendments.map((a) => ({ seq: a.seq, summary: a.summary, at: a.createdAt })),
    afterData: view.afterData,
    integrity: e.integrity,
    drift: view.drift,
    chain: { ok: view.chain.ok, records: view.chain.count, headHash: view.records.at(-1)?.hash },
    gate: { open: view.gate.pass, state: view.gate.state, message: view.gate.message },
    today: view.clock.today,
    demoClockDays: view.clock.demoDays,
  });
}
