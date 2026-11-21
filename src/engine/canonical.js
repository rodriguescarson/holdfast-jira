// Canonical JSON and the per-check hash chain. Every sealed record stores the hash of the record before it, so an
// edit anywhere in a check's history breaks every later hash.
import { createHash } from 'node:crypto';

export const GENESIS = '0'.repeat(64);

export function canonicalize(value) {
  if (value === null) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('canonicalize: non-finite number');
    return JSON.stringify(value);
  }
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
  }
  throw new Error(`canonicalize: unsupported type ${typeof value}`);
}

export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function recordHash({ checkId, seq, kind, body, author, createdAt, prevHash }) {
  return sha256Hex(canonicalize({ checkId, seq, kind, body, author, createdAt, prevHash }));
}

export function makeRecord({ checkId, kind, body, author, createdAt, prev }) {
  const seq = prev ? prev.seq + 1 : 1;
  const prevHash = prev ? prev.hash : GENESIS;
  const record = { checkId, seq, kind, body, author, createdAt, prevHash };
  return { ...record, hash: recordHash(record) };
}

// Returns { ok, count, brokenAt, reason }. Records must be one check's history in seq order.
export function verifyChain(records) {
  let prevHash = GENESIS;
  for (let i = 0; i < records.length; i += 1) {
    const r = records[i];
    if (r.seq !== i + 1) return { ok: false, count: records.length, brokenAt: r.seq, reason: 'sequence gap' };
    if (r.prevHash !== prevHash) return { ok: false, count: records.length, brokenAt: r.seq, reason: 'previous hash mismatch' };
    const expected = recordHash(r);
    if (expected !== r.hash) return { ok: false, count: records.length, brokenAt: r.seq, reason: 'record content changed' };
    prevHash = r.hash;
  }
  return { ok: true, count: records.length, brokenAt: null, reason: null };
}

export function keysHash(keys) {
  return sha256Hex([...keys].sort().join('\n'));
}
