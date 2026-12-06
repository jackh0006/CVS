// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultNode,
  defaultState,
  isNodeExpired,
  normalizeNode,
  normalizeState,
  validateState
} from '../packages/shared/src/schema.js';
import {
  buildClashConfig,
  buildEdgeConfig,
  buildNodeArtifacts,
  buildSingboxConfig,
  buildSubscriptions,
  buildVlessLink,
  buildXrayConfig,
  pathWithEarlyData,
  subscriptionBody,
  variantNodes
} from '../packages/shared/src/compile.js';

const ENV = { EDGE_HOST: 'edge-abc.user.workers.dev' };

function stateWithNode(node, extra = {}) {
  const state = normalizeState(defaultState(ENV), ENV);
  state.nodes.push(node);
  return { ...state, ...extra };
}

test('builds a standard V2rayNG VLESS link', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  const node = defaultNode(state.settings, { transport: { type: 'ws', path: '/api/live', earlyData: 2048 } });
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
  const node = defaultNode(state.settings, { transport: { type: 'ws', path: '/api/live', earlyData: 2048 } });
  assert.equal(pathWithEarlyData(node), '/api/live?ed=2048');
  node.transport.path = '/custom?x=1';
  assert.equal(pathWithEarlyData(node), '/custom?x=1&ed=2048');
});

test('builds a published edge config and subscriptions', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  const node = defaultNode(state.settings, { transport: { type: 'ws', path: '/api/live', earlyData: 2048 } });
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
  assert.ok(xray.dns.servers.some((server) => server.address === 'https://dns.example.com/api/resolve'));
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

test('the DoH subrequest budget is published to the edge', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  assert.equal(buildEdgeConfig(state).settings.dohBudget, 40, 'Free-plan-safe default');
  state.settings.dohSubrequestBudget = 0;
  assert.equal(buildEdgeConfig(state).settings.dohBudget, 0, '0 means no guard (Paid)');
  state.settings.dohSubrequestBudget = 9000;
  assert.equal(buildEdgeConfig(state).settings.dohBudget, 9000);
});

test('Xray profile answers DNS locally, rejects QUIC and sniffs the real name', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  const node = defaultNode(state.settings, { transport: { type: 'ws', path: '/api/live', earlyData: 2048 } });
  state.nodes.push(node);
  const config = JSON.parse(buildXrayConfig(state.nodes, state));

  const socks = config.inbounds.find((inbound) => inbound.tag === 'socks-in');
  assert.equal(socks.settings.udp, true, 'tun2socks needs UDP so DNS can reach the core');
  assert.equal(socks.sniffing.routeOnly, false, 'the edge must resolve the sniffed name');
  assert.equal(socks.sniffing.enabled, true);

  const tags = config.routing.rules.map((rule) => rule.outboundTag);
  const dnsIndex = config.routing.rules.findIndex((rule) => rule.port === '53');
  const udpIndex = config.routing.rules.findIndex((rule) => rule.network === 'udp' && rule.port === '443');
  const anyUdpIndex = config.routing.rules.findIndex((rule) => rule.network === 'udp' && !rule.port);
  assert.ok(dnsIndex >= 0 && dnsIndex < udpIndex && udpIndex < anyUdpIndex, 'DNS must be matched before QUIC/UDP blocks');
  assert.equal(config.routing.rules[dnsIndex].outboundTag, 'dns-out');
  assert.equal(config.routing.rules[udpIndex].outboundTag, 'block');
  assert.ok(tags.includes('block'));
  assert.ok(config.outbounds.some((outbound) => outbound.tag === 'dns-out' && outbound.protocol === 'dns'));
  assert.deepEqual(config.dns.servers.map((server) => server.address), ['https://8.8.8.8/dns-query']);
  assert.equal(config.dns.tag, undefined, 'DNS queries must use the proxy outbound, not leak direct');
});

test('sing-box and Clash profiles block UDP/QUIC and sniff domains', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  state.nodes.push(defaultNode(state.settings, { transport: { type: 'ws', path: '/api/live', earlyData: 0 } }));

  const sing = JSON.parse(buildSingboxConfig(state.nodes, state));
  assert.ok(sing.outbounds.some((outbound) => outbound.type === 'block' && outbound.tag === 'block'));
  assert.ok(sing.route.rules.some((rule) => rule.protocol === 'quic' && rule.outbound === 'block'));
  assert.ok(sing.route.rules.some((rule) => rule.network === 'udp' && rule.port === 443));
  assert.ok(sing.route.rules.some((rule) => rule.action === 'sniff'), 'sniffing is a route action in sing-box 1.11+');
  assert.equal('sniff' in sing.inbounds[0], false, 'legacy inbound sniff field is removed in sing-box 1.13');

  const clash = buildClashConfig(state.nodes, state);
  assert.match(clash, /sniffer:\n  enable: true/);
  assert.match(clash, /enhanced-mode: redir-host/);
  state.settings.fakeDns = true;
  assert.match(buildClashConfig(state.nodes, state), /enhanced-mode: fake-ip/);
  state.settings.fakeDns = false;
  assert.match(clash, /AND,\(\(NETWORK,UDP\),\(DST-PORT,443\)\),REJECT/);
  assert.match(clash, /- NETWORK,UDP,REJECT/);
  assert.match(clash, /proxy-server-nameserver/);
});

test('the TUN inbound is opt-in and never breaks desktop imports by default', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  state.nodes.push(defaultNode(state.settings, { transport: { type: 'ws', path: '/api/live', earlyData: 0 } }));
  assert.equal(JSON.parse(buildSingboxConfig(state.nodes, state)).inbounds.some((inbound) => inbound.type === 'tun'), false);
  assert.doesNotMatch(buildClashConfig(state.nodes, state), /^tun:/m);

  state.settings.clientTun = true;
  const sing = JSON.parse(buildSingboxConfig(state.nodes, state));
  const tun = sing.inbounds.find((inbound) => inbound.type === 'tun');
  assert.ok(tun);
  assert.equal(tun.auto_route, true);
  assert.equal(tun.strict_route, true);
  assert.equal(tun.stack, 'mixed');
  assert.ok(sing.route.rules.some((rule) => rule.protocol === 'dns' && rule.action === 'hijack-dns'));
  assert.match(buildClashConfig(state.nodes, state), /^tun:\n  enable: true/m);
});

test('the private DoH URL is never used as the in-tunnel resolver', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  state.settings.remoteDns = `https://${state.settings.edgeHost}/dns-query`;
  state.nodes.push(defaultNode(state.settings, { transport: { type: 'ws', path: '/api/live', earlyData: 0 } }));
  const config = JSON.parse(buildXrayConfig(state.nodes, state));
  assert.equal(config.dns.servers.includes(state.settings.remoteDns), false, 'that would loop through the relay answering it');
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

  const a = defaultNode(state.settings, { name: 'A', transport: { type: 'ws', path: '/api/same', earlyData: 0 } });
  const b = defaultNode(state.settings, { name: 'B', transport: { type: 'ws', path: '/api/same', earlyData: 0 } });
  result = validateState({ ...state, nodes: [a, b] }, ENV);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /already used/.test(e.message)));

  const valid = defaultNode(state.settings);
  result = validateState({ ...state, nodes: [valid] }, ENV);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
});

test('a proxy can be the main exit, not only a fallback', () => {
  const state = normalizeState(defaultState(ENV), ENV);
  state.upstreams = [{ id: 'exit', name: 'VPS exit', type: 'socks5', host: '192.0.2.10', port: 1080, username: '', password: '', notes: '' }];
  const node = defaultNode(state.settings, { upstreamId: 'exit', forceUpstream: true, transport: { type: 'ws', path: '/api/forced', earlyData: 0 } });
  state.nodes = [node];
  const config = buildEdgeConfig(state);
  assert.equal(config.routes['/api/forced'].forceUpstream, true);
  assert.equal(config.routes['/api/forced'].upstream.type, 'socks5');
  assert.equal(validateState(state, ENV).ok, true);

  node.upstreamId = '';
  const invalid = validateState(state, ENV);
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.some((error) => /main exit/.test(error.message)));
});


test('a server can carry a per-period request budget and a delete date', () => {
  const state = normalizeState(defaultState({ EDGE_HOST: 'edge.example.workers.dev' }), { EDGE_HOST: 'edge.example.workers.dev' });
  const node = normalizeNode({
    ...state.nodes[0],
    limits: { mode: 'month', requests: 250000 },
    expiresAt: '2027-01-31'
  });
  assert.equal(node.limits.mode, 'month');
  assert.equal(node.limits.requests, 250000);
  assert.equal(node.expiresAt, '2027-01-31');
  assert.equal(isNodeExpired(node), false);
  assert.equal(isNodeExpired({ expiresAt: '2000-01-01' }), true);
  assert.equal(normalizeNode({ ...state.nodes[0], expiresAt: 'soon' }).expiresAt, '');
  // A mode without a value falls back to the free-plan reference.
  assert.equal(normalizeNode({ ...state.nodes[0], limits: { mode: 'day' } }).limits.requests, 100000);
});

test('an expired server is not published or served by the edge', () => {
  const env = { EDGE_HOST: 'edge.example.workers.dev' };
  const state = normalizeState(defaultState(env), env);
  state.nodes = [
    normalizeNode({ ...defaultNode(state.settings, { name: 'Live' }), enabled: true, transport: { path: '/api/live', earlyData: 0 } }),
    normalizeNode({
      ...defaultNode(state.settings, { name: 'Old' }),
      enabled: true,
      transport: { path: '/api/old', earlyData: 0 },
      expiresAt: '2000-01-01'
    })
  ];
  const config = buildEdgeConfig(state);
  assert.ok(config.routes['/api/live']);
  assert.equal(config.routes['/api/old'], undefined, 'expired route is not deployed');
  const variants = variantNodes(state);
  assert.ok(variants.some((variant) => variant.name.startsWith('Live')));
  assert.equal(variants.some((variant) => variant.name.startsWith('Old')), false, 'expired server is not published');
});

test('the edge config carries the per-server request limit', () => {
  const env = { EDGE_HOST: 'edge.example.workers.dev' };
  const state = normalizeState(defaultState(env), env);
  state.nodes = [normalizeNode({
    ...defaultNode(state.settings, { name: 'Budgeted' }),
    enabled: true,
    transport: { path: '/api/budgeted', earlyData: 0 },
    limits: { mode: 'week', requests: 700000 }
  })];
  const route = buildEdgeConfig(state).routes['/api/budgeted'];
  assert.equal(route.requestLimit, 700000);
  assert.equal(route.limitMode, 'week');
});
