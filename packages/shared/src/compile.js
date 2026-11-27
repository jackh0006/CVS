/**
 * Compiles one panel node into every supported client format, then compiles
 * the whole panel state into the edge's KV config.
 *
 * Only fields documented by the target client are emitted. Fragment and ECH
 * are emitted only where the client actually supports them.
 */

import { isIpLiteral } from './cf-ranges.js';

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
  return String(node.address.value || '').trim();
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
      path: pathWithEarlyData(node),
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

function xrayOutbound(node, uuid, name, state) {
  const address = resolveAddress(node, state);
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
      serverName: sni,
      allowInsecure: false
    };
    if (node.security.alpn?.length) stream.tlsSettings.alpn = [...node.security.alpn];
    if (node.security.fingerprint) stream.tlsSettings.fingerprint = node.security.fingerprint;
    if (node.security.ech && node.security.echConfig) stream.tlsSettings.echConfigList = node.security.echConfig;
  }
  const sockopt = {};
  if (state.settings.tcpFastOpen) sockopt.tcpFastOpen = true;
  if (state.settings.chainProxy?.type && state.settings.chainProxy?.host) sockopt.dialerProxy = 'chain';
  if (Object.keys(sockopt).length) stream.sockopt = sockopt;
  return {
    tag: name,
    protocol: node.protocol,
    settings: node.protocol === 'trojan' ? { servers: [{ address, port: node.address.port, password: node.auth.password }] } : {
      vnext: [{
        address,
        port: node.address.port,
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

function resolver(settings) {
  return settings.remoteDns || settings.privateDnsUrl ||
    (settings.edgeHost ? `https://${settings.edgeHost}${settings.dnsPath || '/dns-query'}` : 'https://1.1.1.1/dns-query');
}

function listenAddress(settings) {
  return settings.allowLan ? '0.0.0.0' : '127.0.0.1';
}

export function buildClashConfig(nodes, state) {
  if (!nodes.length) {
    return 'mixed-port: 7890\nallow-lan: false\nmode: rule\nlog-level: info\nproxies: []\n';
  }
  const names = uniqueNames(nodes);
  const proxies = nodes.map((node, i) => clashProxyLines(node, activeUuid(node), names[i], state).join('\n')).join('\n');
  const chain = state.settings.chainProxy;
  const chainLines = chain?.type ? [
    '  - ' + JSON.stringify({
      name: 'chain', type: chain.type, server: chain.host, port: chain.port,
      username: chain.username, password: chain.password, tfo: Boolean(state.settings.tcpFastOpen)
    })
  ] : [];
  return [
    '# CVS subscription — Fragment (if enabled) must be set in the client UI.',
    'mixed-port: 7890',
    `allow-lan: ${Boolean(state.settings.allowLan)}`,
    `ipv6: ${state.settings.ipv6 !== false}`,
    'dns:',
    '  enable: true',
    ...(state.settings.localDns !== false ? [`  listen: ${listenAddress(state.settings)}:1053`] : []),
    `  ipv6: ${state.settings.ipv6 !== false}`,
    '  default-nameserver: ["https://1.1.1.1/dns-query"]',
    `  nameserver: [${yamlString(resolver(state.settings))}]`,
    'mode: rule',
    'log-level: info',
    'proxies:',
    proxies,
    ...chainLines,
    'proxy-groups:',
    '  - name: "Proxy"',
    ...(state.settings.pingInterval ? ['    type: url-test', '    url: https://www.gstatic.com/generate_204', `    interval: ${60 * state.settings.pingInterval}`] : ['    type: select']),
    '    proxies:',
    ...names.map((name) => `      - ${yamlString(name)}`),
    'rules:',
    '  - MATCH,Proxy',
    ''
  ].join('\n');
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
  if (names.length) {
    outbounds.push({
      type: state.settings.pingInterval ? 'urltest' : 'selector',
      tag: 'proxy',
      outbounds: names,
      ...(state.settings.pingInterval ? { interval: `${state.settings.pingInterval}m`, idle_timeout: `${Math.max(30, state.settings.pingInterval * 2)}m`, url: 'https://www.gstatic.com/generate_204' } : { default: names[0] })
    });
  }
  outbounds.push({ type: 'direct', tag: 'direct' });
  const settings = state.settings;
  const endpoint = new URL(resolver(settings));
  const listen = listenAddress(settings);
  const inbounds = [{ type: 'mixed', tag: 'mixed-in', listen, listen_port: 1080 }];
  const rules = [];
  if (settings.localDns) {
    inbounds.push({ type: 'direct', tag: 'dns-in', listen, listen_port: 1053 });
    rules.push({ inbound: 'dns-in', action: 'hijack-dns' });
  }
  return JSON.stringify({
    log: { level: 'info' },
    dns: {
      servers: [
        { type: 'https', tag: 'bootstrap', server: '1.1.1.1' },
        { type: 'https', tag: 'remote', server: endpoint.hostname.replace(/^\[|\]$/g, ''), server_port: Number(endpoint.port) || 443,
          path: endpoint.pathname + endpoint.search, domain_resolver: 'bootstrap' }
      ],
      final: 'remote', strategy: settings.ipv6 === false ? 'ipv4_only' : 'prefer_ipv4'
    },
    inbounds, outbounds,
    route: { default_domain_resolver: 'remote', rules, final: names.length ? 'proxy' : 'direct' }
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
  outbounds.push({ tag: 'direct', protocol: 'freedom' });
  // Workers WebSocket relays are TCP-only. Rejecting UDP makes browsers such
  // as Chrome fall back from QUIC/HTTP3 to TCP/TLS instead of silently timing
  // out. This mirrors BPB's normal Worker Xray profile behavior.
  outbounds.push({ tag: 'block', protocol: 'blackhole', settings: { response: { type: 'none' } } });
  const config = {
    log: { loglevel: 'warning' },
    outbounds,
    routing: { domainStrategy: 'AsIs', rules: [] }
  };
  const listen = listenAddress(state.settings);
  const sniffing = { enabled: true, destOverride: ['http', 'tls'], routeOnly: true };
  // Standard local ports also make the downloaded config usable in
  // V2rayNG's Proxy-only fallback mode. For Android-wide routing, V2rayNG's
  // VPN mode owns the TUN interface and sends app traffic into the core.
  config.inbounds = [
    { tag: 'socks-in', listen, port: 10808, protocol: 'socks', settings: { udp: false }, sniffing },
    { tag: 'http-in', listen, port: 10809, protocol: 'http', settings: {}, sniffing }
  ];
  if (state.settings.localDns) {
    config.inbounds.push({ tag: 'dns-in', listen, port: 1053, protocol: 'dokodemo-door', settings: { network: 'tcp,udp', address: '1.1.1.1', port: 53 } });
    outbounds.push({ tag: 'dns-out', protocol: 'dns', settings: { nonIPQuery: 'drop' } });
    config.routing.rules.push({ type: 'field', inboundTag: ['dns-in'], outboundTag: 'dns-out' });
  }
  config.routing.rules.push({ type: 'field', network: 'udp', outboundTag: 'block' });
  if (state.settings.pingInterval && names.length) {
    config.observatory = { subjectSelector: names, probeURL: 'https://www.gstatic.com/generate_204', probeInterval: `${state.settings.pingInterval}m` };
    config.routing.balancers = [{ tag: 'best', selector: names, strategy: { type: 'leastPing' } }];
    config.routing.rules.push({ type: 'field', inboundTag: ['socks-in', 'http-in'], balancerTag: 'best' });
  } else if (names.length) {
    config.routing.rules.push({ type: 'field', inboundTag: ['socks-in', 'http-in'], outboundTag: names[0] });
  }
  config.dns = {
    tag: 'resolver',
    servers: [resolver(state.settings)],
    queryStrategy: state.settings.ipv6 === false ? 'UseIPv4' : 'UseIP'
  };
  config.routing.rules.push({ type: 'field', inboundTag: ['resolver'], outboundTag: 'direct' });
  return JSON.stringify(config, null, 2);
}

export function isUserActive(user, at = Date.now()) {
  if (!user.enabled) return false;
  if (!user.expiresAt) return true;
  const ts = Date.parse(user.expiresAt);
  return Number.isFinite(ts) ? ts > at : true;
}

export function nodesForUser(state, user) {
  const enabled = state.nodes.filter((n) => n.enabled);
  if (!user.nodeIds?.length) return enabled;
  const allowed = new Set(user.nodeIds);
  return enabled.filter((n) => allowed.has(n.id));
}

/**
 * Build subscription payloads keyed by user token.
 */
export function buildSubscriptions(state, at = Date.now()) {
  const subs = {};
  for (const user of state.users || []) {
    if (!isUserActive(user, at)) continue;
    const nodes = nodesForUser(state, user);
    const names = uniqueNames(nodes);
    const vless = nodes.map((node, i) => buildVlessLink(node, activeUuid(node), state, names[i]));
    const payload = {
      name: user.name,
      updateHours: state.settings.subscriptionUpdateHours,
      vless,
      base64: b64encodeUtf8(vless.join('\n')),
      clash: buildClashConfig(nodes, state),
      singbox: buildSingboxConfig(nodes, state),
      xray: buildXrayConfig(nodes, state),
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
    if (!node.enabled) continue;
    routes[node.transport.path] = {
      id: node.id,
      name: node.name,
      protocol: node.protocol,
      ...(node.protocol === 'trojan' ? { password: node.auth.password } : {}),
      uuids: [...node.auth.uuids],
      upstream: resolveUpstream(state, node),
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
      dailyLimitBytes: Math.floor(Math.max(0, Number(state.settings.dailyLimitGiB) || 0) * 1024 * 1024 * 1024),
      coverEnabled: state.settings.coverEnabled !== false,
      coverHtml: state.settings.coverHtml || '',
      notFoundHtml: state.settings.notFoundHtml || ''
    },
    routes,
    subs: buildSubscriptions(state, at)
  };
}

export function subscriptionBody(sub, format) {
  if (!sub) return null;
  if (format === 'clash') return { body: sub.clash, type: 'text/yaml; charset=utf-8' };
  if (format === 'singbox' || format === 'sing-box') return { body: sub.singbox, type: 'application/json; charset=utf-8' };
  if (format === 'xray') return { body: sub.xray, type: 'application/json; charset=utf-8' };
  if (format === 'raw' || format === 'vless') return { body: sub.vless.join('\n') + '\n', type: 'text/plain; charset=utf-8' };
  return { body: sub.base64 + '\n', type: 'text/plain; charset=utf-8' };
}
