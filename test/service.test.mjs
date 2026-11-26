// End-to-end tests of Holdfast's service layer against in-memory Jira and storage.
// Run with: node --test --experimental-test-module-mocks "test/*.test.mjs"
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fakeKvs, fakeJira } from './fakes.mjs';

const kv = fakeKvs();
const jira = fakeJira();
mock.module('@forge/kvs', { namedExports: { kvs: kv.kvs, WhereConditions: kv.WhereConditions } });
mock.module('@forge/api', { defaultExport: jira.api, namedExports: { route: jira.route, ...jira.api } });

const service = await import('../src/backend/service.js');
const { loadSample } = await import('../src/backend/sample.js');
const { setDemoDays, realToday } = await import('../src/backend/clock.js');
const actions = await import('../src/backend/actions.js');
const entry = await import('../src/index.js');

const PROJECT = { id: '10001', key: 'QA' };
const ME = 'acct-1';
const ref = (capa) => {
  const i = jira.state.issues.get(capa.key);
  return { id: i.id, key: i.key, projectId: PROJECT.id, projectKey: PROJECT.key, summary: i.fields.summary };
};
const byScenario = {};

test('loading the sample creates the CAPAs in short steps, dates the nonconformances and seals two checks before their data', async () => {
  await setDemoDays(0);
  const steps = [];
  let res = await loadSample({ project: PROJECT, accountId: ME });
  while (res.state === 'LOADING') {
    steps.push(res.created);
    res = await loadSample({ project: PROJECT, accountId: ME });
  }
  assert.deepEqual(steps, [15, 30, 45], 'three steps of at most 15 work items, then the seal');
  assert.equal(res.state, 'LOADED');
  assert.equal(res.workItems, 3 + 12 + 1 + 18 + 6 + 4 + 1);
  for (const c of res.capas) byScenario[c.scenario] = c;
  const nc = [...jira.state.issues.values()].filter((i) => i.fields.labels.some((l) => l.startsWith('hf-')));
  assert.equal(nc.length, 42);
  assert.ok(nc.every((i) => /^\d{4}-\d{2}-\d{2}$/.test(i.fields.customfield_10050)), 'every nonconformance has its Occurred on date');
  const misprint = await service.getCheckView({ issue: ref(byScenario['label-misprint']) });
  assert.equal(misprint.state, 'SEALED');
  assert.equal(misprint.terms.sealedBeforeData, true);
  assert.equal(misprint.terms.baseline.events, 18);
  assert.equal(misprint.evaluation.phase, 'WAITING');
  assert.equal(misprint.chain.ok, true);
  assert.equal(jira.state.comments.filter((c) => c.as === 'app').length, 2, 'one seal comment per sealed check');
  await assert.rejects(loadSample({ project: PROJECT, accountId: ME }), /already loaded/);
});

test('opening a panel (whose context has no summary) keeps the CAPA title in the project list', async () => {
  const { summary, ...panelIssue } = ref(byScenario['label-misprint']);
  await service.getCheckView({ issue: panelIssue });
  const listed = (await service.getProjectView({ project: PROJECT })).checks.find((c) => c.issueKey === panelIssue.key);
  assert.equal(listed.title, summary);
});

test('the unsealed CAPA offers its suggested plan, previews it and seals it', async () => {
  const hero = ref(byScenario['seal-leak']);
  const none = await service.getCheckView({ issue: hero });
  assert.equal(none.state, 'NONE');
  assert.match(none.suggestion.jql, /labels = hf-seal-leak-/);
  const p = await service.previewCheck(none.suggestion);
  assert.equal(p.kb, 12);
  assert.equal(p.window.days, 104);
  assert.equal(p.maxRecurrences, 0);
  assert.equal(p.sealedBeforeData, true);
  assert.ok(Math.abs(p.naive90PassChance - Math.exp(-12 * 90 / 365)) < 1e-9);
  await service.sealCheck({ issue: hero, raw: none.suggestion, accountId: ME });
  const sealed = await service.getCheckView({ issue: hero });
  assert.equal(sealed.state, 'SEALED');
  assert.equal(sealed.seal.by, ME);
  await assert.rejects(service.sealCheck({ issue: hero, raw: none.suggestion, accountId: ME }), /already has a sealed check/);
});

test('before the windows end, the gate stays closed and says why', async () => {
  const g = await service.gateForIssue(byScenario['seal-leak'].key);
  assert.equal(g.pass, false);
  assert.equal(g.state, 'WAITING');
  const blocked = await entry.gate({ issue: { key: byScenario['seal-leak'].key } });
  assert.equal(blocked.result, false);
  assert.match(blocked.errorMessage, /watch window starts/);
  const noCheck = jira.state.addIssue({ summary: 'CAPA without a check', labels: ['capa'] });
  const unsealed = await entry.gate({ issue: { key: noCheck.key } });
  assert.equal(unsealed.result, false, 'a CAPA with no sealed check cannot close');
  assert.match(unsealed.errorMessage, /no effectiveness check has been sealed/);
  const nc = [...jira.state.issues.values()].find((i) => i.fields.labels.some((l) => l.startsWith('hf-label-misprint')));
  assert.equal((await entry.gate({ issue: { key: nc.key } })).result, true, 'a nonconformance in the same workflow is not gated');
  assert.equal(service.isCapa({ type: 'CAPA', labels: [] }), true);
  assert.equal(service.isCapa({ type: 'Corrective action (CAPA)', labels: [] }), true);
  assert.equal(service.isCapa({ type: 'Task', labels: ['Capa'] }), true);
  assert.equal(service.isCapa({ type: 'Escapade', labels: ['capacity'] }), false);
});

test('130 days on: the seal-leak fix is EFFECTIVE, the retraining NOT EFFECTIVE, the rare defect still watching', async () => {
  await setDemoDays(130);
  const run = await service.runEvaluation({ projectId: PROJECT.id });
  assert.equal(run.finalized, 2);
  assert.equal(run.failed, 0);
  const hero = await service.getCheckView({ issue: ref(byScenario['seal-leak']) });
  assert.equal(hero.state, 'DECIDED');
  assert.equal(hero.decided.verdict, 'EFFECTIVE');
  assert.equal(hero.decided.demoClockDays, 130);
  assert.equal(hero.gate.pass, true);
  const misprint = await service.getCheckView({ issue: ref(byScenario['label-misprint']) });
  assert.equal(misprint.decided.verdict, 'NOT_EFFECTIVE');
  assert.equal(misprint.decided.counts.ka, 6);
  assert.equal(misprint.gate.pass, false);
  const sterile = await service.getCheckView({ issue: ref(byScenario['sterile-breach']) });
  assert.equal(sterile.state, 'SEALED');
  assert.equal(sterile.evaluation.phase, 'RUNNING');
  assert.equal(sterile.evaluation.canStillPass, true);
  assert.equal((await entry.gate({ issue: { key: byScenario['seal-leak'].key } })).result, true);
  const verdictComments = jira.state.comments.filter((c) => JSON.stringify(c.body).includes('Holdfast verdict'));
  assert.equal(verdictComments.length, 2);
  // Running again issues nothing twice.
  assert.equal((await service.runEvaluation({ projectId: PROJECT.id })).finalized, 0);
});

test('430 days on: the rare defect is INCONCLUSIVE; an extension reopens it, marked after data', async () => {
  await setDemoDays(430);
  await service.runEvaluation({ projectId: PROJECT.id });
  const issue = ref(byScenario['sterile-breach']);
  const v = await service.getCheckView({ issue });
  assert.equal(v.decided.verdict, 'INCONCLUSIVE');
  assert.ok(v.decided.extraDaysIfQuiet > 0);
  await assert.rejects(service.extendCheck({ issue, accountId: ME, days: 30, reason: 'short' }), /at least 10 characters/);
  await service.extendCheck({ issue, accountId: ME, days: v.decided.extraDaysIfQuiet, reason: 'One breach in 407 days; watch until the data can decide.' });
  const after = await service.getCheckView({ issue });
  assert.equal(after.state, 'SEALED');
  assert.equal(after.afterData, true);
  assert.equal(after.terms.window.days, 407 + v.decided.extraDaysIfQuiet);
  assert.equal(after.records.map((r) => r.kind).join(','), 'SEAL,VERDICT,AMEND');
  assert.equal(after.chain.ok, true);
  await assert.rejects(service.extendCheck({ issue: ref(byScenario['seal-leak']), accountId: ME, days: 10, reason: 'not allowed here' }), /Only an INCONCLUSIVE/);
});

test('an override opens the gate and stays on the record', async () => {
  const issue = ref(byScenario['label-misprint']);
  await assert.rejects(service.overrideCheck({ issue, accountId: ME, reason: 'too short' }), /20 characters/);
  await service.overrideCheck({ issue, accountId: ME, reason: 'Customer-approved deviation DV-118; printer replaced under CAPA-31.' });
  const v = await service.getCheckView({ issue });
  assert.equal(v.gate.pass, true);
  assert.equal(v.gate.state, 'OVERRIDE');
  assert.match(v.gate.message, /override recorded \d{4}-\d{2}-\d{2}, not by evidence/);
  assert.equal(v.override.role, 'project admin');
  assert.equal(v.override.by, ME);
  assert.equal(v.decided.verdict, 'NOT_EFFECTIVE', 'the override does not change the verdict');
  const comment = JSON.stringify(jira.state.comments.at(-1).body);
  assert.match(comment, /Verdict at the time: NOT EFFECTIVE\./);
  await assert.rejects(service.overrideCheck({ issue, accountId: ME, reason: 'A second override attempt on the same check.' }), /already recorded/);
});

test('tampering with a stored record breaks the chain and closes the gate', async () => {
  const issue = ref(byScenario['seal-leak']);
  const key = `rec:${issue.id}:000001`;
  const rec = kv.data.get(key);
  const original = structuredClone(rec);
  rec.body.rule.minReduction = 0.1;
  const g = await service.gateForIssue(issue.key);
  assert.equal(g.pass, false);
  assert.equal(g.state, 'BROKEN');
  const v = await service.getCheckView({ issue });
  assert.equal(v.chain.ok, false);
  assert.equal(v.chain.reason, 'record content changed');
  kv.data.set(key, original);
  assert.equal((await service.gateForIssue(issue.key)).pass, true);
});

test('a late nonconformance backdated into the baseline shows as drift and a changed baseline', async () => {
  const issue = ref(byScenario['seal-leak']);
  const label = jira.state.issues.get(issue.key) && (await service.getCheckView({ issue })).terms.metric.jql.split('labels = ')[1];
  const v0 = await service.getCheckView({ issue });
  jira.state.addIssue({ summary: 'late report', labels: [label], occurred: v0.terms.baseline.start });
  const v = await service.getCheckView({ issue });
  assert.equal(v.decided.verdict, 'EFFECTIVE', 'the recorded verdict stands');
  assert.ok(v.drift, 'the change is reported');
  assert.equal(v.evaluation.integrity.added.length, 1);
});

test('Rovo actions: read-only answers built from the same record', async () => {
  const got = await actions.getCheck({ issueKey: byScenario['seal-leak'].key.toLowerCase() });
  assert.equal(got.state, 'DECIDED');
  assert.equal(got.verdict.verdict, 'EFFECTIVE');
  assert.equal(got.chain.ok, true);
  assert.equal(got.baseline.keys, undefined, 'baseline keys are left out of the agent view');
  const viaContext = await actions.getCheck({ context: { jira: { issueKey: byScenario['label-misprint'].key } } });
  assert.equal(viaContext.verdict.verdict, 'NOT_EFFECTIVE');
  assert.ok(viaContext.override);
  assert.match((await actions.getCheck({})).error, /Which CAPA/);
  assert.match((await actions.getCheck({ issueKey: 'QA-99999' })).error, /could not find/);
  const list = await actions.listChecks({ projectKey: 'QA' });
  assert.equal(list.count, 3);
  const plan = await actions.previewPlan({ jql: 'project = QA AND labels = nope', fixDate: realToday() });
  assert.equal(plan.feasible, false);
  const bad = await actions.previewPlan({ jql: 'summary ~ leak', fixDate: realToday() });
  assert.match(bad.error, /Jira rejected/);
});

test('a Jira admin who is not a project admin may use the admin actions; others may not', async () => {
  const { canAdminProject, adminRole } = await import('../src/backend/jira.js');
  const issue = ref(byScenario['sterile-breach']);
  try {
    jira.state.perms = { ADMINISTER_PROJECTS: false, ADMINISTER: true };
    assert.equal(await canAdminProject('QA'), true);
    assert.equal(await adminRole('QA'), 'Jira admin', 'an override by a Jira admin is recorded with that role');
    jira.state.perms = { ADMINISTER_PROJECTS: true, ADMINISTER: false };
    assert.equal(await canAdminProject('QA'), true);
    jira.state.perms = { ADMINISTER_PROJECTS: false, ADMINISTER: false };
    assert.equal(await canAdminProject('QA'), false);
    await assert.rejects(service.extendCheck({ issue, accountId: ME, days: 30, reason: 'Not allowed for this user.' }), /project admins or Jira admins/);
    assert.equal((await service.getProjectView({ project: PROJECT })).isProjectAdmin, false);
  } finally {
    delete jira.state.perms;
  }
});

test('a deleted CAPA is set aside once by the evaluation and left out of the lists; its panel brings it back', async () => {
  const sterile = jira.state.issues.get(byScenario['sterile-breach'].key);
  jira.state.issues.delete(sterile.key);
  try {
    const run = await service.runEvaluation({ projectId: PROJECT.id });
    assert.equal(run.missing, 1);
    assert.equal(run.failed, 0);
    assert.equal((await service.runEvaluation({ projectId: PROJECT.id })).missing, 0, 'set aside once, then skipped');
    assert.equal((await service.getProjectView({ project: PROJECT })).checks.length, 2);
    assert.equal((await actions.listChecks({ projectKey: 'QA' })).count, 2);
  } finally {
    jira.state.issues.set(sterile.key, sterile);
  }
  await service.getCheckView({ issue: ref(byScenario['sterile-breach']) });
  assert.equal((await service.getProjectView({ project: PROJECT })).checks.length, 3, 'restored once its panel is opened');
});

test('the project view lists every check with its state', async () => {
  const v = await service.getProjectView({ project: PROJECT });
  assert.equal(v.checks.length, 3);
  assert.equal(v.sample.state, 'LOADED');
  assert.deepEqual(v.checks.map((c) => c.verdict).sort(), ['EFFECTIVE', 'NOT_EFFECTIVE', null]);
  await setDemoDays(0);
});

test('when the demo clock moves back, a recorded verdict keeps its own evidence everywhere', async () => {
  await setDemoDays(0);
  const issue = ref(byScenario['label-misprint']);
  const v = await service.getCheckView({ issue });
  assert.equal(v.evaluation.phase, 'WAITING', 'under the real date the window has not started');
  assert.equal(v.evaluation.ka, 0);
  assert.equal(v.decided.counts.ka, 6);
  assert.equal(v.decided.recurrences.length, 6, 'the verdict keeps the recurrences it counted');
  assert.equal(v.drift ?? null, null, 'a window that has not ended is not drift');
  const listed = (await service.getProjectView({ project: PROJECT })).checks.find((c) => c.issueKey === issue.key);
  assert.equal(listed.phase, 'DECIDED');
  assert.equal(listed.ka, 6, "the list shows the verdict's count, not today's");
  assert.equal(listed.verdictDemoClockDays, 130);
  const agent = await actions.getCheck({ issueKey: issue.key });
  assert.equal(agent.progress, null);
  assert.equal(agent.verdict.recurrences.length, 6);
  const row = (await actions.listChecks({ projectKey: 'QA' })).checks.find((c) => c.issueKey === issue.key);
  assert.equal(row.phase, 'DECIDED');
  assert.equal(row.recurrences, 6);
  assert.equal(row.verdictUnderDemoClock, true);
});
