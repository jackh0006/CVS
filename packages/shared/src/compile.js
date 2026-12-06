// SPDX-License-Identifier: MIT
/**
 * Compiles one panel node into every supported client format, then compiles
 * the whole panel state into the edge's KV config.
 *
 * Only fields documented by the target client are emitted. Fragment and ECH
 * are emitted only where the client actually supports them.
 */

import { isIpLiteral } from './cf-ranges.js';
import { HTTP_PORTS, TLS_PORTS, isNodeExpired } from './schema.js';
import { tunnelDnsServers } from './resolvers.js';
import { smartFragmentVariants, xrayFragment } from './fragment.js';
import {
  GEO,
  SANCTION_SUFFIXES,
  clashDns,
  parseCustomRules,
  selectedGroups,
  singboxDns,
  singboxRuleSetFor,
  xrayDnsServers,
  xrayRouting
} from './routing.js';

export function b64encodeUtf8(text) {
  const bytes = new TextEncoder().encode(String(text));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function resolveAddress(node, state) {
  if (node.address.mode === 'workersdev') {
    return (node.address.value || state?.settings?.customCdn || state?.settings?.edgeHost || '').trim();
  }
  return String(node.address.value || (node.address.values || [])[0] || '').trim();
}

export function resolveSni(node, state) {
  if (node.security.sni) return node.security.sni;
  if (node.address.mode === 'domain') return node.address.value;
  if (node.address.mode === 'workersdev') return node.address.value || state.settings.edgeHost;
  return '';
}

export function resolveHost(node, state) {
  return node.security.host || resolveSni(node, state) || resolveAddress(node, state);
}

export function pathWithEarlyData(node) {
  const path = node.transport.path || '/';
  if (!node.transport.earlyData) return path;
  return `${path}${path.includes('?') ? '&' : '?'}ed=${node.transport.earlyData}`;
}

function authorityHost(host) {
  return isIpLiteral(host) && host.includes(':') ? `[${host}]` : host;
}

function activeUuid(node) {
  return node.auth.uuids[0];
}

export function buildVlessLink(node, uuid, state, name = node.name) {
  const address = resolveAddress(node, state);
  const sni = resolveSni(node, state);
  const host = resolveHost(node, state);
  const params = [
    ['encryption', 'none'],
    ['security', node.security.tls ? 'tls' : 'none'],
    ['type', 'ws']
  ];
  if (node.security.tls) {
    if (sni) params.push(['sni', sni]);
    if (node.security.fingerprint) params.push(['fp', node.security.fingerprint]);
    if (node.security.alpn?.length) params.push(['alpn', node.security.alpn.join(',')]);
    if (node.security.ech && node.security.echConfig) params.push(['ech', node.security.echConfig]);
  }
  params.push(['host', host]);
  params.push(['path', pathWithEarlyData(node)]);
  if (node.protocol === 'trojan') params.shift();
  const query = params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const credential = node.protocol === 'trojan' ? encodeURIComponent(node.auth.password) : uuid;
  return `${node.protocol}://${credential}@${authorityHost(address)}:${node.address.port}?${query}#${encodeURIComponent(name)}`;
}

function uniqueNames(nodes) {
  const used = new Set(['direct', 'proxy', 'Proxy', 'chain', 'dns-out', 'DIRECT', 'REJECT', 'GLOBAL']);
  const names = [];
  for (const node of nodes) {
    const base = node.name || 'Node';
    let name = base;
    let suffix = 2;
    while (used.has(name)) name = `${base} (${suffix++})`;
    used.add(name);
    names.push(name);
  }
  return names;
}

function yamlString(value) {
  return JSON.stringify(String(value));
}

function clashProxyLines(node, uuid, name, state) {
  const address = resolveAddress(node, state);
  const sni = resolveSni(node, state);
  const host = resolveHost(node, state);
  const lines = [
    `  - name: ${yamlString(name)}`,
    `    type: ${node.protocol}`,
    `    server: ${yamlString(address)}`,
    `    port: ${node.address.port}`,
    node.protocol === 'trojan' ? `    password: ${yamlString(node.auth.password)}` : `    uuid: ${yamlString(uuid)}`,
    '    network: ws',
    '    udp: false',
    `    tls: ${node.security.tls ? 'true' : 'false'}`
  ];
  if (node.security.tls) {
    lines.push(`    servername: ${yamlString(sni)}`);
    lines.push('    skip-cert-verify: false');
    lines.push(`    client-fingerprint: ${yamlString(node.security.fingerprint || 'chrome')}`);
    if (node.security.alpn?.length) {
      lines.push(`    alpn: [${node.security.alpn.map(yamlString).join(', ')}]`);
    }
    if (node.security.ech) {
      lines.push('    ech-opts:');
      lines.push('      enable: true');
      if (node.security.echConfig) lines.push(`      config: ${yamlString(node.security.echConfig)}`);
      else if (sni) lines.push(`      query-server-name: ${yamlString(sni)}`);
    }
  }
  if (state.settings.tcpFastOpen) lines.push('    tfo: true');
  if (state.settings.chainProxy?.type) lines.push('    dialer-proxy: "chain"');
  lines.push('    ws-opts:');
  lines.push(`      path: ${yamlString(pathWithEarlyData(node))}`);
  lines.push('      headers:');
  lines.push(`        Host: ${yamlString(host)}`);
  if (node.transport.earlyData) {
    lines.push(`      max-early-data: ${node.transport.earlyData}`);
    lines.push('      early-data-header-name: Sec-WebSocket-Protocol');
  }
  return lines;
}

export function buildClash(node, uuid, state, name = node.name) {
  return clashProxyLines(node, uuid, name, state).join('\n');
}

function singboxOutbound(node, uuid, name, state) {
  const address = resolveAddress(node, state);
  const sni = resolveSni(node, state);
  const host = resolveHost(node, state);
  const out = {
    type: node.protocol,
    tag: name,
    server: address,
    server_port: node.address.port,
    ...(node.protocol === 'trojan' ? { password: node.auth.password } : { uuid }),
    network: 'tcp',
    tls: {
      enabled: Boolean(node.security.tls)
    },
    transport: {
      type: 'ws',
      // sing-box escapes a query appended to the path, so `?ed=` would reach
      // the edge as part of the pathname and 404. `max_early_data` below is the
      // supported way to turn early data on for sing-box.
      path: node.transport.path || '/',
      headers: { Host: host }
    },
    multiplex: { enabled: false }
  };
  if (node.transport.earlyData) {
    out.transport.max_early_data = node.transport.earlyData;
    out.transport.early_data_header_name = 'Sec-WebSocket-Protocol';
  }
  if (state.settings.tcpFastOpen) out.tcp_fast_open = true;
  if (state.settings.chainProxy?.type && state.settings.chainProxy?.host) out.detour = 'chain';
  if (node.security.tls) {
    out.tls.server_name = sni;
    if (node.security.alpn?.length) out.tls.alpn = [...node.security.alpn];
    out.tls.utls = { enabled: true, fingerprint: node.security.fingerprint || 'chrome' };
    if (node.security.ech) {
      out.tls.ech = { enabled: true };
      if (sni) out.tls.ech.query_server_name = sni;
    }
    if (node.security.fragment) {
      out.tls.fragment = true;
      out.tls.record_fragment = true;
    }
  }
  return out;
}

function xrayOutbound(node, uuid, name, state, endpoint = null) {
  const address = endpoint?.address || resolveAddress(node, state);
  const port = Number(endpoint?.port) || node.address.port;
  const sni = resolveSni(node, state);
  const host = resolveHost(node, state);
  const stream = {
    network: 'ws',
    security: node.security.tls ? 'tls' : 'none',
    wsSettings: {
      path: pathWithEarlyData(node),
      headers: { Host: host }
    }
  };
  if (node.security.tls) {
    stream.tlsSettings = {
      serverName: node.security.echServerName || sni,
      allowInsecure: false
    };
    if (node.security.alpn?.length) stream.tlsSettings.alpn = [...node.security.alpn];
    if (node.security.fingerprint) stream.tlsSettings.fingerprint = node.security.fingerprint;
    if (node.security.ech && node.security.echConfig) stream.tlsSettings.echConfigList = node.security.echConfig;
    const fragment = xrayFragment(state.settings);
    if (fragment) stream.tlsSettings.fragment = fragment;
  }
  // Fast dual-stack dialing plus keepalive for long-lived tunnels.
  const sockopt = {
    tcpNoDelay: true,
    tcpKeepAliveIdle: 60,
    happyEyeballs: { tryDelayMs: 250, prioritizeIPv6: false, interleave: 2, maxConcurrent: 4 }
  };
  if (state.settings.tcpFastOpen) sockopt.tcpFastOpen = true;
  if (state.settings.chainProxy?.type && state.settings.chainProxy?.host) sockopt.dialerProxy = 'chain';
  stream.sockopt = sockopt;
  return {
    tag: name,
    protocol: node.protocol,
    settings: node.protocol === 'trojan' ? { servers: [{ address, port, password: node.auth.password }] } : {
      vnext: [{
        address,
        port,
        users: [{ id: uuid, encryption: 'none' }]
      }]
    },
    streamSettings: stream
  };
}

/**
 * Build every client artifact for one node.
 * @returns {{vless:string, clash:string, singbox:string, xray:string}}
 */
export function buildNodeArtifacts(node, state, name = node.name) {
  const uuid = activeUuid(node);
  return {
    vless: buildVlessLink(node, uuid, state),
    clash: buildClash(node, uuid, state, name),
    singbox: JSON.stringify(singboxOutbound(node, uuid, name, state)),
    xray: JSON.stringify(xrayOutbound(node, uuid, name, state))
  };
}

function listenAddress(settings) {
  return settings.allowLan ? '0.0.0.0' : '127.0.0.1';
}

export function buildClashConfig(nodes, state) {
  if (!nodes.length) {
    return 'mixed-port: 7890\nallow-lan: false\nmode: rule\nlog-level: info\nproxies: []\n';
  }
  const names = uniqueNames(nodes);
  const settings = state.settings;
  const proxies = nodes.map((node, i) => clashProxyLines(node, activeUuid(node), names[i], state).join('\n')).join('\n');
  const chain = settings.chainProxy;
  const chainLines = chain?.type ? [
    '  - ' + JSON.stringify({
      name: 'chain', type: chain.type, server: chain.host, port: chain.port,
      username: chain.username, password: chain.password, tfo: Boolean(settings.tcpFastOpen)
    })
  ] : [];
  const usePing = settings.bestPing !== false && names.length > 1;
  const probe = Number(settings.probeIntervalSeconds) || 30;
  const dns = clashDns(settings, tunnelDnsServers(settings)[0]);
  const policyEntries = Object.entries(dns.policy);
  return [
    '# Generated client profile — Fragment (if enabled) must be set in the client UI.',
    'mixed-port: 7890',
    `allow-lan: ${Boolean(settings.allowLan)}`,
    `ipv6: ${settings.ipv6 !== false}`,
    ...(settings.clientTun ? [
      'tun:',
      '  enable: true',
      '  stack: mixed',
      '  auto-route: true',
      '  auto-detect-interface: true',
      '  dns-hijack:',
      '    - any:53',
      '    - tcp://any:53'
    ] : []),
    'sniffer:',
    '  enable: true',
    '  parse-pure-ip: true',
    '  override-destination: true',
    '  sniff:',
    '    TLS:',
    '      ports: [443, 8443]',
    '    HTTP:',
    '      ports: [80, 8080-8880]',
    'dns:',
    '  enable: true',
    ...(settings.localDns !== false ? [`  listen: ${listenAddress(settings)}:1053`] : []),
    `  ipv6: ${settings.ipv6 !== false}`,
    `  enhanced-mode: ${settings.fakeDns ? 'fake-ip' : 'redir-host'}`,
    '  fake-ip-range: 198.18.0.1/16',
    '  default-nameserver: ["https://1.1.1.1/dns-query"]',
    '  proxy-server-nameserver: ["https://1.1.1.1/dns-query"]',
    `  nameserver: [${yamlString(dns.nameserver)}]`,
    ...(policyEntries.length ? ['  nameserver-policy:', ...policyEntries.map(([key, value]) => `    ${yamlString(key)}: ${yamlString(value)}`)] : []),
    'geodata-mode: true',
    'mode: rule',
    'log-level: info',
    'proxies:',
    proxies,
    ...chainLines,
    'proxy-groups:',
    '  - name: "Proxy"',
    ...(usePing ? ['    type: url-test', '    url: https://www.gstatic.com/generate_204', `    interval: ${probe}`] : ['    type: select']),
    '    proxies:',
    ...names.map((name) => `      - ${yamlString(name)}`),
    'rules:',
    ...clashRuleLines(settings),
    '  - MATCH,Proxy',
    ''
  ].join('\n');
}

/** Clash Meta rules, in the same order as the Xray and sing-box profiles. */
export function clashRuleLines(settings) {
  const { bypass, block, sanction } = selectedGroups(settings);
  const lines = [];
  const customBlock = parseCustomRules(settings.customBlock);
  const customBypass = parseCustomRules(settings.customBypass);
  const customSanction = parseCustomRules(settings.customSanction);
  // Public geo datasets use "cn" (category-cn does not exist).
  const domestic = { iran: 'category-ir', china: 'cn', russia: 'category-ru' };
  const blocked = new Set();
  for (const group of block) {
    const name = GEO[group]?.clash?.[0]?.file;
    if (name && !blocked.has(name)) {
      blocked.add(name);
      lines.push(`  - GEOSITE,${name},REJECT`);
    }
  }
  for (const domain of customBlock.domain) lines.push(`  - DOMAIN-SUFFIX,${domain},REJECT`);
  for (const domain of customBlock.full) lines.push(`  - DOMAIN,${domain},REJECT`);
  for (const keyword of customBlock.keyword) lines.push(`  - DOMAIN-KEYWORD,${keyword},REJECT`);
  for (const ip of customBlock.ip) lines.push(`  - IP-CIDR,${ip},REJECT,no-resolve`);
  lines.push('  - IP-CIDR,127.0.0.0/8,DIRECT,no-resolve', '  - IP-CIDR,10.0.0.0/8,DIRECT,no-resolve', '  - IP-CIDR,172.16.0.0/12,DIRECT,no-resolve', '  - IP-CIDR,192.168.0.0/16,DIRECT,no-resolve');
  for (const group of bypass) {
    const name = domestic[group];
    if (name) lines.push(`  - GEOSITE,${name},DIRECT`, `  - GEOIP,${group === 'iran' ? 'IR' : group === 'china' ? 'CN' : 'RU'},DIRECT`);
  }
  for (const domain of customBypass.domain) lines.push(`  - DOMAIN-SUFFIX,${domain},DIRECT`);
  for (const domain of customBypass.full) lines.push(`  - DOMAIN,${domain},DIRECT`);
  for (const ip of customBypass.ip) lines.push(`  - IP-CIDR,${ip},DIRECT,no-resolve`);
  for (const group of sanction) {
    for (const entry of GEO[group].clash) lines.push(`  - GEOSITE,${entry.file},DIRECT`);
  }
  for (const domain of SANCTION_SUFFIXES) lines.push(`  - DOMAIN-SUFFIX,${domain},DIRECT`);
  for (const domain of customSanction.domain) lines.push(`  - DOMAIN-SUFFIX,${domain},DIRECT`);
  if (settings.blockQuic) {
    lines.push('  - AND,((NETWORK,UDP),(DST-PORT,443)),REJECT', '  - NETWORK,UDP,REJECT');
  }
  return lines;
}

export function buildSingboxConfig(nodes, state) {
  const names = uniqueNames(nodes);
  const outbounds = nodes.map((node, i) => singboxOutbound(node, activeUuid(node), names[i], state));
  const chain = state.settings.chainProxy || {};
  if (names.length && chain.type && chain.host) {
    outbounds.push({
      type: chain.type === 'http' ? 'http' : 'socks',
      tag: 'chain',
      server: chain.host,
      server_port: chain.port,
      ...(state.settings.tcpFastOpen ? { tcp_fast_open: true } : {}),
      ...(chain.username ? { username: chain.username, password: chain.password } : {})
    });
  }
  const usePing = state.settings.bestPing !== false && names.length > 1;
  const probe = Number(state.settings.probeIntervalSeconds) || 30;
  if (names.length) {
    outbounds.push({
      type: usePing ? 'urltest' : 'selector',
      tag: 'proxy',
      outbounds: names,
      ...(usePing ? { interval: `${probe}s`, idle_timeout: `${Math.max(30, probe * 2)}s`, url: 'https://www.gstatic.com/generate_204' } : { default: names[0] })
    });
  }
  outbounds.push({ type: 'direct', tag: 'direct' });
  outbounds.push({ type: 'block', tag: 'block' });

  const settings = state.settings;
  const remoteDoh = tunnelDnsServers(settings)[0];
  const dns = singboxDns(settings, remoteDoh);
  const listen = listenAddress(settings);
  const mixed = {
    type: 'mixed',
    tag: 'mixed-in',
    listen,
    listen_port: 1080
  };
  const inbounds = [mixed];
  const rules = [];
  if (settings.clientTun) {
    inbounds.unshift({
      type: 'tun',
      tag: 'tun-in',
      address: ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'],
      mtu: 9000,
      auto_route: true,
      strict_route: true,
      stack: 'mixed'
    });
    rules.push({ protocol: 'dns', action: 'hijack-dns' });
  }
  if (settings.localDns) {
    inbounds.push({ type: 'direct', tag: 'dns-in', listen, listen_port: 1053 });
    rules.unshift({ inbound: 'dns-in', action: 'hijack-dns' });
  }

  // Same rule order as Xray: sniff, private, block, bypass, sanction, QUIC/UDP.
  // sing-box 1.11+ moved inbound sniffing to a route action (1.13 removed the
  // old inbound fields), so every profile needs this first.
  rules.push({ action: 'sniff' });
  rules.push({ ip_is_private: true, outbound: 'direct' });
  for (const group of selectedGroups(settings).block) {
    for (const entry of GEO[group]?.singbox || []) {
      const set = singboxRuleSetFor(entry);
      if (!dns.ruleSets.some((item) => item.tag === set.tag)) dns.ruleSets.push(set);
      if (!rules.some((rule) => rule.rule_set === set.tag && rule.outbound === 'block')) {
        rules.push({ rule_set: set.tag, outbound: 'block' });
      }
    }
  }
  for (const domain of parseCustomRules(settings.customBlock).domain) rules.push({ domain_suffix: [domain], outbound: 'block' });
  for (const group of selectedGroups(settings).bypass) {
    for (const entry of GEO[group]?.singbox || []) {
      const set = singboxRuleSetFor(entry);
      if (!dns.ruleSets.some((item) => item.tag === set.tag)) dns.ruleSets.push(set);
      if (!rules.some((rule) => rule.rule_set === set.tag && rule.outbound === 'direct')) {
        rules.push({ rule_set: set.tag, outbound: 'direct' });
      }
    }
  }
  for (const domain of parseCustomRules(settings.customBypass).domain) rules.push({ domain_suffix: [domain], outbound: 'direct' });
  if (settings.sanctionBypass) {
    for (const entry of GEO.sanction.singbox) {
      const set = singboxRuleSetFor(entry);
      if (!dns.ruleSets.some((item) => item.tag === set.tag)) dns.ruleSets.push(set);
      rules.push({ rule_set: set.tag, outbound: 'direct' });
    }
    rules.push({ domain_suffix: SANCTION_SUFFIXES, outbound: 'direct' });
  }
  if (settings.blockQuic) {
    rules.push({ protocol: 'quic', outbound: 'block' });
    rules.push({ network: 'udp', port: 443, outbound: 'block' });
    rules.push({ network: 'udp', outbound: 'block' });
  }

  return JSON.stringify({
    log: { level: 'info' },
    dns: {
      servers: dns.servers,
      rules: dns.rules,
      final: 'remote',
      strategy: settings.ipv6 === false ? 'ipv4_only' : 'prefer_ipv4'
    },
    inbounds,
    outbounds,
    route: {
      rule_set: dns.ruleSets,
      default_domain_resolver: 'remote',
      rules,
      final: names.length ? 'proxy' : 'direct'
    }
  }, null, 2);
}

export function buildXrayConfig(nodes, state) {
  const names = uniqueNames(nodes);
  const outbounds = nodes.map((node, i) => xrayOutbound(node, activeUuid(node), names[i], state));
  const chain = state.settings.chainProxy || {};
  if (names.length && chain.type && chain.host) {
    outbounds.push({
      tag: 'chain',
      protocol: chain.type === 'http' ? 'http' : 'socks',
      ...(state.settings.tcpFastOpen ? { streamSettings: { sockopt: { tcpFastOpen: true } } } : {}),
      settings: {
        servers: [{
          address: chain.host,
          port: chain.port,
          ...(chain.username ? { users: [{ user: chain.username, pass: chain.password }] } : {})
        }]
      }
    });
  }
  outbounds.push({ tag: 'direct', protocol: 'freedom', settings: { domainStrategy: 'UseIP' } });
  // A blackhole that answers HTTP 403 fails fast instead of hanging the client.
  outbounds.push({ tag: 'block', protocol: 'blackhole', settings: { response: { type: 'http' } } });
  outbounds.push({ tag: 'dns-out', protocol: 'dns', settings: { nonIPQuery: 'drop' } });

  const settings = state.settings;
  const listen = listenAddress(settings);
  const sniffing = { enabled: true, destOverride: ['http', 'tls', 'quic'], routeOnly: false };
  const inbounds = [
    { tag: 'socks-in', listen, port: 10808, protocol: 'socks', settings: { udp: true }, sniffing },
    { tag: 'http-in', listen, port: 10809, protocol: 'http', settings: {}, sniffing }
  ];
  if (settings.localDns) {
    inbounds.push({ tag: 'dns-in', listen, port: 1053, protocol: 'dokodemo-door', settings: { network: 'tcp,udp', address: '1.1.1.1', port: 53 } });
  }

  const bestPing = settings.bestPing !== false && names.length > 1;
  const remoteDoh = tunnelDnsServers(settings)[0];
  const config = {
    version: { min: '1.8.0' },
    log: { loglevel: 'warning' },
    policy: {
      levels: { '0': { connIdle: 300, handshake: 4, uplinkOnly: 2, downlinkOnly: 2 } },
      system: { statsInboundUplink: true, statsInboundDownlink: true }
    },
    stats: {},
    inbounds,
    outbounds,
    dns: {
      servers: xrayDnsServers(settings, remoteDoh),
      queryStrategy: settings.ipv6 === false ? 'UseIPv4' : 'UseIP'
    },
    routing: { domainStrategy: 'IPIfNonMatch', rules: [] }
  };
  if (bestPing) {
    config.observatory = {
      subjectSelector: names,
      probeURL: 'https://www.gstatic.com/generate_204',
      probeInterval: `${settings.probeIntervalSeconds || 30}s`,
      enableConcurrency: true
    };
    config.routing.balancers = [{ tag: 'best', selector: names, strategy: { type: 'leastPing' } }];
  }
  config.routing.rules = xrayRouting(settings, bestPing ? { balancerTag: 'best' } : { proxyTag: names[0] });
  return JSON.stringify(config, null, 2);
}

/**
 * Expand every enabled node into the connect-address x port matrix the client
 * may use: the Worker/domain address, every saved clean IP, and the configured
 * ports. Names stay unique so each entry is selectable.
 */
export function variantNodes(state, limit = 256) {
  const settings = state.settings || {};
  const ports = (settings.clientPorts || [443]).slice(0, 8);
  const cleanIps = [...new Set((state.ipPools || []).flatMap((pool) => pool.addresses || []))];
  const out = [];
  const used = new Set();
  const push = (variant) => {
    if (out.length >= limit) return;
    let name = variant.name.slice(0, 56);
    let suffix = 2;
    while (used.has(name)) name = `${variant.name.slice(0, 52)} #${suffix++}`;
    used.add(name);
    out.push({ ...variant, name });
  };
  for (const node of state.nodes || []) {
    if (!node.enabled || isNodeExpired(node)) continue;
    const base = resolveAddress(node, state);
    const fallbackSni = node.security.sni
      || (node.address.mode === 'domain' ? node.address.value : '')
      || state.settings.edgeHost
      || '';
    const baseLabel = node.address.mode === 'domain' ? node.address.value : 'auto';
    for (const port of ports) {
      if (node.security.tls && HTTP_PORTS.includes(port)) continue;
      if (!node.security.tls && TLS_PORTS.includes(port)) continue;
      if (!base && !node.address.value) continue;
      push({ ...node, address: { ...node.address, port }, security: { ...node.security }, name: `${node.name} · ${baseLabel} · ${port}` });
    }
    // An explicit selection limits this node to those IPs. Otherwise an
    // automatic/domain node races every saved clean IP; an IP-mode node uses
    // its own address so matrix nodes do not expand into every other IP.
    const nodeIps = (node.address.values || []).length
      ? node.address.values
      : (node.address.mode === 'cfip' || node.address.mode === 'ip')
        ? (node.address.value ? [node.address.value] : [])
        : cleanIps;
    for (const ip of nodeIps) {
      const v6 = String(ip).includes(':');
      if (settings.ipVersion === 'v4' && v6) continue;
      if (settings.ipVersion === 'v6' && !v6) continue;
      for (const port of ports) {
        if (node.security.tls && HTTP_PORTS.includes(port)) continue;
        if (!node.security.tls && TLS_PORTS.includes(port)) continue;
        // The base loop already emitted this exact address/port.
        if (ip === base && port === node.address.port) continue;
        push({
          ...node,
          address: { ...node.address, mode: 'cfip', value: ip, values: [...node.address.values], port },
          // The clean IP is only the connect address; SNI/Host stay the Worker.
          security: { ...node.security, sni: fallbackSni, host: node.security.host || fallbackSni },
          name: `${node.name} · ${ip} · ${port}`
        });
      }
    }
  }
  return out;
}

function withoutChain(state) {
  return { ...state, settings: { ...state.settings, chainProxy: { type: '', host: '', port: 0, username: '', password: '' } } };
}

/**
 * Direct ("worker-less") configs: no relay, the client itself fragments the TLS
 * ClientHello. This is the only profile that keeps working when the Worker
 * quota is exhausted or workers.dev is blocked. HTTPS only by design.
 */
export function buildServerlessConfigs(state) {
  const fragment = xrayFragment(state.settings);
  if (!fragment) return [];
  const settings = state.settings;
  const make = (dnsServer, remarks) => ({
    version: { min: '1.8.0' },
    remarks,
    log: { loglevel: 'warning' },
    policy: {
      levels: { '0': { connIdle: 300, handshake: 4, uplinkOnly: 2, downlinkOnly: 2 } },
      system: { statsInboundUplink: true, statsInboundDownlink: true }
    },
    stats: {},
    inbounds: [
      { tag: 'socks-in', listen: listenAddress(settings), port: 10808, protocol: 'socks', settings: { udp: false }, sniffing: { enabled: true, destOverride: ['http', 'tls'], routeOnly: false } },
      { tag: 'http-in', listen: listenAddress(settings), port: 10809, protocol: 'http', settings: {}, sniffing: { enabled: true, destOverride: ['http', 'tls'], routeOnly: false } }
    ],
    outbounds: [{
      tag: 'direct',
      protocol: 'freedom',
      settings: { domainStrategy: 'UseIP' },
      streamSettings: { security: 'tls', tlsSettings: { fragment } }
    }],
    dns: {
      hosts: { 'dns.google': '8.8.8.8', 'dns.quad9.net': '9.9.9.9' },
      servers: [dnsServer],
      queryStrategy: settings.ipv6 === false ? 'UseIPv4' : 'UseIP'
    },
    routing: {
      domainStrategy: 'IPIfNonMatch',
      rules: [{ type: 'field', port: 53, outboundTag: 'direct' }]
    }
  });
  return [
    JSON.stringify(make('https://8.8.8.8/dns-query', 'Direct · TLS fragment · Google DNS'), null, 2),
    JSON.stringify(make('https://9.9.9.9/dns-query', 'Direct · TLS fragment · Quad9 DNS'), null, 2)
  ];
}

/**
 * Smart Fragment: one config that races every fragment value against the same
 * server. The client's observatory probes each outbound and leastPing keeps the
 * fastest one, which is how you find the value that survives a given ISP
 * without editing settings by hand.
 */
export function buildSmartFragmentConfig(state, node) {
  if (!node) return null;
  const base = JSON.parse(buildXrayConfig([node], withoutChain(state)));
  const template = base.outbounds[0];
  if (!template?.streamSettings?.tlsSettings) return null;
  const variants = smartFragmentVariants();
  const tags = [];
  const outbounds = variants.map((variant, index) => {
    const outbound = JSON.parse(JSON.stringify(template));
    outbound.tag = `frag-${index}`;
    outbound.streamSettings.tlsSettings.fragment = {
      packets: 'tlshello',
      length: `${variant.length}-${variant.length}`,
      interval: `${variant.interval}-${variant.interval}`
    };
    tags.push(outbound.tag);
    return outbound;
  });
  base.outbounds = [...outbounds, ...base.outbounds.slice(1)];
  base.remarks = `Smart Fragment · ${tags.length} values`;
  base.observatory = {
    subjectSelector: tags,
    probeURL: 'https://www.gstatic.com/generate_204',
    probeInterval: `${state.settings.probeIntervalSeconds || 30}s`,
    enableConcurrency: true
  };
  base.routing.balancers = [{ tag: 'best', selector: tags, strategy: { type: 'leastPing' } }];
  const last = base.routing.rules[base.routing.rules.length - 1];
  base.routing.rules[base.routing.rules.length - 1] = { type: 'field', inboundTag: last.inboundTag || ['socks-in', 'http-in'], balancerTag: 'best' };
  return base;
}

/**
 * One JSON ARRAY of complete Xray configs: every node variant, the same
 * variants through the chain proxy, a Best Ping config, and the direct
 * fragment configs.
 */
export function buildXrayConfigArray(state, variants = null) {
  const nodes = variants || variantNodes(state);
  const direct = withoutChain(state);
  const configs = [];
  for (const node of nodes) {
    const config = JSON.parse(buildXrayConfig([node], direct));
    config.remarks = node.name;
    configs.push(config);
  }
  const chain = state.settings.chainProxy;
  if (chain?.type && chain?.host) {
    for (const node of nodes) {
      const config = JSON.parse(buildXrayConfig([node], state));
      config.remarks = `${node.name} · chain`;
      configs.push(config);
    }
  }
  if (nodes.length > 1 && state.settings.bestPing !== false) {
    const best = JSON.parse(buildXrayConfig(nodes, direct));
    best.remarks = `Best Ping · ${nodes.length} servers`;
    configs.push(best);
  }
  if (xrayFragment(state.settings) && nodes.length) {
    const smart = buildSmartFragmentConfig(state, nodes[0]);
    if (smart) configs.push(smart);
  }
  if (state.settings.includeServerless !== false) {
    configs.push(...buildServerlessConfigs(state).map((text) => JSON.parse(text)));
  }
  return configs.slice(0, 60);
}

export function isUserActive(user, at = Date.now()) {
  if (!user.enabled) return false;
  if (!user.expiresAt) return true;
  const ts = Date.parse(user.expiresAt);
  return Number.isFinite(ts) ? ts > at : true;
}

export function nodesForUser(state, user) {
  const enabled = state.nodes.filter((n) => n.enabled && !isNodeExpired(n));
  if (!user.nodeIds?.length) return enabled;
  const allowed = new Set(user.nodeIds);
  return enabled.filter((n) => allowed.has(n.id));
}

/**
 * Build subscription payloads keyed by user token.
 */
export function buildSubscriptions(state, at = Date.now()) {
  const subs = {};
  const variants = variantNodes(state);
  for (const user of state.users || []) {
    if (!isUserActive(user, at)) continue;
    const allowed = new Set(user.nodeIds || []);
    const nodes = allowed.size ? variants.filter((node) => allowed.has(node.id)) : variants;
    const names = uniqueNames(nodes);
    const vless = nodes.map((node, i) => buildVlessLink(node, activeUuid(node), state, names[i]));
    const payload = {
      name: user.name,
      updateHours: state.settings.subscriptionUpdateHours,
      vless,
      base64: b64encodeUtf8(vless.join('\n')),
      clash: buildClashConfig(nodes, state),
      singbox: buildSingboxConfig(nodes, state),
      // A JSON array of ready configs (v2rayN / v2rayNG / MahsaNG / Streisand).
      xray: JSON.stringify(buildXrayConfigArray(state, nodes), null, 2),
      // The previous single-config shape, kept for older importers.
      xraySingle: buildXrayConfig(nodes, state),
      updatedAt: new Date(at).toISOString()
    };
    subs[user.token] = payload;
  }
  return subs;
}

export function resolveUpstream(state, node) {
  if (!node.upstreamId) return null;
  const upstream = (state.upstreams || []).find((u) => u.id === node.upstreamId);
  if (!upstream) return null;
  return {
    type: upstream.type,
    host: upstream.host,
    port: upstream.port,
    username: upstream.username || '',
    password: upstream.password || ''
  };
}

/**
 * The object written to CVS_KV as "edge:config".
 */
export function buildEdgeConfig(state, at = Date.now()) {
  const routes = {};
  for (const node of state.nodes || []) {
    if (!node.enabled || isNodeExpired(node)) continue;
    routes[node.transport.path] = {
      id: node.id,
      name: node.name,
      protocol: node.protocol,
      requestLimit: node.limits?.mode && node.limits.mode !== 'none' ? node.limits.requests : 0,
      limitMode: node.limits?.mode || 'none',
      ...(node.protocol === 'trojan' ? { password: node.auth.password } : {}),
      uuids: [...node.auth.uuids],
      upstream: node.upstreamId === 'pool' ? null : resolveUpstream(state, node),
      forceUpstream: Boolean(node.forceUpstream),
      upstreams: node.upstreamId === 'pool'
        ? (state.upstreams || []).filter((upstream) => upstream.type === 'raw').map((upstream) => ({
            id: upstream.id,
            host: upstream.host,
            port: upstream.port,
            type: upstream.type
          })).slice(0, 20)
        : undefined,
      nat64: node.nat64 || '',
      dohUrl: state.settings.dohUrl || 'https://cloudflare-dns.com/dns-query',
      ipv6: state.settings.ipv6 !== false,
      destPorts: Array.isArray(node.destPorts) ? [...node.destPorts] : [],
      allowCf: Boolean(node.allowCf || state.settings.allowCfDest),
      maxHeaderBytes: state.settings.maxHeaderBytes || 4096,
      blockPorts: Array.isArray(state.settings.blockPorts) ? [...state.settings.blockPorts] : [25]
    };
  }
  return {
    v: 1,
    rev: state.rev,
    publishedAt: new Date(at).toISOString(),
    settings: {
      edgeHost: state.settings.edgeHost || '',
      dohUrl: state.settings.dohUrl,
      dnsPath: state.settings.dnsPath || '/dns-query',
      privateDnsUrl: state.settings.privateDnsUrl || '',
      ipv6: state.settings.ipv6 !== false,
      fallbackDomain: state.settings.fallbackDomain || '',
      liveSessions: state.settings.liveSessions !== false,
      dohBudget: Number.isInteger(state.settings.dohSubrequestBudget) ? state.settings.dohSubrequestBudget : 40,
      dailyLimitBytes: Math.floor(Math.max(0, Number(state.settings.dailyLimitGiB) || 0) * 1024 * 1024 * 1024),
      coverEnabled: state.settings.coverEnabled !== false,
      coverHtml: state.settings.coverHtml || '',
      notFoundHtml: state.settings.notFoundHtml || ''
    },
    routes,
    subs: buildSubscriptions(state, at)
  };
}

/**
 * Paths that existed in the previously published edge config but not in the
 * next one. Used to tear down live tunnels when a server is deleted or turned
 * off, instead of waiting for the client to reconnect.
 */
export function revokedPaths(previous, next) {
  const before = Object.keys(previous?.routes || {});
  const after = new Set(Object.keys(next?.routes || {}));
  return before.filter((path) => !after.has(path));
}

export function subscriptionBody(sub, format) {
  if (!sub) return null;
  if (format === 'xray-single') return { body: sub.xraySingle || '', type: 'application/json; charset=utf-8' };
  if (format === 'clash') return { body: sub.clash, type: 'text/yaml; charset=utf-8' };
  if (format === 'singbox' || format === 'sing-box') return { body: sub.singbox, type: 'application/json; charset=utf-8' };
  if (format === 'xray') return { body: sub.xray, type: 'application/json; charset=utf-8' };
  if (format === 'raw' || format === 'vless') return { body: sub.vless.join('\n') + '\n', type: 'text/plain; charset=utf-8' };
  return { body: sub.base64 + '\n', type: 'text/plain; charset=utf-8' };
}
