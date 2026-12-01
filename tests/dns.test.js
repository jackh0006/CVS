// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/dns/src/index.js';

test('DNS Worker serves the cover page, DoH JSON and a custom path', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(new URL(url).hostname, 'cloudflare-dns.com');
    return new Response(JSON.stringify({ Status: 0, Answer: [{ type: 1, data: '203.0.113.7' }] }), {
      headers: { 'content-type': 'application/dns-json' }
    });
  });

  let response = await worker.fetch(new Request('https://dns.test/'), { DNS_PATH: '/api/resolve' });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Juniper Studio/);

  response = await worker.fetch(
    new Request('https://dns.test/api/resolve?name=example.com&type=A', { headers: { accept: 'application/dns-json' } }),
    { DNS_PATH: '/api/resolve' }
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.Status, 0);
  assert.equal(body.Answer[0].data, '203.0.113.7');

  response = await worker.fetch(
    new Request('https://dns.test/dns-query?name=example.com&type=A', { headers: { accept: 'application/dns-json' } }),
    { DNS_PATH: 'dns-query' }
  );
  assert.equal(response.status, 200);
});

test('DNS Worker defaults to the standard path and retains the legacy path', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ Status: 0 }), {
    headers: { 'content-type': 'application/dns-json' }
  }));
  const standard = await worker.fetch(new Request('https://dns.test/dns-query?name=example.com'), {});
  const legacy = await worker.fetch(new Request('https://dns.test/api/resolve?name=example.com'), {});
  assert.equal(standard.status, 200);
  assert.equal(legacy.status, 200);
});

test('DNS Worker hides unknown paths', async () => {
  const response = await worker.fetch(new Request('https://dns.test/private'), {});
  assert.equal(response.status, 404);
  assert.equal(await response.text(), 'Not found');
});
