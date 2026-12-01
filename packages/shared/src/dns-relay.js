// SPDX-License-Identifier: MIT
/**
 * DNS-over-DoH helpers for the VLESS/Trojan UDP/53 path.
 *
 * A Cloudflare Worker cannot open UDP sockets. The standard workaround, also
 * used by every BPB-style Worker, is:
 *
 *   1. accept VLESS/Trojan UDP traffic only for destination port 53,
 *   2. reframe each DNS message as [2-byte big-endian length][message],
 *   3. forward the message to a DoH resolver over HTTPS (which is TCP),
 *   4. send the answer back in the same length-prefixed framing.
 *
 * Nothing here imports `cloudflare:sockets`, so the framing, cache and DoH
 * logic can be unit-tested in Node.
 */

import { SubrequestBudget } from './doh-budget.js';

export const DNS_MAX_FRAME = 4096;
export const DNS_MAX_INFLIGHT = 8;
export const DNS_CACHE_MAX = 256;
export const DNS_DEFAULT_TTL_MS = 60_000;
export const DNS_MIN_CACHE_TTL_MS = 30_000;
export const DNS_MAX_CACHE_TTL_MS = 3_600_000;
export const DNS_NEGATIVE_TTL_MS = 10_000;
export const DNS_MIN_PACKET = 12;
export const DEFAULT_DOH_URL = 'https://cloudflare-dns.com/dns-query';

function concat(a, b) {
  if (!a.length) return b;
  if (!b.length) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function toBase64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function isDnsPacket(value) {
  return value instanceof Uint8Array && value.length >= DNS_MIN_PACKET && value.length <= DNS_MAX_FRAME;
}

/** Wrap one DNS message in the 2-byte length prefix used by VLESS UDP. */
export function frameDnsPacket(packet) {
  const out = new Uint8Array(packet.length + 2);
  out[0] = (packet.length >>> 8) & 0xff;
  out[1] = packet.length & 0xff;
  out.set(packet, 2);
  return out;
}

/**
 * Incremental decoder for `[length][payload]` frames.
 * `push()` never throws; it returns the frames it could decode plus an error
 * code when the peer sent something the relay must refuse.
 */
export class DnsFrameReader {
  constructor(limit = DNS_MAX_FRAME) {
    this.limit = limit;
    this.buffer = new Uint8Array(0);
    this.failed = false;
  }

  push(chunk) {
    if (this.failed) return { frames: [], error: 'frame-error' };
    if (!(chunk instanceof Uint8Array) || !chunk.length) return { frames: [] };
    this.buffer = concat(this.buffer, chunk);
    const frames = [];
    while (this.buffer.length >= 2) {
      const size = (this.buffer[0] << 8) | this.buffer[1];
      if (size < DNS_MIN_PACKET || size > this.limit) {
        this.failed = true;
        this.buffer = new Uint8Array(0);
        return { frames, error: size > this.limit ? 'frame-too-large' : 'frame-too-small' };
      }
      if (this.buffer.length < size + 2) break;
      frames.push(this.buffer.slice(2, size + 2));
      this.buffer = this.buffer.slice(size + 2);
    }
    return { frames };
  }
}

/**
 * Cache key: the query with its transaction id zeroed. Two lookups for the
 * same name from different clients then hit the same cache entry.
 */
export function dnsCacheKey(packet) {
  if (!isDnsPacket(packet)) return '';
  const copy = packet.slice();
  copy[0] = 0;
  copy[1] = 0;
  return toBase64Url(copy);
}

/** Rewrite the transaction id of a cached answer for the query that hit it. */
export function patchTransactionId(response, id) {
  if (!(response instanceof Uint8Array) || response.length < 2) return response;
  if (response[0] === ((id >>> 8) & 0xff) && response[1] === (id & 0xff)) return response;
  const copy = response.slice();
  copy[0] = (id >>> 8) & 0xff;
  copy[1] = id & 0xff;
  return copy;
}

function skipName(bytes, offset) {
  let at = offset;
  let guard = 0;
  while (at < bytes.length && guard++ < 255) {
    const length = bytes[at];
    if (length === 0) return at + 1;
    if ((length & 0xc0) === 0xc0) return at + 2;
    at += 1 + length;
  }
  return -1;
}

/**
 * Minimum TTL (seconds) of the answer section, or 0 when it cannot be read.
 * Only used to shorten the answer cache, so a parse failure is harmless.
 */
export function dnsAnswerTtlSeconds(response) {
  if (!(response instanceof Uint8Array) || response.length < DNS_MIN_PACKET) return 0;
  if (response[2] & 0x80 === 0) return 0; // QR bit unset: not a response
  const qdcount = (response[4] << 8) | response[5];
  const ancount = (response[6] << 8) | response[7];
  if (!ancount) return 0;
  let offset = DNS_MIN_PACKET;
  for (let i = 0; i < qdcount; i++) {
    offset = skipName(response, offset);
    if (offset < 0 || offset + 4 > response.length) return 0;
    offset += 4;
  }
  let min = Infinity;
  for (let i = 0; i < ancount; i++) {
    offset = skipName(response, offset);
    if (offset < 0 || offset + 10 > response.length) break;
    const ttl = ((response[offset + 4] << 24) | (response[offset + 5] << 16) | (response[offset + 6] << 8) | response[offset + 7]) >>> 0;
    const rdlength = (response[offset + 8] << 8) | response[offset + 9];
    if (ttl < min) min = ttl;
    offset += 10 + rdlength;
  }
  return Number.isFinite(min) ? min : 0;
}

export function dnsTtlMs(response, fallbackMs = DNS_DEFAULT_TTL_MS) {
  const seconds = dnsAnswerTtlSeconds(response);
  if (!seconds) return fallbackMs;
  // Clamp: a negative TTL means "do not cache".
  return Math.max(0, Math.min(seconds, 86400)) * 1000;
}

/**
 * Cache lifetime policy for the answer cache.
 *
 * - positive answers: honour the record TTL, clamped to 30 s … 1 h so a
 *   pathological TTL cannot burn the subrequest budget or pin stale data;
 * - negative answers (NXDOMAIN / NODATA): 10 s, which kills retry storms
 *   without breaking a freshly registered name for long.
 */
export function dnsCacheTtlMs(response) {
  if (!(response instanceof Uint8Array) || response.length < DNS_MIN_PACKET) return DNS_NEGATIVE_TTL_MS;
  const rcode = response[3] & 0x0f;
  const ancount = (response[6] << 8) | response[7];
  if (rcode !== 0 || !ancount) return DNS_NEGATIVE_TTL_MS;
  const seconds = dnsAnswerTtlSeconds(response);
  if (!seconds) return DNS_DEFAULT_TTL_MS;
  return Math.min(DNS_MAX_CACHE_TTL_MS, Math.max(DNS_MIN_CACHE_TTL_MS, seconds * 1000));
}

/** Single DoH POST. Returns null on any failure so the caller can drop the query. */
export async function queryDoh(packet, options = {}) {
  if (!isDnsPacket(packet)) return null;
  const dohUrl = options.dohUrl || DEFAULT_DOH_URL;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 4000;
  let timer;
  try {
    // Race the request as well: a service binding may not honour AbortSignal,
    // and a hung upstream must not hold the tunnel open forever.
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('doh timeout')), timeoutMs);
    });
    const response = await Promise.race([
      fetchImpl(dohUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/dns-message',
          accept: 'application/dns-message'
        },
        body: packet,
        // AbortSignal.timeout exists in Workers and Node 18+.
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(timeoutMs)
          : undefined
      }),
      timeout
    ]);
    if (!response || !response.ok) return null;
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.length < DNS_MIN_PACKET || buffer.length > DNS_MAX_FRAME) return null;
    return buffer;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Bounded DoH client with an answer cache and a hard in-flight limit, so a
 * burst of DNS traffic cannot exhaust the Worker's CPU/connections.
 */
export class DnsRelay {
  constructor(options = {}) {
    this.dohUrl = options.dohUrl || DEFAULT_DOH_URL;
    this.fetchImpl = options.fetchImpl || null;
    this.timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 4000;
    this.maxInflight = Number.isInteger(options.maxInflight) ? options.maxInflight : DNS_MAX_INFLIGHT;
    this.cacheMax = Number.isInteger(options.cacheMax) ? options.cacheMax : DNS_CACHE_MAX;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.cache = new Map();
    this.inflight = 0;
    this.waiters = [];
    this.queries = 0;
    this.hits = 0;
    this.deduped = 0;
    // Service-binding transport: a DoH call to the DNS Worker counts against
    // the 1,000 internal-subrequest allowance instead of the 50 external one.
    this.serviceFetchImpl = options.serviceFetchImpl || null;
    this.serviceUrl = options.serviceUrl || 'https://dns.internal/dns-query';
    this.budget = options.budget || new SubrequestBudget();
    this.pending = new Map();
    this.exhausted = false;
  }

  async acquire() {
    if (this.inflight < this.maxInflight) {
      this.inflight += 1;
      return;
    }
    await new Promise((resolve) => this.waiters.push(resolve));
    this.inflight += 1;
  }

  release() {
    this.inflight = Math.max(0, this.inflight - 1);
    const next = this.waiters.shift();
    if (next) next();
  }

  cached(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.until <= this.now()) {
      this.cache.delete(key);
      return null;
    }
    // Refresh insertion order cheaply so the newest entries survive eviction.
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.response;
  }

  store(key, response) {
    const ttl = dnsCacheTtlMs(response);
    if (ttl <= 0) return;
    if (this.cache.size >= this.cacheMax) {
      const oldest = this.cache.keys().next();
      if (!oldest.done) this.cache.delete(oldest.value);
    }
    this.cache.set(key, { response, until: this.now() + ttl });
  }

  /**
   * Resolve one DNS message. Returns the response bytes with the caller's
   * transaction id, or null when the upstream failed or the subrequest budget
   * for this connection is spent (`relay.exhausted` is then true).
   *
   * Identical queries that are already in flight share one upstream call.
   */
  async resolve(packet) {
    if (!isDnsPacket(packet)) return null;
    const id = (packet[0] << 8) | packet[1];
    const key = dnsCacheKey(packet);
    const hit = key ? this.cached(key) : null;
    if (hit) {
      this.hits += 1;
      return patchTransactionId(hit, id);
    }

    // De-duplicate before spending a subrequest.
    if (key && this.pending.has(key)) {
      this.deduped += 1;
      const shared = await this.pending.get(key);
      return shared ? patchTransactionId(shared, id) : null;
    }

    const useService = Boolean(this.serviceFetchImpl);
    const allowed = useService ? this.budget.takeInternal() : this.budget.takeExternal();
    if (!allowed) {
      this.exhausted = true;
      return null;
    }

    const job = this.runQuery(packet, useService, key);
    if (key) this.pending.set(key, job);
    try {
      const response = await job;
      if (!response) return null;
      return patchTransactionId(response, id);
    } finally {
      if (key) this.pending.delete(key);
    }
  }

  async runQuery(packet, useService, key) {
    await this.acquire();
    try {
      this.queries += 1;
      let response = await queryDoh(packet, useService
        ? { dohUrl: this.serviceUrl, fetchImpl: this.serviceFetchImpl, timeoutMs: this.timeoutMs }
        : { dohUrl: this.dohUrl, fetchImpl: this.fetchImpl || undefined, timeoutMs: this.timeoutMs });
      if (!response && useService) {
        // The service binding failed (missing binding, deployment gap, abort).
        // Fall back to a direct DoH fetch for the rest of this connection, but
        // only if the external allowance still has room.
        this.serviceFetchImpl = null;
        if (this.budget.takeExternal()) {
          response = await queryDoh(packet, {
            dohUrl: this.dohUrl,
            fetchImpl: this.fetchImpl || undefined,
            timeoutMs: this.timeoutMs
          });
        }
      }
      if (!response) return null;
      const normalised = patchTransactionId(response, 0);
      // The cache key was computed once in resolve(); do not hash twice.
      this.store(key || dnsCacheKey(packet), normalised);
      return normalised;
    } finally {
      this.release();
    }
  }
}
