#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Local end-to-end check for the edge Worker.
 *
 * Works against `wrangler dev --local` without touching Cloudflare:
 *
 *   node scripts/local-edge-check.mjs config /tmp/cvs-edge.json
 *   npx wrangler@4.70.0 kv key put edge:config --binding CVS_KV --local \
 *     --persist-to .wrangler/state --path /tmp/cvs-edge.json
 *   npx wrangler@4.70.0 dev --local --port 8787 --persist-to .wrangler/state \
 *     -c apps/edge/wrangler.local.toml
 *   node scripts/local-edge-check.mjs run
 *
 * The `config` step also prints the path, UUID and subscription token used by
 * the checks. `run` starts a mock DoH endpoint so the UDP/53 test never depends
 * on the public internet, then verifies:
 *
 *   1. TCP relay through the VLESS WebSocket (DNS-over-TCP to 8.8.8.8:53)
 *   2. UDP/53 DNS relayed through DoH
 *   3. UDP to any other port is refused (close 1008)
 *   4. an unknown UUID is refused (close 1008)
 *   5. a wrong HTTP path returns the cover site / 404
 *   6. Trojan inbound is refused cleanly (close 1008): the edge no longer
 *      carries the Trojan parser, which stopped the script from instantiating
 *      on the Workers runtime (see the 1.13.1 changelog entry)
 */

import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { connect as netConnect } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { defaultNode, defaultState, normalizeState } from '../packages/shared/src/schema.js';
import { buildEdgeConfig } from '../packages/shared/src/compile.js';
import { isCloudflareResolver } from '../packages/shared/src/resolvers.js';

const UUID = '11111111-2222-4333-8444-555555555555';
const PATH = '/api/localtest';
const TOKEN = 'LOCALCHECKtoken0123456789abcd';
const TROJAN_PATH = '/api/localtrojan';
const TROJAN_PASSWORD = 'local-trojan-password';
const MOCK_DOH_PORT = 9797;

function base64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function uuidBytes(uuid) {
  return Buffer.from(uuid.replace(/-/g, ''), 'hex');
}

function vlessHeader({ command = 1, host = '8.8.8.8', port = 53, type = 1 } = {}) {
  const parts = [Buffer.from([0]), uuidBytes(UUID), Buffer.from([0, command, (port >> 8) & 0xff, port & 0xff, type])];
  if (type === 1) parts.push(Buffer.from(host.split('.').map(Number)));
  else parts.push(Buffer.from([host.length]), Buffer.from(host));
  return Buffer.concat(parts);
}

function dnsQuery(name = 'example.com') {
  const labels = name.split('.');
  const q = [];
  for (const label of labels) q.push(label.length, ...Buffer.from(label));
  q.push(0, 0, 1, 0, 1);
  const bytes = Buffer.alloc(12 + q.length);
  bytes[0] = 0x12;
  bytes[1] = 0x34;
  bytes[2] = 0x01;
  bytes[5] = 1;
  Buffer.from(q).copy(bytes, 12);
  return bytes;
}

function dnsAnswer(query) {
  const out = Buffer.from(query);
  out[2] = 0x81;
  out[3] = 0x80;
  out[7] = 1;
  return Buffer.concat([out, Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 93, 184, 216, 34])]);
}

/**
 * Build the config with the real compiler, so the subscription payloads under
 * test are exactly what the panel would publish.
 */
function buildConfig(dohUrl) {
  const env = { EDGE_HOST: 'localhost' };
  const state = normalizeState(defaultState(env), env);
  state.settings.edgeHost = 'localhost';
  state.settings.dohUrl = dohUrl;
  // Low on purpose: exercises the graceful-close path quickly. 40 is the
  // shipped default for the Free plan.
  state.settings.dohSubrequestBudget = 6;
  // A Cloudflare resolver must never be used through the tunnel.
  state.settings.remoteDns = 'https://cloudflare-dns.com/dns-query';
  state.settings.coverHtml = '<!doctype html><html><head><title>Local cover</title></head><body><h1>It works</h1></body></html>';
  state.settings.notFoundHtml = '<!doctype html><html><head><title>404</title></head><body><h1>Not found</h1></body></html>';

  state.nodes = [
    defaultNode(state.settings, {
      id: 'node_local',
      name: 'Local test node',
      transport: { type: 'ws', path: PATH, earlyData: 2048 },
      auth: { uuids: [UUID], password: '' }
    }),
    defaultNode(state.settings, {
      id: 'node_local_trojan',
      name: 'Local Trojan node',
      protocol: 'trojan',
      transport: { type: 'ws', path: TROJAN_PATH, earlyData: 0 },
      auth: { uuids: [], password: TROJAN_PASSWORD }
    })
  ];
  state.users = [{
    id: 'usr_local',
    name: 'Local',
    token: TOKEN,
    enabled: true,
    nodeIds: [],
    expiresAt: '',
    createdAt: new Date().toISOString()
  }];
  return buildEdgeConfig(state);
}

function trojanHeader({ command = 1, host = '8.8.8.8', port = 53 } = {}) {
  const digest = createHash('sha224').update(TROJAN_PASSWORD).digest('hex');
  const parts = [Buffer.from(`${digest}\r\n`), Buffer.from([command])];
  if (host === '0.0.0.0') {
    parts.push(Buffer.from([1, 0, 0, 0, 0]), Buffer.from([(port >> 8) & 0xff, port & 0xff]));
  } else {
    parts.push(Buffer.from([1]), Buffer.from(host.split('.').map(Number)), Buffer.from([(port >> 8) & 0xff, port & 0xff]));
  }
  parts.push(Buffer.from('\r\n'));
  return Buffer.concat(parts);
}

function trojanUdpFrame(host, port, payload) {
  const head = Buffer.concat([
    Buffer.from([1]),
    Buffer.from(host.split('.').map(Number)),
    Buffer.from([(port >> 8) & 0xff, port & 0xff, (payload.length >> 8) & 0xff, payload.length & 0xff, 13, 10])
  ]);
  return Buffer.concat([head, payload]);
}

function frame(packet) {
  const out = Buffer.alloc(packet.length + 2);
  out[0] = (packet.length >> 8) & 0xff;
  out[1] = packet.length & 0xff;
  packet.copy(out, 2);
  return out;
}

async function connectWebSocket(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('WebSocket upgrade failed')), { once: true });
  });
  return socket;
}

/** Collect bytes and the close code from one relay session. */
function session(socket) {
  const state = { bytes: Buffer.alloc(0), closeCode: null, closed: false };
  socket.addEventListener('message', async (event) => {
    if (typeof event.data === 'string') return;
    const bytes = event.data instanceof Blob
      ? Buffer.from(await event.data.arrayBuffer())
      : Buffer.from(event.data);
    state.bytes = Buffer.concat([state.bytes, bytes]);
  });
  socket.addEventListener('close', (event) => {
    state.closed = true;
    state.closeCode = event.code;
  });
  state.socket = socket;
  return state;
}

async function waitFor(predicate, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

function startMockDoh() {
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      if (body.length < 12) {
        response.writeHead(400).end('bad');
        return;
      }
      response.writeHead(200, { 'content-type': 'application/dns-message' });
      response.end(dnsAnswer(body));
    });
  });
  return new Promise((resolve) => {
    server.listen(MOCK_DOH_PORT, '127.0.0.1', () => resolve(server));
  });
}


/** Minimal raw WebSocket client: needed to send Sec-WebSocket-Protocol
 *  early data, which the WHATWG WebSocket API cannot express. */
function rawWebSocket({ host = '127.0.0.1', port = 8787, path, protocol, payload = null, timeoutMs = 8000 }) {
  return new Promise((resolve) => {
    const socket = netConnect(port, host);
    const state = { status: 0, bytes: Buffer.alloc(0), closeCode: null, closed: false };
    let buffer = Buffer.alloc(0);
    let upgraded = false;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      try { socket.destroy(); } catch {}
      resolve(state);
    };

    const frame = (data, opcode = 2) => {
      const len = data.length;
      let header;
      if (len < 126) {
        header = Buffer.from([0x80 | opcode, 0x80 | len]);
      } else if (len < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x80 | opcode;
        header[1] = 0x80 | 126;
        header.writeUInt16BE(len, 2);
      } else {
        header = Buffer.alloc(10);
        header[0] = 0x80 | opcode;
        header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(len), 2);
      }
      const mask = Buffer.from([1, 2, 3, 4]);
      const masked = Buffer.from(data);
      for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
      return Buffer.concat([header, mask, masked]);
    };

    const consume = () => {
      while (buffer.length >= 2) {
        const opcode = buffer[0] & 0x0f;
        let length = buffer[1] & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (buffer.length < 10) return;
          length = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        const masked = (buffer[1] & 0x80) !== 0;
        const maskOffset = masked ? 4 : 0;
        if (buffer.length < offset + maskOffset + length) return;
        let data = buffer.subarray(offset + maskOffset, offset + maskOffset + length);
        if (masked) {
          const mask = buffer.subarray(offset, offset + 4);
          data = Buffer.from(data);
          for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
        }
        buffer = buffer.subarray(offset + maskOffset + length);
        if (opcode === 1 || opcode === 2) state.bytes = Buffer.concat([state.bytes, data]);
        else if (opcode === 8) {
          state.closeCode = data.length >= 2 ? data.readUInt16BE(0) : 1005;
          state.closed = true;
          finish();
          return;
        } else if (opcode === 9) {
          try { socket.write(frame(data, 10)); } catch {}
        }
      }
    };

    socket.on('connect', () => {
      const lines = [
        `GET ${path} HTTP/1.1`,
        `Host: ${host}:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
        'Sec-WebSocket-Version: 13'
      ];
      if (protocol) lines.push(`Sec-WebSocket-Protocol: ${protocol}`);
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    });
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const end = buffer.indexOf('\r\n\r\n');
        if (end === -1) return;
        const head = buffer.subarray(0, end).toString('latin1');
        state.status = Number((/^HTTP\/1\.1 (\d{3})/.exec(head) || [])[1] || 0);
        buffer = buffer.subarray(end + 4);
        upgraded = true;
        if (state.status !== 101) { finish(); return; }
        if (payload && payload.length) socket.write(frame(payload));
      }
      consume();
    });
    socket.on('close', () => { state.closed = true; finish(); });
    socket.on('error', () => finish());
    setTimeout(() => { state.timedOut = true; finish(); }, timeoutMs);
  });
}

async function run() {
  const base = process.env.CVS_LOCAL_URL || 'http://127.0.0.1:8787';
  const wsBase = base.replace(/^http/, 'ws');
  const results = [];
  const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  };

  // 5. Wrong path returns the cover/404, not the API.
  const wrong = await fetch(`${base}/definitely-not-a-route`);
  const wrongBody = await wrong.text();
  check('wrong path returns the cover/404 page', wrong.status === 404 && /not found|It works/i.test(wrongBody), `${wrong.status} ${wrongBody.slice(0, 40)}`);
  const cover = await fetch(`${base}/`);
  const coverBody = await cover.text();
  check('cover site is served at /', cover.status === 200 && /It works/.test(coverBody), String(cover.status));

  // Subscription token path.
  const sub = await fetch(`${base}/sub/${TOKEN}`);
  const subBody = await sub.text();
  const subDecoded = Buffer.from(subBody.trim(), 'base64').toString('utf8');
  check('subscription token is served', sub.status === 200 && subDecoded.startsWith('vless://'), String(sub.status));
  const badSub = await fetch(`${base}/sub/${'X'.repeat(24)}`);
  check('unknown subscription token gets the 404 page', badSub.status === 404, String(badSub.status));

  // 1. TCP relay: DNS over TCP to 8.8.8.8:53, with a plain-HTTP fallback for
  // networks that block outbound port 53 (some CI runners do).
  const tcpQuery = dnsQuery('example.com');
  const tcpFrame = Buffer.alloc(2 + tcpQuery.length);
  tcpFrame[0] = (tcpQuery.length >> 8) & 0xff;
  tcpFrame[1] = tcpQuery.length & 0xff;
  tcpQuery.copy(tcpFrame, 2);
  const tcp = session(await connectWebSocket(`${wsBase}${PATH}`));
  tcp.socket.send(vlessHeader({ host: '8.8.8.8', port: 53, command: 1 }));
  tcp.socket.send(tcpFrame);
  let tcpOk = await waitFor(() => tcp.bytes.length > 2, 4000);
  let tcpVia = '8.8.8.8:53 DNS-over-TCP';
  if (!tcpOk) {
    tcp.socket.close();
    const http = session(await connectWebSocket(`${wsBase}${PATH}`));
    const host = 'neverssl.com';
    http.socket.send(vlessHeader({ host, port: 80, command: 1, type: 2 }));
    http.socket.send(Buffer.from(`GET / HTTP/1.0\r\nHost: ${host}\r\n\r\n`));
    tcpOk = await waitFor(() => http.bytes.length > 2, 6000);
    tcpVia = 'neverssl.com:80 HTTP (port 53 blocked?)';
    http.socket.close();
  }
  check('TCP relay returns the VLESS header and upstream data', tcpOk, tcpVia);

  // 2. UDP/53 through the mock DoH.
  const dns = session(await connectWebSocket(`${wsBase}${PATH}`));
  const query = dnsQuery('udp.example');
  dns.socket.send(vlessHeader({ host: '1.1.1.1', port: 53, command: 2 }));
  dns.socket.send(frame(query));
  const dnsOk = await waitFor(() => dns.bytes.length >= 2 + 2 + 12);
  const header = dns.bytes.subarray(0, 2);
  const length = dns.bytes.length >= 4 ? (dns.bytes[2] << 8) | dns.bytes[3] : 0;
  const answerId = dns.bytes.length >= 6 ? (dns.bytes[4] << 8) | dns.bytes[5] : -1;
  check(
    'UDP/53 DNS is answered through DoH',
    dnsOk && header[0] === 0 && header[1] === 0 && length > 12 && answerId === 0x1234,
    `header=${[...header]} length=${length} id=0x${answerId.toString(16)}`
  );
  dns.socket.close();

  // 2b. Trojan inbound is disabled on the edge since 1.13.1: retaining the
  // Trojan parser in the bundle made the script fail to instantiate on the
  // Workers runtime (every request answered 1101). The config compiler still
  // emits Trojan nodes (the panel warns), so the edge must refuse Trojan bytes
  // cleanly for both wire formats instead of crashing.
  const trojanTcp = session(await connectWebSocket(`${wsBase}${TROJAN_PATH}`));
  trojanTcp.socket.send(trojanHeader({ host: '8.8.8.8', port: 53, command: 1 }));
  const trojanTcpClosed = await waitFor(() => trojanTcp.closed);
  check(
    'Trojan CONNECT is refused (close 1008)',
    trojanTcpClosed && trojanTcp.closeCode === 1008,
    `close=${trojanTcp.closeCode} bytes=${trojanTcp.bytes.length}`
  );

  const trojanUdp = session(await connectWebSocket(`${wsBase}${TROJAN_PATH}`));
  trojanUdp.socket.send(trojanHeader({ host: '0.0.0.0', port: 0, command: 3 }));
  trojanUdp.socket.send(trojanUdpFrame('1.1.1.1', 53, dnsQuery('trojan.example')));
  const trojanUdpClosed = await waitFor(() => trojanUdp.closed);
  check(
    'Trojan UDP associate is refused (close 1008)',
    trojanUdpClosed && trojanUdp.closeCode === 1008,
    `close=${trojanUdp.closeCode} bytes=${trojanUdp.bytes.length}`
  );

  // 2c. Subrequest budget: 200 queries on one connection must fail *cleanly*
  // (close 1001), and a reconnect must get a fresh budget.
  const many = session(await connectWebSocket(`${wsBase}${PATH}`));
  many.socket.send(vlessHeader({ host: '1.1.1.1', port: 53, command: 2 }));
  for (let i = 0; i < 200; i++) {
    try {
      many.socket.send(frame(dnsQuery(`q${i}.budget.example`)));
    } catch {
      break; // the server closed while we were still writing
    }
  }
  const manyClosed = await waitFor(() => many.closed, 15000);
  check(
    '200 queries on one connection end with a clean 1001 close',
    manyClosed && many.closeCode === 1001 && many.bytes.length > 0,
    `close=${many.closeCode} bytes=${many.bytes.length}`
  );

  const reconnected = session(await connectWebSocket(`${wsBase}${PATH}`));
  const retryQuery = dnsQuery('after-reconnect.example');
  reconnected.socket.send(vlessHeader({ host: '1.1.1.1', port: 53, command: 2 }));
  reconnected.socket.send(frame(retryQuery));
  const reconnectOk = await waitFor(() => reconnected.bytes.length >= 4 + 12);
  const reconnectId = reconnected.bytes.length >= 6 ? (reconnected.bytes[4] << 8) | reconnected.bytes[5] : -1;
  check(
    'reconnect after the graceful close gets a fresh budget',
    reconnectOk && reconnectId === 0x1234,
    `${reconnected.bytes.length} bytes, id=0x${reconnectId.toString(16)}`
  );
  reconnected.socket.close();

  // 2d. Early data (?ed=) arrives in Sec-WebSocket-Protocol, before any frame.
  const earlyQuery = dnsQuery('early.example');
  const earlyFrame = Buffer.alloc(2 + earlyQuery.length);
  earlyFrame[0] = (earlyQuery.length >> 8) & 0xff;
  earlyFrame[1] = earlyQuery.length & 0xff;
  earlyQuery.copy(earlyFrame, 2);
  const earlyHeader = Buffer.concat([vlessHeader({ host: '8.8.8.8', port: 53, command: 1 }), earlyFrame]);
  const early = await rawWebSocket({ path: PATH, protocol: earlyHeader.toString('base64url') });
  check(
    'early data (Sec-WebSocket-Protocol) is decoded before the first frame',
    early.status === 101 && early.bytes.length > 2 && early.bytes[0] === 0 && early.bytes[1] === 0,
    `status=${early.status} bytes=${early.bytes.length}`
  );

  // 2e. Tunneled resolvers must never be Cloudflare-hosted.
  const xraySub = await fetch(`${base}/sub/${TOKEN}?format=xray`);
  const xrayProfile = await xraySub.json();
  const xrayBad = (xrayProfile.dns?.servers || []).filter((server) => isCloudflareResolver(server));
  check('Xray DoH resolvers are not Cloudflare-hosted', xrayBad.length === 0, xrayBad.join(', ') || 'ok');

  const singSub = await fetch(`${base}/sub/${TOKEN}?format=singbox`);
  const singProfile = await singSub.json();
  const remote = (singProfile.dns?.servers || []).find((server) => server.tag === 'remote');
  const singBad = remote && isCloudflareResolver(`https://${remote.server}${remote.path || ''}`);
  check('sing-box remote DoH resolver is not Cloudflare-hosted', !singBad, remote ? remote.server : 'missing');

  const clashSub = await fetch(`${base}/sub/${TOKEN}?format=clash`);
  const clashBody = await clashSub.text();
  const nameserver = /^  nameserver: \["([^"]+)"\]$/m.exec(clashBody);
  check(
    'Clash nameserver is not Cloudflare-hosted',
    Boolean(nameserver) && !isCloudflareResolver(nameserver[1]),
    nameserver ? nameserver[1] : 'missing'
  );

  // 3. UDP to another port is refused.
  const udp = session(await connectWebSocket(`${wsBase}${PATH}`));
  udp.socket.send(vlessHeader({ host: '1.1.1.1', port: 123, command: 2 }));
  udp.socket.send(frame(dnsQuery('nope.example')));
  const udpClosed = await waitFor(() => udp.closed);
  check('UDP to a non-53 port is refused', udpClosed && udp.closeCode === 1008, `close=${udp.closeCode}`);

  // 4. Bad UUID is refused.
  const bad = session(await connectWebSocket(`${wsBase}${PATH}`));
  const badHeader = Buffer.from(vlessHeader({ host: '8.8.8.8', port: 53 }));
  badHeader[1] ^= 0xff;
  bad.socket.send(badHeader);
  const badClosed = await waitFor(() => bad.closed);
  check('unknown UUID is refused', badClosed && bad.closeCode === 1008, `close=${bad.closeCode}`);

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  return failed.length === 0;
}

const mode = process.argv[2] || 'run';

if (mode === 'config') {
  const target = process.argv[3] || '/tmp/cvs-edge.json';
  writeFileSync(target, JSON.stringify(buildConfig(`http://127.0.0.1:${MOCK_DOH_PORT}/dns-query`), null, 2));
  console.log(`Wrote ${target}`);
  console.log(`path=${PATH}`);
  console.log(`uuid=${UUID}`);
  console.log(`token=${TOKEN}`);
  console.log(`tokenSha256=${createHash('sha256').update(TOKEN).digest('hex').slice(0, 16)}`);
} else {
  const server = await startMockDoh();
  try {
    const ok = await run();
    process.exitCode = ok ? 0 : 1;
  } finally {
    server.close();
    // Keep-alive sockets from workerd would otherwise keep Node alive.
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  }
  process.exit(process.exitCode || 0);
}
