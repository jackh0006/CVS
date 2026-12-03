// SPDX-License-Identifier: MIT
import { connect } from 'cloudflare:sockets';
import { formatIPv6, isBlockedDestination, isCfIp, isIpLiteral } from '../../../packages/shared/src/cf-ranges.js';
import {
  DEFAULT_DOH_URL,
  DNS_MAX_FRAME,
  DNS_MIN_PACKET,
  DnsRelay,
  frameDnsPacket
} from '../../../packages/shared/src/dns-relay.js';
import {
  DEFAULT_EXTERNAL_BUDGET,
  FREE_INTERNAL_SUBREQUESTS,
  SubrequestBudget
} from '../../../packages/shared/src/doh-budget.js';
import { ConnectionGuard } from '../../../packages/shared/src/connection-guard.js';
import { upstreamPool } from '../../../packages/shared/src/upstream-pool.js';

const MAX_HEADER_BYTES = 16384;
const MAX_QUEUED_BYTES = 8 * 1024 * 1024;
const CONNECT_TIMEOUT_MS = 2500;
const DNS_TIMEOUT_MS = 4000;
const DNS_MAX_PENDING = 32;
const DNS_PORT = 53;
const VLESS_RESPONSE_HEADER = new Uint8Array([0, 0]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function concat(a, b) {
  if (!a.length) return b;
  if (!b.length) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function uuidBytes(uuid) {
  const hex = String(uuid || '').replace(/-/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) return null;
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function sameUuid(a, b) {
  if (!a || !b || a.length !== 16 || b.length !== 16) return false;
  let diff = 0;
  for (let i = 0; i < 16; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function parseIPv4(value) {
  if (typeof value !== 'string') return null;
  const parts = value.trim().split('.');
  if (parts.length !== 4) return null;
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    if (!/^\d{1,3}$/.test(parts[i])) return null;
    const n = Number(parts[i]);
    if (n > 255) return null;
    out[i] = n;
  }
  return out;
}

function parseIPv6Bytes(value) {
  let text = String(value || '').trim().replace(/^\[|\]$/g, '');
  text = text.replace(/\/\d{1,3}$/, '');
  if (!text.includes(':')) return null;
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parseGroups = (chunk) => {
    if (!chunk) return [];
    const out = [];
    for (const part of chunk.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return null;
      out.push(parseInt(part, 16));
    }
    return out;
  };
  const head = parseGroups(halves[0]);
  const tail = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (!head || !tail) return null;
  let groups;
  if (halves.length === 1) {
    if (head.length !== 8) return null;
    groups = head;
  } else {
    if (head.length + tail.length > 7) return null;
    groups = [...head, ...new Array(8 - head.length - tail.length).fill(0), ...tail];
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    bytes[i * 2] = (groups[i] >>> 8) & 0xff;
    bytes[i * 2 + 1] = groups[i] & 0xff;
  }
  return bytes;
}

function wireHost(value) {
  const host = String(value || '').trim();
  if (host.startsWith('[') && host.endsWith(']')) return host;
  if (host.includes(':') && parseIPv6Bytes(host)) return `[${host}]`;
  return host;
}

function nat64Map(ipv4, prefix) {
  const v4 = parseIPv4(ipv4);
  if (!v4) return '';
  const base = parseIPv6Bytes(prefix);
  if (!base) return '';
  base[12] = v4[0];
  base[13] = v4[1];
  base[14] = v4[2];
  base[15] = v4[3];
  return formatIPv6(base);
}

/** Pick one raw ProxyIP from the pool, skipping recently failed entries. */
export function pickUpstream(route) {
  const pool = Array.isArray(route.upstreams) && route.upstreams.length ? route.upstreams : null;
  if (!pool) return route.upstream || null;
  return upstreamPool.pick(pool);
}

function indexOfBytes(haystack, needle) {
  if (!needle.length || haystack.length < needle.length) return -1;
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('connect timeout')), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

function connectSocket(host, port) {
  const socket = connect({ hostname: wireHost(host), port });
  if (socket.closed && typeof socket.closed.catch === 'function') socket.closed.catch(() => {});
  return withTimeout(socket.opened, CONNECT_TIMEOUT_MS).then(
    () => socket,
    (error) => {
      try { socket.close(); } catch {}
      throw error;
    }
  );
}

class SocketReader {
  constructor(socket) {
    this.reader = socket.readable.getReader();
    this.buffer = new Uint8Array(0);
  }

  async fill() {
    const { done, value } = await this.reader.read();
    if (done) throw new Error('upstream closed');
    this.buffer = concat(this.buffer, value);
  }

  async readAtLeast(size) {
    while (this.buffer.length < size) await this.fill();
    const out = this.buffer.slice(0, size);
    this.buffer = this.buffer.slice(size);
    return out;
  }

  async readUntil(token, limit = 16384) {
    const needle = encoder.encode(token);
    let at = indexOfBytes(this.buffer, needle);
    while (at === -1) {
      if (this.buffer.length > limit) throw new Error('upstream header too large');
      await this.fill();
      at = indexOfBytes(this.buffer, needle);
    }
    const end = at + needle.length;
    const out = this.buffer.slice(0, end);
    this.buffer = this.buffer.slice(end);
    return out;
  }

  async pump(onData) {
    if (this.buffer.length) {
      const out = this.buffer;
      this.buffer = new Uint8Array(0);
      await onData(out);
    }
    while (true) {
      const { done, value } = await this.reader.read();
      if (done) return;
      await onData(value);
    }
  }

  cancel() {
    try { this.reader.cancel(); } catch {}
  }
}

async function resolveIPv4(host, dohUrl) {
  const base = dohUrl || DEFAULT_DOH_URL;
  const url = `${base}${base.includes('?') ? '&' : '?'}name=${encodeURIComponent(host)}&type=A`;
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/dns-json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(DNS_TIMEOUT_MS) : undefined
    });
    if (!response.ok) return '';
    const data = await response.json();
    const answer = Array.isArray(data.Answer)
      ? data.Answer.find((row) => row && row.type === 1 && parseIPv4(row.data))
      : null;
    return answer ? answer.data : '';
  } catch {
    return '';
  }
}

async function connectSocks5(upstream, host, port) {
  const socket = await connectSocket(upstream.host, Number(upstream.port) || 1080);
  const reader = new SocketReader(socket);
  const writer = socket.writable.getWriter();
  const username = String(upstream.username || '');
  const password = String(upstream.password || '');
  const needsAuth = Boolean(username || password);

  await writer.write(new Uint8Array(needsAuth ? [5, 2, 0, 2] : [5, 1, 0]));
  const hello = await reader.readAtLeast(2);
  if (hello[0] !== 5 || hello[1] === 0xff) throw new Error('socks5 greeting failed');

  if (hello[1] === 2) {
    const user = encoder.encode(username);
    const pass = encoder.encode(password);
    if (user.length > 255 || pass.length > 255) throw new Error('socks5 credentials too long');
    await writer.write(new Uint8Array([1, user.length, ...user, pass.length, ...pass]));
    const auth = await reader.readAtLeast(2);
    if (auth[1] !== 0) throw new Error('socks5 auth failed');
  }

  const v4 = parseIPv4(host);
  const v6 = v4 ? null : parseIPv6Bytes(host);
  let address;
  if (v4) {
    address = new Uint8Array([1, ...v4]);
  } else if (v6) {
    address = new Uint8Array([4, ...v6]);
  } else {
    const name = encoder.encode(host);
    if (!name.length || name.length > 255) throw new Error('invalid socks5 host');
    address = new Uint8Array([3, name.length, ...name]);
  }

  const request = new Uint8Array(3 + address.length + 2);
  request[0] = 5;
  request[1] = 1;
  request[2] = 0;
  request.set(address, 3);
  request[request.length - 2] = (port >>> 8) & 0xff;
  request[request.length - 1] = port & 0xff;
  await writer.write(request);

  const reply = await reader.readAtLeast(4);
  if (reply[0] !== 5 || reply[1] !== 0) throw new Error('socks5 connect failed');
  let extra = 0;
  if (reply[3] === 1) extra = 4;
  else if (reply[3] === 4) extra = 16;
  else if (reply[3] === 3) extra = (await reader.readAtLeast(1))[0];
  else throw new Error('socks5 bad address type');
  await reader.readAtLeast(extra + 2);

  return { socket, reader, writer };
}

async function connectHttp(upstream, host, port) {
  const socket = await connectSocket(upstream.host, Number(upstream.port) || 8080);
  const reader = new SocketReader(socket);
  const writer = socket.writable.getWriter();
  const credentials = upstream.username || upstream.password
    ? `Proxy-Authorization: Basic ${btoa(`${upstream.username || ''}:${upstream.password || ''}`)}\r\n`
    : '';
  const request = `CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n${credentials}\r\n`;
  await writer.write(encoder.encode(request));
  const head = decoder.decode(await reader.readUntil('\r\n\r\n'));
  const status = /^HTTP\/1\.[01] (\d{3})/.exec(head);
  if (!status || status[1] !== '200') throw new Error('http connect failed');
  return { socket, reader, writer };
}

async function openDestination(host, port, route) {
  let lastError = null;
  const upstream = pickUpstream(route);
  // A "main exit" deliberately skips the direct Worker route. It fails closed:
  // if the proxy is down, traffic fails instead of leaking through Cloudflare.
  const forced = Boolean(route.forceUpstream);
  if (forced && !upstream) throw new Error('main exit is selected but no proxy is configured');
  // Cloudflare refuses Worker sockets to its own ranges. When the client asked
  // for a Cloudflare IP directly, skip the doomed direct dial instead of
  // burning the whole connect timeout, unless the operator opted in.
  const cloudflareTarget = isIpLiteral(host) && isCfIp(host) && !route.allowCf;

  if (!forced && !cloudflareTarget) {
    try {
      return { socket: await connectSocket(host, port), viaProxyIp: false };
    } catch (error) {
      lastError = error;
    }
  }

  if (upstream && upstream.type === 'raw') {
    try {
      const socket = await connectSocket(upstream.host, Number(upstream.port) || 443);
      upstreamPool.mark(upstream.id, true);
      return { socket, viaProxyIp: true };
    } catch (error) {
      upstreamPool.mark(upstream.id, false);
      lastError = error;
      // One retry with another pool member keeps a single dead ProxyIP from
      // breaking the connection.
      const pool = Array.isArray(route.upstreams) ? route.upstreams : [];
      const alternative = upstreamPool.alternative(pool, upstream.id);
      if (alternative) {
        try {
          const socket = await connectSocket(alternative.host, Number(alternative.port) || 443);
          upstreamPool.mark(alternative.id, true);
          return { socket, viaProxyIp: true };
        } catch (retryError) {
          upstreamPool.mark(alternative.id, false);
          lastError = retryError;
        }
      }
    }
  }

  if (upstream && upstream.type === 'socks5') {
    try {
      return await connectSocks5(upstream, host, port);
    } catch (error) {
      lastError = error;
    }
  }

  if (upstream && upstream.type === 'http') {
    try {
      return await connectHttp(upstream, host, port);
    } catch (error) {
      lastError = error;
    }
  }

  // A forced exit never falls through to direct or NAT64: that would silently
  // expose the Cloudflare egress IP the operator explicitly asked to avoid.
  if (forced) throw lastError || new Error('main exit unavailable');

  if (route.nat64) {
    try {
      let target = host;
      if (!parseIPv4(host)) {
        target = await resolveIPv4(host, route.dohUrl);
        if (!target) throw new Error('nat64 dns failed');
      }
      if (isBlockedDestination(target)) throw new Error('nat64 target blocked');
      const mapped = nat64Map(target, route.nat64);
      if (!mapped) throw new Error('nat64 prefix invalid');
      return { socket: await connectSocket(mapped, port) };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error('destination unreachable');
}

/**
 * Parse a VLESS request. `udp` is true for command 2 (UDP associate).
 */
function parseVlessRequest(buffer, uuids) {
  if (buffer.length < 18) return { status: 'more' };
  if (buffer[0] !== 0) return { status: 'bad' };
  const incoming = buffer.subarray(1, 17);
  let ok = false;
  for (const uuid of uuids || []) {
    if (sameUuid(incoming, uuidBytes(uuid))) { ok = true; break; }
  }
  if (!ok) return { status: 'bad' };

  const addonLength = buffer[17];
  if (addonLength > 512) return { status: 'bad' };
  const cmdIndex = 18 + addonLength;
  if (buffer.length < cmdIndex + 4) return { status: 'more' };
  const command = buffer[cmdIndex];
  if (command !== 1 && command !== 2) return { status: 'bad' };

  const port = (buffer[cmdIndex + 1] << 8) | buffer[cmdIndex + 2];
  if (!port) return { status: 'bad' };
  const atype = buffer[cmdIndex + 3];
  const start = cmdIndex + 4;
  let host = '';
  let addressLength = 0;

  if (atype === 1) {
    if (buffer.length < start + 4) return { status: 'more' };
    host = `${buffer[start]}.${buffer[start + 1]}.${buffer[start + 2]}.${buffer[start + 3]}`;
    addressLength = 4;
  } else if (atype === 2) {
    if (buffer.length < start + 1) return { status: 'more' };
    const length = buffer[start];
    if (!length) return { status: 'bad' };
    if (buffer.length < start + 1 + length) return { status: 'more' };
    host = decoder.decode(buffer.subarray(start + 1, start + 1 + length));
    addressLength = 1 + length;
    if (/[\s/]/.test(host)) return { status: 'bad' };
  } else if (atype === 3) {
    if (buffer.length < start + 16) return { status: 'more' };
    host = formatIPv6(buffer.subarray(start, start + 16));
    addressLength = 16;
  } else {
    return { status: 'bad' };
  }

  const headerLength = start + addressLength;
  return { status: 'ok', udp: command === 2, host, port, payload: buffer.subarray(headerLength) };
}

function blockedPort(port, route) {
  if (port === 0 || port === 25) return true;
  if (Array.isArray(route.blockPorts) && route.blockPorts.includes(port)) return true;
  if (Array.isArray(route.destPorts) && route.destPorts.length && !route.destPorts.includes(port)) return true;
  return false;
}

/**
 * Incremental UDP-DNS frame reader (VLESS wire format: 2-byte length prefix).
 */
function createFrameReader() {
  let buffer = new Uint8Array(0);
  let failed = false;
  return {
    push(chunk) {
      if (failed) return { frames: [], error: 'frame-error' };
      if (!(chunk instanceof Uint8Array) || !chunk.length) return { frames: [] };
      buffer = concat(buffer, chunk);
      const frames = [];
      while (buffer.length >= 2) {
        const size = (buffer[0] << 8) | buffer[1];
        if (size < DNS_MIN_PACKET || size > DNS_MAX_FRAME) {
          failed = true;
          buffer = new Uint8Array(0);
          return { frames, error: size > DNS_MAX_FRAME ? 'frame-too-large' : 'frame-too-small' };
        }
        if (buffer.length < size + 2) break;
        frames.push(buffer.slice(2, size + 2));
        buffer = buffer.slice(size + 2);
      }
      return { frames };
    }
  };
}

/**
 * Handle one relay WebSocket. Supports VLESS (TCP + UDP/53) and Trojan
 * (CONNECT + UDP associate with DNS/53), because the panel offers both.
 */
export async function handleVless(server, route, earlyData, onTraffic = null, options = {}) {
  const externalBudget = Number.isInteger(options.dohBudget) ? options.dohBudget : DEFAULT_EXTERNAL_BUDGET;
  // A service-binding call consumes the 1,000/request internal allowance
  // instead of the 50/request external one, so it can safely do more work per
  // connection. 0 means unlimited (Workers Paid).
  const internalBudget = externalBudget === 0
    ? 0
    : Math.min(FREE_INTERNAL_SUBREQUESTS - 100, Math.max(200, externalBudget * 20));
  const budget = new SubrequestBudget({ externalLimit: externalBudget, internalLimit: internalBudget });
  const dnsRelay = new DnsRelay({
    dohUrl: route.dohUrl || DEFAULT_DOH_URL,
    timeoutMs: DNS_TIMEOUT_MS,
    budget,
    serviceFetchImpl: options.dnsServiceFetch || null
  });

  let buffer = new Uint8Array(0);
  let socket = null;
  let writer = null;
  let reader = null;
  let ready = false;
  let closed = false;
  let dnsMode = false;
  let headerSent = false;
  let pendingDns = 0;
  let draining = false;
  let retriedProxyIp = false;
  let queued = 0;
  let chain = Promise.resolve();
  // One destination socket plus at most one fallback attempt at a time.
  const connections = new ConnectionGuard();
  const dnsFrames = createFrameReader();

  // Trojan is not handled by the edge: see docs/RUNBOOK.md ("1101 / Trojan").
  // Hot path: no await, no allocation and no logging per chunk.
  const send = (chunk) => {
    if (closed || server.readyState !== 1) return;
    if (onTraffic && chunk?.length) onTraffic(0, chunk.length);
    try { server.send(chunk); } catch { try { server.close(1011); } catch {} }
  };

  const closeSocket = () => {
    try { reader?.cancel(); } catch {}
    try {
      const result = socket?.close?.();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {}
  };

  let activeTimer = null;
  let activeCheck = false;
  const closeWs = (code = 1000, reason = '') => {
    if (closed) return;
    closed = true;
    if (activeTimer) { clearInterval(activeTimer); activeTimer = null; }
    try { server.close(code, reason); } catch {}
  };

  // A deleted or disabled route must close its live tunnels even when the
  // session hub is unavailable or the session is hidden. loadConfig() caches
  // for 10 seconds, so this is at most one KV read per isolate per 10 seconds.
  if (typeof options.stillActive === 'function') {
    activeTimer = setInterval(() => {
      if (closed) {
        if (activeTimer) { clearInterval(activeTimer); activeTimer = null; }
        return;
      }
      if (activeCheck) return;
      activeCheck = true;
      Promise.resolve()
        .then(() => options.stillActive())
        .then((active) => { if (!active) closeWs(1000, 'removed by owner'); })
        .catch(() => {})
        .finally(() => { activeCheck = false; });
    }, 5000);
  }

  /**
   * Stop accepting new DNS queries but let the answers already in flight be
   * delivered before closing. Closing first would drop them and make a
   * budget-triggered reconnect look like a dead tunnel.
   */
  const drainAndClose = async (code = 1001, maxWaitMs = 2500) => {
    if (draining) return;
    draining = true;
    const deadline = Date.now() + maxWaitMs;
    while (pendingDns > 0 && !closed && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!closed) closeWs(code);
  };

  const startPump = (activeReader, retryProxyIp = null) => {
    let received = false;
    activeReader.pump(async (chunk) => { received = true; send(chunk); })
      .then(async () => {
        if (!received && retryProxyIp && !retriedProxyIp && !closed) {
          retriedProxyIp = true;
          try {
            await retryProxyIp();
            return;
          } catch {
            closeSocket();
            closeWs(1011);
            return;
          }
        }
        closeWs(1000);
      })
      .catch(() => { closeSocket(); closeWs(1011); });
  };

  const answerDns = async (frame) => {
    if (frame.port !== DNS_PORT) { closeWs(1008); return; }
    if (pendingDns >= DNS_MAX_PENDING) return;
    pendingDns += 1;
    try {
      const answer = await dnsRelay.resolve(frame.payload);
      if (!answer || closed) {
        // Only the query that actually hit the cap starts the drain; queries
        // already in flight still deliver their answers first.
        if (!closed && dnsRelay.exhausted) void drainAndClose(1001);
        return;
      }
      if (!headerSent) {
        headerSent = true;
        await send(VLESS_RESPONSE_HEADER);
      }
      await send(frameDnsPacket(answer));
    } finally {
      pendingDns -= 1;
    }
  };

  const ingestDns = async (data) => {
    const { frames, error } = dnsFrames.push(data);
    if (error) {
      closeWs(error === 'frame-too-large' ? 1009 : 1008);
      return;
    }
    for (const frame of frames) {
      if (closed) return;
      void answerDns({ host: '0.0.0.0', port: DNS_PORT, payload: frame });
    }
  };

  const ingest = async (data) => {
    if (closed) return;
    if (onTraffic && data?.length) onTraffic(data.length, 0);

    if (ready && dnsMode) {
      await ingestDns(data);
      return;
    }

    if (!ready) {
      buffer = concat(buffer, data);
      if (buffer.length > MAX_HEADER_BYTES) { closeWs(1009); return; }
      const parsed = parseVlessRequest(buffer, route.uuids);
      if (parsed.status === 'more') return;
      if (parsed.status === 'bad') { closeWs(1008); return; }

      if (parsed.udp) {
        // A Worker has no UDP socket. DNS/53 is answered through DoH; every
        // other UDP destination must fail fast so the client falls back to TCP
        // instead of waiting for a timeout, which is what broke V2rayNG.
        // The declared address of a UDP associate is only a placeholder, so
        // the destination policy is applied per packet, not here.
        if (parsed.port !== DNS_PORT) { closeWs(1008); return; }
        if (Array.isArray(route.blockPorts) && route.blockPorts.includes(DNS_PORT)) { closeWs(1008); return; }
        dnsMode = true;
        ready = true;
        const rest = parsed.payload;
        if (rest && rest.length) await ingestDns(rest);
        return;
      }

      if (isBlockedDestination(parsed.host)) { closeWs(1008); return; }
      if (blockedPort(parsed.port, route)) { closeWs(1008); return; }

      const opened = await connections.run(() => openDestination(parsed.host, parsed.port, route));
      socket = opened.socket;
      writer = opened.writer || socket.writable.getWriter();
      reader = opened.reader || new SocketReader(socket);
      ready = true;

      await send(VLESS_RESPONSE_HEADER);
      if (parsed.payload && parsed.payload.length) await writer.write(parsed.payload);

      const retryTarget = pickUpstream(route);
      const retryProxyIp = !opened.viaProxyIp && retryTarget?.type === 'raw'
        ? async () => {
            closeSocket();
            socket = await connections.run(() => connectSocket(retryTarget.host, Number(retryTarget.port) || 443));
            upstreamPool.mark(retryTarget.id, true);
            writer = socket.writable.getWriter();
            reader = new SocketReader(socket);
            if (parsed.payload && parsed.payload.length) await writer.write(parsed.payload);
            startPump(reader);
          }
        : null;
      startPump(reader, retryProxyIp);
      return;
    }

    await writer.write(data);
  };

  server.addEventListener('message', (event) => {
    if (closed) return;
    if (typeof event.data === 'string') { closeWs(1003); return; }
    const data = new Uint8Array(event.data);
    queued += data.length;
    if (queued > MAX_QUEUED_BYTES) { closeWs(1009); return; }
    chain = chain
      .then(async () => {
        try { await ingest(data); } finally { queued -= data.length; }
      })
      .catch(() => { closeSocket(); closeWs(1011); });
  });

  server.addEventListener('close', () => {
    closed = true;
    if (activeTimer) { clearInterval(activeTimer); activeTimer = null; }
    closeSocket();
  });
  server.addEventListener('error', () => {
    closed = true;
    if (activeTimer) { clearInterval(activeTimer); activeTimer = null; }
    closeSocket();
  });

  if (earlyData && earlyData.length) {
    queued += earlyData.length;
    chain = chain
      .then(async () => {
        try { await ingest(earlyData); } finally { queued -= earlyData.length; }
      })
      .catch(() => { closeSocket(); closeWs(1011); });
  }
}
