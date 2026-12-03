// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultNode, defaultState, normalizeState, validateState } from '../packages/shared/src/schema.js';
import {
  buildClashConfig,
  buildSingboxConfig,
  buildSubscriptions,
  buildXrayConfig,
  buildXrayConfigArray,
  variantNodes
} from '../packages/shared/src/compile.js';
import { parseCustomRules } from '../packages/shared/src/routing.js';
import { normalizeFragment, smartFragmentVariants, xrayFragment } from '../packages/shared/src/fragment.js';

const ENV = { EDGE_HOST: 'edge-abc.user.workers.dev' };

function stateWith({ settings = {}, nodes = null } = {}) {
  const state = normalizeState(defaultState(ENV), ENV);
  Object.assign(state.settings, settings);
  state.nodes = nodes || [defaultNode(state.settings, { transport: { type: 'ws', path: '/api/live', earlyData: 0 } })];
  return state;
}

test('Xray subscription is an array of complete configs with remarks', () => {
  const state = stateWith();
  const configs = buildXrayConfigArray(state);
  assert.ok(Array.isArray(configs));
  assert.ok(configs.length >= 1);
  for (const config of configs) {
    assert.equal(typeof config.remarks, 'string');
    assert.ok(config.remarks.length > 0);
    assert.equal(config.version.min, '1.8.0');
    assert.ok(config.policy.levels['0'].connIdle >= 300);
    assert.equal(config.policy.levels['0'].handshake, 4);
    assert.ok(config.policy.system.statsInboundUplink);
    assert.ok(config.stats);
    assert.ok(config.outbounds.some((outbound) => outbound.tag === 'dns-out' && outbound.protocol === 'dns'));
    assert.ok(config.outbounds.some((outbound) => outbound.tag === 'direct' && outbound.settings.domainStrategy === 'UseIP'));
    assert.ok(config.outbounds.some((outbound) => outbound.tag === 'block' && outbound.settings.response.type === 'http'));
    assert.equal(config.routing.domainStrategy, 'IPIfNonMatch');
  }
});

test('Xray routing keeps DNS before QUIC and ends with the proxy', () => {
  const state = stateWith({ settings: { blockAds: true, bypassIran: true, sanctionBypass: true, blockQuic: true } });
  const config = JSON.parse(buildXrayConfig(state.nodes, state));
  const rules = config.routing.rules;
  const dnsFirst = rules.findIndex((rule) => rule.port === '53');
  const quic = rules.findIndex((rule) => rule.network === 'udp' && rule.port === '443');
  const udp = rules.findIndex((rule) => rule.network === 'udp' && !rule.port);
  const final = rules[rules.length - 1];
  assert.ok(dnsFirst >= 0 && dnsFirst < quic && quic < udp);
  assert.equal(final.inboundTag[0], 'socks-in');
  assert.equal(final.outboundTag, state.nodes[0].name);

  const domains = rules.flatMap((rule) => rule.domain || []);
  assert.ok(domains.includes('geosite:category-ads-all'), 'ads are blocked');
  assert.ok(domains.includes('geosite:category-ir'), 'Iran is bypassed');
  assert.ok(domains.includes('geosite:openai'), 'sanction list is routed direct');
  assert.ok(rules.some((rule) => rule.ip?.includes('geoip:private')), 'private IPs go direct');
});

test('Xray DNS maps bypass and sanction domains to the right resolvers', () => {
  const state = stateWith({ settings: { useLocalDns: true, localDnsAddress: '10.0.0.2', bypassIran: true, sanctionBypass: true, antiSanctionDns: 'https://9.9.9.9/dns-query' } });
  const config = JSON.parse(buildXrayConfig(state.nodes, state));
  const local = config.dns.servers.find((server) => server.address === '10.0.0.2');
  const anti = config.dns.servers.find((server) => server.address === 'https://9.9.9.9/dns-query');
  assert.ok(local, 'local resolver present');
  assert.ok(local.domains.includes('geosite:category-ir'));
  assert.ok(anti.domains.includes('geosite:openai'));
  const routing = config.routing.rules;
  assert.equal(routing[1].ip[0], '10.0.0.2', 'local resolver is dialed direct before the port-53 rule');
  assert.equal(routing[1].port, '53');
});

test('one setup expands into address x port variants without losing the SNI', () => {
  const state = stateWith({ settings: { clientPorts: [443, 8443] } });
  state.ipPools.push({ id: 'pool', name: 'clean', tag: '', addresses: ['104.16.1.1', '2606:4700::1'] });
  const variants = variantNodes(state);
  const clean = variants.filter((node) => node.address.mode === 'cfip');
  assert.ok(clean.length >= 4, 'two IPs x two ports');
  for (const node of clean) {
    assert.equal(node.security.sni, ENV.EDGE_HOST, 'SNI stays the Worker host');
  }
  assert.ok(variants.some((node) => node.address.port === 8443));
  // IPv4-only drops the IPv6 clean IP.
  state.settings.ipVersion = 'v4';
  assert.equal(variantNodes(state).some((node) => String(node.address.value).includes(':')), false);
});

test('Best Ping is a single config with an observatory and a leastPing balancer', () => {
  const state = stateWith();
  state.nodes.push(defaultNode(state.settings, { name: 'Second', transport: { type: 'ws', path: '/api/two', earlyData: 0 } }));
  const configs = buildXrayConfigArray(state);
  const best = configs.find((config) => /^Best Ping/.test(config.remarks));
  assert.ok(best);
  assert.equal(best.observatory.probeURL, 'https://www.gstatic.com/generate_204');
  assert.equal(best.observatory.probeInterval, '30s');
  assert.equal(best.routing.balancers[0].strategy.type, 'leastPing');
  assert.equal(best.outbounds.length >= 4, true);
});

test('chain variants exist next to the originals', () => {
  const state = stateWith({ settings: { chainProxy: { type: 'socks5', host: '127.0.0.1', port: 1080, username: '', password: '' } } });
  const configs = buildXrayConfigArray(state);
  const plain = configs.find((config) => !/chain/.test(config.remarks));
  const chained = configs.find((config) => /chain/.test(config.remarks));
  assert.ok(plain && chained);
  assert.equal(plain.outbounds.some((outbound) => outbound.tag === 'chain'), false, 'originals bypass the chain');
  assert.ok(chained.outbounds.some((outbound) => outbound.tag === 'chain'));
  assert.equal(chained.outbounds[0].streamSettings.sockopt.dialerProxy, 'chain');
});

test('sing-box and Clash emit geo rules in the documented order', () => {
  const state = stateWith({ settings: { bypassIran: true, blockAds: true, sanctionBypass: true, useLocalDns: true, localDnsAddress: '10.0.0.2' } });
  const sing = JSON.parse(buildSingboxConfig(state.nodes, state));
  const tags = sing.route.rules.map((rule) => rule.outbound || rule.action);
  assert.ok(tags.indexOf('direct') < tags.indexOf('block') || tags.indexOf('block') >= 0);
  assert.ok(sing.route.rule_set.some((set) => set.tag === 'geosite-category-ads-all'));
  assert.ok(sing.route.rule_set.some((set) => set.tag === 'geosite-category-ir'));
  const privateIndex = sing.route.rules.findIndex((rule) => rule.ip_is_private === true);
  const blockIndex = sing.route.rules.findIndex((rule) => rule.outbound === 'block');
  assert.ok(privateIndex >= 0 && (blockIndex === -1 || privateIndex < blockIndex), 'private destinations before block');
  assert.ok(sing.dns.rules.some((rule) => rule.server === 'anti'));

  const clash = buildClashConfig(state.nodes, state);
  const lines = clash.split('\n');
  const ads = lines.findIndex((line) => line.includes('GEOSITE,category-ads-all,REJECT'));
  const iran = lines.findIndex((line) => line.includes('GEOSITE,category-ir,DIRECT'));
  const quic = lines.findIndex((line) => line.includes('AND,((NETWORK,UDP),(DST-PORT,443)),REJECT'));
  const match = lines.findIndex((line) => line.includes('MATCH,Proxy'));
  assert.ok(ads >= 0 && ads < iran && iran < quic && quic < match);
  assert.match(clash, /nameserver-policy:/);
  assert.match(clash, /"geosite:category-ir": "10\.0\.0\.2"|geosite:category-ir/);
});

test('fragment profiles map to valid Xray settings and are validated', () => {
  assert.equal(xrayFragment({ fragmentProfile: 'off' }), null);
  const medium = xrayFragment({ fragmentProfile: 'medium' });
  assert.deepEqual(medium, { packets: 'tlshello', length: '100-100', interval: '2-2' });
  const custom = xrayFragment({ fragmentProfile: 'custom', fragmentLength: 999, fragmentDelay: 99 });
  assert.equal(custom.length, '500-500', 'length is clamped to 500');
  assert.equal(custom.interval, '30-30', 'delay is clamped to 30');
  assert.equal(normalizeFragment({ fragmentProfile: 'low' }).length, 10);
  assert.equal(smartFragmentVariants().length >= 20, true);

  const state = stateWith();
  state.settings.fragmentProfile = 'medium';
  const config = JSON.parse(buildXrayConfig(state.nodes, state));
  assert.deepEqual(config.outbounds[0].streamSettings.tlsSettings.fragment, medium);
});

test('Smart Fragment races every fragment value in one config', () => {
  const state = stateWith({ settings: { fragmentProfile: 'medium' } });
  const configs = buildXrayConfigArray(state);
  const smart = configs.find((config) => /^Smart Fragment/.test(config.remarks));
  assert.ok(smart, 'smart fragment config present');
  const variants = smart.outbounds.filter((outbound) => /^frag-/.test(outbound.tag));
  assert.equal(variants.length, smartFragmentVariants().length);
  assert.ok(variants.length >= 20);
  const lengths = new Set(variants.map((outbound) => outbound.streamSettings.tlsSettings.fragment.length));
  assert.ok(lengths.size > 3, 'values actually differ');
  assert.equal(smart.observatory.subjectSelector.length, variants.length);
  assert.equal(smart.routing.balancers[0].strategy.type, 'leastPing');
  assert.equal(smart.routing.rules[smart.routing.rules.length - 1].balancerTag, 'best');
});

test('serverless fragment configs exist and do not touch a Worker', () => {
  const state = stateWith({ settings: { fragmentProfile: 'medium', includeServerless: true } });
  const configs = buildXrayConfigArray(state);
  const direct = configs.filter((config) => /^Direct ·/.test(config.remarks));
  assert.equal(direct.length, 2);
  for (const config of direct) {
    assert.equal(config.outbounds.length, 1);
    assert.equal(config.outbounds[0].protocol, 'freedom');
    assert.ok(config.outbounds[0].streamSettings.tlsSettings.fragment);
    assert.equal(config.inbounds.some((inbound) => inbound.protocol === 'vless'), false);
  }
});

test('custom rules parse domains, CIDRs, keywords and regexps', () => {
  const parsed = parseCustomRules('example.com, *.sub.example.org, full:exact.example.net\n10.0.0.0/8\nkeyword:tracker\nregexp:^ad\\d+\\.\n1.2.3.4');
  assert.ok(parsed.domain.includes('example.com'));
  assert.ok(parsed.domain.includes('sub.example.org'));
  assert.ok(parsed.full.includes('exact.example.net'));
  assert.ok(parsed.keyword.includes('tracker'));
  assert.ok(parsed.regexp.includes('^ad\\d+\\.'));
  assert.ok(parsed.ip.includes('10.0.0.0/8'));
  assert.ok(parsed.ip.includes('1.2.3.4'));

  const state = stateWith({ settings: { blockAds: false, customBlock: 'ads.example\n203.0.113.0/24' } });
  const config = JSON.parse(buildXrayConfig(state.nodes, state));
  const blockRule = config.routing.rules.find((rule) => rule.outboundTag === 'block' && rule.domain);
  assert.ok(blockRule.domain.includes('ads.example'));
  assert.ok(config.routing.rules.some((rule) => rule.outboundTag === 'block' && rule.ip?.includes('203.0.113.0/24')));
});

test('the published subscription carries the array and the legacy single config', () => {
  const state = stateWith();
  state.users.push({ id: 'u', name: 'U', token: 'A'.repeat(24), enabled: true, nodeIds: [], expiresAt: '', createdAt: new Date().toISOString() });
  const sub = buildSubscriptions(state)[state.users[0].token];
  assert.ok(Array.isArray(JSON.parse(sub.xray)));
  const single = JSON.parse(sub.xraySingle);
  assert.equal(single.remarks, undefined);
  assert.ok(single.outbounds.length >= 3);
});

test('new settings are validated, not silently accepted', () => {
  const state = stateWith();
  state.settings.probeIntervalSeconds = 5;
  assert.equal(validateState(state, ENV).ok, false);
  state.settings.probeIntervalSeconds = 30;
  state.settings.fragmentLength = 900;
  assert.equal(validateState(state, ENV).ok, false);
  state.settings.fragmentLength = 100;
  state.settings.useLocalDns = true;
  state.settings.localDnsAddress = 'not a host';
  assert.equal(validateState(state, ENV).ok, false);
  state.settings.localDnsAddress = '10.0.0.2';
  assert.equal(validateState(state, ENV).ok, true, JSON.stringify(validateState(state, ENV).errors));
});

test('deleting a server removes its route and reports the path as revoked', async () => {
  const { buildEdgeConfig, revokedPaths } = await import('../packages/shared/src/compile.js');
  const state = stateWith();
  const path = state.nodes[0].transport.path;
  const before = buildEdgeConfig(state);
  assert.ok(before.routes[path], 'route exists before deletion');

  const after = buildEdgeConfig({ ...state, nodes: [] });
  assert.equal(after.routes[path], undefined, 'route is gone after deletion');
  assert.deepEqual(revokedPaths(before, after), [path], 'the removed path is reported so live tunnels can be closed');
  assert.deepEqual(revokedPaths(after, before), [], 'nothing is revoked when a path is added');
});

test('disabling a node also revokes its route', async () => {
  const { buildEdgeConfig, revokedPaths } = await import('../packages/shared/src/compile.js');
  const state = stateWith();
  const path = state.nodes[0].transport.path;
  const before = buildEdgeConfig(state);
  const disabled = buildEdgeConfig({ ...state, nodes: [{ ...state.nodes[0], enabled: false }] });
  assert.equal(disabled.routes[path], undefined);
  assert.deepEqual(revokedPaths(before, disabled), [path]);
});

test('generated profiles only use geo categories shipped by the public datasets', () => {
  const state = stateWith({
    settings: {
      bypassChina: true, bypassIran: true, bypassRussia: true,
      blockAds: true, blockMalware: true, blockPhishing: true, blockPorn: true, blockCrypto: true,
      sanctionBypass: true
    }
  });
  const bad = ['geosite:porn', 'geosite:malware', 'geosite:phishing', 'geosite:cryptominers', 'geosite:category-cn'];
  for (const config of buildXrayConfigArray(state)) {
    const text = JSON.stringify(config);
    for (const name of bad) assert.equal(text.includes(name), false, `Xray must not reference ${name}`);
    if (text.includes('bypassChina')) assert.equal(text.includes('geosite:cn'), true);
  }
  const xray = JSON.parse(buildXrayConfig(state.nodes, state));
  const names = xray.routing.rules.flatMap((rule) => rule.domain || []);
  assert.ok(names.includes('geosite:cn'), 'China uses the shipped "cn" category');
  assert.ok(names.includes('geosite:category-porn'), 'adult content uses category-porn');
  assert.equal(new Set(names).size, names.length, 'domain rules are de-duplicated');

  const sing = JSON.parse(buildSingboxConfig(state.nodes, state));
  const tags = sing.route.rule_set.map((set) => set.tag);
  assert.ok(tags.includes('geosite-cn'));
  assert.ok(tags.includes('geosite-category-porn'));
  assert.equal(new Set(tags).size, tags.length, 'rule sets are de-duplicated');
  for (const tag of tags) assert.equal(['geosite-porn', 'geosite-malware', 'geosite-phishing', 'geosite-cryptominers'].includes(tag), false, tag);
  const blockRules = sing.route.rules.filter((rule) => rule.outbound === 'block' && rule.rule_set);
  assert.equal(new Set(blockRules.map((rule) => rule.rule_set)).size, blockRules.length, 'no duplicate block rules');
  for (const inbound of sing.inbounds) {
    assert.equal('sniff' in inbound, false, 'sing-box 1.13 removed inbound sniff fields');
    assert.equal('inet4_address' in inbound, false, 'sing-box 1.13 uses address');
  }
  assert.ok(sing.route.rules.some((rule) => rule.action === 'sniff'));

  const clash = buildClashConfig(state.nodes, state);
  assert.match(clash, /GEOSITE,cn,DIRECT/);
  assert.doesNotMatch(clash, /GEOSITE,category-cn/);
  assert.doesNotMatch(clash, /GEOSITE,(porn|malware|phishing|cryptominers),/);
  assert.match(clash, /geodata-mode: true/);
});

test('sing-box keeps early data on the transport, not in the path', () => {
  const state = stateWith();
  state.settings.defaultEarlyData = 2048;
  state.nodes[0].transport.earlyData = 2048;
  const sing = JSON.parse(buildSingboxConfig(state.nodes, state));
  const outbound = sing.outbounds.find((item) => item.type === 'vless');
  assert.equal(outbound.transport.path, '/api/live');
  assert.equal(outbound.transport.max_early_data, 2048);
  assert.equal(outbound.transport.early_data_header_name, 'Sec-WebSocket-Protocol');
});

test('a server can carry a selected set of Cloudflare IPs in one config', () => {
  const state = stateWith();
  state.ipPools = [{ id: 'pool', name: 'Clean', tag: '', addresses: ['104.16.1.1', '104.16.2.2', '104.16.3.3'] }];
  const node = state.nodes[0];
  delete node.address.values;
  node.address = { mode: 'cfip', value: '104.16.1.1', values: ['104.16.1.1', '104.16.2.2', '104.16.3.3'], port: 443 };
  const variants = variantNodes(state).filter((item) => item.id === node.id);
  assert.deepEqual([...new Set(variants.map((item) => item.address.value))].sort(), ['104.16.1.1', '104.16.2.2', '104.16.3.3']);
  assert.equal(variants.length, 3, 'the base address is not duplicated');

  const config = JSON.parse(buildXrayConfig(nodesFromVariants(variants), state));
  const addresses = config.outbounds.filter((item) => item.protocol === 'vless').map((item) => item.settings.vnext[0].address);
  assert.deepEqual([...new Set(addresses)].sort(), ['104.16.1.1', '104.16.2.2', '104.16.3.3']);
  assert.equal(new Set(config.outbounds.filter((item) => item.protocol === 'vless').map((item) => item.streamSettings.wsSettings.path)).size, 1);
});

function nodesFromVariants(variants) {
  return variants;
}
