// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { isCfIp } from '../packages/shared/src/cf-ranges.js';
import {
  isCloudflareResolver,
  resolverHost,
  tunnelDnsServers
} from '../packages/shared/src/resolvers.js';
import { defaultNode, defaultState, normalizeState } from '../packages/shared/src/schema.js';
import { buildClashConfig, buildSingboxConfig, buildXrayConfig } from '../packages/shared/src/compile.js';

const ENV = { EDGE_HOST: 'edge-abc.user.workers.dev' };

function stateWithNode() {
  const state = normalizeState(defaultState(ENV), ENV);
  state.nodes.push(defaultNode(state.settings, { transport: { type: 'ws', path: '/api/live', earlyData: 0 } }));
  return state;
}

test('Cloudflare resolvers are recognised by IP and hostname', () => {
  for (const url of [
    'https://1.1.1.1/dns-query',
    'https://1.0.0.1/dns-query',
    'https://[2606:4700:4700::1111]/dns-query',
    'https://cloudflare-dns.com/dns-query',
    'https://one.one.one.one/dns-query',
    'https://mozilla.cloudflare-dns.com/dns-query'
  ]) {
    assert.equal(isCloudflareResolver(url), true, url);
  }
  for (const url of [
    'https://8.8.8.8/dns-query',
    'https://9.9.9.9/dns-query',
    'https://dns.google/dns-query',
    'https://dns.quad9.net/dns-query',
    'https://1.1.1.1.example.net/dns-query'
  ]) {
    assert.equal(isCloudflareResolver(url), false, url);
  }
  assert.equal(resolverHost('https://[2606:4700:4700::1111]/dns-query'), '2606:4700:4700::1111');
  assert.equal(resolverHost('not a url'), '');
});

test('the tunneled resolver list never contains a Cloudflare address', () => {
  for (const remoteDns of ['', 'https://cloudflare-dns.com/dns-query', 'https://1.1.1.1/dns-query', 'https://edge-abc.user.workers.dev/dns-query']) {
    const servers = tunnelDnsServers({ remoteDns, edgeHost: ENV.EDGE_HOST });
    assert.ok(servers.length >= 1);
    for (const url of servers) {
      assert.equal(isCloudflareResolver(url), false, `${url} must not be tunneled`);
      const host = resolverHost(url);
      if (host) assert.equal(isCfIp(host), false, `${host} is a Cloudflare IP range`);
    }
  }
});

test('a safe custom resolver is preferred, a Cloudflare one is skipped', () => {
  const safe = tunnelDnsServers({ remoteDns: 'https://dns.quad9.net/dns-query' });
  assert.equal(safe[0], 'https://dns.quad9.net/dns-query');
  const cf = tunnelDnsServers({ remoteDns: 'https://cloudflare-dns.com/dns-query' });
  assert.equal(cf.includes('https://cloudflare-dns.com/dns-query'), false);
});

test('every generated profile only tunnels non-Cloudflare resolvers', () => {
  const state = stateWithNode();
  state.settings.remoteDns = 'https://cloudflare-dns.com/dns-query';

  const xray = JSON.parse(buildXrayConfig(state.nodes, state));
  for (const server of xray.dns.servers) assert.equal(isCloudflareResolver(server), false, server);

  const sing = JSON.parse(buildSingboxConfig(state.nodes, state));
  const remote = sing.dns.servers.find((server) => server.tag === 'remote');
  assert.ok(remote);
  assert.equal(isCloudflareResolver(`https://${remote.server}${remote.path || ''}`), false);

  // The Clash nameserver is what resolves names; the default/proxy nameserver
  // entries are direct bootstrap for the proxy endpoint and may be Cloudflare.
  const clash = buildClashConfig(state.nodes, state);
  const nameserver = /^  nameserver: \["([^"]+)"\]$/m.exec(clash);
  assert.ok(nameserver, 'clash nameserver present');
  assert.equal(isCloudflareResolver(nameserver[1]), false, nameserver[1]);
});
