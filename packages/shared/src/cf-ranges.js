// SPDX-License-Identifier: MIT
/**
 * IP helpers used by both planes.
 * Cloudflare ranges: https://www.cloudflare.com/ips/ (refreshed 2026-11).
 * Workers refuse outbound TCP to these ranges, so the edge uses an upstream
 * relay for Cloudflare-hosted destinations when one is configured.
 */

export const CF_V4 = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22'
];

export const CF_V6 = [
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32'
];

const PRIVATE_V4 = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
  '255.255.255.255/32'
];

const PRIVATE_V6 = [
  '::/128',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
  'ff00::/8',
  '2001:db8::/32'
];

const V4_CACHE = new Map();
const V6_CACHE = new Map();

export function parseIPv4(value) {
  if (typeof value !== 'string') return null;
  const parts = value.trim().split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    out = out * 256 + n;
  }
  return out >>> 0;
}

function v4Cidr(cidr) {
  let entry = V4_CACHE.get(cidr);
  if (entry) return entry;
  const [base, bitsRaw] = cidr.split('/');
  const bits = Number(bitsRaw);
  const baseInt = parseIPv4(base);
  if (baseInt === null || !Number.isInteger(bits) || bits < 0 || bits > 32) {
    entry = null;
  } else {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    entry = { base: (baseInt & mask) >>> 0, mask };
  }
  V4_CACHE.set(cidr, entry);
  return entry;
}

export function parseIPv6(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);
  if (!text.includes(':')) return null;

  const halves = text.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (chunk) => {
    if (!chunk) return [];
    const parts = chunk.split(':');
    const groups = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.includes('.')) {
        if (i !== parts.length - 1) return null;
        const v4 = parseIPv4(part);
        if (v4 === null) return null;
        groups.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return null;
        groups.push(parseInt(part, 16));
      }
    }
    return groups;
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

function v6Cidr(cidr) {
  let entry = V6_CACHE.get(cidr);
  if (entry) return entry;
  const [base, bitsRaw] = cidr.split('/');
  const bits = Number(bitsRaw);
  const bytes = parseIPv6(base);
  if (!bytes || !Number.isInteger(bits) || bits < 0 || bits > 128) {
    entry = null;
  } else {
    entry = { bytes, bits };
  }
  V6_CACHE.set(cidr, entry);
  return entry;
}

function v4InCidr(ipInt, cidr) {
  const entry = v4Cidr(cidr);
  if (!entry) return false;
  return ((ipInt & entry.mask) >>> 0) === entry.base;
}

function v6InCidr(ipBytes, cidr) {
  const entry = v6Cidr(cidr);
  if (!entry) return false;
  const fullBytes = entry.bits >> 3;
  for (let i = 0; i < fullBytes; i++) {
    if (ipBytes[i] !== entry.bytes[i]) return false;
  }
  const rest = entry.bits & 7;
  if (rest === 0) return true;
  const mask = 0xff << (8 - rest);
  return (ipBytes[fullBytes] & mask) === (entry.bytes[fullBytes] & mask);
}

export function isIPv4(value) {
  return parseIPv4(value) !== null;
}

export function isIPv6(value) {
  return parseIPv6(value) !== null;
}

export function isIpLiteral(value) {
  return isIPv4(value) || isIPv6(value);
}

export function isCfIp(value) {
  const v4 = parseIPv4(value);
  if (v4 !== null) return CF_V4.some((cidr) => v4InCidr(v4, cidr));
  const v6 = parseIPv6(value);
  if (v6) return CF_V6.some((cidr) => v6InCidr(v6, cidr));
  return false;
}

export function isPrivateIp(value) {
  const v4 = parseIPv4(value);
  if (v4 !== null) return PRIVATE_V4.some((cidr) => v4InCidr(v4, cidr));
  const v6 = parseIPv6(value);
  if (v6) {
    if (PRIVATE_V6.some((cidr) => v6InCidr(v6, cidr))) return true;
    // IPv4-mapped ::ffff:0:0/96
    const mapped = v6InCidr(v6, '::ffff:0:0/96');
    if (mapped) {
      const v4mapped = (v6[12] * 0x1000000 + v6[13] * 0x10000 + v6[14] * 0x100 + v6[15]) >>> 0;
      return PRIVATE_V4.some((cidr) => v4InCidr(v4mapped, cidr));
    }
  }
  return false;
}

/**
 * True when a relay must refuse to dial this destination: loopback, private,
 * link-local, multicast, cloud metadata (169.254.169.254) and the NAT64 /
 * IPv4-mapped encodings of those addresses. Hostnames are not resolved here;
 * Workers refuse private targets on the socket anyway, and NAT64 resolution
 * re-checks the answer before dialing.
 */
export function isBlockedDestination(value) {
  const host = String(value || '').trim();
  if (!isIpLiteral(host)) return false;
  if (isPrivateIp(host)) return true;
  const v6 = parseIPv6(host);
  if (!v6) return false;
  // NAT64 well-known prefix 64:ff9b::/96.
  if (v6[0] !== 0 || v6[1] !== 0x64 || v6[2] !== 0xff || v6[3] !== 0x9b) return false;
  for (let i = 4; i < 12; i++) if (v6[i] !== 0) return false;
  const embedded = (v6[12] * 0x1000000 + v6[13] * 0x10000 + v6[14] * 0x100 + v6[15]) >>> 0;
  return PRIVATE_V4.some((cidr) => v4InCidr(embedded, cidr));
}

export function formatIPv6(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 16) {
    throw new TypeError('formatIPv6 expects 16 bytes');
  }
  let allZeroPrefix = true;
  for (let i = 0; i < 10; i++) if (bytes[i] !== 0) { allZeroPrefix = false; break; }
  if (allZeroPrefix && bytes[10] === 0xff && bytes[11] === 0xff) {
    return `::ffff:${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`;
  }
  const groups = [];
  for (let i = 0; i < 8; i++) {
    groups.push(((bytes[i * 2] << 8) | bytes[i * 2 + 1]).toString(16));
  }
  return groups.join(':');
}

export function isValidHostname(value) {
  if (typeof value !== 'string') return false;
  const host = value.trim();
  if (host.length < 1 || host.length > 253) return false;
  if (host.endsWith('.')) return false;
  if (host.includes('..')) return false;
  if (isIpLiteral(host)) return false;
  const labels = host.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length < 1 || label.length > 63) return false;
    if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(label)) return false;
  }
  return true;
}

export const BLOCKED_TCP_PORTS = new Set([0, 25]);
