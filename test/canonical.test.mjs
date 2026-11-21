import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, makeRecord, verifyChain, keysHash, recordHash, GENESIS, sha256Hex } from '../src/engine/canonical.js';

test('canonical JSON sorts keys at every level and drops undefined', () => {
  const a = canonicalize({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'x' }, u: undefined });
  const b = canonicalize({ a: { c: 'x', d: [3, { y: 2, z: 1 }] }, b: 1 });
  assert.equal(a, b);
  assert.equal(a, '{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}');
  assert.throws(() => canonicalize({ x: Number.NaN }));
  assert.throws(() => canonicalize({ x: Infinity }));
});

test('sha256 of a known string', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

function chain() {
  const r1 = makeRecord({ checkId: 'c1', kind: 'SEAL', body: { rule: { alpha: 0.05 } }, author: 'u1', createdAt: '2026-02-20T10:00:00Z' });
  const r2 = makeRecord({ checkId: 'c1', kind: 'RECURRENCE', body: { key: 'NC-20' }, author: 'app', createdAt: '2026-04-01T00:10:00Z', prev: r1 });
  const r3 = makeRecord({ checkId: 'c1', kind: 'VERDICT', body: { verdict: 'INCONCLUSIVE' }, author: 'app', createdAt: '2026-06-27T00:10:00Z', prev: r2 });
  return [r1, r2, r3];
}

test('records link by hash and verify', () => {
  const rs = chain();
  assert.equal(rs[0].seq, 1);
  assert.equal(rs[0].prevHash, GENESIS);
  assert.equal(rs[1].prevHash, rs[0].hash);
  assert.equal(rs[2].seq, 3);
  assert.deepEqual(verifyChain(rs), { ok: true, count: 3, brokenAt: null, reason: null });
});

test('an edited body, a relinked record or a removed record breaks the chain', () => {
  const edited = chain();
  edited[0] = { ...edited[0], body: { rule: { alpha: 0.1 } } };
  assert.equal(verifyChain(edited).reason, 'record content changed');
  assert.equal(verifyChain(edited).brokenAt, 1);

  // Re-hashing the edited record does not help: the next record still points at the old hash.
  const rehashed = chain();
  const fake = { ...rehashed[0], body: { rule: { alpha: 0.1 } } };
  fake.hash = recordHash(fake);
  rehashed[0] = fake;
  assert.deepEqual(verifyChain(rehashed), { ok: false, count: 3, brokenAt: 2, reason: 'previous hash mismatch' });

  const removed = chain();
  removed.splice(1, 1);
  assert.equal(verifyChain(removed).reason, 'sequence gap');
});

test('the baseline key hash ignores order', () => {
  assert.equal(keysHash(['NC-2', 'NC-10', 'NC-1']), keysHash(['NC-1', 'NC-2', 'NC-10']));
  assert.notEqual(keysHash(['NC-1', 'NC-2']), keysHash(['NC-1', 'NC-3']));
});
