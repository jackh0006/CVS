// SPDX-License-Identifier: MIT
/**
 * Which DNS resolvers may be used *through* the tunnel.
 *
 * A Worker cannot open a TCP connection to a Cloudflare IP range. If a client
 * profile resolves names by sending DoH through the tunnel to `1.1.1.1`,
 * `1.0.0.1` or `cloudflare-dns.com`, the edge cannot reach it and every new
 * name fails. Tunneled resolvers must therefore be non-Cloudflare. A
 * Cloudflare-hosted resolver is still fine for **direct** bootstrap (the
 * client resolving the proxy endpoint before the tunnel exists).
 */

import { isCfIp } from './cf-ranges.js';

export const CLOUDFLARE_RESOLVER_HOSTS = [
  'cloudflare-dns.com',
  'one.one.one.one',
  '1dot1dot1dot1.cloudflare-dns.com',
  'mozilla.cloudflare-dns.com',
  'security.cloudflare-dns.com',
  'family.cloudflare-dns.com'
];

export const CLOUDFLARE_RESOLVER_IPS = [
  '1.1.1.1',
  '1.0.0.1',
  '2606:4700:4700::1111',
  '2606:4700:4700::1001',
  '2606:4700:4700::64',
  '2606:4700:4700::6400'
];

/** Resolvers safe to reach through the tunnel (no Cloudflare address). */
export const TUNNEL_DOH_SERVERS = [
  'https://8.8.8.8/dns-query',
  'https://9.9.9.9/dns-query'
];

export function resolverHost(url) {
  try {
    return new URL(String(url)).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return '';
  }
}

export function isCloudflareResolver(url) {
  const host = resolverHost(url);
  if (!host) return false;
  if (isCfIp(host)) return true;
  if (CLOUDFLARE_RESOLVER_IPS.includes(host)) return true;
  if (CLOUDFLARE_RESOLVER_HOSTS.includes(host)) return true;
  return host.endsWith('.cloudflare-dns.com');
}

function isSameHostAsEdge(url, settings) {
  const host = resolverHost(url);
  return Boolean(host) && host === String(settings.edgeHost || '').toLowerCase();
}

/**
 * Resolver list for DoH that is sent **through** the tunnel.
 *
 * The operator's custom resolver is used only when it is HTTPS, is not the
 * edge itself (that would loop through the relay answering the query) and is
 * not Cloudflare-hosted (the edge cannot dial it). Non-Cloudflare public DoH
 * resolvers are appended as fallbacks.
 */
export function tunnelDnsServers(settings = {}) {
  const custom = typeof settings.remoteDns === 'string' ? settings.remoteDns.trim() : '';
  const servers = [];
  if (/^https:\/\//i.test(custom) && !isCloudflareResolver(custom) && !isSameHostAsEdge(custom, settings)) {
    servers.push(custom);
  }
  for (const url of TUNNEL_DOH_SERVERS) {
    if (!servers.includes(url)) servers.push(url);
  }
  return servers;
}
