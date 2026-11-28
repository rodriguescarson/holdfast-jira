// Loads the sample quality data into a project so the whole flow can be tried on a fresh site in two minutes.
//
// The load runs in short steps: the page calls loadSample until it reads LOADED. Forge stops a UI call after 25
// seconds, and creating all 45 work items in one bulk call took about 20 on a demo site (Nov 26, 2026). Each call
// creates at most CHUNK work items, or seals the checks at the end. Progress lives in `sample:<projectId>`; a claim
// per step keeps two callers from creating the same items twice.
import * as jira from './jira.js';
import * as store from './store.js';
import { clock } from './clock.js';
import { sealCheck } from './service.js';
import { UserError, messageOf } from './errors.js';
import { SAMPLE_SCENARIOS, SAMPLE_PLAN, sampleEvents } from '../engine/sample-plan.js';
import { addDays } from '../engine/check.js';

export const CHUNK = 15;
// A load that has not moved for this long was abandoned (its call timed out or the page closed); the next click
// starts a new run with new labels, so the new sample never mixes with the old items.
export const STALE_MS = 3 * 60 * 1000;

function pickIssueType(types) {
  const usable = (types ?? []).filter((t) => !t.subtask);
  return usable.find((t) => t.name === 'Task') ?? usable.find((t) => t.name === 'Bug') ?? usable[0] ?? null;
}

// The scenarios and their events, rebuilt the same way on every step from the run's start date.
function scenariosOf(st) {
  return SAMPLE_SCENARIOS.map((s) => ({ s, label: `${s.label}-${st.run}`, events: sampleEvents(s, st.startedOn) }));
}

// One entry per work item, in creation order: each CAPA, then its nonconformances.
function specsOf(scenarios) {
  return scenarios.flatMap((sc, si) => [{ si, kind: 'capa' }, ...sc.events.map((e) => ({ si, kind: 'nc', e }))]);
}

function capaFields(st, s, label) {
  const next = s.sealByLoader
    ? 'Holdfast sealed this CAPA\'s effectiveness check when the sample was loaded. Open the Effectiveness check panel to follow it.'
    : `Plan and seal the effectiveness check before the fix: open the Effectiveness check panel on this work item. Suggested metric: project = ${st.project.key} AND labels = ${label}.`;
  return {
    fields: {
      project: { id: st.project.id },
      issuetype: { id: st.typeId },
      summary: s.capa.summary,
      labels: ['holdfast-sample', 'capa'],
      description: jira.adf([
        [jira.bold('Problem: '), s.capa.problem],
        [jira.bold('Root cause: '), s.capa.cause],
        [jira.bold('Corrective action: '), `${s.capa.action} Takes effect ${st.fixDate}.`],
        [jira.bold('Effectiveness: '), next],
        ['Sample data created by Holdfast.'],
      ]),
    },
  };
}

function ncFields(st, s, label, e) {
  return {
    fields: {
      project: { id: st.project.id },
      issuetype: { id: st.typeId },
      summary: s.nc(e.lot),
      labels: ['holdfast-sample', label],
      description: jira.adf([[`Sample nonconformance created by Holdfast. Occurred on ${e.date}.`]]),
    },
  };
}

const progress = (st, busy = false) => ({ state: 'LOADING', created: st.created.length, total: st.total, busy });

export const TEAM_MANAGED_MESSAGE = 'The sample needs a company-managed space. A team-managed space keeps only its own '
  + 'fields, so Jira would drop the sample\'s Occurred on dates here. Create a company-managed space (Create space, '
  + 'pick a template, then set How your space is managed to Company-managed) and load the sample there.';

async function startRun(project, accountId) {
  const proj = await jira.getProject('user', project.key);
  if (jira.isTeamManaged(proj)) throw new UserError(TEAM_MANAGED_MESSAGE);
  const field = await jira.findOccurredOnField('app');
  if (!field) throw new UserError('Holdfast\'s "Occurred on" field is not ready yet. Wait a minute after installing, then try again.');
  const c = await clock();
  const type = pickIssueType(proj.issueTypes);
  if (!type) throw new UserError('This project has no work type Holdfast can create sample items with.');
  const now = Date.now();
  const st = {
    state: 'LOADING',
    // A short run id keeps labels unique, so a restarted load never mixes with an abandoned one.
    run: now.toString(36).slice(-4) + Math.floor(Math.random() * 36).toString(36),
    by: accountId,
    startedOn: c.today,
    fixDate: addDays(c.today, SAMPLE_PLAN.fixInDays),
    project: { id: String(proj.id), key: proj.key },
    typeId: String(type.id),
    field: { id: field.id, name: field.name },
    created: [],
    total: 0,
    updatedAt: now,
  };
  st.total = specsOf(scenariosOf(st)).length;
  await store.putSample(project.id, st);
  return st;
}

async function createNext(projectId, st) {
  const scenarios = scenariosOf(st);
  const batch = specsOf(scenarios).slice(st.created.length, st.created.length + CHUNK);
  const updates = batch.map((spec) => {
    const { s, label } = scenarios[spec.si];
    return spec.kind === 'capa' ? capaFields(st, s, label) : ncFields(st, s, label, spec.e);
  });
  const created = await jira.createIssues('user', updates);
  if (created.length !== batch.length) throw new Error(`created ${created.length} of ${batch.length} sample work items`);
  const values = batch.flatMap((spec, i) => (spec.kind === 'nc' ? [{ issueId: created[i].id, value: spec.e.date }] : []));
  if (values.length) await jira.setAppFieldValues(st.field.id, values);
  const next = { ...st, created: [...st.created, ...created.map((x) => ({ id: String(x.id), key: x.key }))], updatedAt: Date.now() };
  await store.putSample(projectId, next);
  return progress(next);
}

async function sealAll(projectId, st, accountId) {
  const scenarios = scenariosOf(st);
  const items = specsOf(scenarios).map((spec, i) => ({ ...spec, ...st.created[i] }));
  const capas = [];
  for (const [si, { s, label }] of scenarios.entries()) {
    const capa = items.find((x) => x.si === si && x.kind === 'capa');
    const ncs = items.filter((x) => x.si === si && x.kind === 'nc').map((x) => ({ key: x.key, id: x.id, date: x.e.date }));
    const raw = {
      jql: `project = ${st.project.key} AND labels = ${label}`,
      dateField: st.field.id,
      dateFieldName: st.field.name,
      fixDate: st.fixDate,
      settleDays: SAMPLE_PLAN.settleDays,
      alpha: SAMPLE_PLAN.alpha,
      minReduction: SAMPLE_PLAN.minReduction,
      assumedRatio: SAMPLE_PLAN.assumedRatio,
    };
    const issue = { id: capa.id, key: capa.key, projectId: st.project.id, projectKey: st.project.key, summary: s.capa.summary };
    if (s.sealByLoader) {
      await sealCheck({ issue, raw, accountId, knownEvents: ncs });
    } else {
      await store.putSuggestion(capa.id, raw);
    }
    capas.push({ key: capa.key, id: capa.id, scenario: s.id, sealed: s.sealByLoader, expected: s.expected });
  }
  const record = { state: 'LOADED', run: st.run, loadedOn: st.startedOn, by: st.by, workItems: st.total, capas };
  await store.putSample(projectId, record);
  return record;
}

// One step of the load. Returns { state: 'LOADING', created, total, busy } until the last step returns the LOADED
// record. `busy` means another caller holds this step; call again shortly.
export async function loadSample({ project, accountId }) {
  if (!(await jira.canAdminProject(project.key))) throw new UserError('Only project admins or Jira admins can load sample data.');
  let st = await store.getSample(project.id);
  if (st?.state === 'LOADED') throw new UserError('Sample data is already loaded in this project.');
  const abandoned = st?.state === 'LOADING' && Date.now() - (st.updatedAt ?? 0) > STALE_MS;
  if (!st || st.state !== 'LOADING' || abandoned) st = await startRun(project, accountId);

  const step = st.created.length < st.total ? `c${st.created.length}` : 'seal';
  if (!(await store.claim(`sample:${project.id}:${st.run}:${step}`))) return progress(st, true);
  try {
    return step === 'seal' ? await sealAll(project.id, st, accountId) : await createNext(project.id, st);
  } catch (err) {
    await store.putSample(project.id, { ...st, state: 'FAILED', error: messageOf(err), updatedAt: Date.now() });
    throw err;
  }
}
