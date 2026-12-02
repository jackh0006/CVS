// SPDX-License-Identifier: MIT
/**
 * Trojan request parsing (Workers-safe).
 *
 * Trojan authenticates with hex(SHA-224(password)) as the first 56 bytes of
 * the stream. WebCrypto has no SHA-224, so a small FIPS 180-4 implementation
 * lives here. `tests/network.test.js` cross-checks it against Node's
 * crypto module, and the edge bundles this file unchanged.
 *
 * Request:
 *   hex(SHA224(password)) CRLF
 *   CMD CRLF                       (1 = CONNECT, 3 = UDP associate)
 *   ATYP ADDR PORT CRLF
 *   payload
 */

import { constantTimeEqual } from './vless.js';
import { formatIPv6 } from './cf-ranges.js';

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

const H224 = new Uint32Array([
  0xc1059ed8, 0x367cd507, 0x3070dd17, 0xf70e5939, 0xffc00b31, 0x68581511, 0x64f98fa7, 0xbefa4fa4
]);

function rotr(value, bits) {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha224(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const bitLength = input.length * 8;
  const paddedLength = (((input.length + 8) >> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(input);
  padded[input.length] = 0x80;
  // 64-bit big-endian length. JavaScript numbers cannot exceed 2^53 bits of
  // input anyway, so the high word is always derivable without BigInt.
  const high = Math.floor(bitLength / 0x100000000);
  const low = bitLength >>> 0;
  padded[paddedLength - 8] = (high >>> 24) & 0xff;
  padded[paddedLength - 7] = (high >>> 16) & 0xff;
  padded[paddedLength - 6] = (high >>> 8) & 0xff;
  padded[paddedLength - 5] = high & 0xff;
  padded[paddedLength - 4] = (low >>> 24) & 0xff;
  padded[paddedLength - 3] = (low >>> 16) & 0xff;
  padded[paddedLength - 2] = (low >>> 8) & 0xff;
  padded[paddedLength - 1] = low & 0xff;

  // `Uint32Array.from` is not available in the Workers runtime: using it makes
  // the whole Worker fail to start with an opaque "error code: 1101".
  const h = new Uint32Array(H224);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const at = offset + i * 4;
      w[i] = ((padded[at] << 24) | (padded[at + 1] << 16) | (padded[at + 2] << 8) | padded[at + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h[0]; let b = h[1]; let c = h[2]; let d = h[3];
    let e = h[4]; let f = h[5]; let g = h[6]; let hh = h[7];

    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  const out = new Uint8Array(28);
  for (let i = 0; i < 7; i++) {
    out[i * 4] = (h[i] >>> 24) & 0xff;
    out[i * 4 + 1] = (h[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (h[i] >>> 8) & 0xff;
    out[i * 4 + 3] = h[i] & 0xff;
  }
  return out;
}

export function sha224Hex(value) {
  const text = new TextEncoder().encode(String(value));
  let hex = '';
  for (const byte of sha224(text)) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

export const TROJAN_DIGEST_LENGTH = 56;

export function parseTrojan(buffer, password) {
  if (!password) return { status: 'bad', reason: 'no-password' };
  if (!(buffer instanceof Uint8Array) || buffer.length < 60) return { status: 'more' };
  const expected = new TextEncoder().encode(sha224Hex(password));
  if (!constantTimeEqual(buffer.subarray(0, TROJAN_DIGEST_LENGTH), expected)) {
    return { status: 'bad', reason: 'auth' };
  }
  if (buffer[56] !== 13 || buffer[57] !== 10) return { status: 'bad', reason: 'delimiter' };
  const command = buffer[58];
  if (command !== 1 && command !== 3) return { status: 'bad', reason: 'command' };

  let offset = 60;
  const type = buffer[59];
  let length;
  if (type === 1) length = 4;
  else if (type === 4) length = 16;
  else if (type === 3) {
    if (buffer.length <= offset) return { status: 'more' };
    length = buffer[offset++];
    if (!length) return { status: 'bad', reason: 'address' };
  } else return { status: 'bad', reason: 'address' };

  const end = offset + length;
  if (buffer.length < end + 4) return { status: 'more' };
  const address = buffer.subarray(offset, end);
  let host;
  if (type === 1) host = address.join('.');
  else if (type === 4) host = formatIPv6(address);
  else host = new TextDecoder().decode(address);
  const port = buffer[end] * 256 + buffer[end + 1];
  if (port > 65535 || /[\s/\u0000]/.test(host)) return { status: 'bad', reason: 'address' };
  if (buffer[end + 2] !== 13 || buffer[end + 3] !== 10) return { status: 'bad', reason: 'delimiter' };
  return {
    status: 'ok',
    udp: command === 3,
    host,
    port,
    payload: buffer.subarray(end + 4)
  };
}

/**
 * Trojan UDP packet: ATYP ADDR PORT LENGTH CRLF PAYLOAD.
 * Used for the DNS-over-53 path only.
 */
export function parseTrojanUdpFrame(buffer) {
  if (!(buffer instanceof Uint8Array) || buffer.length < 5) return { status: 'more' };
  const type = buffer[0];
  let offset = 1;
  let length;
  if (type === 1) length = 4;
  else if (type === 4) length = 16;
  else if (type === 3) {
    if (buffer.length <= offset) return { status: 'more' };
    length = buffer[offset++];
    if (!length) return { status: 'bad', reason: 'address' };
  } else return { status: 'bad', reason: 'address' };
  const end = offset + length;
  if (buffer.length < end + 4) return { status: 'more' };
  const address = buffer.subarray(offset, end);
  let host;
  if (type === 1) host = address.join('.');
  else if (type === 4) host = formatIPv6(address);
  else host = new TextDecoder().decode(address);
  const port = buffer[end] * 256 + buffer[end + 1];
  const size = buffer[end + 2] * 256 + buffer[end + 3];
  if (buffer.length < end + 6 + size) return { status: 'more' };
  if (buffer[end + 4] !== 13 || buffer[end + 5] !== 10) return { status: 'bad', reason: 'delimiter' };
  return {
    status: 'ok',
    host,
    port,
    payload: buffer.subarray(end + 6, end + 6 + size),
    frameLength: end + 6 + size
  };
}

export function buildTrojanUdpFrame(host, port, payload) {
  let addressType;
  let address;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    addressType = 1;
    // `Uint8Array.from` is not available in the Workers runtime: using it makes
    // the whole Worker fail to start with an opaque "error code: 1101".
    const parts = host.split('.');
    address = new Uint8Array(4);
    for (let i = 0; i < 4; i++) address[i] = Number(parts[i]) & 0xff;
  } else if (host.includes(':')) {
    addressType = 4;
    address = new Uint8Array(16);
    const groups = host.split(':');
    for (let i = 0; i < 8 && i < groups.length; i++) {
      const value = parseInt(groups[i] || '0', 16) || 0;
      address[i * 2] = (value >>> 8) & 0xff;
      address[i * 2 + 1] = value & 0xff;
    }
  } else {
    addressType = 3;
    const name = new TextEncoder().encode(host);
    address = new Uint8Array(name.length + 1);
    address[0] = name.length;
    address.set(name, 1);
  }
  const out = new Uint8Array(1 + address.length + 2 + 2 + 2 + payload.length);
  let at = 0;
  out[at++] = addressType;
  out.set(address, at);
  at += address.length;
  out[at++] = (port >>> 8) & 0xff;
  out[at++] = port & 0xff;
  out[at++] = (payload.length >>> 8) & 0xff;
  out[at++] = payload.length & 0xff;
  out[at++] = 13;
  out[at++] = 10;
  out.set(payload, at);
  return out;
}
