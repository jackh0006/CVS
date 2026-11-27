/**
 * Single source of truth for the panel state and edge config.
 * No runtime dependencies; runs in Workers and Node 18+.
 */

import { isIPv6, isIpLiteral, isValidHostname } from './cf-ranges.js';
import { isValidUuid } from './vless.js';

export const STATE_VERSION = 1;

export const ADDRESS_MODES = ['workersdev', 'domain', 'ip', 'cfip'];
export const UPSTREAM_TYPES = ['socks5', 'http', 'raw'];
export const TLS_PORTS = [443, 8443, 2053, 2083, 2087, 2096];
export const HTTP_PORTS = [80, 8080, 8880, 2052, 2082, 2086, 2095];
export const ALL_PROXY_PORTS = [...TLS_PORTS, ...HTTP_PORTS];

function normalizeNat64(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\/\d{1,3}$/, '').replace(/^\[|\]$/g, '');
}

export const DEFAULT_COVER_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CVS Studio — design & engineering</title>
<meta name="description" content="CVS Studio is an independent design and engineering practice.">
<style>
:root{color-scheme:light dark;--bg:#f7f7f5;--fg:#141414;--muted:#666;--line:#e3e3df;--card:#fff;--accent:#1f4fbf}
@media (prefers-color-scheme:dark){:root{--bg:#0e0f10;--fg:#eceff3;--muted:#9aa3ad;--line:#24282d;--card:#15181b;--accent:#7aa2ff}}
*{box-sizing:border-box}body{margin:0;font:16px/1.65 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:var(--bg);color:var(--fg)}
header{max-width:1040px;margin:0 auto;padding:28px 24px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line)}
.logo{font-weight:700;letter-spacing:-.02em;font-size:18px}.logo span{color:var(--accent)}
nav a{color:var(--muted);text-decoration:none;margin-left:22px;font-size:14px}nav a:hover{color:var(--fg)}
main{max-width:1040px;margin:0 auto;padding:72px 24px}
.hero{max-width:720px}.eyebrow{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin-bottom:18px}
h1{font-size:clamp(38px,6vw,64px);line-height:1.03;letter-spacing:-.035em;margin:0 0 22px}
.lead{font-size:19px;color:var(--muted);margin:0 0 34px}
.button{display:inline-block;background:var(--fg);color:var(--bg);padding:12px 18px;border-radius:10px;text-decoration:none;font-size:14px;font-weight:600}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin-top:64px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px}
.card h3{margin:0 0 8px;font-size:16px}.card p{margin:0;color:var(--muted);font-size:14px}
footer{max-width:1040px;margin:0 auto;padding:34px 24px;border-top:1px solid var(--line);color:var(--muted);font-size:13px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
</style>
</head>
<body>
<header><div class="logo">CVS<span>.</span></div><nav><a href="#work">Work</a><a href="#about">About</a><a href="#contact">Contact</a></nav></header>
<main>
  <section class="hero">
    <div class="eyebrow">Independent studio · est. 2019</div>
    <h1>Interfaces, systems, and the quiet details between them.</h1>
    <p class="lead">We design and build digital products for small teams who care about craft, speed, and longevity.</p>
    <a class="button" href="#contact">Start a conversation</a>
  </section>
  <section class="grid" id="work">
    <div class="card"><h3>Product design</h3><p>Research, interaction, design systems, and the hard parts of shipping.</p></div>
    <div class="card"><h3>Engineering</h3><p>TypeScript, edge infrastructure, performance, and resilient delivery.</p></div>
    <div class="card"><h3>Advisory</h3><p>Short engagements for teams that need a second pair of eyes.</p></div>
  </section>
</main>
<footer><span>© <span id="y"></span> CVS Studio</span><span>hello@example.com</span></footer>
<script>document.getElementById('y').textContent=new Date().getFullYear()</script>
</body>
</html>`;

export const DEFAULT_404_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found</title>
<style>body{font:16px/1.6 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#0e0f10;color:#e6edf7}main{text-align:center;padding:24px}h1{font-size:56px;margin:0 0 10px;letter-spacing:-.04em}p{color:#9aa3ad;margin:0}</style></head>
<body><main><h1>404</h1><p>The page you requested could not be found.</p></main></body></html>`;

export function nowIso() {
  return new Date().toISOString();
}

export function randomToken(bytes = 24) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let binary = '';
  for (const b of buf) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function newId(prefix = 'id') {
  const raw = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : randomToken(12).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16);
  return `${prefix}_${raw}`;
}

export function defaultSettings(env = {}) {
  return {
    panelTitle: 'CVS',
    edgeHost: typeof env.EDGE_HOST === 'string' ? env.EDGE_HOST : '',
    defaultFingerprint: 'chrome',
    defaultAlpn: ['http/1.1'],
    defaultEarlyData: 2048,
    coverEnabled: true,
    coverHtml: DEFAULT_COVER_HTML,
    notFoundHtml: DEFAULT_404_HTML,
    echAuto: true,
    dohUrl: 'https://cloudflare-dns.com/dns-query',
    dnsPath: '/dns-query',
    privateDnsUrl: env.PRIVATE_DNS_URL || '',
    ipv6: true,
    localDns: true,
    allowLan: false,
    tcpFastOpen: false,
    remoteDns: '',
    pingInterval: 0,
    customCdn: '',
    fallbackDomain: '',
    liveSessions: true,
    dailyLimitGiB: 0,
    chainProxy: { type: '', host: '', port: 0, username: '', password: '' },
    blockPorts: [25],
    allowCfDest: false,
    maxHeaderBytes: 4096,
    subscriptionUpdateHours: 12,
    panelNotice: ''
  };
}

export function defaultNode(settings, overrides = {}) {
  const uuid = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : '00000000-0000-4000-8000-000000000000';
  return normalizeNode({
    id: newId('node'),
    name: 'New node',
    enabled: true,
    protocol: 'vless',
    address: { mode: 'workersdev', value: '', port: 443 },
    transport: { type: 'ws', path: '/api/live', earlyData: settings.defaultEarlyData ?? 2048 },
    security: {
      tls: true,
      ech: false,
      echConfig: '',
      sni: '',
      host: '',
      alpn: [...(settings.defaultAlpn || ['http/1.1'])],
      fingerprint: settings.defaultFingerprint || 'chrome',
      fragment: false
    },
    auth: { uuids: [uuid] },
    upstreamId: '',
    nat64: '',
    destPorts: [],
    allowCf: false,
    notes: '',
    ...overrides
  });
}

export function normalizeNode(node) {
  const source = node && typeof node === 'object' ? node : {};
  const address = source.address && typeof source.address === 'object' ? source.address : {};
  const transport = source.transport && typeof source.transport === 'object' ? source.transport : {};
  const security = source.security && typeof source.security === 'object' ? source.security : {};
  const auth = source.auth && typeof source.auth === 'object' ? source.auth : {};
  const alpn = Array.isArray(security.alpn) && security.alpn.length
    ? security.alpn.filter((x) => typeof x === 'string')
    : ['http/1.1'];
  return {
    id: typeof source.id === 'string' ? source.id : newId('node'),
    name: typeof source.name === 'string' ? source.name : 'Node',
    enabled: source.enabled !== false,
    protocol: source.protocol || 'vless',
    address: {
      mode: ADDRESS_MODES.includes(address.mode) ? address.mode : 'workersdev',
      value: typeof address.value === 'string' ? address.value.trim() : '',
      port: Number.isInteger(address.port) ? address.port : Number(address.port) || 443
    },
    transport: {
      type: 'ws',
      path: typeof transport.path === 'string' && transport.path ? transport.path : '/api/live',
      earlyData: Number.isInteger(transport.earlyData) ? transport.earlyData : Number(transport.earlyData) || 0
    },
    security: {
      tls: security.tls !== false,
      ech: Boolean(security.ech),
      echConfig: typeof security.echConfig === 'string' ? security.echConfig.trim() : '',
      sni: typeof security.sni === 'string' ? security.sni.trim() : '',
      host: typeof security.host === 'string' ? security.host.trim() : '',
      alpn: alpn.length ? alpn : ['http/1.1'],
      fingerprint: typeof security.fingerprint === 'string' && security.fingerprint ? security.fingerprint : 'chrome',
      fragment: Boolean(security.fragment)
    },
    auth: {
      password: typeof auth.password === 'string' ? auth.password : '',
      uuids: Array.isArray(auth.uuids) && auth.uuids.length
        ? auth.uuids.filter((x) => typeof x === 'string')
        : []
    },
    upstreamId: typeof source.upstreamId === 'string' ? source.upstreamId : '',
    nat64: normalizeNat64(source.nat64),
    destPorts: Array.isArray(source.destPorts)
      ? source.destPorts.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0 && x < 65536)
      : [],
    allowCf: Boolean(source.allowCf),
    notes: typeof source.notes === 'string' ? source.notes : ''
  };
}

export function defaultState(env = {}) {
  const at = nowIso();
  return {
    version: STATE_VERSION,
    rev: 1,
    createdAt: at,
    updatedAt: at,
    lastPublishedAt: '',
    settings: defaultSettings(env),
    domains: [],
    ipPools: [],
    upstreams: [],
    nodes: [],
    users: [],
    audit: []
  };
}

export function normalizeState(input, env = {}) {
  const base = defaultState(env);
  const state = input && typeof input === 'object' ? input : {};
  const settings = { ...base.settings, ...(state.settings || {}) };
  settings.defaultAlpn = Array.isArray(settings.defaultAlpn) && settings.defaultAlpn.length
    ? settings.defaultAlpn.filter((x) => typeof x === 'string')
    : ['http/1.1'];
  settings.blockPorts = Array.isArray(settings.blockPorts)
    ? settings.blockPorts.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0 && x < 65536)
    : [25];
  settings.maxHeaderBytes = Number.isInteger(settings.maxHeaderBytes) ? settings.maxHeaderBytes : 4096;
  settings.subscriptionUpdateHours = Number.isInteger(settings.subscriptionUpdateHours)
    ? settings.subscriptionUpdateHours
    : 12;
  settings.dnsPath = typeof settings.dnsPath === 'string' && settings.dnsPath.trim() ? settings.dnsPath.trim() : '/dns-query';
  if (!settings.dnsPath.startsWith('/')) settings.dnsPath = `/${settings.dnsPath}`;
  settings.dnsPath = settings.dnsPath.replace(/\/+$/, '') || '/dns-query';
  settings.ipv6 = settings.ipv6 !== false;
  settings.localDns = settings.localDns !== false;
  settings.allowLan = settings.allowLan === true;
  settings.tcpFastOpen = settings.tcpFastOpen === true;
  settings.liveSessions = settings.liveSessions !== false;
  settings.dailyLimitGiB = Number.isFinite(Number(settings.dailyLimitGiB))
    ? Math.min(1048576, Math.max(0, Number(settings.dailyLimitGiB)))
    : 0;
  settings.remoteDns = typeof settings.remoteDns === 'string' ? settings.remoteDns.trim() : '';
  settings.privateDnsUrl = typeof settings.privateDnsUrl === 'string' ? settings.privateDnsUrl.trim() : '';
  settings.customCdn = typeof settings.customCdn === 'string' ? settings.customCdn.trim() : '';
  settings.fallbackDomain = typeof settings.fallbackDomain === 'string' ? settings.fallbackDomain.trim() : '';
  settings.pingInterval = Number.isInteger(settings.pingInterval) ? settings.pingInterval : Number(settings.pingInterval) || 0;
  const chain = settings.chainProxy && typeof settings.chainProxy === 'object' ? settings.chainProxy : {};
  settings.chainProxy = {
    type: ['socks5', 'http'].includes(chain.type) ? chain.type : '',
    host: typeof chain.host === 'string' ? chain.host.trim() : '',
    port: Number.isInteger(chain.port) ? chain.port : Number(chain.port) || 0,
    username: typeof chain.username === 'string' ? chain.username : '',
    password: typeof chain.password === 'string' ? chain.password : ''
  };
  settings.panelTitle = typeof settings.panelTitle === 'string' && settings.panelTitle.trim()
    ? settings.panelTitle.trim()
    : base.settings.panelTitle;
  // Upgrade the former default identity without touching other panel settings.
  if (settings.panelTitle === 'Northline Studio') settings.panelTitle = base.settings.panelTitle;
  settings.coverHtml = typeof settings.coverHtml === 'string' ? settings.coverHtml : DEFAULT_COVER_HTML;
  if (settings.coverHtml.includes('Northline Studio') || settings.coverHtml.includes('Northline<span>.</span>')) {
    settings.coverHtml = settings.coverHtml
      .replaceAll('Northline Studio', 'CVS Studio')
      .replaceAll('Northline<span>.</span>', 'CVS<span>.</span>');
  }
  settings.notFoundHtml = typeof settings.notFoundHtml === 'string' ? settings.notFoundHtml : DEFAULT_404_HTML;

  return {
    version: STATE_VERSION,
    rev: Number.isInteger(state.rev) && state.rev > 0 ? state.rev : 1,
    createdAt: typeof state.createdAt === 'string' ? state.createdAt : base.createdAt,
    updatedAt: typeof state.updatedAt === 'string' ? state.updatedAt : base.updatedAt,
    lastPublishedAt: typeof state.lastPublishedAt === 'string' ? state.lastPublishedAt : '',
    settings,
    domains: Array.isArray(state.domains)
      ? state.domains.map((d) => ({
          id: typeof d.id === 'string' ? d.id : newId('dom'),
          host: typeof d.host === 'string' ? d.host.trim().toLowerCase() : '',
          zoneId: typeof d.zoneId === 'string' ? d.zoneId : '',
          ech: ['auto', 'on', 'off'].includes(d.ech) ? d.ech : 'auto',
          echConfig: typeof d.echConfig === 'string' ? d.echConfig : '',
          notes: typeof d.notes === 'string' ? d.notes : ''
        }))
      : [],
    ipPools: Array.isArray(state.ipPools)
      ? state.ipPools.map((p) => ({
          id: typeof p.id === 'string' ? p.id : newId('pool'),
          name: typeof p.name === 'string' ? p.name : 'Pool',
          tag: typeof p.tag === 'string' ? p.tag : '',
          addresses: Array.isArray(p.addresses)
            ? p.addresses.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
            : []
        }))
      : [],
    upstreams: Array.isArray(state.upstreams)
      ? state.upstreams.map((u) => ({
          id: typeof u.id === 'string' ? u.id : newId('up'),
          name: typeof u.name === 'string' ? u.name : 'Upstream',
          type: UPSTREAM_TYPES.includes(u.type) ? u.type : 'socks5',
          host: typeof u.host === 'string' ? u.host.trim() : '',
          port: Number.isInteger(u.port) ? u.port : Number(u.port) || 1080,
          username: typeof u.username === 'string' ? u.username : '',
          password: typeof u.password === 'string' ? u.password : '',
          notes: typeof u.notes === 'string' ? u.notes : ''
        }))
      : [],
    nodes: Array.isArray(state.nodes) ? state.nodes.map(normalizeNode) : [],
    users: Array.isArray(state.users)
      ? state.users.map((u) => ({
          id: typeof u.id === 'string' ? u.id : newId('usr'),
          name: typeof u.name === 'string' ? u.name : 'User',
          token: typeof u.token === 'string' ? u.token : randomToken(24),
          enabled: u.enabled !== false,
          nodeIds: Array.isArray(u.nodeIds) ? u.nodeIds.filter((x) => typeof x === 'string') : [],
          expiresAt: typeof u.expiresAt === 'string' ? u.expiresAt : '',
          createdAt: typeof u.createdAt === 'string' ? u.createdAt : nowIso()
        }))
      : [],
    audit: Array.isArray(state.audit)
      ? state.audit.filter((a) => a && typeof a === 'object').slice(-300)
      : []
  };
}

function err(errors, path, message) {
  errors.push({ path, message });
}

export function validateState(input, env = {}) {
  const state = normalizeState(input, env);
  const errors = [];
  const warnings = [];

  const ids = new Set();
  const paths = new Map();
  const nodeIds = new Set(state.nodes.map((n) => n.id));

  if (!state.settings.edgeHost && state.nodes.some((n) => n.enabled && n.address.mode === 'workersdev' && !n.address.value)) {
    err(errors, 'settings.edgeHost', 'Set the edge host in Settings, or give every workers.dev node an explicit address value.');
  }
  if (state.settings.edgeHost && !isValidHostname(state.settings.edgeHost)) {
    err(errors, 'settings.edgeHost', 'Edge host must be a valid hostname (for example cvs-edge.example.workers.dev).');
  }
  if (!Number.isInteger(state.settings.maxHeaderBytes) || state.settings.maxHeaderBytes < 1024 || state.settings.maxHeaderBytes > 16384) {
    err(errors, 'settings.maxHeaderBytes', 'Max header bytes must be between 1024 and 16384.');
  }
  const dnsPath = state.settings.dnsPath;
  if (!dnsPath || !dnsPath.startsWith('/') || dnsPath === '/' || dnsPath.length > 96 || /\s/.test(dnsPath) || !/^\/[A-Za-z0-9._~/-]+$/.test(dnsPath)) {
    err(errors, 'settings.dnsPath', 'Private DNS path must start with /, contain no spaces, and be at most 96 characters.');
  } else if (dnsPath === '/sub' || dnsPath.startsWith('/sub/') || dnsPath.startsWith('/_cv')) {
    err(errors, 'settings.dnsPath', 'Private DNS path uses a reserved prefix.');
  }
  if (state.settings.fallbackDomain && !isValidHostname(state.settings.fallbackDomain)) {
    err(errors, 'settings.fallbackDomain', 'Fallback domain must be a valid hostname.');
  }
  if (state.settings.customCdn && !isValidHostname(state.settings.customCdn) && !isIpLiteral(state.settings.customCdn)) {
    err(errors, 'settings.customCdn', 'Custom CDN must be a hostname or IP address.');
  }
  for (const key of ['privateDnsUrl', 'remoteDns', 'dohUrl']) {
    if (!state.settings[key]) continue;
    try {
      const url = new URL(state.settings[key]);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error();
    } catch {
      err(errors, 'settings.' + key, 'DNS requires a valid HTTPS resolver URL.');
    }
  }
  if (!Number.isInteger(state.settings.pingInterval) || state.settings.pingInterval < 0 || state.settings.pingInterval > 1440) {
    err(errors, 'settings.pingInterval', 'Ping interval must be 0–1440 minutes.');
  }
  if (!Number.isFinite(state.settings.dailyLimitGiB) || state.settings.dailyLimitGiB < 0 || state.settings.dailyLimitGiB > 1048576) {
    err(errors, 'settings.dailyLimitGiB', 'Daily traffic limit must be between 0 and 1,048,576 GiB.');
  }
  if (state.settings.chainProxy.type) {
    const chain = state.settings.chainProxy;
    if (!isValidHostname(chain.host) && !isIpLiteral(chain.host)) {
      err(errors, 'settings.chainProxy.host', 'Chain proxy host must be a hostname or IP.');
    }
    if (!Number.isInteger(chain.port) || chain.port < 1 || chain.port > 65535) {
      err(errors, 'settings.chainProxy.port', 'Chain proxy port must be 1–65535.');
    }
  }

  for (const node of state.nodes) {
    const where = `nodes.${node.id || '(missing id)'}`;
    if (!node.id || ids.has(node.id)) err(errors, where, 'Node id is missing or duplicated.');
    ids.add(node.id);
    if (!node.name.trim()) err(errors, where, 'Node name is required.');
    if (!['vless', 'trojan'].includes(node.protocol)) err(errors, where, 'Choose VLESS or Trojan.');
    if (node.protocol === 'trojan' && (!node.auth.password || !node.security.tls)) err(errors, where, 'Trojan requires a password and TLS.');

    const path = node.transport.path;
    if (!path.startsWith('/') || /\s/.test(path) || path.length > 96) {
      err(errors, where, 'Path must start with /, contain no spaces, and be at most 96 characters.');
    }
    if (path === '/' || path.startsWith('/sub/') || path.startsWith('/_cv')) {
      err(errors, where, 'Path is reserved. Use a private application path.');
    }
    if (path === state.settings.dnsPath) {
      err(errors, where, 'Path is already used by the private DNS endpoint.');
    }
    if (paths.has(path)) {
      err(errors, where, `Path ${path} is already used by node "${paths.get(path)}".`);
    } else {
      paths.set(path, node.name);
    }

    if (node.protocol === 'vless' && !node.auth.uuids.length) err(errors, where, 'At least one UUID is required.');
    for (const uuid of node.auth.uuids) {
      if (!isValidUuid(uuid)) err(errors, where, `Invalid UUID: ${uuid}`);
    }
    if (new Set(node.auth.uuids).size !== node.auth.uuids.length) err(errors, where, 'UUIDs must be unique.');

    const port = node.address.port;
    if (!Number.isInteger(port) || port < 1 || port > 65535) err(errors, where, 'Port must be 1-65535.');
    if (!ALL_PROXY_PORTS.includes(port)) {
      err(errors, where, `Cloudflare only proxies these ports: ${ALL_PROXY_PORTS.join(', ')}.`);
    }
    if (node.security.tls && HTTP_PORTS.includes(port)) {
      err(errors, where, `Port ${port} is a plain-HTTP Cloudflare port; disable TLS or use 443/8443/2053.`);
    }
    if (!node.security.tls && TLS_PORTS.includes(port)) {
      err(errors, where, `Port ${port} is a TLS port; enable TLS or use an HTTP port.`);
    }

    if (node.address.mode === 'domain') {
      if (!isValidHostname(node.address.value)) err(errors, where, 'A custom-domain node needs a valid domain in address.value.');
    } else if (node.address.mode === 'workersdev') {
      if (node.address.value && !isValidHostname(node.address.value)) err(errors, where, 'workers.dev address must be a valid hostname or empty (uses edge host).');
    } else if (!isIpLiteral(node.address.value)) {
      err(errors, where, 'IP address modes need a literal IPv4 or IPv6 address.');
    }

    const defaultSni = node.address.mode === 'domain'
      ? node.address.value
      : node.address.mode === 'workersdev'
        ? (node.address.value || state.settings.edgeHost || '')
        : '';
    const sni = node.security.sni || defaultSni;
    if (node.security.tls) {
      if (!sni) err(errors, where, 'SNI is required (it must be a hostname served by Cloudflare).');
      else if (!isValidHostname(sni)) err(errors, where, 'SNI must be a valid hostname, not an IP.');
      if (node.security.host && !isValidHostname(node.security.host)) err(errors, where, 'Host header must be a valid hostname.');
      if (node.security.ech) {
        if (!node.security.tls) err(errors, where, 'ECH requires TLS.');
        if (node.address.mode !== 'domain') err(errors, where, 'ECH requires a custom domain on Cloudflare (not workers.dev or an IP).');
        if (!node.security.echConfig) warnings.push(`${node.name}: ECH is on but no ECH config is stored. Fetch it in Addresses → Domains; some clients will not use ECH without it.`);
      }
      if (node.security.fragment) warnings.push(`${node.name}: Fragment is a client-side setting; it is emitted for sing-box but not for every client.`);
    } else if (node.security.ech) {
      err(errors, where, 'ECH cannot be enabled without TLS.');
    }

    if (node.upstreamId && !state.upstreams.some((u) => u.id === node.upstreamId)) {
      err(errors, where, 'Selected upstream does not exist.');
    }
    if (node.nat64 && !isIPv6(node.nat64)) {
      err(errors, where, 'NAT64 prefix must be an IPv6 prefix such as 2a02:898:146:64::.');
    }
    for (const p of node.destPorts) {
      if (p === 25) err(errors, where, 'Port 25 is blocked.');
      if (p < 1 || p > 65535) err(errors, where, 'Destination ports must be 1-65535.');
    }
  }

  const tokens = new Set();
  for (const user of state.users) {
    const where = `users.${user.id || '(missing id)'}`;
    if (!user.id || ids.has(user.id)) err(errors, where, 'User id is missing or duplicated.');
    ids.add(user.id);
    if (!user.name.trim()) err(errors, where, 'User name is required.');
    if (typeof user.token !== 'string' || user.token.length < 24 || !/^[A-Za-z0-9_-]+$/.test(user.token)) {
      err(errors, where, 'Subscription token must be at least 24 URL-safe characters.');
    }
    if (tokens.has(user.token)) err(errors, where, 'Subscription token is duplicated.');
    tokens.add(user.token);
    for (const id of user.nodeIds) {
      if (!nodeIds.has(id)) err(errors, where, `Unknown node id: ${id}`);
    }
    if (user.expiresAt && Number.isNaN(Date.parse(user.expiresAt))) err(errors, where, 'Expiry must be an ISO date or empty.');
  }

  const hosts = new Set();
  for (const domain of state.domains) {
    const where = `domains.${domain.id || '(missing id)'}`;
    if (!isValidHostname(domain.host)) err(errors, where, 'Domain must be a valid hostname.');
    if (hosts.has(domain.host)) err(errors, where, 'Domain is duplicated.');
    hosts.add(domain.host);
  }

  for (const pool of state.ipPools) {
    const where = `ipPools.${pool.id || '(missing id)'}`;
    if (!pool.name.trim()) err(errors, where, 'IP pool name is required.');
    for (const address of pool.addresses) {
      if (!isIpLiteral(address)) err(errors, where, `Not an IP address: ${address}`);
    }
    if (new Set(pool.addresses).size !== pool.addresses.length) warnings.push(`${pool.name}: duplicate addresses were found.`);
  }

  for (const upstream of state.upstreams) {
    const where = `upstreams.${upstream.id || '(missing id)'}`;
    if (!UPSTREAM_TYPES.includes(upstream.type)) err(errors, where, 'Unknown upstream type.');
    if (!isValidHostname(upstream.host) && !isIpLiteral(upstream.host)) err(errors, where, 'Upstream host must be a hostname or IP.');
    if (!Number.isInteger(upstream.port) || upstream.port < 1 || upstream.port > 65535) err(errors, where, 'Upstream port must be 1-65535.');
  }

  return { ok: errors.length === 0, errors, warnings, state };
}

export function addAudit(state, actor, action, detail = '') {
  state.audit = Array.isArray(state.audit) ? state.audit : [];
  state.audit.push({
    id: newId('aud'),
    at: nowIso(),
    actor: actor || 'owner',
    action,
    detail: typeof detail === 'string' ? detail.slice(0, 500) : ''
  });
  if (state.audit.length > 300) state.audit = state.audit.slice(-300);
}
