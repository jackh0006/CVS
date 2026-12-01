// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVlessHeader, uuidToBytes } from '../packages/shared/src/vless.js';
import { formatIPv6 } from '../packages/shared/src/cf-ranges.js';

const UUID = '11111111-2222-4333-8444-555555555555';

function domainHeader({ uuid = UUID, port = 443, host = 'example.com', payload = new Uint8Array([1, 2, 3]), addons = new Uint8Array(0), command = 1 }) {
  const hostBytes = new TextEncoder().encode(host);
  const parts = [
    new Uint8Array([0]),
    uuidToBytes(uuid),
    new Uint8Array([addons.length]),
    addons,
    new Uint8Array([command, (port >> 8) & 255, port & 255, 2, hostBytes.length]),
    hostBytes,
    payload
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

function ipv4Header({ ip = [93, 184, 216, 34], port = 80, payload = new Uint8Array(0) }) {
  const parts = [
    new Uint8Array([0]),
    uuidToBytes(UUID),
    new Uint8Array([0, 1, (port >> 8) & 255, port & 255, 1]),
    new Uint8Array(ip),
    payload
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

function ipv6Header() {
  const address = new Uint8Array(16);
  address[0] = 0x20; address[1] = 0x01; address[2] = 0x0d; address[3] = 0xb8;
  address[15] = 1;
  const parts = [
    new Uint8Array([0]),
    uuidToBytes(UUID),
    new Uint8Array([0, 1, 0x01, 0xbb, 3]),
    address
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

test('parses a complete VLESS domain request with payload', () => {
  const result = parseVlessHeader(domainHeader({}), [UUID]);
  assert.equal(result.status, 'ok');
  assert.equal(result.host, 'example.com');
  assert.equal(result.port, 443);
  assert.equal(result.headerLength, 34);
  assert.deepEqual([...result.payload], [1, 2, 3]);
});

test('asks for more bytes until the domain is complete', () => {
  const full = domainHeader({});
  const first = parseVlessHeader(full.subarray(0, 20), [UUID]);
  assert.equal(first.status, 'need-more');
  const second = parseVlessHeader(full.subarray(0, 30), [UUID]);
  assert.equal(second.status, 'need-more');
  const third = parseVlessHeader(full, [UUID]);
  assert.equal(third.status, 'ok');
});

test('rejects an unknown UUID', () => {
  const result = parseVlessHeader(domainHeader({ uuid: '99999999-2222-4333-8444-555555555555' }), [UUID]);
  assert.equal(result.status, 'error');
  assert.equal(result.reason, 'auth');
});

test('rejects UDP commands', () => {
  const result = parseVlessHeader(domainHeader({ command: 2 }), [UUID]);
  assert.equal(result.status, 'error');
  assert.equal(result.reason, 'udp-unsupported');
});

test('skips VLESS addons', () => {
  const addons = new Uint8Array([1, 2, 3, 4]);
  const result = parseVlessHeader(domainHeader({ addons }), [UUID]);
  assert.equal(result.status, 'ok');
  assert.equal(result.host, 'example.com');
});

test('parses IPv4 and IPv6 destinations', () => {
  const v4 = parseVlessHeader(ipv4Header({}), [UUID]);
  assert.equal(v4.status, 'ok');
  assert.equal(v4.host, '93.184.216.34');
  assert.equal(v4.port, 80);

  const v6 = parseVlessHeader(ipv6Header(), [UUID]);
  assert.equal(v6.status, 'ok');
  assert.equal(v6.host, '2001:db8:0:0:0:0:0:1');
});

test('rejects a wrong version byte', () => {
  const bytes = domainHeader({});
  bytes[0] = 1;
  const result = parseVlessHeader(bytes, [UUID]);
  assert.equal(result.status, 'error');
  assert.equal(result.reason, 'version');
});

test('formats IPv6 bytes', () => {
  const bytes = new Uint8Array(16);
  bytes[15] = 1;
  assert.equal(formatIPv6(bytes), '0:0:0:0:0:0:0:1');
});
