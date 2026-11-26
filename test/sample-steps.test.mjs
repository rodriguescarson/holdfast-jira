// The sample loader runs in short steps (Forge limits a UI call to 25 seconds). These tests cover the step
// machine's guards: a held step, an abandoned run and a failed step.
// Run with: node --test --experimental-test-module-mocks "test/*.test.mjs"
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fakeKvs, fakeJira } from './fakes.mjs';

const kv = fakeKvs();
const jira = fakeJira();
mock.module('@forge/kvs', { namedExports: { kvs: kv.kvs, WhereConditions: kv.WhereConditions } });
mock.module('@forge/api', { defaultExport: jira.api, namedExports: { route: jira.route, ...jira.api } });

const { loadSample, CHUNK, STALE_MS } = await import('../src/backend/sample.js');
const store = await import('../src/backend/store.js');

const PROJECT = { id: '10001', key: 'QA' };
const ME = 'acct-1';
const labelled = (run) => [...jira.state.issues.values()].filter((i) => i.fields.labels.some((l) => l.endsWith(`-${run}`)));
const step = () => loadSample({ project: PROJECT, accountId: ME });

test('a step another caller holds reads busy and creates nothing', async () => {
  const first = await step();
  assert.equal(first.created, CHUNK);
  const st = await store.getSample(PROJECT.id);
  assert.equal(await store.claim(`sample:${PROJECT.id}:${st.run}:c${CHUNK}`), true, 'someone else takes the next step');
  const before = jira.state.issues.size;
  const again = await step();
  assert.equal(again.busy, true);
  assert.equal(again.created, CHUNK);
  assert.equal(jira.state.issues.size, before);
});

test('an abandoned load restarts with a new run, so its labels never mix with the old items', async () => {
  const old = await store.getSample(PROJECT.id);
  await store.putSample(PROJECT.id, { ...old, updatedAt: Date.now() - STALE_MS - 1000 });
  const res = await step();
  assert.equal(res.created, CHUNK);
  const now = await store.getSample(PROJECT.id);
  assert.notEqual(now.run, old.run);
  // The first 15 items: the seal-leak CAPA, its 13 nonconformances (run label) and the misprint CAPA.
  assert.equal(labelled(now.run).length, 13);
  assert.equal(labelled(old.run).length, 13, 'the abandoned run keeps its own label');
});

test('a failed step marks the load FAILED; the next click starts again and finishes', async () => {
  jira.state.failBulk = 1;
  await assert.rejects(step(), /bulk create failed|could not|Jira/);
  const failed = await store.getSample(PROJECT.id);
  assert.equal(failed.state, 'FAILED');
  assert.ok(failed.error);
  let res = await step();
  let calls = 1;
  while (res.state === 'LOADING') {
    res = await step();
    calls += 1;
  }
  assert.equal(calls, 4, 'three creation steps and the seal');
  assert.equal(res.state, 'LOADED');
  assert.equal(res.workItems, 45);
  assert.equal(res.capas.length, 3);
  const done = await store.getSample(PROJECT.id);
  assert.notEqual(done.run, failed.run);
  assert.equal(labelled(done.run).length, 42, 'one full set of nonconformances for the finished run');
  await assert.rejects(step(), /already loaded/);
});
