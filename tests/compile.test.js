import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultNode,
  defaultState,
  normalizeState,
  validateState
} from '../packages/shared/src/schema.js';
import {
  buildEdgeConfig,
  buildNodeArtifacts,
  buildSubscriptions,
  buildVlessLink,
  buildXrayConfig,
  pathWithEarlyData,
  subscriptionBody
} from '../packages/shared/src/compile.js';

const ENV = { EDGE_HOST: 'edge-abc.user.workers.dev' };

function stateWithNode(node, extra = {}) {
  const state = normalizeState(defaultState(ENV), ENV);
  state.nodes.push(node);
  return { ...state, ...extra };
}

test('builds a standard V2rayNG VLESS link', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  const node = defaultNode(state.settings);
  node.name = 'EU stealth';
  const uuid = node.auth.uuids[0];
  const link = buildVlessLink(node, uuid, state);

  assert.match(link, /^vless:\/\//);
  assert.match(link, /@edge-abc\.user\.workers\.dev:443\?/);
  assert.match(link, /encryption=none/);
  assert.match(link, /security=tls/);
  assert.match(link, /type=ws/);
  assert.match(link, /sni=edge-abc\.user\.workers\.dev/);
  assert.match(link, /host=edge-abc\.user\.workers\.dev/);
  assert.match(link, /path=%2Fapi%2Flive%3Fed%3D2048/);
  assert.match(link, /fp=chrome/);
  assert.match(link, /alpn=http%2F1\.1/);
  assert.match(link, /#EU%20stealth$/);
});

test('brackets IPv6 addresses and emits ECH', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  const node = defaultNode(state.settings, {
    address: { mode: 'ip', value: '2001:db8::1', port: 443 },
    security: {
      tls: true,
      ech: true,
      echConfig: 'AEn+DQBFKwAgACAB',
      sni: 'cdn.example.com',
      host: 'cdn.example.com',
      alpn: ['http/1.1'],
      fingerprint: 'chrome',
      fragment: false
    }
  });
  const link = buildVlessLink(node, node.auth.uuids[0], state);
  assert.match(link, /@\[2001:db8::1\]:443/);
  assert.match(link, /ech=AEn%2BDQBFKwAgACAB/);
});

test('emits Clash, sing-box, and Xray artifacts', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  const node = defaultNode(state.settings);
  const artifacts = buildNodeArtifacts(node, state);

  assert.match(artifacts.clash, /type: vless/);
  assert.match(artifacts.clash, /network: ws/);
  assert.match(artifacts.clash, /ws-opts:/);
  assert.match(artifacts.clash, /Host: "edge-abc\.user\.workers\.dev"/);
  assert.match(artifacts.clash, /max-early-data: 2048/);

  const singbox = JSON.parse(artifacts.singbox);
  assert.equal(singbox.type, 'vless');
  assert.equal(singbox.tls.enabled, true);
  assert.equal(singbox.tls.utls.fingerprint, 'chrome');
  assert.equal(singbox.transport.type, 'ws');
  assert.equal(singbox.transport.max_early_data, 2048);

  const xray = JSON.parse(artifacts.xray);
  assert.equal(xray.protocol, 'vless');
  assert.equal(xray.streamSettings.network, 'ws');
  assert.equal(xray.streamSettings.security, 'tls');
  assert.equal(xray.streamSettings.wsSettings.headers.Host, 'edge-abc.user.workers.dev');
});

test('early data is appended without breaking the route path', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  const node = defaultNode(state.settings);
  assert.equal(pathWithEarlyData(node), '/api/live?ed=2048');
  node.transport.path = '/custom?x=1';
  assert.equal(pathWithEarlyData(node), '/custom?x=1&ed=2048');
});

test('builds a published edge config and subscriptions', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  const node = defaultNode(state.settings);
  node.name = 'Node one';
  state.nodes.push(node);
  state.users.push({
    id: 'usr_test',
    name: 'Alice',
    token: 'abcdefghijklmnopqrstuvwx',
    enabled: true,
    nodeIds: [node.id],
    expiresAt: '',
    createdAt: new Date().toISOString()
  });

  const config = buildEdgeConfig(state);
  assert.ok(config.routes['/api/live']);
  assert.equal(config.routes['/api/live'].uuids[0], node.auth.uuids[0]);
  assert.ok(config.subs.abcdefghijklmnopqrstuvwx);

  const sub = buildSubscriptions(state).abcdefghijklmnopqrstuvwx;
  const body = subscriptionBody(sub, '');
  assert.equal(body.type, 'text/plain; charset=utf-8');
  const decoded = Buffer.from(body.body.trim(), 'base64').toString('utf8');
  assert.match(decoded, /^vless:\/\//);
});

test('compiles custom CDN, IPv6, fallback, TFO, DNS and chain proxy', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  state.settings = {
    ...state.settings,
    privateDnsUrl: 'https://dns.example.com/api/resolve',
    remoteDns: 'https://dns.example.com/api/resolve',
    tcpFastOpen: true,
    ipv6: false,
    customCdn: 'cdn.example.com',
    fallbackDomain: 'example.org',
    liveSessions: false,
    chainProxy: { type: 'socks5', host: '127.0.0.1', port: 1080, username: '', password: '' }
  };
  const node = defaultNode(state.settings, {
    address: { mode: 'workersdev', value: '', port: 443 }
  });
  state.nodes.push(node);

  const link = buildVlessLink(node, node.auth.uuids[0], state);
  assert.match(link, /@cdn\.example\.com:443/);

  const xray = JSON.parse(buildXrayConfig(state.nodes, state));
  assert.ok(xray.dns.servers.includes('https://dns.example.com/api/resolve'));
  assert.equal(xray.dns.queryStrategy, 'UseIPv4');
  const out = xray.outbounds.find((item) => item.tag === node.name);
  assert.equal(out.streamSettings.sockopt.tcpFastOpen, true);
  assert.equal(out.streamSettings.sockopt.dialerProxy, 'chain');
  assert.ok(xray.outbounds.some((item) => item.tag === 'chain' && item.protocol === 'socks'));
  assert.deepEqual(xray.inbounds.map((item) => item.port), [10808, 10809, 1053]);
  assert.ok(xray.inbounds.slice(0, 2).every((item) => item.sniffing?.enabled));
  assert.ok(xray.routing.rules.some((item) => item.network === 'udp' && item.outboundTag === 'block'));

  const edge = buildEdgeConfig(state);
  assert.equal(edge.settings.fallbackDomain, 'example.org');
  assert.equal(edge.settings.liveSessions, false);
  assert.equal(edge.settings.dailyLimitBytes, 0);
  assert.equal(edge.routes[node.transport.path].ipv6, false);
});

test('compiles the global daily relay limit into bytes', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  state.settings.dailyLimitGiB = 2.5;
  assert.equal(buildEdgeConfig(state).settings.dailyLimitBytes, 2684354560);
});

test('compiles the private DNS path and rejects conflicts', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  assert.equal(state.settings.dnsPath, '/dns-query');
  const config = buildEdgeConfig(state);
  assert.equal(config.settings.dnsPath, '/dns-query');

  const badPath = normalizeState({ ...state, settings: { ...state.settings, dnsPath: '/bad path' } }, ENV);
  let result = validateState(badPath, ENV);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /Private DNS path/.test(e.message)));

  const node = defaultNode(state.settings, { transport: { type: 'ws', path: '/dns-query', earlyData: 0 } });
  result = validateState({ ...state, nodes: [node] }, ENV);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /private DNS endpoint/.test(e.message)));
});

test('normalizes and compiles a NAT64 prefix', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  const node = defaultNode(state.settings, { nat64: '[2a02:898:146:64::]/96' });
  assert.equal(node.nat64, '2a02:898:146:64::');
  state.nodes.push(node);

  const config = buildEdgeConfig(state);
  const route = config.routes[node.transport.path];
  assert.equal(route.nat64, '2a02:898:146:64::');
  assert.equal(route.dohUrl, 'https://cloudflare-dns.com/dns-query');

  const bad = defaultNode(state.settings, { nat64: 'not-a-prefix' });
  const result = validateState({ ...state, nodes: [bad] }, ENV);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /NAT64 prefix/.test(e.message)));
});

test('validation catches unsafe or impossible combinations', () => {
  const state = normalizeState(defaultState(ENV), ENV);

  const echOnWorkersDev = defaultNode(state.settings, {
    security: {
      tls: true, ech: true, echConfig: '', sni: '', host: '',
      alpn: ['http/1.1'], fingerprint: 'chrome', fragment: false
    }
  });
  let result = validateState({ ...state, nodes: [echOnWorkersDev] }, ENV);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /ECH requires a custom domain/.test(e.message)));

  const port80 = defaultNode(state.settings, { address: { mode: 'workersdev', value: '', port: 80 } });
  result = validateState({ ...state, nodes: [port80] }, ENV);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /plain-HTTP/.test(e.message)));

  const a = defaultNode(state.settings, { name: 'A' });
  const b = defaultNode(state.settings, { name: 'B' });
  result = validateState({ ...state, nodes: [a, b] }, ENV);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /already used/.test(e.message)));

  const valid = defaultNode(state.settings);
  result = validateState({ ...state, nodes: [valid] }, ENV);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
});
