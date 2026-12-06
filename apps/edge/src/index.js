// SPDX-License-Identifier: MIT
import { handleDoh } from '../../../packages/shared/src/doh.js';
import { decodeEarlyData } from '../../../packages/shared/src/early-data.js';
import { findSubscription } from '../../../packages/shared/src/tokens.js';
import { configError, loadConfig } from './config.js';
import { handleVless } from './relay.js';

const HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'public, max-age=300'
};

const NOT_FOUND_FALLBACK = '<!doctype html><meta charset="utf-8"><title>404</title><h1>404</h1>';

function subscriptionBody(sub, format) {
  if (format === 'clash') return { body: sub.clash || '', type: 'text/yaml; charset=utf-8' };
  if (format === 'singbox' || format === 'sing-box') return { body: sub.singbox || '', type: 'application/json; charset=utf-8' };
  if (format === 'xray') return { body: sub.xray || '', type: 'application/json; charset=utf-8' };
  if (format === 'xray-single') return { body: sub.xraySingle || '', type: 'application/json; charset=utf-8' };
  if (format === 'raw' || format === 'vless') return { body: (sub.vless || []).join('\n') + '\n', type: 'text/plain; charset=utf-8' };
  return { body: (sub.base64 || '') + '\n', type: 'text/plain; charset=utf-8' };
}

/**
 * Reverse-proxy an unknown path to the operator's chosen public site. Only
 * https URLs are accepted by validation, the target is fixed (the path is
 * appended), and any failure falls back to the static cover.
 */
async function camouflageProxy(base, url, request) {
  try {
    const target = new URL(url.pathname + url.search, base);
    const response = await fetch(target.toString(), {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: { accept: request.headers.get('accept') || 'text/html', 'user-agent': 'Mozilla/5.0' },
      cf: { cacheTtl: 60, cacheEverything: false },
      signal: AbortSignal.timeout(6000)
    });
    if (!response.ok && response.status >= 500) return null;
    const headers = new Headers(response.headers);
    headers.delete('set-cookie');
    headers.delete('content-security-policy');
    headers.set('x-content-type-options', 'nosniff');
    return new Response(response.body, { status: response.status, headers });
  } catch {
    return null;
  }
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
    const added = await requestHub('add', {
      id,
      node: route.name || route.id || '',
      path,
      ip: request.headers.get('cf-connecting-ip') || '',
      country: request.headers.get('cf-ipcountry') || '',
      ua: request.headers.get('user-agent') || '',
      visible,
      requestLimit: Number(route.requestLimit) || 0,
      limitMode: route.limitMode || 'none'
    });
    if (added && added.limited) return { ...noop, limited: true };
  } catch {
    return noop;
  }

  let stopped = false;
  let pending = false;
  let timer;
  let up = 0;
  let down = 0;
  // Traffic is accumulated in memory and flushed in batches (>= 256 KiB or
  // every 15 s). There is never one Durable Object call per WebSocket frame.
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
  // Synchronous on purpose: this runs for every relayed chunk. The Durable
  // Object call happens on a batch boundary, never inline.
  const traffic = (nextUp, nextDown) => {
    if (stopped) return;
    up += Math.max(0, Number(nextUp) || 0);
    down += Math.max(0, Number(nextDown) || 0);
    if (up + down >= 256 * 1024) void flushTraffic().catch(() => {});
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
    try {
      return await handle(request, env);
    } catch (error) {
      // Never let an exception surface as an opaque "1101".
      console.error('[cvs] worker error:', error && error.stack ? error.stack : String(error));
      return new Response('worker-error', {
        status: 500,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
      });
    }
  }
};

async function handle(request, env) {
    const config = await loadConfig(env);
    if (!config) {
      const reason = configError();
      if (reason) {
        console.error('[cvs] configuration unavailable:', reason);
        return new Response(`config-unavailable: ${reason}`, {
          status: 503,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
        });
      }
      return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
    }

    const url = new URL(request.url);
    const dohUrl = config.settings?.dohUrl || 'https://cloudflare-dns.com/dns-query';
    const dnsPath = config.settings?.dnsPath;
    if (dnsPath && url.pathname === dnsPath) return handleDoh(request, url, dohUrl);
    const upgrade = (request.headers.get('upgrade') || '').toLowerCase();

    if (upgrade === 'websocket') {
      try {
        const route = config.routes?.[url.pathname];
        if (!route) return notFound(config);
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        server.accept();
        const tracking = await trackSession(env, request, route, url.pathname, config.settings?.liveSessions !== false, config.settings?.dailyLimitBytes || 0, server);
        if (tracking.limited) {
          try { server.close(1008, 'request limit reached'); } catch {}
          return new Response(null, { status: 101, webSocket: client });
        }
        server.addEventListener('close', () => { tracking.stop().catch(() => {}); });
        // Service bindings count against the internal-subrequest allowance
        // (1,000/request on Free) instead of the 50/request external one.
        const dnsServiceFetch = env.DNS_SERVICE
          ? (input, init) => env.DNS_SERVICE.fetch(input, init)
          : null;
        handleVless(server, route, decodeEarlyData(request.headers.get('sec-websocket-protocol')), tracking.traffic, {
          dnsServiceFetch,
          dohBudget: Number.isInteger(config.settings?.dohBudget) ? config.settings.dohBudget : undefined,
          // The hub kill is the fast path; this check also closes a tunnel when
          // the hub call failed, the hub is down, or sessions are hidden.
          stillActive: async () => {
            const latest = await loadConfig(env);
            if (!latest) return true;
            return Boolean(latest.routes && latest.routes[url.pathname]);
          }
        }).catch(() => {
          try { server.close(1011); } catch {}
        });
        return new Response(null, { status: 101, webSocket: client });
      } catch {
        return new Response('WebSocket error', { status: 500 });
      }
    }

    if (request.method === 'GET' && url.pathname.startsWith('/sub/')) {
      let token = '';
      try {
        token = decodeURIComponent(url.pathname.slice('/sub/'.length)).replace(/\/+$/, '');
      } catch {
        return notFound(config);
      }
      const sub = findSubscription(config.subs, token);
      if (!sub) return notFound(config);
      const format = (url.searchParams.get('format') || '').toLowerCase();
      const payload = subscriptionBody(sub, format);
      const downloadHeaders = format === 'xray'
        ? { 'content-disposition': 'attachment; filename="android-profile.json"' }
        : {};
      return new Response(payload.body, {
        status: 200,
        headers: {
          'content-type': payload.type,
          'cache-control': 'no-store',
          'profile-update-interval': String(sub.updateHours || 12),
          'x-content-type-options': 'nosniff',
          'x-robots-tag': 'noindex, nofollow',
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
      // Camouflage: unknown paths look like a real site. The static cover stays
      // as the fallback when the upstream site is unreachable.
      const camouflage = config.settings?.camouflageUrl;
      if (camouflage) {
        const proxied = await camouflageProxy(camouflage, url, request);
        if (proxied) return proxied;
      }
    }

    return notFound(config);
}
