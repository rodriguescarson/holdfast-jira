// Rovo actions, also exposed as MCP tools. All are GET: they read and compute; sealing stays with a person in the
// panel. Inputs come from a model, so nothing here trusts them for authorization: Jira reads run as the user.
import * as jira from './jira.js';
import * as store from './store.js';
import { getCheckView, forAgent, previewCheck, REDUCTIONS } from './service.js';
import { naivePassChance, zeroRecurrenceDays } from '../engine/stats.js';
import { messageOf } from './errors.js';

const KEY_RE = /^[A-Z][A-Z0-9_]{0,254}-[1-9]\d*$/;
const PROJECT_RE = /^[A-Z][A-Z0-9_]{0,254}$/;

function issueRef(payload) {
  const typed = String(payload?.issueKey ?? '').trim().toUpperCase();
  if (KEY_RE.test(typed)) return typed;
  const ctx = payload?.context?.jira ?? {};
  if (typeof ctx.issueKey === 'string' && KEY_RE.test(ctx.issueKey)) return ctx.issueKey;
  if (ctx.issueId && /^\d+$/.test(String(ctx.issueId))) return String(ctx.issueId);
  return null;
}

export async function getCheck(payload) {
  try {
    const ref = issueRef(payload);
    if (!ref) return { error: 'Which CAPA work item? Give its key, for example QA-12.' };
    const issue = await jira.getIssue('user', ref);
    const view = await getCheckView({
      issue: { id: issue.id, key: issue.key, projectId: issue.project.id, projectKey: issue.project.key, summary: issue.summary },
      as: 'user',
    });
    return forAgent(view);
  } catch (err) {
    return { error: messageOf(err) };
  }
}

export async function listChecks(payload) {
  try {
    const typed = String(payload?.projectKey ?? '').trim().toUpperCase();
    const ctxKey = payload?.context?.jira?.projectKey;
    const key = PROJECT_RE.test(typed) ? typed : (typeof ctxKey === 'string' ? ctxKey : null);
    if (!key) return { error: 'Which project? Give its key, for example QA.' };
    const project = await jira.getProject('user', key);
    const checks = (await store.listSummaries(project.id)).filter((s) => !s.missing);
    return {
      project: project.key,
      count: checks.length,
      checks: checks
        .sort((a, b) => (a.window?.end ?? '').localeCompare(b.window?.end ?? ''))
        .map((s) => ({
          issueKey: s.issueKey,
          title: s.title,
          jql: s.jql,
          sealedOn: s.sealedOn,
          sealedBeforeData: s.sealedBeforeData,
          window: s.window,
          phase: s.phase,
          day: s.elapsedDays,
          // After a verdict, the count it was computed from.
          recurrences: s.ka,
          maxRecurrencesToPass: s.maxPassing,
          canStillPass: s.canStillPass,
          verdict: s.verdict,
          verdictOn: s.verdictOn ?? null,
          verdictUnderDemoClock: s.verdict && s.verdictDemoClockDays != null ? s.verdictDemoClockDays > 0 : null,
          overridden: s.overridden,
          afterData: s.afterData,
          baselineChanged: s.baselineChanged,
          gateOpen: s.gate?.pass ?? false,
          statusAsOf: s.updatedAt,
        })),
    };
  } catch (err) {
    return { error: messageOf(err) };
  }
}

export async function previewPlan(payload) {
  try {
    const field = await jira.findOccurredOnField('user').catch(() => null);
    const pctIn = Number(payload?.minReductionPercent ?? 50);
    const want = Number.isFinite(pctIn) ? pctIn / 100 : 0.5;
    const minReduction = REDUCTIONS.reduce((best, r) => (Math.abs(r - want) < Math.abs(best - want) ? r : best), REDUCTIONS[0]);
    const p = await previewCheck({
      jql: payload?.jql,
      fixDate: payload?.fixDate,
      settleDays: payload?.settleDays ?? 14,
      minReduction,
      dateField: field?.id ?? 'created',
      dateFieldName: field?.name ?? 'Created',
    }, { as: 'user' });
    return {
      proposalOnly: 'Nothing was saved. A person seals a plan in the Holdfast panel on the CAPA.',
      metric: { jql: p.plan.jql, dateField: p.plan.dateFieldName },
      baseline: { start: p.plan.baseline.start, end: p.plan.baseline.end, events: p.kb, days: p.tb, ratePerYear: Number(p.ratePerYear.toFixed(2)) },
      rule: { alpha: p.plan.rule.alpha, minReductionPercent: Math.round(minReduction * 100) },
      feasible: p.feasible,
      reason: p.reason,
      window: p.window,
      maxRecurrencesToPass: p.maxRecurrences,
      naive90DayCheckFalsePassPercent: Number((p.naive90PassChance * 100).toFixed(1)),
      zeroRecurrenceDaysNeeded: p.zeroRecurrenceDays === null ? null : Math.ceil(p.zeroRecurrenceDays),
      matchedWorkItems: p.matched,
      datedByCreatedBecauseBlank: p.fallbacks,
      today: p.clock.today,
    };
  } catch (err) {
    return { error: messageOf(err) };
  }
}

export function falsePass(payload) {
  const perYear = Number(payload?.eventsPerYear);
  const days = Number(payload?.days);
  if (!(perYear > 0 && perYear <= 10000)) return { error: 'eventsPerYear must be a positive number.' };
  if (!(Number.isInteger(days) && days >= 1 && days <= 3650)) return { error: 'days must be a whole number from 1 to 3650.' };
  const chance = naivePassChance({ kb: perYear, tb: 365 }, days);
  const needed = zeroRecurrenceDays({ kb: perYear, tb: 365 }, 0.05);
  return {
    eventsPerYear: perYear,
    proposedCheckDays: days,
    passesByLuckPercent: Number((chance * 100).toFixed(1)),
    meaning: `If the fix changed nothing, a defect seen ${perYear} times a year still shows zero recurrences in ${days} days ${(chance * 100).toFixed(1)}% of the time.`,
    zeroRecurrenceDaysNeededAtAlpha05: Math.ceil(needed),
    assumes: 'Events arrive at a steady rate (Poisson) and the year before the fix is the baseline.',
  };
}
