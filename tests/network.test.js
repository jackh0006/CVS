// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseTrojan } from '../packages/shared/src/trojan.js';
import { defaultNode, defaultState, validateState } from '../packages/shared/src/schema.js';
import { buildClashConfig, buildEdgeConfig, buildSingboxConfig, buildXrayConfig } from '../packages/shared/src/compile.js';
import { handleDoh } from '../packages/shared/src/doh.js';

test('Trojan authenticates split headers, consumes both delimiters and preserves payload', () => {
  const password = 'Café: @ /?';
  const digest = createHash('sha224').update(password).digest('hex');
  const packet = Buffer.concat([Buffer.from(digest + '\r\n'), Buffer.from([1, 3, 4]), Buffer.from('test'), Buffer.from([1, 187, 13, 10, 255])]);
  for (let i = 0; i < packet.length - 1; i++) assert.equal(parseTrojan(packet.subarray(0, i), password).status, 'more');
  const parsed = parseTrojan(packet, password);
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.udp, false);
  assert.equal(parsed.host, 'test');
  assert.equal(parsed.port, 443);
  assert.deepEqual([...parsed.payload], [255]);
  assert.equal(parseTrojan(packet, 'wrong').status, 'bad');
  packet[packet.length - 2] = 0;
  assert.equal(parseTrojan(packet, password).status, 'bad');
});

test('network settings affect listeners, selectors, routes and credentials', () => {
  const state = defaultState({ EDGE_HOST: 'edge.example.com' });
  const node = defaultNode(state.settings, { protocol: 'trojan', auth: { password: 'a/b:@secret' }, transport: { type: 'ws', path: '/api/one', earlyData: 0 } });
  state.nodes.push(node);
  // Latency probing only applies once there is more than one node to choose
  // from, so a second node is required to exercise the urltest/observatory path.
  state.nodes.push(defaultNode(state.settings, { name: 'Second', transport: { type: 'ws', path: '/api/two', earlyData: 0 } }));
  Object.assign(state.settings, { customCdn: '192.0.2.42', allowLan: true, localDns: true, ipv6: false, pingInterval: 3 });
  state.users.push({ name: 'test', id: 'test', token: 'abcdefghijklmnopqrstuvwx', enabled: true });
  const sub = buildEdgeConfig(state).subs[state.users[0].token];
  const uri = new URL(sub.vless[0]);
  assert.equal(decodeURIComponent(uri.username), node.auth.password);
  assert.equal(uri.protocol, 'trojan:');
  assert.equal(uri.hostname, '192.0.2.42');
  assert.equal(uri.searchParams.get('sni'), 'edge.example.com');
  const xrayConfigs = JSON.parse(sub.xray);
  assert.ok(Array.isArray(xrayConfigs), 'xray is an array of complete configs');
  const best = xrayConfigs.find((config) => /^Best Ping/.test(config.remarks));
  assert.ok(best, 'a Best Ping config is included');
  assert.equal(best.observatory.probeInterval, '30s');
  assert.equal(best.routing.balancers[0].tag, 'best');
  assert.equal(xrayConfigs[0].outbounds[0].settings.servers[0].password, node.auth.password);
  assert.equal(xrayConfigs[0].inbounds.find(x => x.tag === 'dns-in').listen, '0.0.0.0');
  const sing = JSON.parse(sub.singbox);
  assert.equal(sing.outbounds.find(x => x.type === 'urltest').interval, '30s');
  assert.equal(sing.dns.strategy, 'ipv4_only');
  assert.equal(sing.inbounds.find(x => x.tag === 'dns-in').listen_port, 1053);
  assert.match(sub.clash, /interval: 30/);
  // A single node must not pay for latency probes.
  const single = JSON.parse(buildXrayConfig([state.nodes[0]], state));
  assert.equal(single.observatory, undefined);
  const singleSing = JSON.parse(buildSingboxConfig([state.nodes[0]], state));
  assert.equal(singleSing.outbounds.find((outbound) => outbound.tag === 'proxy').type, 'selector');
  assert.match(sub.clash, /allow-lan: true/);
  Object.assign(state.settings, { allowLan: false, localDns: false, pingInterval: 0, bestPing: false });
  for (const build of [buildSingboxConfig, buildXrayConfig]) {
    const profile = JSON.parse(build(state.nodes, state));
    if (build === buildXrayConfig) {
      assert.equal(profile.inbounds.length, 2);
      assert.deepEqual(profile.inbounds.map((inbound) => inbound.port), [10808, 10809]);
    } else {
      assert.equal(profile.inbounds.length, 1);
    }
    assert.equal(profile.inbounds[0].listen, '127.0.0.1');
  }
  assert.doesNotMatch(buildClashConfig(state.nodes, state), /listen:.*1053/);
  state.settings.remoteDns = 'udp://1.1.1.1';
  assert(validateState(state).errors.some(x => x.path === 'settings.remoteDns'));
});

test('DoH preserves the DNS wire response and validates the request media type', async (t) => {
  const wire = Uint8Array.from([0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1]);
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).protocol, 'https:');
    if (options.method === 'POST') assert.deepEqual(new Uint8Array(await options.body.arrayBuffer()), wire);
    else assert.equal(new URL(url).searchParams.get('dns'), Buffer.from(wire).toString('base64url'));
    return new Response(wire, { headers: { 'content-type': 'application/dns-message' } });
  });
  for (const method of ['GET', 'POST']) {
    const url = new URL('https://dns.test/api/resolve');
    const options = { method };
    if (method === 'GET') url.searchParams.set('dns', Buffer.from(wire).toString('base64url'));
    else Object.assign(options, { body: wire, headers: { 'content-type': 'application/dns-message' } });
    const res = await handleDoh(new Request(url, options), url);
    assert.equal(res.status, 200);
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), wire);
  }
  const url = new URL('https://dns.test/api/resolve');
  assert.equal((await handleDoh(new Request(url, { method: 'POST', body: 'invalid' }), url)).status, 415);
  assert.equal(fetch.mock.callCount(), 2);
});
