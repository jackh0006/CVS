// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { isBlockedDestination } from '../packages/shared/src/cf-ranges.js';
import {
  constantTimeEqualString,
  findSubscription,
  isStrongToken,
  tokenEntropyBits
} from '../packages/shared/src/tokens.js';
import { defaultNode, defaultSettings, defaultState, normalizeState, validateState } from '../packages/shared/src/schema.js';
import { buildEdgeConfig, isUserActive } from '../packages/shared/src/compile.js';

const ENV = { EDGE_HOST: 'edge-abc.user.workers.dev' };

function base() {
  return normalizeState(defaultState(ENV), ENV);
}

test('secret comparisons are constant-time and length-safe', () => {
  assert.equal(constantTimeEqualString('abcdef', 'abcdef'), true);
  assert.equal(constantTimeEqualString('abcdef', 'abcdeg'), false);
  assert.equal(constantTimeEqualString('abcdef', 'abcde'), false);
  assert.equal(constantTimeEqualString('', ''), true);
  assert.equal(constantTimeEqualString('abc', 123), false);
  assert.equal(constantTimeEqualString(null, null), false);
});

test('subscription tokens must carry at least 128 bits', () => {
  assert.equal(tokenEntropyBits('A'.repeat(24)), 144);
  assert.equal(isStrongToken('A'.repeat(22)), true);
  assert.equal(isStrongToken('A'.repeat(21)), false);
  assert.equal(tokenEntropyBits('bad token!'), 0);
});

test('subscription lookup matches exactly and never leaks a near miss', () => {
  const subs = {
    'AAAAAAAAAAAAAAAAAAAAAAAA': { name: 'a' },
    'BBBBBBBBBBBBBBBBBBBBBBBB': { name: 'b' }
  };
  assert.equal(findSubscription(subs, 'BBBBBBBBBBBBBBBBBBBBBBBB').name, 'b');
  assert.equal(findSubscription(subs, 'BBBBBBBBBBBBBBBBBBBBBBBX'), null);
  assert.equal(findSubscription(subs, 'BBBBBBBBBBBBBBBBBBBBBB'), null);
  assert.equal(findSubscription(subs, 'x'.repeat(300)), null);
  assert.equal(findSubscription(null, 'A'.repeat(24)), null);
});

test('private, loopback, metadata and wrapped private destinations are blocked', () => {
  for (const host of [
    '127.0.0.1',
    '10.1.2.3',
    '169.254.169.254',
    '192.168.1.1',
    '100.64.0.1',
    '::1',
    'fe80::1',
    'fc00::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '64:ff9b::a00:1'
  ]) {
    assert.equal(isBlockedDestination(host), true, host);
  }
  for (const host of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', 'example.com', '104.16.0.1']) {
    assert.equal(isBlockedDestination(host), false, host);
  }
});

test('panel fields are validated, not just coerced', () => {
  const cases = [
    ['settings.panelTitle', (s) => { s.settings.panelTitle = 'x'.repeat(200); }],
    ['settings.defaultFingerprint', (s) => { s.settings.defaultFingerprint = 'curious'; }],
    ['settings.defaultAlpn', (s) => { s.settings.defaultAlpn = ['spdy']; }],
    ['settings.defaultEarlyData', (s) => { s.settings.defaultEarlyData = 99999; }],
    ['settings.subscriptionUpdateHours', (s) => { s.settings.subscriptionUpdateHours = 0; }],
    ['settings.coverHtml', (s) => { s.settings.coverHtml = 'x'.repeat(300000); }],
    ['settings.coverHtml', (s) => { s.settings.coverHtml = ''; }],
    ['settings.notFoundHtml', (s) => { s.settings.notFoundHtml = 'x'.repeat(70000); }],
    ['settings.maxHeaderBytes', (s) => { s.settings.maxHeaderBytes = 10; }],
    ['settings.dohSubrequestBudget', (s) => { s.settings.dohSubrequestBudget = 20000; }]
  ];
  for (const [path, mutate] of cases) {
    const state = base();
    mutate(state);
    const result = validateState(state, ENV);
    assert.equal(result.ok, false, `${path} should fail`);
    assert.ok(result.errors.some((error) => error.path === path), `${path} should be reported`);
  }
});

test('node, user, pool and upstream fields are validated', () => {
  const longNode = base();
  longNode.nodes.push(defaultNode(longNode.settings));
  longNode.nodes[0].name = 'n'.repeat(120);
  assert.ok(validateState(longNode, ENV).errors.some((e) => /Node name/.test(e.message)));

  const badEch = base();
  badEch.nodes.push(defaultNode(badEch.settings, { security: { tls: true, ech: false, echConfig: '<script>', sni: 'edge-abc.user.workers.dev', host: 'edge-abc.user.workers.dev', alpn: ['http/1.1'], fingerprint: 'chrome', fragment: false } }));
  assert.ok(validateState(badEch, ENV).errors.some((e) => /ECH config/.test(e.message)));

  const weakToken = base();
  weakToken.users.push({ id: 'u1', name: 'Weak', token: 'short', enabled: true, nodeIds: [], expiresAt: '', createdAt: new Date().toISOString() });
  assert.ok(validateState(weakToken, ENV).errors.some((e) => /entropy/.test(e.message)));

  const longUser = base();
  longUser.users.push({ id: 'u2', name: 'u'.repeat(120), token: 'A'.repeat(24), enabled: true, nodeIds: [], expiresAt: '', createdAt: new Date().toISOString() });
  assert.ok(validateState(longUser, ENV).errors.some((e) => /User name/.test(e.message)));

  const badPool = base();
  badPool.ipPools.push({ id: 'p1', name: 'p'.repeat(120), tag: '', addresses: [] });
  assert.ok(validateState(badPool, ENV).errors.some((e) => /IP pool name/.test(e.message)));

  const badUpstream = base();
  badUpstream.upstreams.push({ id: 'up1', name: 'relay', type: 'raw', host: 'relay.example', port: 443, username: 'u'.repeat(300), password: '', notes: '' });
  assert.ok(validateState(badUpstream, ENV).errors.some((e) => /credentials/.test(e.message)));
});

test('trojan nodes need a real password', () => {
  const state = base();
  state.nodes.push(defaultNode(state.settings, { protocol: 'trojan', auth: { password: 'short' } }));
  assert.ok(validateState(state, ENV).errors.some((e) => /Trojan password/.test(e.message)));
});

test('expired and disabled users disappear from the published subscriptions', () => {
  const state = base();
  const node = defaultNode(state.settings, { transport: { type: 'ws', path: '/api/live', earlyData: 0 } });
  state.nodes.push(node);
  const token = 'A'.repeat(24);
  state.users.push(
    { id: 'u-active', name: 'Active', token, enabled: true, nodeIds: [node.id], expiresAt: '', createdAt: new Date().toISOString() },
    { id: 'u-expired', name: 'Expired', token: 'B'.repeat(24), enabled: true, nodeIds: [], expiresAt: '2020-01-01T00:00:00.000Z', createdAt: new Date().toISOString() },
    { id: 'u-disabled', name: 'Disabled', token: 'C'.repeat(24), enabled: false, nodeIds: [], expiresAt: '', createdAt: new Date().toISOString() }
  );

  assert.equal(isUserActive(state.users[0]), true);
  assert.equal(isUserActive(state.users[1]), false);
  assert.equal(isUserActive(state.users[2]), false);

  const config = buildEdgeConfig(state);
  assert.ok(config.subs[token], 'the active subscription is published');
  assert.equal(config.subs['B'.repeat(24)], undefined);
  assert.equal(config.subs['C'.repeat(24)], undefined);
  assert.equal(config.settings.coverEnabled, true);
});

test('legacy states keep working and default settings gain the new fields', () => {
  const legacy = normalizeState({
    version: 1,
    rev: 3,
    settings: { edgeHost: 'edge-abc.user.workers.dev', panelTitle: 'CVS' },
    nodes: [{ id: 'node_1', name: 'Old', enabled: true, protocol: 'vless', address: { mode: 'workersdev', value: '', port: 443 }, transport: { type: 'ws', path: '/api/live', earlyData: 2048 }, security: { tls: true, alpn: ['http/1.1'], fingerprint: 'chrome' }, auth: { uuids: ['11111111-2222-4333-8444-555555555555'] } }]
  }, ENV);
  assert.equal(legacy.nodes[0].transport.path, '/api/live', 'existing paths are preserved');
  assert.equal(legacy.nodes[0].auth.uuids[0], '11111111-2222-4333-8444-555555555555');
  assert.equal(legacy.settings.clientTun, false);
  assert.equal(legacy.settings.defaultEarlyData, 2048);
  assert.equal(defaultSettings().coverHtml.includes('CVS'), false, 'the public cover never names the project');
});

test('ALPN must keep http/1.1 so WebSocket works', () => {
  const state = base();
  state.nodes.push(defaultNode(state.settings, {
    security: { tls: true, ech: false, echConfig: '', sni: 'edge-abc.user.workers.dev', host: 'edge-abc.user.workers.dev', alpn: ['h2'], fingerprint: 'chrome', fragment: false }
  }));
  const result = validateState(state, ENV);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => /http\/1\.1/.test(error.message)));
});
