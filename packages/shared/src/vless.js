// SPDX-License-Identifier: MIT
/**
 * VLESS inbound parser (TCP command only).
 *
 * Wire format (client -> server):
 *   1  version (0)
 *   16 UUID
 *   1  addon length
 *   n  addons
 *   1  command (1 = TCP, 2 = UDP)
 *   2  port (big endian)
 *   1  address type (1 = IPv4, 2 = domain, 3 = IPv6)
 *   v  address
 *   .. payload
 *
 * The response header is two zero bytes (version 0, addon length 0).
 */

import { formatIPv6 } from './cf-ranges.js';

export const VLESS_VERSION = 0;
export const CMD_TCP = 1;
export const CMD_UDP = 2;

export function uuidToBytes(uuid) {
  if (typeof uuid !== 'string') return null;
  const hex = uuid.replace(/-/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) return null;
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToUuid(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 16) return null;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isValidUuid(value) {
  return uuidToBytes(value) !== null;
}

export function constantTimeEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * @param {Uint8Array} buffer
 * @param {string[]} uuids
 * @returns {{status:'need-more'|'ok'|'error', reason?:string, needed?:number, version?:number,
 *   command?:number, port?:number, host?:string, addressType?:number,
 *   headerLength?:number, payload?:Uint8Array}}
 */
export function parseVlessHeader(buffer, uuids) {
  if (!(buffer instanceof Uint8Array)) return { status: 'error', reason: 'not-bytes' };
  if (buffer.length < 18) return { status: 'need-more', needed: 18 };

  if (buffer[0] !== VLESS_VERSION) return { status: 'error', reason: 'version' };

  const incomingUuid = buffer.subarray(1, 17);
  let authenticated = false;
  for (const uuid of uuids || []) {
    const expected = uuidToBytes(uuid);
    if (expected && constantTimeEqual(incomingUuid, expected)) {
      authenticated = true;
      break;
    }
  }
  if (!authenticated) return { status: 'error', reason: 'auth' };

  const addonLength = buffer[17];
  if (addonLength > 512) return { status: 'error', reason: 'addons-too-large' };

  const commandIndex = 18 + addonLength;
  if (buffer.length < commandIndex + 4) {
    return { status: 'need-more', needed: commandIndex + 4 };
  }

  const command = buffer[commandIndex];
  if (command !== CMD_TCP) {
    return { status: 'error', reason: command === CMD_UDP ? 'udp-unsupported' : 'command' };
  }

  const port = (buffer[commandIndex + 1] << 8) | buffer[commandIndex + 2];
  if (port < 1 || port > 65535) return { status: 'error', reason: 'port' };

  const addressType = buffer[commandIndex + 3];
  const addressStart = commandIndex + 4;
  let host = '';
  let addressLength = 0;

  if (addressType === 1) {
    if (buffer.length < addressStart + 4) return { status: 'need-more', needed: addressStart + 4 };
    host = `${buffer[addressStart]}.${buffer[addressStart + 1]}.${buffer[addressStart + 2]}.${buffer[addressStart + 3]}`;
    addressLength = 4;
  } else if (addressType === 2) {
    if (buffer.length < addressStart + 1) return { status: 'need-more', needed: addressStart + 1 };
    const length = buffer[addressStart];
    if (length < 1) return { status: 'error', reason: 'domain-length' };
    if (buffer.length < addressStart + 1 + length) {
      return { status: 'need-more', needed: addressStart + 1 + length };
    }
    host = new TextDecoder().decode(buffer.subarray(addressStart + 1, addressStart + 1 + length));
    addressLength = 1 + length;
    if (host.includes('\u0000') || /[\s/]/.test(host)) {
      return { status: 'error', reason: 'domain-invalid' };
    }
  } else if (addressType === 3) {
    if (buffer.length < addressStart + 16) return { status: 'need-more', needed: addressStart + 16 };
    host = formatIPv6(buffer.subarray(addressStart, addressStart + 16));
    addressLength = 16;
  } else {
    return { status: 'error', reason: 'address-type' };
  }

  const headerLength = addressStart + addressLength;
  return {
    status: 'ok',
    version: VLESS_VERSION,
    command,
    port,
    host,
    addressType,
    headerLength,
    payload: buffer.subarray(headerLength)
  };
}

/**
 * Two zero bytes (version 0, addon length 0), built on first use. A module-level
 * typed array here makes the Workers runtime fail to start any script that
 * imports this module and grows past a few tens of kilobytes ("error code:
 * 1101", no logs), so keep module scope allocation-free.
 */
let header = null;
export function vlessResponseHeader() {
  if (!header) header = new Uint8Array([0, 0]);
  return header;
}
