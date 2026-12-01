// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DnsFrameReader,
  DnsRelay,
  dnsCacheKey,
  dnsTtlMs,
  frameDnsPacket,
  isDnsPacket,
  patchTransactionId,
  queryDoh
} from '../packages/shared/src/dns-relay.js';

function buildQuery({ id = 0x1234, name = 'example.com', type = 1 } = {}) {
  const labels = name.split('.').filter(Boolean);
  const question = [];
  for (const label of labels) question.push(label.length, ...new TextEncoder().encode(label));
  question.push(0, 0, type, 0, 1);
  const bytes = new Uint8Array(12 + question.length);
  bytes[0] = (id >>> 8) & 0xff;
  bytes[1] = id & 0xff;
  bytes[2] = 0x01; // recursion desired
  bytes[3] = 0x00;
  bytes[5] = 1; // QDCOUNT
  bytes.set(question, 12);
  return bytes;
}

function buildAnswer(query, { ttl = 120, address = [1, 2, 3, 4] } = {}) {
  const id = (query[0] << 8) | query[1];
  const question = query.subarray(12);
  const answer = new Uint8Array([
    0xc0, 0x0c, // pointer to the question name
    0x00, 0x01, // A
    0x00, 0x01, // IN
    (ttl >>> 24) & 0xff, (ttl >>> 16) & 0xff, (ttl >>> 8) & 0xff, ttl & 0xff,
    0x00, 0x04,
    ...address
  ]);
  const out = new Uint8Array(12 + question.length + answer.length);
  out[0] = (id >>> 8) & 0xff;
  out[1] = id & 0xff;
  out[2] = 0x81; // response + RD
  out[3] = 0x80; // RA, NOERROR
  out[5] = 1; // QDCOUNT
  out[7] = 1; // ANCOUNT
  out.set(question, 12);
  out.set(answer, 12 + question.length);
  return out;
}

test('frames DNS messages with a 2-byte big-endian length prefix', () => {
  const packet = buildQuery();
  const framed = frameDnsPacket(packet);
  assert.equal(framed.length, packet.length + 2);
  assert.equal(framed[0], 0);
  assert.equal(framed[1], packet.length);
  assert.deepEqual([...framed.subarray(2)], [...packet]);
});

test('DnsFrameReader reassembles frames split across WebSocket messages', () => {
  const a = frameDnsPacket(buildQuery({ name: 'a.example' }));
  const b = frameDnsPacket(buildQuery({ name: 'bb.example' }));
  const stream = new Uint8Array([...a, ...b]);
  const reader = new DnsFrameReader();
  const frames = [];
  for (const byte of stream) frames.push(...reader.push(new Uint8Array([byte])).frames);
  assert.equal(frames.length, 2);
  assert.deepEqual([...frames[0]], [...buildQuery({ name: 'a.example' })]);
  assert.deepEqual([...frames[1]], [...buildQuery({ name: 'bb.example' })]);
});

test('DnsFrameReader refuses oversized and short frames', () => {
  const reader = new DnsFrameReader(512);
  const oversized = new Uint8Array([0x10, 0x00, ...new Uint8Array(8)]);
  assert.equal(reader.push(oversized).error, 'frame-too-large');

  const shortReader = new DnsFrameReader();
  const short = new Uint8Array([0x00, 0x04, 1, 2, 3, 4]);
  assert.equal(shortReader.push(short).error, 'frame-too-small');
});

test('DnsFrameReader ignores trailing partial frames until the rest arrives', () => {
  const packet = buildQuery();
  const framed = frameDnsPacket(packet);
  const reader = new DnsFrameReader();
  assert.deepEqual(reader.push(framed.subarray(0, 5)).frames, []);
  const rest = reader.push(framed.subarray(5));
  assert.equal(rest.frames.length, 1);
  assert.equal(rest.error, undefined);
});

test('cache keys ignore the transaction id and patching restores it', () => {
  const first = buildQuery({ id: 1 });
  const second = buildQuery({ id: 65000 });
  assert.equal(dnsCacheKey(first), dnsCacheKey(second));

  const answer = buildAnswer(first);
  const patched = patchTransactionId(answer, 65000);
  assert.equal((patched[0] << 8) | patched[1], 65000);
  assert.equal((answer[0] << 8) | answer[1], 1, 'the cached copy is not mutated');
});

test('TTL is read from the answer section', () => {
  const query = buildQuery();
  assert.equal(dnsTtlMs(buildAnswer(query, { ttl: 300 })), 300_000);
  assert.equal(dnsTtlMs(new Uint8Array(12)), 60_000);
});

test('queryDoh posts DNS wire format and rejects failures', async () => {
  const query = buildQuery();
  const answer = buildAnswer(query);
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, method: init.method, type: init.headers['content-type'], body: init.body });
    return new Response(answer, { status: 200 });
  };
  const result = await queryDoh(query, { fetchImpl, dohUrl: 'https://dns.example/dns-query' });
  assert.deepEqual([...result], [...answer]);
  assert.equal(seen[0].url, 'https://dns.example/dns-query');
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].type, 'application/dns-message');
  assert.deepEqual([...seen[0].body], [...query]);

  const failing = async () => new Response('nope', { status: 502 });
  assert.equal(await queryDoh(query, { fetchImpl: failing }), null);
  const throwing = async () => { throw new Error('network'); };
  assert.equal(await queryDoh(query, { fetchImpl: throwing }), null);
});

test('DnsRelay answers repeated lookups from cache and rewrites the id', async () => {
  let calls = 0;
  const first = buildQuery({ id: 7 });
  const answer = buildAnswer(first, { ttl: 600 });
  const fetchImpl = async () => {
    calls += 1;
    return new Response(answer, { status: 200 });
  };
  const relay = new DnsRelay({ fetchImpl, dohUrl: 'https://dns.example/dns-query' });

  const one = await relay.resolve(first);
  assert.equal((one[0] << 8) | one[1], 7);

  const second = buildQuery({ id: 4242 });
  const two = await relay.resolve(second);
  assert.equal((two[0] << 8) | two[1], 4242);
  assert.equal(calls, 1, 'the second lookup is served from the answer cache');
  assert.equal(relay.hits, 1);
});

test('DnsRelay never exceeds its in-flight limit', async () => {
  let active = 0;
  let peak = 0;
  const fetchImpl = async (url, init) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const query = new Uint8Array(init.body);
    active -= 1;
    return new Response(buildAnswer(query), { status: 200 });
  };
  const relay = new DnsRelay({ fetchImpl, dohUrl: 'https://dns.example/dns-query', maxInflight: 2 });
  const queries = Array.from({ length: 12 }, (_, index) => buildQuery({ id: index + 1, name: `h${index}.example` }));
  const answers = await Promise.all(queries.map((query) => relay.resolve(query)));
  assert.equal(answers.filter(Boolean).length, 12);
  assert.ok(peak <= 2, `peak concurrency was ${peak}`);
  assert.equal(relay.queries, 12);
});

test('DnsRelay drops malformed and failed lookups instead of throwing', async () => {
  const relay = new DnsRelay({ fetchImpl: async () => new Response('bad', { status: 500 }) });
  assert.equal(await relay.resolve(new Uint8Array([1, 2, 3])), null);
  assert.equal(await relay.resolve(buildQuery()), null);
  assert.equal(isDnsPacket(buildQuery()), true);
  assert.equal(isDnsPacket(new Uint8Array(5)), false);
});
