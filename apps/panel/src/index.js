// SPDX-License-Identifier: MIT
import { connect } from 'cloudflare:sockets';
import {
  addAudit,
  defaultSettings,
  defaultState,
  normalizeNode,
  normalizeState,
  nowIso,
  validateState
} from '../../../packages/shared/src/schema.js';
import { buildEdgeConfig, buildNodeArtifacts, revokedPaths, subscriptionBody } from '../../../packages/shared/src/compile.js';
import { createWarpAccount, defaultWarpSettings, normalizeWarpSettings, publicWarpSettings, buildWarpConf, buildWarpSingbox, buildWarpWowSingbox } from '../../../packages/shared/src/warp.js';
import { zipStore } from '../../../packages/shared/src/zip.js';
import { isIpLiteral, isPrivateIp, isValidHostname } from '../../../packages/shared/src/cf-ranges.js';
import {
  clearCookie,
  fromBase64Url,
  issueSession,
  parseCookies,
  randomToken,
  safeEqual,
  sessionCookie,
  toBase64Url,
  verifySession
} from './auth.js';
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // Inline style attributes are used for dynamic values (progress width);
  // style-src does not govern CSSOM writes, but the attribute form needs this.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'"
].join('; ');

const COOKIE = 'studio_sess';
const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
  'cache-control': 'no-store'
};

function normalizePanelPath(value) {
  if (typeof value !== 'string') return '';
  let path = value.trim();
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/\/+$/, '');
  if (!path || path === '/' || path.length > 96 || /\s/.test(path) || path.includes('//')) return '';
  if (!/^\/[A-Za-z0-9._~/-]+$/.test(path)) return '';
  if (path === '/sub' || path.startsWith('/sub/') || path.startsWith('/_cv')) return '';
  return path;
}

async function panelPath(env) {
  let stored = '';
  try { stored = await env.CVS_KV.get('panel:path'); } catch {}
  return normalizePanelPath(stored) || normalizePanelPath(env.PANEL_PATH) || '/console';
}


/**
 * Dependency-free clean-IP scanner helper, generated per OS. It only measures
 * a TCP/TLS connect to the candidate address; nothing is installed.
 */
function scannerScript(os) {
  const candidates = ['104.16.0.0', '104.17.0.0', '104.18.0.0', '104.19.0.0', '104.20.0.0', '172.64.0.0', '172.65.0.0', '188.114.96.0', '162.159.192.0', '2606:4700::'];
  if (os === 'windows') {
    return [
      '# Clean-IP scanner (Windows PowerShell)',
      '# 1. Put one IP or hostname per line in clean-ips.txt (defaults below).',
      '# 2. Run:  powershell -ExecutionPolicy Bypass -File scan-clean-ips.ps1',
      '# 3. Paste the fastest lines into Panel - IPs & proxies.',
      '',
      `$list = if (Test-Path "clean-ips.txt") { Get-Content "clean-ips.txt" } else { @(${candidates.map((ip) => `"${ip}"`).join(', ')}) }`,
      '$results = foreach ($ip in $list) {',
      '  if (-not $ip.Trim()) { continue }',
      '  $sw = [System.Diagnostics.Stopwatch]::StartNew()',
      '  $client = New-Object System.Net.Sockets.TcpClient',
      '  try {',
      '    $task = $client.ConnectAsync($ip.Trim(), 443)',
      '    if ($task.Wait(3000)) { $sw.Stop(); [pscustomobject]@{ Ip = $ip.Trim(); Ms = [int]$sw.ElapsedMilliseconds } }',
      '  } catch { } finally { $client.Dispose() }',
      '}',
      '$results | Sort-Object Ms | Format-Table -AutoSize',
      ''
    ].join('\n');
  }
  return [
    '#!/bin/sh',
    '# Clean-IP scanner (Linux / macOS). No installs, one TCP connect per IP.',
    '# 1. Put one IP or hostname per line in clean-ips.txt (defaults below).',
    '# 2. chmod +x scan-clean-ips.sh && ./scan-clean-ips.sh',
    '# 3. Paste the fastest lines into Panel - IPs & proxies.',
    'set -eu',
    `DEFAULT_LIST="${candidates.join(' ')}"`,
    'LIST_FILE="${1:-clean-ips.txt}"',
    'if [ -f "$LIST_FILE" ]; then IPS=$(cat "$LIST_FILE"); else IPS="$DEFAULT_LIST"; fi',
    'printf "%-40s %s\n" "IP" "connect_ms"',
    'for ip in $IPS; do',
    '  [ -z "$ip" ] && continue',
    "  ms=$(curl -s -o /dev/null -m 3 -w '%{time_connect}' --resolve \"speed.cloudflare.com:443:$ip\" https://speed.cloudflare.com/cdn-cgi/trace 2>/dev/null || echo \"\")",
    '  [ -z "$ms" ] && continue',
    '  printf "%-40s %s\n" "$ip" "$ms"',
    'done | (read -r header; echo "$header"; sort -k2 -n)',
    ''
  ].join('\n');
}

const PBKDF2_ITERATIONS = 100000;

async function derivePassword(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: fromBase64Url(salt), iterations, hash: 'SHA-256' },
    key,
    256
  );
  return new Uint8Array(bits);
}

async function loadAuth(env) {
  try { return await env.CVS_KV.get('panel:auth', 'json'); } catch { return null; }
}

async function verifyPassword(env, password) {
  const auth = await loadAuth(env);
  if (auth && auth.salt && auth.hash) {
    const actual = await derivePassword(password, auth.salt, Number(auth.iterations) || PBKDF2_ITERATIONS);
    let expected;
    try { expected = fromBase64Url(auth.hash); } catch { return false; }
    if (expected.length !== actual.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  }
  return Boolean(env.PANEL_PASSWORD) && safeEqual(password, env.PANEL_PASSWORD);
}

async function storePassword(env, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = PBKDF2_ITERATIONS;
  const hash = await derivePassword(password, toBase64Url(salt), iterations);
  const auth = {
    salt: toBase64Url(salt),
    hash: toBase64Url(hash),
    iterations,
    version: toBase64Url(crypto.getRandomValues(new Uint8Array(9))),
    updatedAt: nowIso()
  };
  await env.CVS_KV.put('panel:auth', JSON.stringify(auth));
  return auth;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...BASE_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      ...headers
    }
  });
}

function text(body, status = 200, type = 'text/plain; charset=utf-8') {
  return new Response(body, {
    status,
    headers: { ...BASE_HEADERS, 'content-type': type }
  });
}

async function serveAsset(env, request, path, type, withCsp = false, cacheControl = 'no-store') {
  if (!env.ASSETS) return text('Assets binding is missing. Redeploy the panel with the [assets] section.', 500);
  const url = new URL(request.url);
  url.pathname = path;
  const assetResponse = await env.ASSETS.fetch(new Request(url.toString(), { method: 'GET', headers: request.headers }));
  const headers = new Headers(assetResponse.headers);
  const versioned = new URL(request.url).searchParams.has('v');
  headers.set('content-type', type);
  headers.set('cache-control', versioned ? 'public, max-age=31536000, immutable' : cacheControl);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'DENY');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('x-robots-tag', 'noindex, nofollow');
  headers.set('cross-origin-opener-policy', 'same-origin');
  headers.set('permissions-policy', 'geo=(), microphone=(), camera=(), interest-cohort=()');
  if (withCsp) headers.set('content-security-policy', CSP);
  return new Response(assetResponse.body, { status: assetResponse.status, headers });
}

async function readJson(request, limit = 2_000_000) {
  const body = await request.text();
  if (body.length > limit) throw new Error('Request body is too large.');
  if (!body) return {};
  try {
    return JSON.parse(body);
  } catch {
    throw new Error('Invalid JSON.');
  }
}

function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
}

async function rateLimited(env, request) {
  const key = `panel:rl:${clientIp(request)}`;
  const current = Number(await env.CVS_KV.get(key)) || 0;
  if (current >= 10) return true;
  await env.CVS_KV.put(key, String(current + 1), { expirationTtl: 300 });
  return false;
}

async function authenticated(request, env) {
  if (!env.SESSION_SECRET) return false;
  const token = parseCookies(request.headers.get('cookie'))[COOKIE];
  const auth = await loadAuth(env);
  return verifySession(env.SESSION_SECRET, token, auth?.version || '0');
}

async function requireAuth(request, env) {
  if (await authenticated(request, env)) return null;
  return json({ error: 'Authentication required.' }, 401);
}

async function loadState(env) {
  const stored = await env.CVS_KV.get('panel:state', 'json');
  if (stored && typeof stored === 'object') {
    const state = normalizeState(stored, env);
    if (!state.settings.edgeHost && env.EDGE_HOST) state.settings.edgeHost = env.EDGE_HOST;
    return state;
  }
  const state = normalizeState(defaultState(env), env);
  if (!state.settings.edgeHost && env.EDGE_HOST) state.settings.edgeHost = env.EDGE_HOST;
  await env.CVS_KV.put('panel:state', JSON.stringify(state));
  return state;
}

async function saveState(env, next, expectedRev, action, detail) {
  const current = await loadState(env);
  if (Number.isInteger(expectedRev) && current.rev !== expectedRev) {
    return { conflict: true, state: current };
  }
  next.rev = current.rev + 1;
  next.updatedAt = nowIso();
  addAudit(next, 'owner', action, detail);
  await env.CVS_KV.put('panel:state', JSON.stringify(next));
  return { state: next };
}

/**
 * Close live tunnels whose route disappeared from the published config.
 * The edge records each session's path in the hub, so a delete or disable can
 * take effect immediately instead of when the client happens to reconnect.
 */
async function closeRevokedSessions(env, paths) {
  if (!env.SESSION_HUB || !paths.length) return 0;
  // One Durable Object call marks every matching session, including hidden
  // ones, so a long list cannot exceed a subrequest limit or stop halfway.
  try {
    const response = await env.SESSION_HUB.fetch('https://hub/kill-paths', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paths })
    });
    if (response.ok) {
      const result = await response.json();
      return Number(result.closed) || 0;
    }
  } catch {}
  // Older hubs only expose /list + /kill. Keep a best-effort fallback.
  try {
    const listResponse = await env.SESSION_HUB.fetch('https://hub/list');
    if (!listResponse.ok) return 0;
    const data = await listResponse.json();
    const revoked = new Set(paths);
    let closed = 0;
    for (const session of data.sessions || []) {
      if (!revoked.has(session.path)) continue;
      try {
        const response = await env.SESSION_HUB.fetch('https://hub/kill', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: session.id })
        });
        if (response.ok) closed += 1;
      } catch {}
    }
    return closed;
  } catch {
    return 0;
  }
}

async function meta(env, state) {
  const edge = await env.CVS_KV.get('edge:config', 'json');
  return {
    edgeHost: state.settings.edgeHost || '',
    panelPath: await panelPath(env),
    publishedAt: edge?.publishedAt || '',
    publishedRev: edge?.rev || 0,
    routeCount: edge?.routes ? Object.keys(edge.routes).length : 0,
    subCount: edge?.subs ? Object.keys(edge.subs).length : 0,
    stateRev: state.rev
  };
}

async function fetchEch(env, domain) {
  if (!isValidHostname(domain)) throw new Error('Domain must be a hostname.');
  const doh = env.DOH_URL || 'https://cloudflare-dns.com/dns-query';
  const response = await fetch(`${doh}?name=${encodeURIComponent(domain)}&type=HTTPS`, {
    headers: { accept: 'application/dns-json' }
  });
  if (!response.ok) throw new Error(`DNS lookup failed (${response.status}).`);
  const data = await response.json();
  const answers = Array.isArray(data.Answer) ? data.Answer : [];
  let ech = '';
  for (const answer of answers) {
    if (answer.type !== 65 || typeof answer.data !== 'string') continue;
    const match = /(?:^|\s)ech="?([^"\s]+)"?/.exec(answer.data);
    if (match) {
      ech = match[1];
      break;
    }
  }
  return { domain, ech, answers };
}

async function testConnect(host, port) {
  if (!isValidHostname(host) && !isIpLiteral(host)) throw new Error('Host must be a hostname or IP.');
  if (isIpLiteral(host) && isPrivateIp(host)) throw new Error('Private addresses are not tested.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be 1-65535.');
  const started = Date.now();
  const socket = connect({ hostname: host, port });
  await Promise.race([
    socket.opened,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Connection timed out.')), 10000))
  ]);
  const ms = Date.now() - started;
  try { await socket.close(); } catch {}
  return { ok: true, ms };
}

function activeUsers(state) {
  return (state.users || []).filter((user) => (
    user.enabled !== false
    && (!user.expiresAt || Date.parse(user.expiresAt) > Date.now())
  ));
}

const VPN_FORMATS = [
  {
    id: 'singbox',
    name: 'sing-box',
    filename: 'cvs-singbox.json',
    platform: 'Android, iOS, Windows, macOS, Linux',
    note: 'Recommended full-device TUN profile. Works with sing-box, Hiddify and NekoBox.'
  },
  {
    id: 'xray',
    name: 'Xray',
    filename: 'cvs-xray.json',
    platform: 'Android, Windows, Linux',
    note: 'JSON array for v2rayNG, v2rayN, MahsaNG and Streisand.'
  },
  {
    id: 'xray-single',
    name: 'Xray single',
    filename: 'cvs-xray-single.json',
    platform: 'Android, Windows, Linux',
    note: 'Single-config JSON for older importers.'
  },
  {
    id: 'clash',
    name: 'Clash / Mihomo',
    filename: 'cvs-clash.yaml',
    platform: 'Windows, macOS, Linux, Android',
    note: 'YAML profile for Clash Meta and Mihomo.'
  },
  {
    id: 'vless',
    name: 'VLESS links',
    filename: 'cvs-vless.txt',
    platform: 'Any VLESS client',
    note: 'Plain share links for manual import.'
  }
];
const VPN_FORMAT_IDS = new Set(VPN_FORMATS.map((format) => format.id));
const WARP_SETTINGS_KEY = 'warp:settings';
const WARP_ACCOUNTS_KEY = 'warp:accounts';
const WARP_LAST_GENERATE_KEY = 'warp:lastGenerate';

async function loadWarpSettings(env) {
  const stored = await env.CVS_KV.get(WARP_SETTINGS_KEY, 'json').catch(() => null);
  return normalizeWarpSettings(stored || defaultWarpSettings());
}

async function loadWarpAccounts(env) {
  const stored = await env.CVS_KV.get(WARP_ACCOUNTS_KEY, 'json').catch(() => null);
  return Array.isArray(stored)
    ? stored.filter((account) => account && account.privateKey && account.peerPublicKey && account.ipv6)
    : [];
}

function warpPublicMeta(state, settings, accounts) {
  return {
    hasAccount: accounts.length > 0,
    accountCount: accounts.length,
    wowAvailable: accounts.length > 1,
    endpoints: settings.endpoints,
    dns: settings.dns,
    mtu: settings.mtu,
    keepalive: settings.keepalive,
    pro: settings.pro,
    createdAt: accounts[0]?.createdAt || '',
    upstreams: (state.upstreams || [])
      .filter((upstream) => upstream.type === 'http' || upstream.type === 'socks5')
      .map((upstream) => ({
        id: upstream.id,
        name: upstream.name,
        type: upstream.type,
        host: upstream.host,
        port: upstream.port
      }))
  };
}

/*
 * Live Cloudflare usage for the free-plan request quota (100,000 requests/day,
 * counted per account across every Worker). Reads Workers analytics through the
 * GraphQL API, so it needs a token with "Account Analytics: Read" — stored in
 * KV after the operator pastes it in the panel. Without it the card simply
 * reports "not connected" instead of guessing.
 */
const CF_GRAPHQL = 'https://api.cloudflare.com/client/v4/graphql';
const FREE_DAILY_REQUESTS = 100000;

async function loadQuotaConfig(env) {
  try { return await env.CVS_KV.get('panel:quota', 'json'); } catch { return null; }
}

async function queryQuota(token, account) {
  if (!token || !account) return { ok: false, error: 'not-configured' };
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const query = 'query($account:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$account})'
    + '{workersInvocationsAdaptive(limit:10000,filter:{datetime_geq:$from,datetime_leq:$to}){sum{requests}}}}}';
  try {
    const response = await fetch(CF_GRAPHQL, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables: { account, from, to: now.toISOString() } }),
      signal: AbortSignal.timeout(8000)
    });
    const data = await response.json().catch(() => null);
    const groups = data?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
    if (!response.ok || (data?.errors || []).length || !Array.isArray(groups)) {
      return { ok: false, error: data?.errors?.[0]?.message || `Cloudflare answered ${response.status}` };
    }
    const used = groups.reduce((sum, group) => sum + (Number(group?.sum?.requests) || 0), 0);
    return { ok: true, used, from, checkedAt: now.toISOString() };
  } catch (error) {
    return { ok: false, error: String(error?.message || error).slice(0, 120) };
  }
}

async function quotaReport(env) {
  const config = await loadQuotaConfig(env);
  const account = env.CF_ACCOUNT_ID || config?.accountId || '';
  const connected = Boolean(config?.token && account);
  const base = { connected, available: false, limit: FREE_DAILY_REQUESTS, account };
  if (!connected) return base;
  const result = await queryQuota(config.token, account);
  if (!result.ok) return { ...base, error: result.error };
  return {
    ...base,
    available: true,
    used: result.used,
    remaining: Math.max(0, FREE_DAILY_REQUESTS - result.used),
    from: result.from,
    checkedAt: result.checkedAt
  };
}

async function handleApi(request, env, sub, url) {
  const method = request.method.toUpperCase();

  if (sub === 'health') {
    return json({
      ok: true,
      configured: Boolean(env.CVS_KV && env.PANEL_PASSWORD && env.SESSION_SECRET),
      time: nowIso()
    });
  }

  if (sub === 'session') {
    return json({ authenticated: await authenticated(request, env), base: await panelPath(env) });
  }

  if (sub === 'login' && method === 'POST') {
    const auth = await loadAuth(env);
    if (!env.PANEL_PASSWORD && !auth) return json({ error: 'Password is not configured.' }, 500);
    if (await rateLimited(env, request)) return json({ error: 'Too many attempts. Try again in a few minutes.' }, 429);
    const body = await readJson(request);
    if (!(await verifyPassword(env, body.password || ''))) {
      return json({ error: 'Incorrect password.' }, 401);
    }
    await env.CVS_KV.delete(`panel:rl:${clientIp(request)}`).catch(() => {});
    if (!env.SESSION_SECRET) return json({ error: 'SESSION_SECRET is not configured.' }, 500);
    const token = await issueSession(env.SESSION_SECRET, 12, auth?.version || '0');
    return json({ ok: true }, 200, {
      'set-cookie': sessionCookie(COOKIE, token, await panelPath(env), 43200, url.protocol === 'https:')
    });
  }

  if (sub === 'logout' && method === 'POST') {
    return json({ ok: true }, 200, {
      'set-cookie': clearCookie(COOKIE, await panelPath(env), url.protocol === 'https:')
    });
  }

  const authError = await requireAuth(request, env);
  if (authError) return authError;

  if (sub === 'password' && method === 'POST') {
    const body = await readJson(request);
    if (!(await verifyPassword(env, String(body.current || '')))) {
      return json({ error: 'Current password is incorrect.' }, 403);
    }
    const next = String(body.next || '');
    if (next.length < 12 || next.length > 200 || /[\r\n]/.test(next)) {
      return json({ error: 'New password must be 12–200 characters and contain no newlines.' }, 400);
    }
    await storePassword(env, next);
    return json({ ok: true, relogin: true }, 200, {
      'set-cookie': clearCookie(COOKIE, await panelPath(env), url.protocol === 'https:')
    });
  }

  if (sub === 'path' && method === 'POST') {
    const body = await readJson(request);
    if (!(await verifyPassword(env, String(body.current || '')))) {
      return json({ error: 'Current password is incorrect.' }, 403);
    }
    const next = normalizePanelPath(String(body.path || ''));
    if (!next) {
      return json({ error: 'Path must start with /, contain no spaces, and must not be reserved.' }, 400);
    }
    const oldBase = await panelPath(env);
    await env.CVS_KV.put('panel:path', next);
    return json({ ok: true, path: next, relogin: true }, 200, {
      'set-cookie': clearCookie(COOKIE, oldBase, url.protocol === 'https:')
    });
  }

  if (method !== 'GET' && method !== 'HEAD') {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return json({ error: 'Cross-origin request refused.' }, 403);
    if (request.headers.get('x-studio-request') !== '1') return json({ error: 'Missing request header.' }, 403);
  }

  if (sub === 'sessions' && method === 'GET') {
    if (env.SESSION_HUB) {
      const response = await env.SESSION_HUB.fetch('https://hub/list');
      return new Response(response.body, { status: response.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
    }
    // No hub (local dev or a partial deploy): an empty list, not an error page.
    return json({ sessions: [], available: false });
  }

  if (sub === 'users/rotate' && method === 'POST') {
    const body = await readJson(request);
    const id = String(body.id || '');
    const state = await loadState(env);
    const user = state.users.find((candidate) => candidate.id === id);
    if (!user) return json({ error: 'Unknown user.' }, 404);
    const token = randomToken(24);
    const users = state.users.map((candidate) => (candidate.id === id ? { ...candidate, token } : candidate));
    const validation = validateState({ ...state, users }, env);
    if (!validation.ok) {
      return json({ error: 'Rotation failed validation.', errors: validation.errors }, 400);
    }
    const result = await saveState(env, validation.state, state.rev, 'user.rotate', `Rotated the subscription token for ${user.name}.`);
    if (result.conflict) return json({ error: 'State changed elsewhere. Reload and try again.', state: result.state }, 409);
    // Publish immediately: the point of rotation is that the old link dies now.
    const config = buildEdgeConfig(result.state);
    config.rev = result.state.rev;
    await env.CVS_KV.put('edge:config', JSON.stringify(config));
    result.state.lastPublishedAt = config.publishedAt;
    await env.CVS_KV.put('panel:state', JSON.stringify(result.state));
    return json({
      ok: true,
      token,
      state: result.state,
      meta: await meta(env, result.state)
    });
  }

  if (sub === 'quotas' && method === 'GET') {
    if (!env.SESSION_HUB) return json({ day: '', routes: {} });
    try {
      const response = await env.SESSION_HUB.fetch('https://hub/counts');
      const data = await response.json();
      return json({ day: data.day || '', routes: data.routes || {} });
    } catch {
      return json({ day: '', routes: {}, error: 'Session hub did not answer.' });
    }
  }

  if (sub === 'quota' && method === 'GET') {
    return json(await quotaReport(env));
  }

  if (sub === 'quota' && method === 'POST') {
    const body = await readJson(request);
    if (body.disconnect) {
      await env.CVS_KV.delete('panel:quota');
      return json({ ok: true, connected: false });
    }
    const token = String(body.token || '').trim();
    if (!/^[A-Za-z0-9._~-]{20,}$/.test(token)) {
      return json({ error: 'That does not look like a Cloudflare API token.' }, 400);
    }
    const account = env.CF_ACCOUNT_ID || '';
    if (!account) return json({ error: 'This panel has no CF_ACCOUNT_ID; re-run the installer.' }, 400);
    const probe = await queryQuota(token, account);
    if (!probe.ok) return json({ error: probe.error }, 400);
    await env.CVS_KV.put('panel:quota', JSON.stringify({ token, accountId: account, addedAt: nowIso() }));
    return json(await quotaReport(env));
  }

  if (sub === 'usage' && method === 'GET') {
    if (!env.SESSION_HUB) {
      return json({ available: false, up: 0, down: 0, total: 0, updatedAt: '', limitBytes: 0, remainingBytes: null, limited: false });
    }
    const response = await env.SESSION_HUB.fetch('https://hub/usage');
    const usage = await response.json();
    if (!response.ok) return json(usage, response.status);
    const state = await loadState(env);
    const limitBytes = Math.floor(Math.max(0, Number(state.settings.dailyLimitGiB) || 0) * 1024 * 1024 * 1024);
    return json({
      ...usage,
      limitBytes,
      remainingBytes: limitBytes ? Math.max(0, limitBytes - (Number(usage.total) || 0)) : null,
      limited: limitBytes > 0
    });
  }

  if (sub === 'sessions' && method === 'POST') {
    const body = await readJson(request);
    const id = String(body.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'Invalid session id.' }, 400);
    if (body.action !== 'kill') return json({ error: 'Unknown action.' }, 400);
    if (env.SESSION_HUB) {
      const response = await env.SESSION_HUB.fetch('https://hub/kill', { method: 'POST', body: JSON.stringify({ id }) });
      return new Response(response.body, { status: response.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
    }
    return json({ error: 'Session hub binding is missing.' }, 503);
  }

  if (sub === 'state' && method === 'GET') {
    const state = await loadState(env);
    return json({ state, meta: await meta(env, state) });
  }

  if (sub === 'state' && (method === 'PUT' || method === 'POST')) {
    const body = await readJson(request);
    const normalized = normalizeState(body.state || body, env);
    const validation = validateState(normalized, env);
    if (!validation.ok) {
      return json({ error: 'Validation failed.', errors: validation.errors, warnings: validation.warnings }, 400);
    }
    const result = await saveState(env, validation.state, Number(body.rev), 'state.update', 'Panel state saved.');
    if (result.conflict) return json({ error: 'State changed elsewhere. Reload and try again.', state: result.state }, 409);
    // Removing or disabling a server must take effect even if the separate
    // Publish request never arrives (closed tab, network failure, API client).
    // Revoke only the removed routes; other unpublished edits stay drafts.
    let revokedSessions = 0;
    const published = await env.CVS_KV.get('edge:config', 'json').catch(() => null);
    if (published && published.routes) {
      const removed = revokedPaths(published, buildEdgeConfig(result.state));
      if (removed.length) {
        const trimmed = { ...published, routes: { ...published.routes } };
        for (const path of removed) delete trimmed.routes[path];
        await env.CVS_KV.put('edge:config', JSON.stringify(trimmed));
        revokedSessions = await closeRevokedSessions(env, removed);
      }
    }
    return json({ state: result.state, meta: await meta(env, result.state), warnings: validation.warnings, revokedSessions });
  }

  if (sub === 'preview' && method === 'POST') {
    const body = await readJson(request);
    const state = await loadState(env);
    const node = normalizeNode(body.node || {});
    if (node.protocol === 'vless' && !node.auth.uuids.length) {
      node.auth.uuids = [crypto.randomUUID()];
    }
    const nodes = state.nodes.filter((n) => n.id !== node.id).concat(node);
    const candidate = { ...state, nodes };
    const validation = validateState(candidate, env);
    const relevant = validation.errors.filter((e) => e.path === `nodes.${node.id}` || e.path.startsWith('settings.'));
    if (relevant.length) {
      return json({ ok: false, errors: relevant, warnings: validation.warnings });
    }
    return json({
      ok: true,
      node,
      links: buildNodeArtifacts(node, candidate),
      warnings: validation.warnings
    });
  }

  if (sub === 'publish' && method === 'POST') {
    const state = await loadState(env);
    const validation = validateState(state, env);
    if (!validation.ok) {
      return json({ error: 'Fix validation errors before publishing.', errors: validation.errors, warnings: validation.warnings }, 400);
    }
    const previous = await env.CVS_KV.get('edge:config', 'json');
    const config = buildEdgeConfig(validation.state);
    // saveState() increments rev after this write, so publish the next revision.
    config.rev = validation.state.rev + 1;
    await env.CVS_KV.put('edge:config', JSON.stringify(config));
    const closedSessions = await closeRevokedSessions(env, revokedPaths(previous, config));
    validation.state.lastPublishedAt = config.publishedAt;
    const result = await saveState(env, validation.state, validation.state.rev, 'publish', `Published ${Object.keys(config.routes).length} route(s).`);
    if (result.conflict) return json({ error: 'State changed while publishing. Try again.', state: result.state }, 409);
    return json({
      ok: true,
      publishedAt: config.publishedAt,
      routes: Object.keys(config.routes).length,
      subscriptions: Object.keys(config.subs).length,
      closedSessions,
      state: result.state,
      meta: await meta(env, result.state),
      warnings: validation.warnings
    });
  }

  if (sub === 'ech' && method === 'GET') {
    try {
      const result = await fetchEch(env, (url.searchParams.get('domain') || '').trim().toLowerCase());
      return json(result);
    } catch (error) {
      return json({ error: error.message || 'ECH lookup failed.' }, 400);
    }
  }

  if (sub === 'test' && method === 'POST') {
    const body = await readJson(request);
    try {
      return json(await testConnect(String(body.host || ''), Number(body.port)));
    } catch (error) {
      return json({ ok: false, error: error.message || 'Connection failed.' }, 400);
    }
  }

  if (sub === 'proxy-ip' && method === 'GET') {
    const state = await loadState(env);
    const raw = (state.upstreams || []).filter((upstream) => upstream.type === 'raw').slice(0, 20);
    const results = await Promise.all(raw.map(async (upstream) => {
      if (isIpLiteral(upstream.host) && isPrivateIp(upstream.host)) {
        return { id: upstream.id, name: upstream.name, host: upstream.host, port: upstream.port, ok: false, error: 'private address refused' };
      }
      const started = Date.now();
      try {
        const socket = connect({ hostname: upstream.host, port: upstream.port });
        await Promise.race([
          socket.opened,
          new Promise((_, reject) => setTimeout(() => reject(new Error('timed out')), 5000))
        ]);
        const ms = Date.now() - started;
        try { await socket.close(); } catch {}
        return { id: upstream.id, name: upstream.name, host: upstream.host, port: upstream.port, ok: true, ms };
      } catch (error) {
        return { id: upstream.id, name: upstream.name, host: upstream.host, port: upstream.port, ok: false, error: error.message || 'connect failed' };
      }
    }));
    return json({ results, pool: raw.length });
  }

  if (sub === 'site' && method === 'POST') {
    // Camouflage-site reachability check. https + public host only.
    const body = await readJson(request);
    let target;
    try {
      target = new URL(String(body.url || ''));
      if (target.protocol !== 'https:' || target.username || target.password) throw new Error();
      if (!isValidHostname(target.hostname) || isPrivateIp(target.hostname)) throw new Error();
    } catch {
      return json({ ok: false, error: 'Enter a public https:// URL.' }, 400);
    }
    try {
      const response = await fetch(target.toString(), {
        signal: AbortSignal.timeout(8000),
        headers: { accept: 'text/html' },
        cf: { cacheTtl: 0, cacheEverything: false }
      });
      return json({ ok: response.ok || response.status < 500, status: response.status });
    } catch (error) {
      return json({ ok: false, error: error.message || 'unreachable' }, 400);
    }
  }

  if (sub === 'scanner' && method === 'GET') {
    // A dependency-free scanner helper the operator can run on their own
    // machine. It only measures TLS handshake latency to candidates.
    const os = (url.searchParams.get('os') || 'linux').toLowerCase();
    const script = scannerScript(os);
    return new Response(script, {
      headers: {
        ...BASE_HEADERS,
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="scan-clean-ips.${os === 'windows' ? 'ps1' : 'sh'}"`
      }
    });
  }

  if (sub === 'ip' && method === 'GET') {
    // Exit-IP check. Fixed, public endpoints only (no user-supplied URL).
    const lookup = async (target, parse) => {
      try {
        const response = await fetch(target, { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json, text/plain' } });
        if (!response.ok) return { ok: false, status: response.status };
        return { ok: true, value: parse(await response.text()) };
      } catch (error) {
        return { ok: false, error: error.message || 'lookup failed' };
      }
    };
    const direct = await lookup('https://api.ipify.org?format=json', (text) => JSON.parse(text).ip);
    const trace = await lookup('https://www.cloudflare.com/cdn-cgi/trace', (text) => {
      const map = Object.fromEntries(text.trim().split('\n').map((line) => line.split('=')));
      return { ip: map.ip || '', colo: map.colo || '', warp: map.warp || '' };
    });
    return json({ direct, cloudflare: trace, proxyIp: Boolean(state.settings?.chainProxy?.type) });
  }

  if (sub === 'settings/reset' && method === 'POST') {
    const state = await loadState(env);
    const fresh = defaultSettings(env);
    fresh.edgeHost = state.settings.edgeHost || '';
    fresh.privateDnsUrl = state.settings.privateDnsUrl || '';
    const validation = validateState({ ...state, settings: { ...fresh, panelTitle: state.settings.panelTitle } }, env);
    if (!validation.ok) return json({ error: 'Reset failed validation.', errors: validation.errors }, 400);
    const result = await saveState(env, validation.state, state.rev, 'settings.reset', 'Settings reset to defaults.');
    if (result.conflict) return json({ error: 'State changed elsewhere.', state: result.state }, 409);
    return json({ ok: true, state: result.state, meta: await meta(env, result.state) });
  }

  if (sub === 'vpn' && method === 'GET') {
    const state = await loadState(env);
    const users = activeUsers(state);
    const [warpSettings, warpAccounts] = await Promise.all([loadWarpSettings(env), loadWarpAccounts(env)]);
    return json({
      formats: VPN_FORMATS,
      users: users.map((user) => ({ id: user.id, name: user.name })),
      edgeHost: state.settings.edgeHost || '',
      warp: warpPublicMeta(state, warpSettings, warpAccounts)
    });
  }

  if (sub.startsWith('vpn/download/') && method === 'GET') {
    const format = sub.slice('vpn/download/'.length).toLowerCase();
    if (!VPN_FORMAT_IDS.has(format)) return json({ error: 'Unsupported VPN profile format.' }, 404);
    const state = await loadState(env);
    const users = activeUsers(state);
    const wanted = url.searchParams.get('user') || '';
    const user = users.find((candidate) => candidate.id === wanted) || users[0];
    if (!user) return json({ error: 'No active user/subscription. Create a user first.' }, 409);
    const subscription = buildEdgeConfig(state).subs?.[user.token];
    const body = subscriptionBody(subscription, format);
    if (!body) return json({ error: 'This user has no enabled server. Enable a server and publish first.' }, 409);
    const fileName = VPN_FORMATS.find((item) => item.id === format)?.filename || `cvs-${format}.txt`;
    return new Response(body.body, {
      headers: {
        ...BASE_HEADERS,
        'content-type': body.type,
        'content-disposition': `attachment; filename="${fileName}"`
      }
    });
  }

  if (sub === 'warp/accounts' && method === 'POST') {
    const last = Number(await env.CVS_KV.get(WARP_LAST_GENERATE_KEY)) || 0;
    if (Date.now() - last < 30000) {
      return json({ error: 'Wait a few seconds before generating another WARP account.' }, 429);
    }
    const accounts = [await createWarpAccount()];
    try {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      accounts.push(await createWarpAccount());
    } catch {
      // One account is enough for direct WARP and proxy exits. WoW can be
      // retried after the 30-second cooldown.
    }
    await env.CVS_KV.put(WARP_ACCOUNTS_KEY, JSON.stringify(accounts));
    await env.CVS_KV.put(WARP_LAST_GENERATE_KEY, String(Date.now()));
    const state = await loadState(env);
    const settings = await loadWarpSettings(env);
    return json({
      ok: true,
      accounts: accounts.map((account) => ({ id: account.id, ipv6: account.ipv6, createdAt: account.createdAt })),
      warp: warpPublicMeta(state, settings, accounts)
    });
  }

  if (sub === 'warp/settings' && method === 'POST') {
    const body = await readJson(request);
    const settings = normalizeWarpSettings(body);
    await env.CVS_KV.put(WARP_SETTINGS_KEY, JSON.stringify(settings));
    return json({ ok: true, warp: publicWarpSettings(settings) });
  }

  if (sub.startsWith('warp/download/') && method === 'GET') {
    const kind = sub.slice('warp/download/'.length).toLowerCase();
    const accounts = await loadWarpAccounts(env);
    if (!accounts.length) return json({ error: 'Generate a WARP account first.' }, 409);
    const settings = await loadWarpSettings(env);
    const account = accounts[0];

    if (kind === 'wireguard' || kind === 'amnezia') {
      const pro = kind === 'amnezia';
      const files = settings.endpoints.map((endpoint, index) => ({
        name: `cvs-warp${pro ? '-pro' : ''}-${index + 1}.conf`,
        data: buildWarpConf(account, endpoint, settings, pro)
      }));
      return new Response(zipStore(files), {
        headers: {
          ...BASE_HEADERS,
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename="cvs-warp-${pro ? 'pro-amnezia' : 'wireguard'}-conf.zip"`
        }
      });
    }

    if (kind === 'singbox') {
      const config = buildWarpSingbox(account, settings.endpoints, settings, null);
      return new Response(JSON.stringify(config, null, 2), {
        headers: {
          ...BASE_HEADERS,
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': 'attachment; filename="cvs-warp-singbox.json"'
        }
      });
    }

    if (kind === 'singbox-wow') {
      if (accounts.length < 2) return json({ error: 'WARP-on-WARP needs two WARP accounts. Generate accounts again.' }, 409);
      const config = buildWarpWowSingbox(accounts, settings.endpoints, settings, null);
      return new Response(JSON.stringify(config, null, 2), {
        headers: {
          ...BASE_HEADERS,
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': 'attachment; filename="cvs-warp-wow-singbox.json"'
        }
      });
    }

    if (kind === 'singbox-exit' || kind === 'singbox-wow-exit') {
      const state = await loadState(env);
      const upstream = state.upstreams.find((item) => item.id === (url.searchParams.get('upstream') || ''));
      if (!upstream || (upstream.type !== 'http' && upstream.type !== 'socks5')) {
        return json({ error: 'Choose an HTTP or SOCKS5 upstream first.' }, 400);
      }
      const exit = {
        type: upstream.type,
        host: upstream.host,
        port: upstream.port,
        username: upstream.username || '',
        password: upstream.password || ''
      };
      const wow = kind === 'singbox-wow-exit';
      if (wow && accounts.length < 2) return json({ error: 'WARP-on-WARP needs two WARP accounts. Generate accounts again.' }, 409);
      const config = wow
        ? buildWarpWowSingbox(accounts, settings.endpoints, settings, exit)
        : buildWarpSingbox(account, settings.endpoints, settings, exit);
      return new Response(JSON.stringify(config, null, 2), {
        headers: {
          ...BASE_HEADERS,
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': `attachment; filename="cvs-warp-${wow ? 'wow-' : ''}exit-singbox.json"`
        }
      });
    }

    return json({ error: 'Unknown WARP profile type.' }, 404);
  }

  if (sub === 'backup' && method === 'GET') {
    const state = await loadState(env);
    return new Response(JSON.stringify({ exportedAt: nowIso(), state }, null, 2), {
      headers: {
        ...BASE_HEADERS,
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': 'attachment; filename="cvs-backup.json"'
      }
    });
  }

  if (sub === 'restore' && method === 'POST') {
    const body = await readJson(request);
    const validation = validateState(body.state || body, env);
    if (!validation.ok) return json({ error: 'Invalid backup.', errors: validation.errors }, 400);
    const result = await saveState(env, validation.state, undefined, 'restore', 'State restored from backup.');
    return json({ ok: true, state: result.state, meta: await meta(env, result.state) });
  }

  if (sub === 'audit' && method === 'GET') {
    const state = await loadState(env);
    return json({ audit: [...state.audit].reverse() });
  }

  return json({ error: 'Not found.' }, 404);
}

export default {
  async fetch(request, env) {
    const base = await panelPath(env);
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === base) {
      return Response.redirect(`${url.origin}${base}/`, 308);
    }

    if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) {
      return text('Not Found', 404);
    }

    const rest = url.pathname.slice(base.length) || '/';

    if (rest === '/' || rest === '/index.html') {
      return serveAsset(env, request, '/index.html', 'text/html; charset=utf-8', true);
    }
    if (rest === '/styles.css') {
      return serveAsset(env, request, '/styles.css', 'text/css; charset=utf-8');
    }
    if (rest === '/app.js') {
      return serveAsset(env, request, '/app.js', 'text/javascript; charset=utf-8');
    }
    if (rest === '/escape.js') {
      return serveAsset(env, request, '/escape.js', 'text/javascript; charset=utf-8');
    }
    if (rest === '/i18n.js') {
      return serveAsset(env, request, '/i18n.js', 'text/javascript; charset=utf-8');
    }
    if (rest === '/theme.js') {
      // Must be cacheable but small; it is requested on every navigation.
      return serveAsset(env, request, '/theme.js', 'text/javascript; charset=utf-8', false, 'public, max-age=300');
    }
    if (rest === '/ui' && env.UI_GUIDE === '1') {
      return serveAsset(env, request, '/ui.html', 'text/html; charset=utf-8', true);
    }
    if (rest === '/ui.js' && env.UI_GUIDE === '1') {
      return serveAsset(env, request, '/ui.js', 'text/javascript; charset=utf-8');
    }
    if (rest === '/vendor/qrcode.js') {
      return serveAsset(env, request, '/vendor/qrcode.js', 'text/javascript; charset=utf-8');
    }
    if (rest === '/favicon.svg') {
      return serveAsset(env, request, '/favicon.svg', 'image/svg+xml');
    }
    if (rest === '/favicon.ico') {
      return new Response(null, { status: 204, headers: BASE_HEADERS });
    }
    if (rest.startsWith('/api/')) {
      try {
        return await handleApi(request, env, rest.slice('/api/'.length), url);
      } catch (error) {
        return json({ error: error.message || 'Server error.' }, 500);
      }
    }

    return text('Not Found', 404);
  }
};
