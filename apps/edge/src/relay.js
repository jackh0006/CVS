import { connect } from 'cloudflare:sockets';

const MAX_HEADER_BYTES = 16384;
const MAX_QUEUED_BYTES = 8 * 1024 * 1024;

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
    host = new TextDecoder().decode(buffer.subarray(start + 1, start + 1 + length));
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

export async function handleVless(server, route, earlyData) {
  let buffer = new Uint8Array(0);
  let socket = null;
  let writer = null;
  let ready = false;
  let closed = false;
  let queued = 0;
  let chain = Promise.resolve();

  const send = (chunk) => {
    if (closed || server.readyState !== 1) return;
    try { server.send(chunk); } catch { try { server.close(1011); } catch {} }
  };

  const closeSocket = () => {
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

  const ingest = async (data) => {
    if (closed) return;
    if (!ready) {
      buffer = concat(buffer, data);
      if (buffer.length > MAX_HEADER_BYTES) { closeWs(1009); return; }
      const parsed = parseHeader(buffer, route.uuids);
      if (parsed.status === 'more') return;
      if (parsed.status === 'bad') { closeWs(1008); return; }
      if (blockedPort(parsed.port, route)) { closeWs(1008); return; }

      socket = connect({ hostname: parsed.host, port: parsed.port });
      if (socket.closed && typeof socket.closed.catch === 'function') socket.closed.catch(() => {});
      await socket.opened;
      writer = socket.writable.getWriter();
      ready = true;

      send(new Uint8Array([0, 0]));
      if (parsed.payload && parsed.payload.length) await writer.write(parsed.payload);

      socket.readable.pipeTo(new WritableStream({
        write(value) { send(value); },
        close() { closeWs(1000); },
        abort() { closeWs(1011); }
      })).catch(() => { closeSocket(); closeWs(1011); });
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
