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
    return (node.address.value || state?.settings?.edgeHost || '').trim();
  }
  return String(node.address.value || '').trim();
}

export function resolveSni(node, state) {
  if (node.security.sni) return node.security.sni;
  if (node.address.mode === 'domain') return node.address.value;
  if (node.address.mode === 'workersdev') return resolveAddress(node, state);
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
  const query = params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return `vless://${uuid}@${authorityHost(address)}:${node.address.port}?${query}#${encodeURIComponent(name)}`;
}

function uniqueNames(nodes) {
  const counts = new Map();
  const names = [];
  for (const node of nodes) {
    const base = node.name || 'Node';
    const count = (counts.get(base) || 0) + 1;
    counts.set(base, count);
    names.push(count === 1 ? base : `${base} (${count})`);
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
    '    type: vless',
    `    server: ${yamlString(address)}`,
    `    port: ${node.address.port}`,
    `    uuid: ${yamlString(uuid)}`,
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
    type: 'vless',
    tag: name,
    server: address,
    server_port: node.address.port,
    uuid,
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
  return {
    tag: name,
    protocol: 'vless',
    settings: {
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

export function buildClashConfig(nodes, state) {
  if (!nodes.length) {
    return 'mixed-port: 7890\nallow-lan: false\nmode: rule\nlog-level: info\nproxies: []\n';
  }
  const names = uniqueNames(nodes);
  const proxies = nodes.map((node, i) => clashProxyLines(node, activeUuid(node), names[i], state).join('\n')).join('\n');
  return [
    '# CV subscription — Fragment (if enabled) must be set in the client UI.',
    'mixed-port: 7890',
    'allow-lan: false',
    'mode: rule',
    'log-level: info',
    'proxies:',
    proxies,
    'proxy-groups:',
    '  - name: "Proxy"',
    '    type: select',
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
  if (outbounds.length) {
    outbounds.push({
      type: 'selector',
      tag: 'proxy',
      outbounds: names,
      default: names[0]
    });
  }
  outbounds.push({ type: 'direct', tag: 'direct' });
  return JSON.stringify({
    log: { level: 'info' },
    outbounds,
    route: { rules: [], final: outbounds.length > 1 ? 'proxy' : 'direct' }
  }, null, 2);
}

export function buildXrayConfig(nodes, state) {
  const names = uniqueNames(nodes);
  const outbounds = nodes.map((node, i) => xrayOutbound(node, activeUuid(node), names[i], state));
  outbounds.push({ tag: 'direct', protocol: 'freedom' });
  return JSON.stringify({
    log: { loglevel: 'warning' },
    outbounds,
    routing: { domainStrategy: 'AsIs', rules: [] }
  }, null, 2);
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
 * The object written to CV_KV as "edge:config".
 */
export function buildEdgeConfig(state, at = Date.now()) {
  const routes = {};
  for (const node of state.nodes || []) {
    if (!node.enabled) continue;
    routes[node.transport.path] = {
      id: node.id,
      name: node.name,
      uuids: [...node.auth.uuids],
      upstream: resolveUpstream(state, node),
      nat64: node.nat64 || '',
      dohUrl: state.settings.dohUrl || 'https://cloudflare-dns.com/dns-query',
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
      dnsPath: state.settings.dnsPath || '/api/resolve',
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
