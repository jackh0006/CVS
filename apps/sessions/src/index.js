// SPDX-License-Identifier: MIT
const COVER = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Juniper Studio</title><style>body{font:16px/1.6 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#0e0f10;color:#e6edf7}main{text-align:center;padding:24px}h1{font-size:40px;margin:0 0 8px;letter-spacing:-.03em}p{color:#9aa3ad;margin:0}</style></head><body><main><h1>Juniper Studio</h1><p>Design &amp; engineering.</p></main></body></html>`;

const SESSION_TTL_MS = 5 * 60 * 1000;
const MAX_TRAFFIC_DELTA = 2 * 1024 * 1024 * 1024;

function now() {
  return new Date().toISOString();
}

function utcDay() {
  return now().slice(0, 10);
}

function trafficValue(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(MAX_TRAFFIC_DELTA, Math.floor(number)) : 0;
}

function limitValue(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(number)) : 0;
}

function limitMode(value) {
  return ['day', 'week', 'month'].includes(value) ? value : 'none';
}

/** Calendar bucket for the current period, in UTC. */
function periodKey(mode, date = new Date()) {
  if (mode === 'month') return date.toISOString().slice(0, 7);
  if (mode === 'week') {
    const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
  }
  return date.toISOString().slice(0, 10);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

export class SessionHub {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async serverSession(request) {
    const raw = request.headers.get('x-session');
    if (!raw) return json({ error: 'Missing session metadata.' }, 400);
    let meta;
    try {
      meta = JSON.parse(decodeURIComponent(raw));
    } catch {
      return json({ error: 'Invalid session metadata.' }, 400);
    }
    if (!meta || typeof meta !== 'object') return json({ error: 'Invalid session metadata.' }, 400);

    const id = typeof meta.id === 'string' && meta.id ? meta.id : crypto.randomUUID();
    const record = {
      id,
      node: String(meta.node || ''),
      path: String(meta.path || ''),
      ip: String(meta.ip || ''),
      country: String(meta.country || ''),
      ua: String(meta.ua || '').slice(0, 160),
      startedAt: meta.startedAt || now(),
      lastSeen: now(),
      visible: meta.visible !== false,
      kill: false
    };

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server);
    server.serializeAttachment(record);
    await this.state.storage.put(`session:${id}`, record);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    const record = ws.deserializeAttachment();
    if (!record || typeof record !== 'object') return;
    record.lastSeen = now();
    ws.serializeAttachment(record);
    await this.state.storage.put(`session:${record.id}`, record);
    if (message === 'kill') ws.close(1000, 'killed');
  }

  async webSocketClose(ws) {
    const record = ws.deserializeAttachment();
    if (!record || !record.id) return;
    console.log('hub-ws-close', record.id, Boolean(record.kill));
    try { ws.close(1000, 'closed'); } catch {}
    await this.state.storage.delete(`session:${record.id}`);
    await this.state.storage.delete(`kill:${record.id}`);
  }

  async webSocketError(ws) {
    const record = ws.deserializeAttachment();
    if (!record || !record.id) return;
    await this.state.storage.delete(`session:${record.id}`);
    await this.state.storage.delete(`kill:${record.id}`);
  }

  async list() {
    const entries = await this.state.storage.list({ prefix: 'session:' });
    const cutoff = Date.now() - SESSION_TTL_MS;
    const sessions = [];
    for (const [key, record] of entries) {
      const seen = Date.parse(record.lastSeen || record.startedAt || 0);
      if (!Number.isFinite(seen) || seen < cutoff) {
        await this.state.storage.delete(key);
        continue;
      }
      const killed = await this.state.storage.get(`kill:${record.id}`);
      if (record.kill || killed || record.visible === false) continue;
      sessions.push(record);
    }
    sessions.sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)));
    return json({ sessions });
  }

  async add(request) {
    let meta;
    try { meta = await request.json(); } catch { return json({ error: 'Invalid session metadata.' }, 400); }
    const id = typeof meta?.id === 'string' && /^[0-9a-f-]{36}$/i.test(meta.id) ? meta.id : '';
    if (!id) return json({ error: 'Invalid session id.' }, 400);
    const record = {
      id,
      node: String(meta.node || ''),
      path: String(meta.path || ''),
      ip: String(meta.ip || ''),
      country: String(meta.country || ''),
      ua: String(meta.ua || '').slice(0, 160),
      startedAt: meta.startedAt || now(),
      lastSeen: now(),
      visible: meta.visible !== false,
      kill: false
    };
    await this.state.storage.put(`session:${id}`, record);

    // Per-server request budget. Cloudflare counts a WebSocket upgrade as one
    // request, so counting sessions is the closest honest measure.
    const mode = limitMode(meta.limitMode);
    const limit = limitValue(meta.requestLimit);
    const key = record.path || record.node || 'unknown';
    const dayBucket = `d:${utcDay()}`;
    const dayCountKey = `count:${dayBucket}:${key}`;
    const day = (Number(await this.state.storage.get(dayCountKey)) || 0) + 1;
    await this.state.storage.put(dayCountKey, day);
    let period = day;
    let bucket = dayBucket;
    if (mode === 'week' || mode === 'month') {
      bucket = `${mode[0]}:${periodKey(mode)}`;
      const periodCountKey = `count:${bucket}:${key}`;
      period = (Number(await this.state.storage.get(periodCountKey)) || 0) + 1;
      await this.state.storage.put(periodCountKey, period);
    }
    const index = (await this.state.storage.get('counts:index')) || {};
    index[key] = { node: record.node, mode, limit, day, period, bucket, updatedAt: now() };
    await this.state.storage.put('counts:index', index);
    const limited = limit > 0 && period > limit;
    return json({ ok: true, id, requests: period, limit, mode, limited });
  }

  async touch(request) {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
    const id = String(body?.id || '');
    const record = await this.state.storage.get(`session:${id}`);
    if (!record) return json({ ok: false, missing: true }, 404);
    const killed = await this.state.storage.get(`kill:${id}`);
    const usage = await this.addTraffic(body?.up, body?.down);
    record.lastSeen = now();
    record.bytesUp = (Number(record.bytesUp) || 0) + trafficValue(body?.up);
    record.bytesDown = (Number(record.bytesDown) || 0) + trafficValue(body?.down);
    await this.state.storage.put(`session:${id}`, record);
    const limitBytes = limitValue(body?.limitBytes);
    return json({ ok: true, kill: Boolean(record.kill || killed), limitReached: Boolean(limitBytes && usage.total >= limitBytes) });
  }

  async addTraffic(upValue, downValue) {
    const up = trafficValue(upValue);
    const down = trafficValue(downValue);
    const date = utcDay();
    const key = `usage:${date}`;
    const current = (await this.state.storage.get(key)) || { date, up: 0, down: 0, updatedAt: '' };
    current.up = (Number(current.up) || 0) + up;
    current.down = (Number(current.down) || 0) + down;
    current.updatedAt = now();
    await this.state.storage.put(key, current);
    return { ...current, total: current.up + current.down };
  }

  async usage() {
    const date = utcDay();
    const current = (await this.state.storage.get(`usage:${date}`)) || { date, up: 0, down: 0, updatedAt: '' };
    return json({ date, up: Number(current.up) || 0, down: Number(current.down) || 0, total: (Number(current.up) || 0) + (Number(current.down) || 0), updatedAt: current.updatedAt || '' });
  }

  async closeSession(id) {
    console.log('hub-kill-start', id);
    let found = false;
    for (const ws of this.state.getWebSockets()) {
      const record = ws.deserializeAttachment();
      if (record && record.id === id) {
        record.kill = true;
        record.lastSeen = now();
        ws.serializeAttachment(record);
        try { ws.close(1000, 'killed'); } catch {}
        found = true;
      }
    }
    const stored = await this.state.storage.get(`session:${id}`);
    console.log('hub-kill-stored', Boolean(stored), stored ? stored.kill : 'none');
    if (stored) {
      stored.kill = true;
      stored.lastSeen = now();
      await this.state.storage.put(`session:${id}`, stored);
      found = true;
      console.log('hub-kill-marked', id, found);
    }
    if (found) await this.state.storage.put(`kill:${id}`, true);
    return found;
  }

  /** Mark every session whose path was revoked in one Durable Object call. */
  async killPaths(paths) {
    const wanted = new Set((Array.isArray(paths) ? paths : []).filter((path) => typeof path === 'string' && path));
    if (!wanted.size) return json({ ok: true, closed: 0 });
    for (const ws of this.state.getWebSockets()) {
      const record = ws.deserializeAttachment();
      if (!record || !wanted.has(record.path)) continue;
      record.kill = true;
      record.lastSeen = now();
      ws.serializeAttachment(record);
      try { ws.close(1000, 'killed'); } catch {}
    }
    const entries = await this.state.storage.list({ prefix: 'session:' });
    let closed = 0;
    for (const [key, record] of entries) {
      if (!record || !wanted.has(record.path)) continue;
      record.kill = true;
      record.lastSeen = now();
      await this.state.storage.put(key, record);
      await this.state.storage.put(`kill:${record.id}`, true);
      closed += 1;
    }
    console.log('hub-kill-paths', [...wanted].join(','), closed);
    return json({ ok: true, closed });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const route = url.pathname.replace(/^\/+/, '');

    if (route === 'connect') return this.serverSession(request);

    if (route === 'add' && request.method === 'POST') return this.add(request);

    if (route === 'touch' && request.method === 'POST') return this.touch(request);

    if (route === 'list') return this.list();

    if (route === 'usage') return this.usage();

    if (route === 'counts') {
      const index = (await this.state.storage.get('counts:index')) || {};
      return json({ day: utcDay(), routes: index });
    }

    if (route === 'status') {
      const id = url.searchParams.get('id') || '';
      const record = await this.state.storage.get(`session:${id}`);
      const killed = await this.state.storage.get(`kill:${id}`);
      console.log('hub-status', id, record ? record.kill : 'missing');
      if (!record) return json({ ok: false, missing: true }, 404);
      return json({ ok: true, kill: Boolean(record.kill || killed), lastSeen: record.lastSeen });
    }

    if (route === 'kill-paths' && request.method === 'POST') {
      let body = {};
      try { body = await request.json(); } catch {}
      return this.killPaths(body.paths);
    }

    if (route === 'kill' || route === 'remove') {
      let body = {};
      try { body = await request.json(); } catch {}
      const id = String(body.id || '');
      if (!id) return json({ error: 'Missing session id.' }, 400);
      await this.addTraffic(body.up, body.down);
      const found = await this.closeSession(id);
      if (route === 'remove') {
        await this.state.storage.delete(`session:${id}`);
        await this.state.storage.delete(`kill:${id}`);
      }
      if (!found) return json({ error: 'Session already closed.' }, 404);
      return json({ ok: true });
    }

    return json({ error: 'Not found.' }, 404);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return new Response(COVER, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
    }
    const id = env.SESSIONS.idFromName('hub');
    return env.SESSIONS.get(id).fetch(request);
  }
};
