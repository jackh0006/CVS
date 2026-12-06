// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionHub } from '../apps/sessions/src/index.js';

class MemoryStorage {
  constructor(entries = {}) {
    this.map = new Map(Object.entries(entries));
  }
  async put(key, value) { this.map.set(key, value); }
  async get(key) { return this.map.get(key); }
  async delete(key) { this.map.delete(key); }
  async list({ prefix = '' } = {}) {
    return new Map([...this.map].filter(([key]) => key.startsWith(prefix)));
  }
}

function makeHub(entries) {
  const storage = new MemoryStorage(entries);
  const state = {
    storage,
    getWebSockets: () => [],
    acceptWebSocket: () => {}
  };
  return { hub: new SessionHub(state, {}), storage };
}

test('session list hides killed sessions and prunes stale ones', async () => {
  const now = Date.now();
  const { hub, storage } = makeHub({
    'session:live': { id: 'live', lastSeen: new Date(now).toISOString(), kill: false },
    'session:killed': { id: 'killed', lastSeen: new Date(now).toISOString(), kill: true },
    'session:stale': { id: 'stale', lastSeen: new Date(now - 10 * 60 * 1000).toISOString(), kill: false }
  });

  const response = await hub.fetch(new Request('https://hub/list'));
  assert.equal(response.status, 200);
  const { sessions } = await response.json();
  assert.deepEqual(sessions.map((session) => session.id), ['live']);
  assert.equal(storage.map.has('session:stale'), false);
  assert.equal(storage.map.has('session:killed'), true);
});

test('kill leaves a tombstone the edge can poll, then removes the client', async () => {
  const closed = [];
  const records = new Map([
    ['session:abc', { id: 'abc', lastSeen: new Date().toISOString(), kill: false }]
  ]);
  const ws = {
    deserializeAttachment: () => records.get('session:abc'),
    serializeAttachment: (value) => records.set('session:abc', value),
    close: (code) => closed.push(code)
  };
  const storage = new MemoryStorage({ 'session:abc': records.get('session:abc') });
  const hub = new SessionHub({
    storage,
    getWebSockets: () => [ws],
    acceptWebSocket: () => {}
  }, {});

  const kill = await hub.fetch(new Request('https://hub/kill', {
    method: 'POST',
    body: JSON.stringify({ id: 'abc' })
  }));
  assert.equal(kill.status, 200);
  assert.deepEqual(closed, [1000]);
  assert.equal(storage.map.get('session:abc').kill, true);

  const status = await hub.fetch(new Request('https://hub/status?id=abc'));
  assert.equal(status.status, 200);
  assert.equal((await status.json()).kill, true);

  const missing = await hub.fetch(new Request('https://hub/kill', {
    method: 'POST',
    body: JSON.stringify({ id: 'nope' })
  }));
  assert.equal(missing.status, 404);
});

test('edge session records can be added, touched, and removed without a WebSocket hub connection', async () => {
  const { hub, storage } = makeHub();
  const id = 'b3b906e3-2d5d-4a33-9d42-4d32ad4677a6';
  const added = await hub.fetch(new Request('https://hub/add', {
    method: 'POST',
    body: JSON.stringify({ id, node: 'Edge', path: '/relay', ip: '192.0.2.1' })
  }));
  assert.equal(added.status, 200);
  assert.equal(storage.map.get(`session:${id}`).node, 'Edge');

  const touched = await hub.fetch(new Request('https://hub/touch', {
    method: 'POST',
    body: JSON.stringify({ id })
  }));
  assert.equal(touched.status, 200);
  assert.equal((await touched.json()).kill, false);

  const removed = await hub.fetch(new Request('https://hub/remove', {
    method: 'POST',
    body: JSON.stringify({ id })
  }));
  assert.equal(removed.status, 200);
  assert.equal(storage.map.has(`session:${id}`), false);
});

test('tracks today’s relay traffic and reports when a daily cap is reached', async () => {
  const { hub } = makeHub();
  const id = 'c4b94bc5-5d8e-4b2d-91b2-6496876e5c98';
  await hub.fetch(new Request('https://hub/add', {
    method: 'POST',
    body: JSON.stringify({ id, node: 'Metered node' })
  }));

  const touched = await hub.fetch(new Request('https://hub/touch', {
    method: 'POST',
    body: JSON.stringify({ id, up: 1200, down: 3400, limitBytes: 4000 })
  }));
  const result = await touched.json();
  assert.equal(result.limitReached, true);

  const usage = await (await hub.fetch(new Request('https://hub/usage'))).json();
  assert.equal(usage.up, 1200);
  assert.equal(usage.down, 3400);
  assert.equal(usage.total, 4600);
});

test('kill-paths revokes every session on a deleted path in one call', async () => {
  const now = new Date().toISOString();
  const { hub, storage } = makeHub({
    'session:a1': { id: 'a1', path: '/api/old', lastSeen: now, kill: false, visible: true },
    'session:a2': { id: 'a2', path: '/api/old', lastSeen: now, kill: false, visible: false },
    'session:b1': { id: 'b1', path: '/api/keep', lastSeen: now, kill: false, visible: true }
  });
  const response = await hub.fetch(new Request('https://hub/kill-paths', {
    method: 'POST',
    body: JSON.stringify({ paths: ['/api/old'] })
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).closed, 2, 'hidden sessions are revoked too');
  assert.equal(storage.map.get('session:a1').kill, true);
  assert.equal(storage.map.get('session:a2').kill, true);
  assert.equal(storage.map.get('session:b1').kill, false);

  const touched = await hub.fetch(new Request('https://hub/touch', {
    method: 'POST',
    body: JSON.stringify({ id: 'a1' })
  }));
  assert.equal((await touched.json()).kill, true, 'the edge sees the kill on its next touch');
});

test('a kill marker survives a concurrent touch that rewrites the record', async () => {
  const now = new Date().toISOString();
  const { hub, storage } = makeHub({
    'session:r1': { id: 'r1', path: '/api/old', lastSeen: now, kill: false, visible: true },
    'kill:r1': true
  });
  const touched = await hub.fetch(new Request('https://hub/touch', {
    method: 'POST',
    body: JSON.stringify({ id: 'r1' })
  }));
  assert.equal((await touched.json()).kill, true);
  const listed = await (await hub.fetch(new Request('https://hub/list'))).json();
  assert.equal(listed.sessions.some((session) => session.id === 'r1'), false);
});

test('the hub counts connections per server and reports the budget', async () => {
  const { hub } = makeHub({});
  const call = async (id) => {
    const response = await hub.fetch(new Request('https://hub/add', {
      method: 'POST',
      body: JSON.stringify({ id, node: 'Budgeted', path: '/api/budgeted', requestLimit: 2, limitMode: 'day' })
    }));
    return response.json();
  };
  const first = await call('11111111-1111-4111-8111-111111111111');
  const second = await call('22222222-2222-4222-8222-222222222222');
  const third = await call('33333333-3333-4333-8333-333333333333');
  assert.equal(first.limited, false);
  assert.equal(second.limited, false);
  assert.equal(third.limited, true, 'the third connection exceeds the budget of 2');
  assert.equal(third.requests, 3);
  const counts = await (await hub.fetch(new Request('https://hub/counts'))).json();
  assert.equal(counts.routes['/api/budgeted'].period, 3);
  assert.equal(counts.routes['/api/budgeted'].limit, 2);
});
