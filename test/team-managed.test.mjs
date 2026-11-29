// A team-managed space keeps only its own fields, so Jira drops Holdfast's Occurred on values there without an
// error (seen on a fresh site, Nov 29, 2026). The sample refuses such a space before it creates anything, the
// project page says why, and the panel's plan form offers only date fields the space can hold.
// Run with: node --test --experimental-test-module-mocks "test/*.test.mjs"
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fakeKvs, fakeJira } from './fakes.mjs';

const kv = fakeKvs();
const jira = fakeJira();
mock.module('@forge/kvs', { namedExports: { kvs: kv.kvs, WhereConditions: kv.WhereConditions } });
mock.module('@forge/api', { defaultExport: jira.api, namedExports: { route: jira.route, ...jira.api } });

const { loadSample } = await import('../src/backend/sample.js');
const service = await import('../src/backend/service.js');
const store = await import('../src/backend/store.js');
const entry = await import('../src/index.js');

const PROJECT = { id: '10001', key: 'QA' };
const ME = 'acct-1';
// Calls the getPanel resolver the way Forge does, from a work item's context.
const panel = (issue) => entry.handler(
  { call: { functionKey: 'getPanel', payload: {} }, context: { extension: { issue: { id: issue.id, key: issue.key }, project: PROJECT } } },
  { principal: { accountId: ME } },
);

test('a company-managed space offers the sample and Holdfast\'s Occurred on field', async () => {
  jira.state.style = 'classic';
  const view = await service.getProjectView({ project: PROJECT });
  assert.equal(view.teamManaged, false);
  const res = await panel(jira.state.addIssue({ summary: 'CAPA in a company-managed space' }));
  assert.equal(res.ok, true, res.error);
  assert.equal(res.data.state, 'NONE');
  assert.equal(res.data.teamManaged, false);
  assert.ok(res.data.dateFields.some((f) => f.holdfast), 'Occurred on is offered');
});

test('in a team-managed space the sample refuses before it creates anything', async () => {
  jira.state.style = 'next-gen';
  const before = jira.state.issues.size;
  await assert.rejects(loadSample({ project: PROJECT, accountId: ME }), /needs a company-managed space/);
  assert.equal(jira.state.issues.size, before, 'no work items created');
  assert.ok(!(await store.getSample(PROJECT.id)), 'no load state stored, so a later load starts clean');
  const view = await service.getProjectView({ project: PROJECT });
  assert.equal(view.teamManaged, true);
  assert.equal(view.sample, null);
});

test('in a team-managed space the plan form leaves out Holdfast\'s Occurred on field', async () => {
  jira.state.style = 'next-gen';
  const res = await panel(jira.state.addIssue({ summary: 'CAPA in a team-managed space' }));
  assert.equal(res.ok, true, res.error);
  assert.equal(res.data.teamManaged, true);
  assert.ok(res.data.dateFields.every((f) => !f.holdfast), 'Occurred on is not offered');
  assert.ok(res.data.dateFields.some((f) => f.id === 'created'), 'Created is still offered');
});

test('a stored plan naming Occurred on starts on a field the team-managed form offers', async () => {
  jira.state.style = 'next-gen';
  const capa = jira.state.addIssue({ summary: 'CAPA whose sample loaded before 2.1.0' });
  const plan = { jql: 'project = QA AND labels = hf-old', dateField: jira.state.fieldId, dateFieldName: 'Occurred on', fixDate: '2026-12-01', settleDays: 14 };
  await store.putSuggestion(capa.id, plan);
  const res = await panel(capa);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.data.suggestion.dateField, undefined, 'the unoffered field is dropped');
  assert.equal(res.data.suggestion.dateFieldName, undefined);
  assert.equal(res.data.suggestion.jql, plan.jql, 'the rest of the plan stays');
  assert.equal(res.data.suggestion.settleDays, 14);
  assert.deepEqual(await store.getSuggestion(capa.id), plan, 'the stored plan itself is unchanged');
});

test('in a company-managed space a stored plan keeps its Occurred on field', async () => {
  jira.state.style = 'classic';
  const capa = jira.state.addIssue({ summary: 'CAPA in a company-managed space with a plan' });
  await store.putSuggestion(capa.id, { jql: 'project = QA AND labels = hf-new', dateField: jira.state.fieldId, dateFieldName: 'Occurred on' });
  const res = await panel(capa);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.data.suggestion.dateField, jira.state.fieldId);
  assert.ok(res.data.dateFields.some((f) => f.id === jira.state.fieldId));
});

test('the Jira fake drops app field values in a team-managed space, as Jira does', async () => {
  jira.state.style = 'next-gen';
  const nc = jira.state.addIssue({ summary: 'nonconformance' });
  await jira.api.asApp().requestJira('/rest/api/3/app/field/value', {
    method: 'POST',
    body: JSON.stringify({ updates: [{ customField: jira.state.fieldId, issueIds: [Number(nc.id)], value: '2026-11-01' }] }),
  });
  assert.equal(jira.state.issues.get(nc.key).fields[jira.state.fieldId], null);
});
