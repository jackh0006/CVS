// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { ConnectionGuard, MAX_TUNNEL_OPENS } from '../packages/shared/src/connection-guard.js';
import { MAX_EARLY_DATA_ENCODED, decodeEarlyData } from '../packages/shared/src/early-data.js';

test('never more than one tunnel plus one fallback attempt at a time', async () => {
  const guard = new ConnectionGuard();
  assert.equal(MAX_TUNNEL_OPENS, 2);
  assert.equal(guard.available, true);

  let release;
  const first = guard.run(() => new Promise((resolve) => { release = resolve; }));
  const second = guard.run(async () => 'fallback');
  assert.equal(guard.active, 2);
  assert.equal(guard.available, false);
  await assert.rejects(() => guard.run(async () => 'third'), /outbound connection limit/);

  release('primary');
  assert.equal(await first, 'primary');
  assert.equal(await second, 'fallback');
  assert.equal(guard.active, 0);
  assert.equal(guard.available, true);
  assert.equal(guard.peak, 2);
});

test('a failed attempt releases its slot', async () => {
  const guard = new ConnectionGuard();
  await assert.rejects(() => guard.run(async () => { throw new Error('dial failed'); }), /dial failed/);
  assert.equal(guard.active, 0);
  assert.equal(guard.attempts, 1);
});

test('early data decodes Xray base64url, lists and padding', () => {
  const header = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);
  const encoded = Buffer.from(header).toString('base64url');
  assert.deepEqual([...decodeEarlyData(encoded)], [...header]);
  assert.deepEqual([...decodeEarlyData(`${encoded},h2`)], [...header], 'comma-separated list uses the first entry');
  assert.deepEqual([...decodeEarlyData(`${encoded}=`)], [...header], 'padded variant is accepted');

  assert.equal(decodeEarlyData(''), null);
  assert.equal(decodeEarlyData('   '), null);
  assert.equal(decodeEarlyData(null), null);
  assert.equal(decodeEarlyData(12345), null);
  assert.equal(decodeEarlyData('%%%%'), null, 'invalid alphabet is refused');
  assert.equal(decodeEarlyData('A'.repeat(MAX_EARLY_DATA_ENCODED + 1)), null, 'oversized payload is refused');
});
