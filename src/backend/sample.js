// Loads the sample quality data into a project so the whole flow can be tried on a fresh site in two minutes.
import * as jira from './jira.js';
import * as store from './store.js';
import { clock } from './clock.js';
import { sealCheck } from './service.js';
import { UserError } from './errors.js';
import { SAMPLE_SCENARIOS, SAMPLE_PLAN, sampleEvents } from '../engine/sample-plan.js';
import { addDays } from '../engine/check.js';

function pickIssueType(types) {
  const usable = (types ?? []).filter((t) => !t.subtask);
  return usable.find((t) => t.name === 'Task') ?? usable.find((t) => t.name === 'Bug') ?? usable[0] ?? null;
}

function capaFields(proj, type, s, label, fixDate, sealByLoader) {
  const next = sealByLoader
    ? 'Holdfast sealed this CAPA\'s effectiveness check when the sample was loaded. Open the Effectiveness check panel to follow it.'
    : `Plan and seal the effectiveness check before the fix: open the Effectiveness check panel on this work item. Suggested metric: project = ${proj.key} AND labels = ${label}.`;
  return {
    fields: {
      project: { id: proj.id },
      issuetype: { id: type.id },
      summary: s.capa.summary,
      labels: ['holdfast-sample', 'capa'],
      description: jira.adf([
        [jira.bold('Problem: '), s.capa.problem],
        [jira.bold('Root cause: '), s.capa.cause],
        [jira.bold('Corrective action: '), `${s.capa.action} Takes effect ${fixDate}.`],
        [jira.bold('Effectiveness: '), next],
        ['Sample data created by Holdfast.'],
      ]),
    },
  };
}

function ncFields(proj, type, s, label, e) {
  return {
    fields: {
      project: { id: proj.id },
      issuetype: { id: type.id },
      summary: s.nc(e.lot),
      labels: ['holdfast-sample', label],
      description: jira.adf([[`Sample nonconformance created by Holdfast. Occurred on ${e.date}.`]]),
    },
  };
}

export async function loadSample({ project, accountId }) {
  if (!(await jira.canAdminProject(project.key))) throw new UserError('Only project admins can load sample data.');
  const prior = await store.getSample(project.id);
  if (prior?.state === 'LOADED') throw new UserError('Sample data is already loaded in this project.');
  const field = await jira.findOccurredOnField('app');
  if (!field) throw new UserError('Holdfast\'s "Occurred on" field is not ready yet. Wait a minute after installing, then try again.');
  const c = await clock();
  const proj = await jira.getProject('user', project.key);
  const type = pickIssueType(proj.issueTypes);
  if (!type) throw new UserError('This project has no work type Holdfast can create sample items with.');

  // A short run id keeps labels unique, so a retried load never mixes with a failed one.
  const run = Date.now().toString(36).slice(-4);
  const fixDate = addDays(c.today, SAMPLE_PLAN.fixInDays);
  await store.putSample(project.id, { state: 'LOADING', run, startedOn: c.today, by: accountId });

  const scenarios = SAMPLE_SCENARIOS.map((s) => ({ s, label: `${s.label}-${run}`, events: sampleEvents(s, c.today) }));
  const updates = [];
  for (const { s, label, events } of scenarios) {
    updates.push(capaFields(proj, type, s, label, fixDate, s.sealByLoader));
    for (const e of events) updates.push(ncFields(proj, type, s, label, e));
  }
  const created = [];
  for (let i = 0; i < updates.length; i += 50) {
    created.push(...await jira.createIssues('user', updates.slice(i, i + 50)));
  }
  if (created.length !== updates.length) throw new Error(`created ${created.length} of ${updates.length} sample work items`);

  let i = 0;
  const done = scenarios.map(({ s, label, events }) => {
    const capa = created[i];
    i += 1;
    const ncs = events.map((e) => {
      const c2 = created[i];
      i += 1;
      return { ...e, id: c2.id, key: c2.key };
    });
    return { s, label, capa, ncs };
  });
  await jira.setAppFieldValues(field.id, done.flatMap((d) => d.ncs.map((n) => ({ issueId: n.id, value: n.date }))));

  for (const { s, label, capa, ncs } of done) {
    const raw = {
      jql: `project = ${proj.key} AND labels = ${label}`,
      dateField: field.id,
      dateFieldName: field.name,
      fixDate,
      settleDays: SAMPLE_PLAN.settleDays,
      alpha: SAMPLE_PLAN.alpha,
      minReduction: SAMPLE_PLAN.minReduction,
      assumedRatio: SAMPLE_PLAN.assumedRatio,
    };
    const issue = { id: capa.id, key: capa.key, projectId: proj.id, projectKey: proj.key, summary: s.capa.summary };
    if (s.sealByLoader) {
      await sealCheck({ issue, raw, accountId, knownEvents: ncs.map((n) => ({ key: n.key, id: n.id, date: n.date })) });
    } else {
      await store.putSuggestion(capa.id, raw);
    }
  }
  const record = {
    state: 'LOADED',
    run,
    loadedOn: c.today,
    by: accountId,
    workItems: created.length,
    capas: done.map((d) => ({ key: d.capa.key, id: d.capa.id, scenario: d.s.id, sealed: d.s.sealByLoader, expected: d.s.expected })),
  };
  await store.putSample(project.id, record);
  return record;
}
