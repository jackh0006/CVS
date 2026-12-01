#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Micro-benchmark for the edge relay's hot path.
 *
 * `wrangler dev` cannot report production CPU time, so this measures the pure
 * JavaScript work the relay does per byte on Node's V8 (the same engine
 * generation as workerd). It is a relative guide, not a Workers CPU figure.
 *
 *   node scripts/bench-relay.mjs
 */

import { DnsFrameReader, dnsCacheKey, frameDnsPacket, patchTransactionId } from '../packages/shared/src/dns-relay.js';
import { parseVlessHeader, uuidToBytes } from '../packages/shared/src/vless.js';

const UUID = '11111111-2222-4333-8444-555555555555';

function vlessHeader(host = 'example.com', port = 443, payloadSize = 4096) {
  const hostBytes = new TextEncoder().encode(host);
  const head = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(uuidToBytes(UUID)),
    Buffer.from([0, 1, (port >> 8) & 0xff, port & 0xff, 2, hostBytes.length]),
    hostBytes
  ]);
  return new Uint8Array(Buffer.concat([head, Buffer.alloc(payloadSize, 7)]));
}

function dnsQuery(size = 40) {
  const bytes = new Uint8Array(Math.max(size, 12));
  bytes[0] = 0x12;
  bytes[1] = 0x34;
  bytes[2] = 0x01;
  bytes[5] = 1;
  return bytes;
}

function measure(label, bytesPerOp, iterations, fn) {
  // Warm-up.
  for (let i = 0; i < Math.min(iterations, 2000); i++) fn(i);
  const started = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) fn(i);
  const ns = Number(process.hrtime.bigint() - started);
  const ms = ns / 1e6;
  const totalMb = (bytesPerOp * iterations) / (1024 * 1024);
  const opsPerSec = (iterations / ns) * 1e9;
  console.log(
    `${label.padEnd(42)} ${opsPerSec.toFixed(0).padStart(10)} ops/s  ` +
    `${(ms / Math.max(totalMb, 1e-9)).toFixed(3).padStart(9)} ms/MB  ` +
    `${(ns / iterations).toFixed(0).padStart(7)} ns/op`
  );
}

const header = vlessHeader('example.com', 443, 4096);
measure('VLESS header parse (4 KiB request)', header.length, 200_000, () => {
  const parsed = parseVlessHeader(header, [UUID]);
  if (parsed.status !== 'ok') throw new Error('parse failed');
});

const query = dnsQuery(40);
measure('DNS frame + cache key', query.length, 200_000, () => {
  const framed = frameDnsPacket(query);
  dnsCacheKey(query);
  patchTransactionId(query, 7);
  return framed.length;
});

const reader = new DnsFrameReader();
measure('DNS frame reader (single frame)', query.length, 200_000, () => {
  const { frames } = reader.push(frameDnsPacket(query));
  if (frames.length !== 1) throw new Error('frame failed');
});

const chunk = new Uint8Array(16 * 1024);
measure('16 KiB chunk pass-through', chunk.length, 200_000, () => {
  // Simulates the per-chunk work in send(): length check + callback.
  let bytes = 0;
  if (chunk.length) bytes += chunk.length;
  return bytes;
});

console.log('\nNote: real CPU time also includes WebSocket framing, socket reads and');
console.log('TLS at the edge, which the runtime handles outside JS.');
