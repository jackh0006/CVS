// SPDX-License-Identifier: MIT
/**
 * Single source of truth for the panel state and edge config.
 * No runtime dependencies; runs in Workers and Node 18+.
 */

import { isCfIp, isIPv6, isIpLiteral, isValidHostname } from './cf-ranges.js';
import { isValidUuid } from './vless.js';
import { isStrongToken, tokenEntropyBits } from './tokens.js';

export const STATE_VERSION = 1;

export const ADDRESS_MODES = ['workersdev', 'domain', 'ip', 'cfip'];
export const UPSTREAM_TYPES = ['socks5', 'http', 'raw'];
export const TLS_PORTS = [443, 8443, 2053, 2083, 2087, 2096];
export const HTTP_PORTS = [80, 8080, 8880, 2052, 2082, 2086, 2095];
export const ALL_PROXY_PORTS = [...TLS_PORTS, ...HTTP_PORTS];
export const FINGERPRINTS = ['chrome', 'firefox', 'safari', 'edge', 'ios', 'android', 'random'];
export const ALPN_VALUES = ['http/1.1', 'h2', 'h3'];

export const LIMITS = {
  nodeName: 64,
  userName: 64,
  poolName: 64,
  upstreamName: 64,
  panelTitle: 64,
  notes: 500,
  tag: 32,
  password: 256,
  token: 256,
  echConfig: 2048,
  coverHtml: 256 * 1024,
  notFoundHtml: 64 * 1024,
  addresses: 256,
  nodeIps: 128,
  destPorts: 64,
  blockPorts: 64,
  nodeIds: 256,
  alpn: 4
};

function clampText(value, max, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  return text.length > max ? text.slice(0, max) : text;
}

function uniqueStrings(values, max = 256) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value))].slice(0, max);
}

function normalizeNat64(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\/\d{1,3}$/, '').replace(/^\[|\]$/g, '');
}

export const DEFAULT_COVER_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Juniper Studio — design & engineering</title>
<meta name="description" content="Juniper Studio is an independent design and engineering practice.">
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
<header><div class="logo">Juniper<span>.</span></div><nav><a href="#work">Work</a><a href="#about">About</a><a href="#contact">Contact</a></nav></header>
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
<footer><span>© <span id="y"></span> Juniper Studio</span><span>hello@example.com</span></footer>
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
    clientTun: false,
    remoteDns: '',
    pingInterval: 0,
    customCdn: '',
    fallbackDomain: '',
    camouflageUrl: '',
    liveSessions: true,
    dailyLimitGiB: 0,
    chainProxy: { type: '', host: '', port: 0, username: '', password: '' },
    blockPorts: [25],
    allowCfDest: false,
    maxHeaderBytes: 4096,
    dohSubrequestBudget: 40,
    subscriptionUpdateHours: 12,
    panelNotice: '',
    // Client profile generation
    clientPorts: [443],
    ipVersion: 'both',
    bestPing: true,
    probeIntervalSeconds: 30,
    includeServerless: true,
    // Routing / DNS
    bypassIran: true,
    bypassChina: false,
    bypassRussia: false,
    blockAds: true,
    blockMalware: true,
    blockPhishing: true,
    blockPorn: false,
    blockCrypto: true,
    blockQuic: true,
    sanctionBypass: false,
    antiSanctionDns: 'https://9.9.9.9/dns-query',
    useLocalDns: false,
    localDnsAddress: '',
    customBypass: '',
    customBlock: '',
    customSanction: '',
    fakeDns: false,
    // TLS fragment
    fragmentProfile: 'off',
    fragmentLength: 100,
    fragmentDelay: 2,
    fragmentPackets: 'tlshello',
    fragmentMaxSplit: 0
  };
}

/** Random, plausible-looking WebSocket path. Never a shared fixed string. */
export function randomNodePath() {
  const suffix = randomToken(9).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
  return `/api/${suffix || 'live'}`;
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
    transport: { type: 'ws', path: randomNodePath(), earlyData: settings.defaultEarlyData ?? 2048 },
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

/**
 * Per-server request budgets. Free-plan defaults: 100k/day, 700k/week,
 * 3M/month (Cloudflare's free plan is 100k/day, so a week/month budget is
 * really a smoothing choice; the account limit still applies).
 */
export const LIMIT_MODES = ['none', 'day', 'week', 'month'];
export const DEFAULT_LIMITS = { none: 0, day: 100000, week: 700000, month: 3000000 };

export function normalizeLimitMode(value) {
  return LIMIT_MODES.includes(value) ? value : 'none';
}

export function normalizeLimitRequests(value, mode = 'none') {
  const number = Number(value);
  if (Number.isInteger(number) && number > 0 && number <= 100000000) return number;
  return DEFAULT_LIMITS[normalizeLimitMode(mode)] || 0;
}

/** Accepts YYYY-MM-DD (UTC end of day) and returns '' for anything invalid. */
export function normalizeExpiry(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
  const time = Date.parse(`${text}T23:59:59Z`);
  return Number.isFinite(time) ? text : '';
}

export function isNodeExpired(node, now = Date.now()) {
  const date = normalizeExpiry(node && node.expiresAt);
  if (!date) return false;
  return now > Date.parse(`${date}T23:59:59Z`);
}

export function normalizeNode(node) {
  const source = node && typeof node === 'object' ? node : {};
  const address = source.address && typeof source.address === 'object' ? source.address : {};
  const transport = source.transport && typeof source.transport === 'object' ? source.transport : {};
  const security = source.security && typeof source.security === 'object' ? source.security : {};
  const auth = source.auth && typeof source.auth === 'object' ? source.auth : {};
  const alpn = Array.isArray(security.alpn) && security.alpn.length
    ? uniqueStrings(security.alpn.filter((x) => typeof x === 'string'), LIMITS.alpn)
    : ['http/1.1'];
  const port = Number(address.port);
  return {
    id: typeof source.id === 'string' ? source.id : newId('node'),
    name: clampText(typeof source.name === 'string' ? source.name : 'Node', LIMITS.nodeName, 'Node'),
    enabled: source.enabled !== false,
    protocol: source.protocol === 'trojan' ? 'trojan' : 'vless',
    address: {
      mode: ADDRESS_MODES.includes(address.mode) ? address.mode : 'workersdev',
      value: typeof address.value === 'string' ? address.value.trim() : '',
      values: Array.isArray(address.values)
        ? uniqueStrings(address.values.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean), LIMITS.nodeIps)
        : [],
      port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 443
    },
    transport: {
      type: 'ws',
      path: typeof transport.path === 'string' && transport.path ? transport.path : randomNodePath(),
      earlyData: clampEarlyData(transport.earlyData)
    },
    security: {
      tls: security.tls !== false,
      ech: Boolean(security.ech),
      echConfig: clampText(typeof security.echConfig === 'string' ? security.echConfig.trim() : '', LIMITS.echConfig),
      echServerName: clampText(typeof security.echServerName === 'string' ? security.echServerName.trim() : '', 253),
      sni: typeof security.sni === 'string' ? security.sni.trim() : '',
      host: typeof security.host === 'string' ? security.host.trim() : '',
      alpn: alpn.length ? alpn : ['http/1.1'],
      fingerprint: FINGERPRINTS.includes(security.fingerprint) ? security.fingerprint : 'chrome',
      fragment: Boolean(security.fragment)
    },
    auth: {
      password: clampText(typeof auth.password === 'string' ? auth.password : '', LIMITS.password),
      uuids: Array.isArray(auth.uuids) && auth.uuids.length
        ? uniqueStrings(auth.uuids, 32)
        : []
    },
    limits: {
      mode: normalizeLimitMode(source.limits && source.limits.mode),
      requests: normalizeLimitRequests(source.limits && source.limits.requests, source.limits && source.limits.mode)
    },
    expiresAt: normalizeExpiry(source.expiresAt),
    upstreamId: typeof source.upstreamId === 'string' ? source.upstreamId : '',
    forceUpstream: Boolean(source.forceUpstream),
    nat64: normalizeNat64(source.nat64),
    destPorts: Array.isArray(source.destPorts)
      ? [...new Set(source.destPorts.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0 && x < 65536))].slice(0, LIMITS.destPorts)
      : [],
    allowCf: Boolean(source.allowCf),
    notes: clampText(typeof source.notes === 'string' ? source.notes : '', LIMITS.notes)
  };
}

function clampEarlyData(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(4096, Math.floor(number));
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
    ? uniqueStrings(settings.defaultAlpn.filter((x) => ALPN_VALUES.includes(x)), LIMITS.alpn)
    : ['http/1.1'];
  if (!settings.defaultAlpn.length) settings.defaultAlpn = ['http/1.1'];
  settings.defaultFingerprint = FINGERPRINTS.includes(settings.defaultFingerprint) ? settings.defaultFingerprint : 'chrome';
  settings.defaultEarlyData = clampEarlyData(settings.defaultEarlyData);
  settings.blockPorts = Array.isArray(settings.blockPorts)
    ? [...new Set(settings.blockPorts.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0 && x < 65536))].slice(0, LIMITS.blockPorts)
    : [25];
  settings.maxHeaderBytes = Number.isInteger(settings.maxHeaderBytes) ? settings.maxHeaderBytes : 4096;
  settings.clientPorts = Array.isArray(settings.clientPorts)
    ? [...new Set(settings.clientPorts.map((x) => Number(x)).filter((x) => ALL_PROXY_PORTS.includes(x)))].slice(0, 8)
    : [443];
  if (!settings.clientPorts.length) settings.clientPorts = [443];
  settings.ipVersion = ['v4', 'v6', 'both'].includes(settings.ipVersion) ? settings.ipVersion : 'both';
  settings.bestPing = settings.bestPing !== false;
  settings.probeIntervalSeconds = Math.min(90, Math.max(10, Number(settings.probeIntervalSeconds) || 30));
  for (const key of ['includeServerless', 'bypassIran', 'bypassChina', 'bypassRussia', 'blockAds', 'blockMalware', 'blockPhishing', 'blockPorn', 'blockCrypto', 'blockQuic', 'sanctionBypass', 'useLocalDns', 'fakeDns']) {
    settings[key] = settings[key] === true;
  }
  settings.antiSanctionDns = clampText(settings.antiSanctionDns, 512).trim() || 'https://9.9.9.9/dns-query';
  settings.localDnsAddress = clampText(settings.localDnsAddress, 253).trim();
  settings.customBypass = clampText(settings.customBypass, 8192);
  settings.customBlock = clampText(settings.customBlock, 8192);
  settings.customSanction = clampText(settings.customSanction, 8192);
  settings.fragmentProfile = ['off', 'low', 'medium', 'high', 'severe', 'custom'].includes(settings.fragmentProfile)
    ? settings.fragmentProfile
    : 'off';
  settings.fragmentLength = Math.min(500, Math.max(1, Number(settings.fragmentLength) || 100));
  settings.fragmentDelay = Math.min(30, Math.max(0, Number(settings.fragmentDelay) || 0));
  settings.fragmentPackets = ['tlshello', '1-3'].includes(settings.fragmentPackets) ? settings.fragmentPackets : 'tlshello';
  settings.fragmentMaxSplit = Math.min(500, Math.max(0, Number(settings.fragmentMaxSplit) || 0));
  settings.dohSubrequestBudget = Number.isInteger(settings.dohSubrequestBudget)
    ? Math.min(10000, Math.max(0, settings.dohSubrequestBudget))
    : 40;
  settings.subscriptionUpdateHours = Number.isInteger(settings.subscriptionUpdateHours)
    ? Math.min(168, Math.max(1, settings.subscriptionUpdateHours))
    : 12;
  settings.dnsPath = typeof settings.dnsPath === 'string' && settings.dnsPath.trim() ? settings.dnsPath.trim() : '/dns-query';
  if (!settings.dnsPath.startsWith('/')) settings.dnsPath = `/${settings.dnsPath}`;
  settings.dnsPath = settings.dnsPath.replace(/\/+$/, '') || '/dns-query';
  settings.ipv6 = settings.ipv6 !== false;
  settings.localDns = settings.localDns !== false;
  settings.allowLan = settings.allowLan === true;
  settings.tcpFastOpen = settings.tcpFastOpen === true;
  settings.clientTun = settings.clientTun === true;
  settings.coverEnabled = settings.coverEnabled !== false;
  settings.allowCfDest = settings.allowCfDest === true;
  settings.liveSessions = settings.liveSessions !== false;
  settings.dailyLimitGiB = Number.isFinite(Number(settings.dailyLimitGiB))
    ? Math.min(1048576, Math.max(0, Number(settings.dailyLimitGiB)))
    : 0;
  settings.remoteDns = clampText(settings.remoteDns, 512).trim();
  settings.privateDnsUrl = clampText(settings.privateDnsUrl, 512).trim();
  settings.dohUrl = clampText(settings.dohUrl, 512).trim() || 'https://cloudflare-dns.com/dns-query';
  settings.customCdn = clampText(settings.customCdn, 253).trim();
  settings.fallbackDomain = clampText(settings.fallbackDomain, 253).trim();
  settings.camouflageUrl = clampText(settings.camouflageUrl, 512).trim();
  settings.edgeHost = clampText(settings.edgeHost, 253).trim().toLowerCase();
  settings.pingInterval = Number.isInteger(settings.pingInterval) ? settings.pingInterval : Number(settings.pingInterval) || 0;
  const chain = settings.chainProxy && typeof settings.chainProxy === 'object' ? settings.chainProxy : {};
  settings.chainProxy = {
    type: ['socks5', 'http'].includes(chain.type) ? chain.type : '',
    host: clampText(chain.host, 253).trim(),
    port: Number.isInteger(chain.port) ? chain.port : Number(chain.port) || 0,
    username: clampText(chain.username, LIMITS.password),
    password: clampText(chain.password, LIMITS.password)
  };
  settings.panelTitle = typeof settings.panelTitle === 'string' && settings.panelTitle.trim()
    ? clampText(settings.panelTitle.trim(), LIMITS.panelTitle)
    : base.settings.panelTitle;
  // Upgrade the former default identity without touching other panel settings.
  if (settings.panelTitle === 'Northline Studio') settings.panelTitle = base.settings.panelTitle;
  settings.coverHtml = typeof settings.coverHtml === 'string'
    ? clampText(settings.coverHtml, LIMITS.coverHtml, DEFAULT_COVER_HTML)
    : DEFAULT_COVER_HTML;
  if (settings.coverHtml.includes('Northline Studio') || settings.coverHtml.includes('Northline<span>.</span>')) {
    settings.coverHtml = settings.coverHtml
      .replaceAll('Northline Studio', 'CVS Studio')
      .replaceAll('Northline<span>.</span>', 'CVS<span>.</span>');
  }
  settings.notFoundHtml = typeof settings.notFoundHtml === 'string'
    ? clampText(settings.notFoundHtml, LIMITS.notFoundHtml, DEFAULT_404_HTML)
    : DEFAULT_404_HTML;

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
          host: typeof d.host === 'string' ? clampText(d.host, 253).trim().toLowerCase() : '',
          zoneId: clampText(d.zoneId, 64),
          ech: ['auto', 'on', 'off'].includes(d.ech) ? d.ech : 'auto',
          echConfig: clampText(d.echConfig, LIMITS.echConfig),
          notes: clampText(d.notes, LIMITS.notes)
        }))
      : [],
    ipPools: Array.isArray(state.ipPools)
      ? state.ipPools.map((p) => ({
          id: typeof p.id === 'string' ? p.id : newId('pool'),
          name: clampText(typeof p.name === 'string' ? p.name : 'Pool', LIMITS.poolName, 'Pool'),
          tag: clampText(p.tag, LIMITS.tag),
          addresses: Array.isArray(p.addresses)
            ? uniqueStrings(p.addresses.map((x) => (typeof x === 'string' ? x.trim() : '')), LIMITS.addresses)
            : []
        }))
      : [],
    upstreams: Array.isArray(state.upstreams)
      ? state.upstreams.map((u) => ({
          id: typeof u.id === 'string' ? u.id : newId('up'),
          name: clampText(typeof u.name === 'string' ? u.name : 'Upstream', LIMITS.upstreamName, 'Upstream'),
          type: UPSTREAM_TYPES.includes(u.type) ? u.type : 'socks5',
          host: clampText(u.host, 253).trim(),
          port: Number.isInteger(u.port) ? u.port : Number(u.port) || 1080,
          username: clampText(u.username, LIMITS.password),
          password: clampText(u.password, LIMITS.password),
          notes: clampText(u.notes, LIMITS.notes)
        }))
      : [],
    nodes: Array.isArray(state.nodes) ? state.nodes.slice(0, 512).map(normalizeNode) : [],
    users: Array.isArray(state.users)
      ? state.users.slice(0, 512).map((u) => ({
          id: typeof u.id === 'string' ? u.id : newId('usr'),
          name: clampText(typeof u.name === 'string' ? u.name : 'User', LIMITS.userName, 'User'),
          token: typeof u.token === 'string' ? clampText(u.token, LIMITS.token) : randomToken(24),
          enabled: u.enabled !== false,
          nodeIds: Array.isArray(u.nodeIds)
            ? uniqueStrings(u.nodeIds.filter((x) => typeof x === 'string'), LIMITS.nodeIds)
            : [],
          expiresAt: typeof u.expiresAt === 'string' ? clampText(u.expiresAt, 40) : '',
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

/**
 * Length checks on the *raw* input. normalizeState() clamps oversized values
 * so stored data can never be dangerous, but the panel should still tell the
 * operator that their input was truncated instead of silently changing it.
 */
function checkRawLimits(raw, errors) {
  const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  if (typeof settings.panelTitle === 'string' && settings.panelTitle.length > LIMITS.panelTitle) {
    err(errors, 'settings.panelTitle', `Workspace title must be at most ${LIMITS.panelTitle} characters.`);
  }
  if (typeof settings.coverHtml === 'string' && settings.coverHtml.length > LIMITS.coverHtml) {
    err(errors, 'settings.coverHtml', `Cover HTML must be at most ${LIMITS.coverHtml} characters.`);
  }
  if (typeof settings.notFoundHtml === 'string' && settings.notFoundHtml.length > LIMITS.notFoundHtml) {
    err(errors, 'settings.notFoundHtml', `404 HTML must be at most ${LIMITS.notFoundHtml} characters.`);
  }
  if (settings.defaultFingerprint !== undefined && !FINGERPRINTS.includes(settings.defaultFingerprint)) {
    err(errors, 'settings.defaultFingerprint', `Fingerprint must be one of: ${FINGERPRINTS.join(', ')}.`);
  }
  if (settings.defaultAlpn !== undefined) {
    const alpn = Array.isArray(settings.defaultAlpn) ? settings.defaultAlpn : [];
    if (!alpn.length || alpn.length > LIMITS.alpn || alpn.some((value) => !ALPN_VALUES.includes(value))) {
      err(errors, 'settings.defaultAlpn', `ALPN must be 1–${LIMITS.alpn} values from: ${ALPN_VALUES.join(', ')}.`);
    }
  }
  if (settings.defaultEarlyData !== undefined) {
    const early = Number(settings.defaultEarlyData);
    if (!Number.isInteger(early) || early < 0 || early > 4096) {
      err(errors, 'settings.defaultEarlyData', 'Early data must be an integer between 0 and 4096 bytes.');
    }
  }
  if (settings.probeIntervalSeconds !== undefined) {
    const value = Number(settings.probeIntervalSeconds);
    if (!Number.isInteger(value) || value < 10 || value > 90) {
      err(errors, 'settings.probeIntervalSeconds', 'Best-ping probe interval must be 10–90 seconds.');
    }
  }
  if (settings.fragmentLength !== undefined) {
    const value = Number(settings.fragmentLength);
    if (!Number.isInteger(value) || value < 1 || value > 500) {
      err(errors, 'settings.fragmentLength', 'Fragment length must be 1–500 bytes.');
    }
  }
  if (settings.fragmentDelay !== undefined) {
    const value = Number(settings.fragmentDelay);
    if (!Number.isInteger(value) || value < 0 || value > 30) {
      err(errors, 'settings.fragmentDelay', 'Fragment delay must be 0–30 ms.');
    }
  }
  if (settings.fragmentMaxSplit !== undefined) {
    const value = Number(settings.fragmentMaxSplit);
    if (!Number.isInteger(value) || value < 0 || value > 500) {
      err(errors, 'settings.fragmentMaxSplit', 'Fragment max split must be 0–500.');
    }
  }
  if (settings.clientPorts !== undefined) {
    const ports = Array.isArray(settings.clientPorts) ? settings.clientPorts : [];
    if (!ports.length || ports.length > 8 || ports.some((port) => !ALL_PROXY_PORTS.includes(Number(port)))) {
      err(errors, 'settings.clientPorts', 'Choose 1–8 Cloudflare ports.');
    }
  }
  if (settings.ipVersion !== undefined && !['v4', 'v6', 'both'].includes(settings.ipVersion)) {
    err(errors, 'settings.ipVersion', 'IP version must be v4, v6 or both.');
  }
  if (settings.dohSubrequestBudget !== undefined) {
    const budget = Number(settings.dohSubrequestBudget);
    if (!Number.isInteger(budget) || budget < 0 || budget > 10000) {
      err(errors, 'settings.dohSubrequestBudget', 'DoH queries per connection must be between 0 and 10,000 (0 = no limit, Workers Paid).');
    }
  }
  if (settings.subscriptionUpdateHours !== undefined) {
    const hours = Number(settings.subscriptionUpdateHours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
      err(errors, 'settings.subscriptionUpdateHours', 'Subscription update interval must be 1–168 hours.');
    }
  }
  const each = (list, pathFor, callback) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      callback(item, pathFor(item));
    }
  };
  each(raw.nodes, (node) => `nodes.${node.id || '(missing id)'}`, (node, path) => {
    if (typeof node.name === 'string' && node.name.length > LIMITS.nodeName) err(errors, path, `Node name must be at most ${LIMITS.nodeName} characters.`);
    if (typeof node.notes === 'string' && node.notes.length > LIMITS.notes) err(errors, path, `Notes must be at most ${LIMITS.notes} characters.`);
    if (node.auth && typeof node.auth.password === 'string' && node.auth.password.length > LIMITS.password) err(errors, path, `Password must be at most ${LIMITS.password} characters.`);
  });
  each(raw.users, (user) => `users.${user.id || '(missing id)'}`, (user, path) => {
    if (typeof user.name === 'string' && user.name.length > LIMITS.userName) err(errors, path, `User name must be at most ${LIMITS.userName} characters.`);
    if (typeof user.token === 'string' && user.token.length > LIMITS.token) err(errors, path, 'Subscription token is too long.');
  });
  each(raw.ipPools, (pool) => `ipPools.${pool.id || '(missing id)'}`, (pool, path) => {
    if (typeof pool.name === 'string' && pool.name.length > LIMITS.poolName) err(errors, path, `IP pool name must be at most ${LIMITS.poolName} characters.`);
    if (Array.isArray(pool.addresses) && pool.addresses.length > LIMITS.addresses) err(errors, path, `At most ${LIMITS.addresses} addresses per pool.`);
  });
  each(raw.upstreams, (upstream) => `upstreams.${upstream.id || '(missing id)'}`, (upstream, path) => {
    if (typeof upstream.name === 'string' && upstream.name.length > LIMITS.upstreamName) err(errors, path, `Upstream name must be at most ${LIMITS.upstreamName} characters.`);
    for (const key of ['username', 'password']) {
      if (typeof upstream[key] === 'string' && upstream[key].length > LIMITS.password) err(errors, path, `Upstream credentials must be at most ${LIMITS.password} characters.`);
    }
  });
  each(raw.domains, (domain) => `domains.${domain.id || '(missing id)'}`, (domain, path) => {
    if (typeof domain.notes === 'string' && domain.notes.length > LIMITS.notes) err(errors, path, `Notes must be at most ${LIMITS.notes} characters.`);
  });
}

export function validateState(input, env = {}) {
  const state = normalizeState(input, env);
  const errors = [];
  const warnings = [];

  const raw = input && typeof input === 'object' ? input : {};
  checkRawLimits(raw, errors);

  const ids = new Set();
  const paths = new Map();
  const nodeIds = new Set(state.nodes.map((n) => n.id));

  if (!state.settings.edgeHost && state.nodes.some((n) => n.enabled && n.address.mode === 'workersdev' && !n.address.value)) {
    err(errors, 'settings.edgeHost', 'Set the edge host in Settings, or give every workers.dev node an explicit address value.');
  }
  if (state.settings.edgeHost && !isValidHostname(state.settings.edgeHost)) {
    err(errors, 'settings.edgeHost', 'Edge host must be a valid hostname (for example cvs-edge.example.workers.dev).');
  }
  const title = state.settings.panelTitle;
  if (typeof title !== 'string' || !title.trim() || title.length > LIMITS.panelTitle || /[\u0000-\u001f]/.test(title)) {
    err(errors, 'settings.panelTitle', `Workspace title must be 1–${LIMITS.panelTitle} characters with no control characters.`);
  }
  if (!FINGERPRINTS.includes(state.settings.defaultFingerprint)) {
    err(errors, 'settings.defaultFingerprint', `Fingerprint must be one of: ${FINGERPRINTS.join(', ')}.`);
  }
  if (!Array.isArray(state.settings.defaultAlpn) || !state.settings.defaultAlpn.length
    || state.settings.defaultAlpn.length > LIMITS.alpn
    || state.settings.defaultAlpn.some((value) => !ALPN_VALUES.includes(value))) {
    err(errors, 'settings.defaultAlpn', `ALPN must be 1–${LIMITS.alpn} values from: ${ALPN_VALUES.join(', ')}.`);
  } else if (!state.settings.defaultAlpn.includes('http/1.1')) {
    err(errors, 'settings.defaultAlpn', 'ALPN must include http/1.1; WebSocket over Cloudflare needs it.');
  }
  if (!Number.isInteger(state.settings.defaultEarlyData)
    || state.settings.defaultEarlyData < 0
    || state.settings.defaultEarlyData > 4096) {
    err(errors, 'settings.defaultEarlyData', 'Early data must be an integer between 0 and 4096 bytes.');
  }
  if (!Number.isInteger(state.settings.subscriptionUpdateHours)
    || state.settings.subscriptionUpdateHours < 1
    || state.settings.subscriptionUpdateHours > 168) {
    err(errors, 'settings.subscriptionUpdateHours', 'Subscription update interval must be 1–168 hours.');
  }
  if (typeof state.settings.coverHtml !== 'string' || state.settings.coverHtml.length > LIMITS.coverHtml) {
    err(errors, 'settings.coverHtml', `Cover HTML must be a string of at most ${LIMITS.coverHtml} characters.`);
  }
  if (typeof state.settings.notFoundHtml !== 'string' || state.settings.notFoundHtml.length > LIMITS.notFoundHtml) {
    err(errors, 'settings.notFoundHtml', `404 HTML must be a string of at most ${LIMITS.notFoundHtml} characters.`);
  }
  if (state.settings.blockPorts.length > LIMITS.blockPorts) {
    err(errors, 'settings.blockPorts', `At most ${LIMITS.blockPorts} blocked ports.`);
  }
  if (!Number.isInteger(state.settings.maxHeaderBytes) || state.settings.maxHeaderBytes < 1024 || state.settings.maxHeaderBytes > 16384) {
    err(errors, 'settings.maxHeaderBytes', 'Max header bytes must be between 1024 and 16384.');
  }
  if (!Array.isArray(state.settings.clientPorts) || !state.settings.clientPorts.length || state.settings.clientPorts.length > 8) {
    err(errors, 'settings.clientPorts', 'Choose 1–8 client ports.');
  }
  if (!['v4', 'v6', 'both'].includes(state.settings.ipVersion)) {
    err(errors, 'settings.ipVersion', 'IP version must be v4, v6 or both.');
  }
  if (!Number.isInteger(state.settings.probeIntervalSeconds) || state.settings.probeIntervalSeconds < 10 || state.settings.probeIntervalSeconds > 90) {
    err(errors, 'settings.probeIntervalSeconds', 'Best-ping probe interval must be 10–90 seconds.');
  }
  if (state.settings.useLocalDns) {
    const local = state.settings.localDnsAddress;
    if (!local || (!isIpLiteral(local) && !isValidHostname(local))) {
      err(errors, 'settings.localDnsAddress', 'Local DNS must be an IP address or hostname when enabled.');
    }
  }
  if (state.settings.sanctionBypass) {
    try {
      const url = new URL(state.settings.antiSanctionDns);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error();
    } catch {
      err(errors, 'settings.antiSanctionDns', 'Anti-sanction DNS must be a valid HTTPS DoH URL.');
    }
  }
  if (!['off', 'low', 'medium', 'high', 'severe', 'custom'].includes(state.settings.fragmentProfile)) {
    err(errors, 'settings.fragmentProfile', 'Unknown fragment profile.');
  }
  if (!Number.isInteger(state.settings.fragmentLength) || state.settings.fragmentLength < 1 || state.settings.fragmentLength > 500) {
    err(errors, 'settings.fragmentLength', 'Fragment length must be 1–500 bytes.');
  }
  if (!Number.isInteger(state.settings.fragmentDelay) || state.settings.fragmentDelay < 0 || state.settings.fragmentDelay > 30) {
    err(errors, 'settings.fragmentDelay', 'Fragment delay must be 0–30 ms.');
  }
  if (!Number.isInteger(state.settings.fragmentMaxSplit) || state.settings.fragmentMaxSplit < 0 || state.settings.fragmentMaxSplit > 500) {
    err(errors, 'settings.fragmentMaxSplit', 'Fragment max split must be 0–500.');
  }
  for (const key of ['customBypass', 'customBlock', 'customSanction']) {
    if (state.settings[key].length > 8192) err(errors, `settings.${key}`, 'Custom rules must be at most 8,192 characters.');
  }
  if (!Number.isInteger(state.settings.dohSubrequestBudget) || state.settings.dohSubrequestBudget < 0 || state.settings.dohSubrequestBudget > 10000) {
    err(errors, 'settings.dohSubrequestBudget', 'DoH queries per connection must be between 0 and 10,000 (0 = no limit, Workers Paid).');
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
  if (state.settings.camouflageUrl) {
    try {
      const url = new URL(state.settings.camouflageUrl);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error();
      if (!isValidHostname(url.hostname)) throw new Error();
      if (state.settings.edgeHost && url.hostname === state.settings.edgeHost) throw new Error();
    } catch {
      err(errors, 'settings.camouflageUrl', 'Camouflage site must be a public HTTPS URL (not the edge itself).');
    }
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
    if (chain.username.length > LIMITS.password || chain.password.length > LIMITS.password) {
      err(errors, 'settings.chainProxy.password', `Chain proxy credentials must be at most ${LIMITS.password} characters.`);
    }
  }
  if (state.settings.coverEnabled && !String(state.settings.coverHtml || '').trim()) {
    err(errors, 'settings.coverHtml', 'Cover HTML cannot be empty while the cover site is enabled.');
  }

  for (const node of state.nodes) {
    const where = `nodes.${node.id || '(missing id)'}`;
    if (!node.id || ids.has(node.id)) err(errors, where, 'Node id is missing or duplicated.');
    ids.add(node.id);
    if (!node.name.trim() || node.name.length > LIMITS.nodeName) {
      err(errors, where, `Node name is required and must be at most ${LIMITS.nodeName} characters.`);
    }
    if (node.notes.length > LIMITS.notes) err(errors, where, `Notes must be at most ${LIMITS.notes} characters.`);
    if (!['vless', 'trojan'].includes(node.protocol)) err(errors, where, 'Choose VLESS or Trojan.');
    if (node.protocol === 'trojan') {
      if (!node.security.tls) err(errors, where, 'Trojan requires TLS.');
      if (typeof node.auth.password !== 'string' || node.auth.password.length < 8 || node.auth.password.length > 128 || /[\r\n]/.test(node.auth.password)) {
        err(errors, where, 'Trojan password must be 8–128 characters with no newlines.');
      }
      // The edge Worker no longer carries the Trojan parser: including it made
      // the script fail to instantiate on the current runtime (every request
      // answered 1101). See docs/RUNBOOK.md. Trojan nodes still compile to
      // client links, but the edge will treat them as VLESS and reject them.
      warnings.push(`${node.name}: Trojan inbound is disabled on the edge since 1.13.1; use VLESS for a working node.`);
    }
    if (!Number.isInteger(node.transport.earlyData) || node.transport.earlyData < 0 || node.transport.earlyData > 4096) {
      err(errors, where, 'Early data must be an integer between 0 and 4096 bytes.');
    }
    if (node.security.echConfig && (node.security.echConfig.length > LIMITS.echConfig || !/^[A-Za-z0-9+/=_-]+$/.test(node.security.echConfig))) {
      err(errors, where, 'ECH config must be base64 and at most 2048 characters.');
    }
    if (!Array.isArray(node.security.alpn) || !node.security.alpn.length
      || node.security.alpn.some((value) => !ALPN_VALUES.includes(value))) {
      err(errors, where, `ALPN must be one or more of: ${ALPN_VALUES.join(', ')}.`);
    } else if (node.security.tls && !node.security.alpn.includes('http/1.1')) {
      err(errors, where, 'ALPN must include http/1.1; WebSocket over Cloudflare needs it.');
    }
    if (node.destPorts.length > LIMITS.destPorts) err(errors, where, `At most ${LIMITS.destPorts} destination ports.`);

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

    const primaryAddress = node.address.value || (node.address.values || [])[0] || '';
    for (const selected of node.address.values || []) {
      if (!isIpLiteral(selected)) err(errors, where, `Selected Cloudflare IP is not an IP address: ${selected}`);
      else if (!isCfIp(selected)) {
        warnings.push(`${node.name}: ${selected} is not in Cloudflare's published ranges, so it only works if it is a clean-IP front that forwards port 443 to Cloudflare.`);
      }
    }
    if (node.address.mode === 'domain') {
      if (!isValidHostname(node.address.value)) err(errors, where, 'A custom-domain node needs a valid domain in address.value.');
    } else if (node.address.mode === 'workersdev') {
      if (node.address.value && !isValidHostname(node.address.value)) err(errors, where, 'workers.dev address must be a valid hostname or empty (uses edge host).');
    } else if (!isIpLiteral(primaryAddress)) {
      err(errors, where, 'IP address modes need a literal IPv4 or IPv6 address.');
    } else if (!isCfIp(primaryAddress)) {
      warnings.push(`${node.name}: ${primaryAddress} is not in Cloudflare's published ranges, so it only works if it is a clean-IP or ProxyIP front that forwards port 443 to Cloudflare. If the client cannot connect, switch to "Automatic" (the workers.dev host) or a real Cloudflare IP.`);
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
      if (node.security.echServerName && !isValidHostname(node.security.echServerName)) err(errors, where, 'ECH server name must be a valid hostname.');
      if (node.security.ech) {
        if (!node.security.tls) err(errors, where, 'ECH requires TLS.');
        if (node.address.mode !== 'domain') err(errors, where, 'ECH requires a custom domain on Cloudflare (not workers.dev or an IP).');
        if (!node.security.echConfig) warnings.push(`${node.name}: ECH is on but no ECH config is stored. Fetch it in Addresses → Domains; some clients will not use ECH without it.`);
      }
      if (node.security.fragment) warnings.push(`${node.name}: Fragment is a client-side setting; it is emitted for sing-box but not for every client.`);
    } else if (node.security.ech) {
      err(errors, where, 'ECH cannot be enabled without TLS.');
    }

    if (node.upstreamId === 'pool') {
      if (!state.upstreams.some((u) => u.type === 'raw')) {
        err(errors, where, 'ProxyIP pool selected but there is no Raw ProxyIP saved.');
      }
    } else if (node.upstreamId && !state.upstreams.some((u) => u.id === node.upstreamId)) {
      err(errors, where, 'Selected upstream does not exist.');
    }
    if (node.forceUpstream && !node.upstreamId) {
      err(errors, where, 'Choose a proxy before making it the main exit.');
    }
    if (node.forceUpstream && node.upstreamId !== 'pool') {
      const selected = state.upstreams.find((u) => u.id === node.upstreamId);
      if (selected?.type === 'raw') {
        warnings.push(`${node.name}: Raw ProxyIP main exit only carries TLS/443 traffic; SOCKS5 or HTTP CONNECT is better for all TCP.`);
      }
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
    if (!user.name.trim() || user.name.length > LIMITS.userName) {
      err(errors, where, `User name is required and must be at most ${LIMITS.userName} characters.`);
    }
    if (typeof user.token !== 'string' || !/^[A-Za-z0-9_-]+$/.test(user.token) || user.token.length > LIMITS.token) {
      err(errors, where, 'Subscription token must be URL-safe characters only.');
    } else if (!isStrongToken(user.token)) {
      err(errors, where, `Subscription token must carry at least 128 bits of entropy (${tokenEntropyBits(user.token)} bits).`);
    }
    if (tokens.has(user.token)) err(errors, where, 'Subscription token is duplicated.');
    tokens.add(user.token);
    if (user.nodeIds.length > LIMITS.nodeIds) err(errors, where, `At most ${LIMITS.nodeIds} nodes per user.`);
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
    if (domain.echConfig && domain.echConfig.length > LIMITS.echConfig) {
      err(errors, where, 'ECH config must be at most 2048 characters.');
    }
    if (domain.notes.length > LIMITS.notes) err(errors, where, `Notes must be at most ${LIMITS.notes} characters.`);
  }

  for (const pool of state.ipPools) {
    const where = `ipPools.${pool.id || '(missing id)'}`;
    if (!pool.name.trim() || pool.name.length > LIMITS.poolName) {
      err(errors, where, `IP pool name is required and must be at most ${LIMITS.poolName} characters.`);
    }
    if (pool.addresses.length > LIMITS.addresses) err(errors, where, `At most ${LIMITS.addresses} addresses per pool.`);
    for (const address of pool.addresses) {
      if (!isIpLiteral(address)) err(errors, where, `Not an IP address: ${address}`);
      else if (!isCfIp(address)) warnings.push(`${pool.name}: ${address} is not a Cloudflare IP, so a node using it will not connect.`);
    }
    if (new Set(pool.addresses).size !== pool.addresses.length) warnings.push(`${pool.name}: duplicate addresses were found.`);
  }

  for (const upstream of state.upstreams) {
    const where = `upstreams.${upstream.id || '(missing id)'}`;
    if (!upstream.name.trim() || upstream.name.length > LIMITS.upstreamName) {
      err(errors, where, `Upstream name is required and must be at most ${LIMITS.upstreamName} characters.`);
    }
    if (!UPSTREAM_TYPES.includes(upstream.type)) err(errors, where, 'Unknown upstream type.');
    if (!isValidHostname(upstream.host) && !isIpLiteral(upstream.host)) err(errors, where, 'Upstream host must be a hostname or IP.');
    if (!Number.isInteger(upstream.port) || upstream.port < 1 || upstream.port > 65535) err(errors, where, 'Upstream port must be 1-65535.');
    if (upstream.username.length > LIMITS.password || upstream.password.length > LIMITS.password) {
      err(errors, where, `Upstream credentials must be at most ${LIMITS.password} characters.`);
    }
    if (upstream.notes.length > LIMITS.notes) err(errors, where, `Notes must be at most ${LIMITS.notes} characters.`);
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
