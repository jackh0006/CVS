const COVER = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Northline Studio</title><style>body{font:16px/1.6 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#0e0f10;color:#e6edf7}main{text-align:center;padding:24px}h1{font-size:40px;margin:0 0 8px;letter-spacing:-.03em}p{color:#9aa3ad;margin:0}</style></head><body><main><h1>Northline Studio</h1><p>Design &amp; engineering.</p></main></body></html>`;

const SESSION_TTL_MS = 5 * 60 * 1000;

function now() {
  return new Date().toISOString();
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
  }

  async webSocketError(ws) {
    const record = ws.deserializeAttachment();
    if (!record || !record.id) return;
    await this.state.storage.delete(`session:${record.id}`);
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
      if (record.kill) continue;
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
      kill: false
    };
    await this.state.storage.put(`session:${id}`, record);
    return json({ ok: true, id });
  }

  async touch(request) {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
    const id = String(body?.id || '');
    const record = await this.state.storage.get(`session:${id}`);
    if (!record) return json({ ok: false, missing: true }, 404);
    record.lastSeen = now();
    await this.state.storage.put(`session:${id}`, record);
    return json({ ok: true, kill: Boolean(record.kill) });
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
    return found;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const route = url.pathname.replace(/^\/+/, '');

    if (route === 'connect') return this.serverSession(request);

    if (route === 'add' && request.method === 'POST') return this.add(request);

    if (route === 'touch' && request.method === 'POST') return this.touch(request);

    if (route === 'list') return this.list();

    if (route === 'status') {
      const id = url.searchParams.get('id') || '';
      const record = await this.state.storage.get(`session:${id}`);
      console.log('hub-status', id, record ? record.kill : 'missing');
      if (!record) return json({ ok: false, missing: true }, 404);
      return json({ ok: true, kill: Boolean(record.kill), lastSeen: record.lastSeen });
    }

    if (route === 'kill' || route === 'remove') {
      let body = {};
      try { body = await request.json(); } catch {}
      const id = String(body.id || '');
      if (!id) return json({ error: 'Missing session id.' }, 400);
      const found = await this.closeSession(id);
      if (route === 'remove') await this.state.storage.delete(`session:${id}`);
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
