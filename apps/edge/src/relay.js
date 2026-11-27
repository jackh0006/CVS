import { connect } from 'cloudflare:sockets';

const MAX_HEADER_BYTES = 16384;
const MAX_QUEUED_BYTES = 8 * 1024 * 1024;
const CONNECT_TIMEOUT_MS = 5000;
const DNS_TIMEOUT_MS = 4000;
const DNS_TTL_MS = 5 * 60 * 1000;
const DNS_CACHE = new Map();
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
  if (!a || !b) return false;
  let diff = 0;
  for (let i = 0; i < 16; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function ipv6(bytes) {
  const groups = [];
  for (let i = 0; i < 8; i++) groups.push(((bytes[i * 2] << 8) | bytes[i * 2 + 1]).toString(16));
  return groups.join(':');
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
  return ipv6(base);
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
  const cached = DNS_CACHE.get(host);
  if (cached && cached.until > Date.now()) return cached.ip;
  const base = dohUrl || 'https://cloudflare-dns.com/dns-query';
  const url = `${base}${base.includes('?') ? '&' : '?'}name=${encodeURIComponent(host)}&type=A`;
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/dns-json' },
      signal: AbortSignal.timeout(DNS_TIMEOUT_MS)
    });
    if (!response.ok) return '';
    const data = await response.json();
    const answer = Array.isArray(data.Answer)
      ? data.Answer.find((row) => row && row.type === 1 && parseIPv4(row.data))
      : null;
    if (!answer) return '';
    if (DNS_CACHE.size > 256) DNS_CACHE.clear();
    DNS_CACHE.set(host, { ip: answer.data, until: Date.now() + DNS_TTL_MS });
    return answer.data;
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

  try {
    return { socket: await connectSocket(host, port), viaProxyIp: false };
  } catch (error) {
    lastError = error;
  }

  const upstream = route.upstream;
  if (upstream && upstream.type === 'raw') {
    try {
      return { socket: await connectSocket(upstream.host, Number(upstream.port) || 443), viaProxyIp: true };
    } catch (error) {
      lastError = error;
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

  if (route.nat64) {
    try {
      let target = host;
      if (!parseIPv4(host)) {
        target = await resolveIPv4(host, route.dohUrl);
        if (!target) throw new Error('nat64 dns failed');
      }
      const mapped = nat64Map(target, route.nat64);
      if (!mapped) throw new Error('nat64 prefix invalid');
      return { socket: await connectSocket(mapped, port) };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error('destination unreachable');
}

function parseHeader(buffer, uuids) {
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
  if (buffer[cmdIndex] !== 1) return { status: 'bad' };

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
    host = ipv6(buffer.subarray(start, start + 16));
    addressLength = 16;
  } else {
    return { status: 'bad' };
  }

  const headerLength = start + addressLength;
  return { status: 'ok', host, port, payload: buffer.subarray(headerLength) };
}

function blockedPort(port, route) {
  if (port === 25) return true;
  if (Array.isArray(route.blockPorts) && route.blockPorts.includes(port)) return true;
  if (Array.isArray(route.destPorts) && route.destPorts.length && !route.destPorts.includes(port)) return true;
  return false;
}

export async function handleVless(server, route, earlyData, onTraffic = null) {
  let buffer = new Uint8Array(0);
  let socket = null;
  let writer = null;
  let reader = null;
  let ready = false;
  let closed = false;
  let retriedProxyIp = false;
  let queued = 0;
  let chain = Promise.resolve();

  const send = async (chunk) => {
    if (closed || server.readyState !== 1) return;
    if (onTraffic && chunk?.length) await onTraffic(0, chunk.length);
    try { server.send(chunk); } catch { try { server.close(1011); } catch {} }
  };

  const closeSocket = () => {
    try { reader?.cancel(); } catch {}
    try {
      const result = socket?.close?.();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {}
  };

  const closeWs = (code = 1000) => {
    if (closed) return;
    closed = true;
    try { server.close(code); } catch {}
  };

  const startPump = (activeReader, retryProxyIp = null) => {
    let received = false;
    activeReader.pump(async (chunk) => { received = true; await send(chunk); })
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

  const ingest = async (data) => {
    if (closed) return;
    if (onTraffic && data?.length) await onTraffic(data.length, 0);
    if (!ready) {
      buffer = concat(buffer, data);
      if (buffer.length > MAX_HEADER_BYTES) { closeWs(1009); return; }
      const parsed = parseHeader(buffer, route.uuids);
      if (parsed.status === 'more') return;
      if (parsed.status === 'bad') { closeWs(1008); return; }
      if (blockedPort(parsed.port, route)) { closeWs(1008); return; }

      const opened = await openDestination(parsed.host, parsed.port, route);
      socket = opened.socket;
      writer = opened.writer || socket.writable.getWriter();
      reader = opened.reader || new SocketReader(socket);
      ready = true;

      send(new Uint8Array([0, 0]));
      if (parsed.payload && parsed.payload.length) await writer.write(parsed.payload);

      const retryProxyIp = !opened.viaProxyIp && route.upstream?.type === 'raw'
        ? async () => {
            closeSocket();
            socket = await connectSocket(route.upstream.host, Number(route.upstream.port) || 443);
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
    closeSocket();
  });
  server.addEventListener('error', () => {
    closed = true;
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
