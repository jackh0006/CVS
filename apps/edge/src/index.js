import { loadConfig } from './config.js';
import { handleVless } from './relay.js';

const HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'public, max-age=300'
};

const NOT_FOUND_FALLBACK = '<!doctype html><meta charset="utf-8"><title>404</title><h1>404</h1>';
const DOH_UPSTREAM = 'https://cloudflare-dns.com/dns-query';
const DOH_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, accept',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff'
};

async function handleDoh(request, url) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: DOH_CORS });
  }
  try {
    if (request.method === 'GET') {
      const dns = url.searchParams.get('dns');
      if (dns) {
        const target = new URL(DOH_UPSTREAM);
        target.searchParams.set('dns', dns);
        const upstream = await fetch(target.toString(), {
          headers: { accept: request.headers.get('accept') || 'application/dns-message' }
        });
        return new Response(upstream.body, {
          status: upstream.status,
          headers: { ...DOH_CORS, 'content-type': upstream.headers.get('content-type') || 'application/dns-message' }
        });
      }
      const name = url.searchParams.get('name');
      if (name) {
        const target = new URL(DOH_UPSTREAM);
        target.searchParams.set('name', name);
        target.searchParams.set('type', url.searchParams.get('type') || 'A');
        const upstream = await fetch(target.toString(), { headers: { accept: 'application/dns-json' } });
        return new Response(upstream.body, {
          status: upstream.status,
          headers: { ...DOH_CORS, 'content-type': upstream.headers.get('content-type') || 'application/dns-json' }
        });
      }
      return new Response('Bad request', { status: 400, headers: DOH_CORS });
    }

    if (request.method === 'POST') {
      const body = await request.arrayBuffer();
      if (!body.byteLength) return new Response('Bad request', { status: 400, headers: DOH_CORS });
      const upstream = await fetch(DOH_UPSTREAM, {
        method: 'POST',
        headers: {
          'content-type': request.headers.get('content-type') || 'application/dns-message',
          accept: request.headers.get('accept') || 'application/dns-message'
        },
        body
      });
      return new Response(upstream.body, {
        status: upstream.status,
        headers: { ...DOH_CORS, 'content-type': upstream.headers.get('content-type') || 'application/dns-message' }
      });
    }

    return new Response('Method not allowed', { status: 405, headers: DOH_CORS });
  } catch {
    return new Response('DNS upstream unavailable', { status: 502, headers: DOH_CORS });
  }
}

function decodeEarlyData(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  // Xray sends base64.RawURLEncoding. Some clients send a comma-separated list.
  const token = value.split(',')[0].trim();
  if (!token || token.length > 8192) return null;
  try {
    const padded = token.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (token.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function subscriptionBody(sub, format) {
  if (format === 'clash') return { body: sub.clash || '', type: 'text/yaml; charset=utf-8' };
  if (format === 'singbox' || format === 'sing-box') return { body: sub.singbox || '', type: 'application/json; charset=utf-8' };
  if (format === 'xray') return { body: sub.xray || '', type: 'application/json; charset=utf-8' };
  if (format === 'raw' || format === 'vless') return { body: (sub.vless || []).join('\n') + '\n', type: 'text/plain; charset=utf-8' };
  return { body: (sub.base64 || '') + '\n', type: 'text/plain; charset=utf-8' };
}

function notFound(config) {
  return new Response(config?.settings?.notFoundHtml || NOT_FOUND_FALLBACK, {
    status: 404,
    headers: { ...HTML_HEADERS, 'cache-control': 'no-store' }
  });
}

async function trackSession(env, request, route, path, visible, limitBytes, server) {
  const noop = { stop: () => Promise.resolve(), traffic: () => Promise.resolve() };
  if (!env.SESSION_HUB) return noop;
  const id = crypto.randomUUID();
  const requestHub = async (endpoint, payload) => {
    const response = await env.SESSION_HUB.fetch(`https://hub/${endpoint}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!response.ok) throw new Error(`Session hub ${endpoint} failed`);
    return response.json();
  };
  try {
    await requestHub('add', {
      id,
      node: route.name || route.id || '',
      path,
      ip: request.headers.get('cf-connecting-ip') || '',
      country: request.headers.get('cf-ipcountry') || '',
      ua: request.headers.get('user-agent') || '',
      visible
    });
  } catch {
    return noop;
  }

  let stopped = false;
  let pending = false;
  let timer;
  let up = 0;
  let down = 0;
  const flushTraffic = async (poll = false) => {
    if (pending || (!poll && !up && !down)) return;
    pending = true;
    const sentUp = up;
    const sentDown = down;
    up = 0;
    down = 0;
    try {
      const status = await requestHub('touch', { id, up: sentUp, down: sentDown, limitBytes });
      if (status.kill || status.limitReached) {
        try { server.close(1000, status.limitReached ? 'daily traffic limit reached' : 'removed by owner'); } catch {}
      }
    } catch {
      up += sentUp;
      down += sentDown;
    } finally {
      pending = false;
    }
  };
  const traffic = async (nextUp, nextDown) => {
    if (stopped) return;
    up += Math.max(0, Number(nextUp) || 0);
    down += Math.max(0, Number(nextDown) || 0);
    if (up + down >= 256 * 1024) await flushTraffic();
  };
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    const sentUp = up;
    const sentDown = down;
    up = 0;
    down = 0;
    try {
      await env.SESSION_HUB.fetch('https://hub/remove', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, up: sentUp, down: sentDown })
      });
    } catch {}
  };
  timer = setInterval(async () => {
    if (stopped) return;
    await flushTraffic(true);
  }, 15_000);

  return { stop, traffic };
}

export default {
  async fetch(request, env) {
    const config = await loadConfig(env);
    if (!config) {
      return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
    }

    const url = new URL(request.url);
    const dnsPath = config.settings?.dnsPath;
    if (dnsPath && url.pathname === dnsPath) return handleDoh(request, url);
    const upgrade = (request.headers.get('upgrade') || '').toLowerCase();

    if (upgrade === 'websocket') {
      try {
        const route = config.routes?.[url.pathname];
        if (!route) return notFound(config);
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        server.accept();
        const tracking = await trackSession(env, request, route, url.pathname, config.settings?.liveSessions !== false, config.settings?.dailyLimitBytes || 0, server);
        server.addEventListener('close', () => { tracking.stop().catch(() => {}); });
        handleVless(server, route, decodeEarlyData(request.headers.get('sec-websocket-protocol')), tracking.traffic).catch(() => {
          try { server.close(1011); } catch {}
        });
        return new Response(null, { status: 101, webSocket: client });
      } catch {
        return new Response('WebSocket error', { status: 500 });
      }
    }

    if (request.method === 'GET' && url.pathname.startsWith('/sub/')) {
      const token = decodeURIComponent(url.pathname.slice('/sub/'.length)).replace(/\/+$/, '');
      const sub = config.subs?.[token];
      if (!sub) return notFound(config);
      const format = (url.searchParams.get('format') || '').toLowerCase();
      const payload = subscriptionBody(sub, format);
      const downloadHeaders = format === 'xray'
        ? { 'content-disposition': 'attachment; filename="cvs-android-xray.json"' }
        : {};
      return new Response(payload.body, {
        status: 200,
        headers: {
          'content-type': payload.type,
          'cache-control': 'no-store',
          'profile-update-interval': String(sub.updateHours || 12),
          'x-content-type-options': 'nosniff',
          ...downloadHeaders
        }
      });
    }

    if (request.method === 'GET' || request.method === 'HEAD') {
      if (config.settings?.coverEnabled !== false && (url.pathname === '/' || url.pathname === '/index.html')) {
        return new Response(config.settings?.coverHtml || '', {
          status: 200,
          headers: HTML_HEADERS
        });
      }
    }

    return notFound(config);
  }
};
