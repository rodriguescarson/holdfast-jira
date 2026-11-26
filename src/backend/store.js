// Persistence in Forge's key-value store.
//   rec:<issueId>:<seq>   one immutable record of a check's hash chain, written once (FAIL_IF_EXISTS)
//   check:<issueId>       a summary of the check for lists and the gate, rewritten freely (a cache)
//   suggest:<issueId>     a suggested plan for a sample CAPA
//   sample:<projectId>    what the sample loader created in a project, and its progress while loading
//   claim:<name>          a one-time claim on a unit of work, so two callers never do it twice
import { kvs, WhereConditions } from '@forge/kvs';

const pad = (n) => String(n).padStart(6, '0');
const recKey = (issueId, seq) => `rec:${issueId}:${pad(seq)}`;

async function queryAll(prefix) {
  const out = [];
  let cursor;
  for (let page = 0; page < 100; page += 1) {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const res = await q.getMany();
    out.push(...res.results);
    cursor = res.nextCursor;
    if (!cursor) break;
  }
  return out;
}

export async function getRecords(issueId) {
  const rows = await queryAll(`rec:${issueId}:`);
  return rows.map((r) => r.value).sort((a, b) => a.seq - b.seq);
}

export class ConflictError extends Error {
  constructor() {
    super('Someone else changed this check at the same moment. Reload and try again.');
    this.name = 'ConflictError';
  }
}

// Append-only: a record's key can be written once. Two writers racing for the same seq cannot both win.
export async function appendRecord(issueId, record) {
  try {
    await kvs.set(recKey(issueId, record.seq), record, { keyPolicy: 'FAIL_IF_EXISTS' });
  } catch (err) {
    const existing = await kvs.get(recKey(issueId, record.seq));
    if (existing) throw new ConflictError();
    throw err;
  }
}

export const getSummary = (issueId) => kvs.get(`check:${issueId}`);
export const putSummary = (issueId, summary) => kvs.set(`check:${issueId}`, summary);

export async function listSummaries(projectId) {
  const rows = await queryAll('check:');
  const all = rows.map((r) => r.value).filter(Boolean);
  return projectId ? all.filter((s) => String(s.projectId) === String(projectId)) : all;
}

export const getSuggestion = (issueId) => kvs.get(`suggest:${issueId}`);
export const putSuggestion = (issueId, s) => kvs.set(`suggest:${issueId}`, s);
export const getSample = (projectId) => kvs.get(`sample:${projectId}`);
export const putSample = (projectId, s) => kvs.set(`sample:${projectId}`, s);

// True for the one caller that takes the claim; false when someone already holds it.
export async function claim(name) {
  const key = `claim:${name}`;
  try {
    await kvs.set(key, { at: Date.now() }, { keyPolicy: 'FAIL_IF_EXISTS' });
    return true;
  } catch (err) {
    if (await kvs.get(key)) return false;
    throw err;
  }
}
