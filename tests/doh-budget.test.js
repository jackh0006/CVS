// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_EXTERNAL_BUDGET,
  DEFAULT_INTERNAL_BUDGET,
  SubrequestBudget
} from '../packages/shared/src/doh-budget.js';
import { DnsRelay, dnsCacheTtlMs } from '../packages/shared/src/dns-relay.js';

function buildQuery({ id = 0x1234, name = 'example.com' } = {}) {
  const labels = name.split('.').filter(Boolean);
  const question = [];
  for (const label of labels) question.push(label.length, ...new TextEncoder().encode(label));
  question.push(0, 0, 1, 0, 1);
  const bytes = new Uint8Array(12 + question.length);
  bytes[0] = (id >>> 8) & 0xff;
  bytes[1] = id & 0xff;
  bytes[2] = 0x01;
  bytes[5] = 1;
  bytes.set(question, 12);
  return bytes;
}

function buildAnswer(query, { ttl = 120, rcode = 0, answers = 1 } = {}) {
  const id = (query[0] << 8) | query[1];
  const question = query.subarray(12);
  const answer = answers
    ? new Uint8Array([0xc0, 0x0c, 0, 1, 0, 1, (ttl >>> 24) & 0xff, (ttl >>> 16) & 0xff, (ttl >>> 8) & 0xff, ttl & 0xff, 0, 4, 1, 2, 3, 4])
    : new Uint8Array(0);
  const out = new Uint8Array(12 + question.length + answer.length);
  out[0] = (id >>> 8) & 0xff;
  out[1] = id & 0xff;
  out[2] = 0x81;
  out[3] = 0x80 | (rcode & 0x0f);
  out[5] = 1;
  out[7] = answers;
  out.set(question, 12);
  out.set(answer, 12 + question.length);
  return out;
}

test('budget counts external and internal subrequests separately', () => {
  const budget = new SubrequestBudget({ externalLimit: 2, internalLimit: 2 });
  assert.equal(budget.takeExternal(), true);
  assert.equal(budget.takeExternal(), true);
  assert.equal(budget.takeExternal(), false, 'the third external call is refused');
  assert.equal(budget.externalRemaining, 0);
  assert.equal(budget.internalRemaining, 2);
  assert.equal(budget.takeInternal(), true);
  assert.equal(budget.takeInternal(), true);
  assert.equal(budget.takeInternal(), false);
});

test('limit 0 means unlimited (Workers Paid)', () => {
  const budget = SubrequestBudget.unlimited();
  for (let i = 0; i < 100000; i++) assert.equal(budget.takeExternal(), true);
  assert.equal(budget.externalRemaining, Infinity);
  assert.equal(DEFAULT_EXTERNAL_BUDGET, 40);
  assert.equal(DEFAULT_INTERNAL_BUDGET, 900);
});

test('a cache hit costs zero subrequests', async () => {
  let calls = 0;
  const budget = new SubrequestBudget({ externalLimit: 10, internalLimit: 0 });
  const relay = new DnsRelay({
    budget,
    fetchImpl: async (url, init) => {
      calls += 1;
      return new Response(buildAnswer(new Uint8Array(init.body)), { status: 200 });
    }
  });
  await relay.resolve(buildQuery({ id: 1 }));
  assert.equal(budget.external, 1);
  for (let i = 0; i < 20; i++) await relay.resolve(buildQuery({ id: i + 2 }));
  assert.equal(calls, 1, 'only one upstream call');
  assert.equal(budget.external, 1, 'cache hits do not consume the budget');
  assert.equal(relay.hits, 20);
});

test('identical in-flight queries are de-duplicated into one subrequest', async () => {
  let calls = 0;
  const budget = new SubrequestBudget({ externalLimit: 10, internalLimit: 0 });
  const relay = new DnsRelay({
    budget,
    fetchImpl: async (url, init) => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      const query = new Uint8Array(init.body);
      return new Response(buildAnswer(query), { status: 200 });
    }
  });
  const queries = Array.from({ length: 10 }, (_, index) => buildQuery({ id: index + 1, name: 'same.example' }));
  const answers = await Promise.all(queries.map((query) => relay.resolve(query)));
  assert.equal(answers.filter(Boolean).length, 10);
  assert.equal(calls, 1);
  assert.equal(budget.external, 1);
  assert.equal(relay.deduped, 9);
});

test('the relay stops at the external budget and reports exhaustion', async () => {
  const budget = new SubrequestBudget({ externalLimit: 3, internalLimit: 0 });
  let calls = 0;
  const relay = new DnsRelay({
    budget,
    fetchImpl: async (url, init) => {
      calls += 1;
      return new Response(buildAnswer(new Uint8Array(init.body)), { status: 200 });
    }
  });
  // Different names so the cache cannot absorb them.
  for (let i = 0; i < 3; i++) {
    assert.ok(await relay.resolve(buildQuery({ id: i + 1, name: `h${i}.example` })));
  }
  assert.equal(relay.exhausted, false);
  const fourth = await relay.resolve(buildQuery({ id: 99, name: 'new.example' }));
  assert.equal(fourth, null);
  assert.equal(relay.exhausted, true);
  assert.equal(calls, 3);

  // A cached answer still works after exhaustion.
  const cached = await relay.resolve(buildQuery({ id: 42, name: 'h0.example' }));
  assert.ok(cached);
  assert.equal((cached[0] << 8) | cached[1], 42);
});

test('a service binding uses the internal budget instead of the external one', async () => {
  const budget = new SubrequestBudget({ externalLimit: 1, internalLimit: 5 });
  const seen = [];
  const relay = new DnsRelay({
    budget,
    serviceFetchImpl: async (url, init) => {
      seen.push(String(url));
      return new Response(buildAnswer(new Uint8Array(init.body)), { status: 200 });
    }
  });
  for (let i = 0; i < 4; i++) {
    assert.ok(await relay.resolve(buildQuery({ id: i + 1, name: `s${i}.example` })));
  }
  assert.equal(budget.external, 0, 'no external subrequests are used');
  assert.equal(budget.internal, 4);
  assert.equal(seen.every((url) => url.startsWith('https://dns.internal/')), true);
});

test('a broken service binding falls back to one external fetch', async () => {
  const budget = new SubrequestBudget({ externalLimit: 5, internalLimit: 5 });
  let external = 0;
  const relay = new DnsRelay({
    budget,
    serviceFetchImpl: async () => { throw new Error('binding unavailable'); },
    fetchImpl: async (url, init) => {
      external += 1;
      return new Response(buildAnswer(new Uint8Array(init.body)), { status: 200 });
    }
  });
  assert.ok(await relay.resolve(buildQuery({ id: 1, name: 'f.example' })));
  assert.equal(external, 1);
  assert.equal(budget.external, 1);
  assert.equal(relay.serviceFetchImpl, null, 'the binding is not retried');
});

test('negative answers are cached briefly, positive answers honour the TTL band', () => {
  const query = buildQuery();
  assert.equal(dnsCacheTtlMs(buildAnswer(query, { ttl: 300 })), 300_000);
  assert.equal(dnsCacheTtlMs(buildAnswer(query, { ttl: 1 })), 30_000, 'short TTL is raised to the floor');
  assert.equal(dnsCacheTtlMs(buildAnswer(query, { ttl: 86400 })), 3_600_000, 'long TTL is capped');
  assert.equal(dnsCacheTtlMs(buildAnswer(query, { rcode: 3, answers: 0 })), 10_000, 'NXDOMAIN');
  assert.equal(dnsCacheTtlMs(buildAnswer(query, { answers: 0 })), 10_000, 'NODATA');
});
