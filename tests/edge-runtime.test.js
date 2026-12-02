// SPDX-License-Identifier: MIT
/**
 * Guards for the edge entry graph.
 *
 * The Workers runtime fails to instantiate the edge script (every request then
 * answers `500 error code: 1101`, with no tail event and no analytics
 * invocation) when the graph contains either of the constructs below. Both were
 * found by bisecting the bundle against production; see docs/RUNBOOK.md and the
 * 1.13.1 changelog entry.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sha224Hex } from '../packages/shared/src/trojan.js';

const EDGE_GRAPH = [
  'apps/edge/src/index.js',
  'apps/edge/src/config.js',
  'apps/edge/src/relay.js',
  'packages/shared/src/cf-ranges.js',
  'packages/shared/src/dns-relay.js',
  'packages/shared/src/doh-budget.js',
  'packages/shared/src/connection-guard.js',
  'packages/shared/src/upstream-pool.js',
  'packages/shared/src/vless.js',
  'packages/shared/src/early-data.js',
  'packages/shared/src/doh.js',
  'packages/shared/src/tokens.js'
];

test('the edge graph never uses TypedArray.from', () => {
  for (const file of EDGE_GRAPH) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(
      source,
      /\b(?:Uint8|Uint16|Uint32|Int8|Int16|Int32|Float32|Float64|BigInt64|BigUint64)Array\.(?:from|of)\s*\(/,
      `${file} uses TypedArray.from/of, which stops the edge from starting`
    );
  }
});

test('the edge relay does not pull the Trojan parser into the graph', () => {
  const relay = readFileSync(new URL('../apps/edge/src/relay.js', import.meta.url), 'utf8');
  assert.doesNotMatch(relay, /shared\/src\/trojan\.js/);
  assert.doesNotMatch(relay, /parseTrojan|buildTrojanUdpFrame|TrojanFrameReader/);
});

test('Trojan nodes validate but warn that the edge cannot serve them', async () => {
  const { defaultNode, defaultState, normalizeState, validateState } = await import('../packages/shared/src/schema.js');
  const env = { EDGE_HOST: 'edge-abc.user.workers.dev' };
  const state = normalizeState(defaultState(env), env);
  const node = defaultNode(state.settings, {
    name: 'Trojan',
    protocol: 'trojan',
    auth: { uuids: [], password: 'hunter2hunter2' }
  });
  state.nodes = [node];
  const result = validateState(state);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.ok(result.warnings.some((line) => /Trojan inbound is disabled/.test(line)));
});

test('sha224Hex still produces the right digest without TypedArray.from', () => {
  // Known SHA-224 vector.
  assert.equal(
    sha224Hex('abc'),
    '23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7'
  );
  assert.equal(sha224Hex('abc').length, 56);
});
