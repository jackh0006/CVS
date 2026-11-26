import { connect } from 'cloudflare:sockets';
import { parseVlessHeader, VLESS_RESPONSE_HEADER } from '../../../packages/shared/src/vless.js';
import {
  isIpLiteral,
  isPrivateIp,
  isCfIp,
  parseIPv4,
  parseIPv6,
  BLOCKED_TCP_PORTS
} from '../../../packages/shared/src/cf-ranges.js';

const CONNECT_TIMEOUT_MS = 15000;
const MAX_HEADER_BYTES = 16384;
const MAX_QUEUED_BYTES = 8 * 1024 * 1024;
const MAX_UPSTREAM_HEADER = 16384;

function concat(a, b) {
  if (!a.length) return b;
  if (!b.length) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label || 'timeout')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

function encode(text) {
  return new TextEncoder().encode(text);
}

function byteReader(readable) {
  const reader = readable.getReader();
  let buffer = new Uint8Array(0);

  async function take(count) {
    while (buffer.length < count) {
      const { done, value } = await reader.read();
      if (done) throw new Error('upstream-closed');
      buffer = concat(buffer, value);
    }
    const out = buffer.subarray(0, count);
    buffer = buffer.subarray(count);
    return out;
  }

  async function until(marker, limit) {
    const needle = encode(marker);
    let scanned = 0;
    while (true) {
      const index = indexOfBytes(buffer, needle, scanned);
      if (index !== -1) {
        const head = buffer.subarray(0, index + needle.length);
        const rest = buffer.subarray(index + needle.length);
        buffer = new Uint8Array(0);
        return { head, rest };
      }
      scanned = Math.max(0, buffer.length - needle.length + 1);
      if (buffer.length > limit) throw new Error('upstream-header-too-large');
      const { done, value } = await reader.read();
      if (done) throw new Error('upstream-closed');
      buffer = concat(buffer, value);
    }
  }

  return {
    take,
    until,
    reader,
    leftover: () => buffer,
    release: () => { buffer = new Uint8Array(0); }
  };
}

function indexOfBytes(haystack, needle, from) {
  outer: for (let i = from; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function wrapBuffered(socket, reader, leftover) {
  if (socket.closed && typeof socket.closed.catch === 'function') socket.closed.catch(() => {});
  const readable = new ReadableStream({
    start(controller) {
      if (leftover && leftover.length) controller.enqueue(leftover);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {
      reader.cancel().catch(() => {});
    }
  });
  return {
    readable,
    writable: socket.writable,
    close: () => {
      try {
        const result = socket.close();
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {}
    }
  };
}

function socksAddress(host) {
  if (isIpLiteral(host)) {
    if (host.includes(':')) {
      const bytes = parseIPv6(host);
      if (!bytes) throw new Error('bad-ipv6');
      return new Uint8Array([4, ...bytes]);
    }
    const value = parseIPv4(host);
    return new Uint8Array([1, (value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
  }
  const domain = encode(host);
  if (domain.length > 255) throw new Error('domain-too-long');
  return new Uint8Array([3, domain.length, ...domain]);
}

async function openTcp(host, port, label) {
  const socket = connect({ hostname: host, port });
  if (socket.closed && typeof socket.closed.catch === 'function') socket.closed.catch(() => {});
  try {
    await withTimeout(socket.opened, CONNECT_TIMEOUT_MS, label || 'connect-timeout');
    return socket;
  } catch (error) {
    try {
      const result = socket.close();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {}
    throw error;
  }
}

async function openDirect(host, port) {
  return openTcp(host, port, 'connect-timeout');
}

async function openSocks5(upstream, host, port) {
  const socket = await openTcp(upstream.host, upstream.port, 'upstream-timeout');
  const reader = byteReader(socket.readable);
  const writer = socket.writable.getWriter();
  const hasAuth = Boolean(upstream.username || upstream.password);

  await writer.write(hasAuth ? new Uint8Array([5, 2, 0, 2]) : new Uint8Array([5, 1, 0]));
  const greeting = await reader.take(2);
  if (greeting[0] !== 5) throw new Error('socks-version');
  if (greeting[1] === 0xff) throw new Error('socks-no-method');

  if (greeting[1] === 2) {
    const user = encode(upstream.username || '');
    const pass = encode(upstream.password || '');
    if (user.length > 255 || pass.length > 255) throw new Error('socks-auth-too-long');
    await writer.write(new Uint8Array([1, user.length, ...user, pass.length, ...pass]));
    const auth = await reader.take(2);
    if (auth[0] !== 1 || auth[1] !== 0) throw new Error('socks-auth-failed');
  } else if (greeting[1] !== 0) {
    throw new Error('socks-method');
  }

  await writer.write(new Uint8Array([
    5, 1, 0,
    ...socksAddress(host),
    (port >>> 8) & 255, port & 255
  ]));
  const reply = await reader.take(4);
  if (reply[0] !== 5 || reply[1] !== 0) throw new Error('socks-connect-failed');
  if (reply[3] === 1) await reader.take(4);
  else if (reply[3] === 3) {
    const len = (await reader.take(1))[0];
    await reader.take(len);
  } else if (reply[3] === 4) await reader.take(16);
  else throw new Error('socks-atyp');
  await reader.take(2);

  return wrapBuffered(socket, reader.reader, reader.leftover());
}

async function openHttpConnect(upstream, host, port) {
  const socket = await openTcp(upstream.host, upstream.port, 'upstream-timeout');
  const reader = byteReader(socket.readable);
  const writer = socket.writable.getWriter();
  const authority = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
  let auth = '';
  if (upstream.username || upstream.password) {
    const raw = `${upstream.username || ''}:${upstream.password || ''}`;
    let binary = '';
    for (const b of encode(raw)) binary += String.fromCharCode(b);
    auth = `Proxy-Authorization: Basic ${btoa(binary)}\r\n`;
  }
  await writer.write(encode(
    `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${auth}User-Agent: Mozilla/5.0\r\n\r\n`
  ));
  const { head, rest } = await reader.until('\r\n\r\n', MAX_UPSTREAM_HEADER);
  const first = new TextDecoder().decode(head).split('\r\n')[0] || '';
  if (!/^HTTP\/1\.[01] 2\d\d\b/.test(first)) throw new Error('http-connect-failed');
  return wrapBuffered(socket, reader.reader, rest);
}

async function openRaw(upstream, host, port) {
  const socket = await openTcp(upstream.host, upstream.port, 'upstream-timeout');
  const writer = socket.writable.getWriter();
  await writer.write(encode(`${host}:${port}\n`));
  return socket;
}

async function openSocket(route, host, port) {
  const upstream = route.upstream;
  const wantsUpstreamFirst = upstream && host && isIpLiteral(host) && isCfIp(host);
  let firstError = null;

  if (!wantsUpstreamFirst) {
    try {
      return await openDirect(host, port);
    } catch (error) {
      firstError = error;
      if (!upstream) throw error;
    }
  }

  if (upstream?.type === 'socks5') return openSocks5(upstream, host, port);
  if (upstream?.type === 'http') return openHttpConnect(upstream, host, port);
  if (upstream?.type === 'raw') return openRaw(upstream, host, port);
  throw firstError || new Error('no-route');
}

function invalidDestination(host, port, route) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return 'port';
  if (port === 25 || BLOCKED_TCP_PORTS.has(port)) return 'blocked-port';
  if (Array.isArray(route.blockPorts) && route.blockPorts.includes(port)) return 'blocked-port';
  if (Array.isArray(route.destPorts) && route.destPorts.length && !route.destPorts.includes(port)) return 'port-not-allowed';
  if (!host || host.length > 253) return 'host';
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return 'private-host';
  }
  if (isIpLiteral(host)) {
    if (isPrivateIp(host)) return 'private-ip';
    if (isCfIp(host) && !route.upstream && !route.allowCf) return 'cloudflare-ip-needs-upstream';
  }
  return null;
}

export async function handleVless(server, route, earlyData) {
  let buffer = new Uint8Array(0);
  let socket = null;
  let writer = null;
  let ready = false;
  let closed = false;
  let remoteEnded = false;
  let abortRelay = null;
  let queued = 0;
  let chain = Promise.resolve();

  const quietClose = (target) => {
    try {
      const result = target?.close?.();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {}
  };

  const shutdown = (code = 1000) => {
    if (closed) return;
    closed = true;
    try { server.close(code); } catch {}
    if (!remoteEnded) {
      try { abortRelay?.(); } catch {}
      quietClose(socket);
      quietClose(writer);
    }
  };

  const send = (chunk) => {
    if (closed) return;
    try {
      if (server.readyState === 1) server.send(chunk);
    } catch {
      shutdown(1011);
    }
  };

  const pump = async (readable) => {
    const controller = new AbortController();
    abortRelay = () => controller.abort();
    const sink = new WritableStream({
      async write(value) {
        if (closed) return;
        while (server.readyState === 1 && typeof server.bufferedAmount === 'number' && server.bufferedAmount > 1024 * 1024) {
          await sleep(5);
        }
        send(value);
      },
      close() {
        remoteEnded = true;
        shutdown(1000);
      },
      abort() {
        shutdown(1011);
      }
    });
    try {
      await readable.pipeTo(sink, { signal: controller.signal });
    } catch {
      shutdown(1011);
    }
  };

  const start = async (parsed) => {
    const reason = invalidDestination(parsed.host, parsed.port, route);
    if (reason) {
      shutdown(1008, reason);
      return false;
    }
    socket = await openSocket(route, parsed.host, parsed.port);
    if (socket.closed && typeof socket.closed.catch === 'function') socket.closed.catch(() => {});
    writer = socket.writable.getWriter();
    ready = true;
    send(VLESS_RESPONSE_HEADER);
    pump(socket.readable).catch(() => shutdown(1011));
    if (parsed.payload && parsed.payload.length) await writer.write(parsed.payload);
    return true;
  };

  const ingest = async (data) => {
    if (closed) return;
    if (!ready) {
      buffer = concat(buffer, data);
      if (buffer.length > Math.min(route.maxHeaderBytes || MAX_HEADER_BYTES, MAX_HEADER_BYTES)) {
        shutdown(1009, 'header-too-large');
        return;
      }
      const parsed = parseVlessHeader(buffer, route.uuids);
      if (parsed.status === 'need-more') return;
      if (parsed.status === 'error') {
        shutdown(1008, parsed.reason || 'bad-header');
        return;
      }
      const ok = await start(parsed);
      if (!ok) return;
      return;
    }
    await writer.write(data);
  };

  server.addEventListener('message', (event) => {
    if (closed) return;
    if (typeof event.data === 'string') {
      shutdown(1003, 'text-frame');
      return;
    }
    const data = new Uint8Array(event.data);
    queued += data.length;
    if (queued > MAX_QUEUED_BYTES) {
      shutdown(1009, 'queue-limit');
      return;
    }
    chain = chain
      .then(async () => {
        try {
          await ingest(data);
        } finally {
          queued -= data.length;
        }
      })
      .catch(() => shutdown(1011, 'relay-error'));
  });

  server.addEventListener('close', () => shutdown(1000));
  server.addEventListener('error', () => shutdown(1011));

  // Xray/Clash/sing-box early data arrives in Sec-WebSocket-Protocol during
  // the upgrade, before any WebSocket frame. Feed it through the same chain.
  if (earlyData && earlyData.length) {
    queued += earlyData.length;
    chain = chain
      .then(async () => {
        try {
          await ingest(earlyData);
        } finally {
          queued -= earlyData.length;
        }
      })
      .catch(() => shutdown(1011));
  }

  // Header timeout: if the client never sends a complete header, close.
  setTimeout(() => {
    if (!ready) shutdown(1008, 'header-timeout');
  }, CONNECT_TIMEOUT_MS);
}
