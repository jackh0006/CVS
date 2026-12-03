// SPDX-License-Identifier: MIT
// Cloudflare WARP account registration and client config generation.
//
// WARP is a WireGuard tunnel to Cloudflare. These helpers build:
//   - standard WireGuard .conf files (direct WARP)
//   - AmneziaWG .conf files (WARP Pro / noise)
//   - sing-box profiles (direct WARP, and WARP -> HTTP/SOCKS exit)
//
// The WARP API registration is the same public endpoint used by wgcf/BPB.
// Private keys are returned to the panel KV only; the metadata API never
// exposes them.

const WARP_API = 'https://api.cloudflareclient.com/v0a4005/reg';

export const DEFAULT_ENDPOINTS = ['162.159.192.1:2408'];

export const DEFAULT_PRO = {
  jc: 5,
  jmin: 50,
  jmax: 100,
  s1: 0,
  s2: 0,
  h1: 1,
  h2: 2,
  h3: 3,
  h4: 4
};

export function defaultWarpSettings() {
  return {
    endpoints: [...DEFAULT_ENDPOINTS],
    dns: '1.1.1.1',
    mtu: 1280,
    keepalive: 25,
    pro: { ...DEFAULT_PRO }
  };
}

function b64urlToB64(value) {
  const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  return text + '='.repeat((4 - (text.length % 4)) % 4);
}

export function b64ToBytes(value) {
  try {
    const binary = atob(String(value || ''));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return new Uint8Array();
  }
}

export function parseEndpoint(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  let host = '';
  let portText = '';
  if (text.startsWith('[')) {
    const end = text.indexOf(']');
    if (end < 0 || text[end + 1] !== ':') return null;
    host = text.slice(1, end);
    portText = text.slice(end + 2);
  } else {
    const at = text.lastIndexOf(':');
    if (at <= 0) return null;
    host = text.slice(0, at);
    portText = text.slice(at + 1);
  }
  const port = Number(portText);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

function isDomain(host) {
  return !/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && !host.includes(':');
}

function validDns(value) {
  const text = String(value || '').trim();
  if (!text || text.includes(',') || /\s/.test(text)) return false;
  // IPv4, IPv6 or a DNS hostname. The generated configs use DoH with the
  // value as the server address, so a literal IP is strongly preferred.
  return /^[0-9a-fA-F:.]+$/.test(text) || /^[A-Za-z0-9.-]+$/.test(text);
}

export function normalizeWarpSettings(input = {}) {
  const base = defaultWarpSettings();
  const rawEndpoints = Array.isArray(input.endpoints)
    ? input.endpoints
    : String(input.endpoints || '').split(/\r?\n/);
  const endpoints = [];
  for (const raw of rawEndpoints) {
    const parsed = parseEndpoint(raw);
    if (parsed) endpoints.push(String(raw).trim());
    if (endpoints.length >= 16) break;
  }
  if (!endpoints.length) endpoints.push(...base.endpoints);

  const dns = validDns(input.dns) ? String(input.dns).trim() : base.dns;
  const mtu = Math.min(1420, Math.max(1280, Number(input.mtu) || base.mtu));
  const keepalive = Math.min(120, Math.max(0, Number(input.keepalive) || base.keepalive));
  const proInput = input.pro && typeof input.pro === 'object' ? input.pro : {};
  const pro = {
    jc: Math.min(128, Math.max(0, Number(proInput.jc) || base.pro.jc)),
    jmin: Math.min(1280, Math.max(0, Number(proInput.jmin) || base.pro.jmin)),
    jmax: Math.min(1280, Math.max(0, Number(proInput.jmax) || base.pro.jmax)),
    s1: Math.min(1280, Math.max(0, Number(proInput.s1) || base.pro.s1)),
    s2: Math.min(1280, Math.max(0, Number(proInput.s2) || base.pro.s2)),
    h1: Math.min(4, Math.max(1, Number(proInput.h1) || base.pro.h1)),
    h2: Math.min(4, Math.max(1, Number(proInput.h2) || base.pro.h2)),
    h3: Math.min(4, Math.max(1, Number(proInput.h3) || base.pro.h3)),
    h4: Math.min(4, Math.max(1, Number(proInput.h4) || base.pro.h4))
  };
  return { endpoints, dns, mtu, keepalive, pro };
}

export function publicWarpSettings(settings) {
  const value = normalizeWarpSettings(settings);
  return {
    endpoints: value.endpoints,
    dns: value.dns,
    mtu: value.mtu,
    keepalive: value.keepalive,
    pro: value.pro
  };
}

function normalizeIpv6(value) {
  const text = String(value || '').trim();
  if (!text) throw new Error('WARP did not return an IPv6 address.');
  return text.includes('/') ? text : `${text}/128`;
}

export async function createWarpAccount(fetchImpl = fetch) {
  if (!globalThis.crypto?.subtle) throw new Error('WebCrypto is unavailable.');
  const keyPair = await globalThis.crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
  const pubJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const publicKey = b64urlToB64(pubJwk.x);
  const privateKey = b64urlToB64(privJwk.d);
  if (!publicKey || !privateKey) throw new Error('Could not export the X25519 key pair.');

  const response = await fetchImpl(WARP_API, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'insomnia/13.0.2'
    },
    body: JSON.stringify({
      install_id: '',
      fcm_token: '',
      tos: new Date().toISOString(),
      type: 'Android',
      model: 'PC',
      locale: 'en_US',
      warp_enabled: true,
      key: publicKey
    })
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`WARP registration failed (${response.status}): ${text.slice(0, 300)}`);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('WARP registration returned invalid JSON.');
  }
  const config = data?.config;
  const peer = config?.peers?.[0];
  if (!config || !peer?.public_key || !config?.interface?.addresses?.v6) {
    throw new Error('WARP registration response is missing config fields.');
  }
  return {
    id: globalThis.crypto.randomUUID(),
    privateKey,
    peerPublicKey: peer.public_key,
    ipv6: normalizeIpv6(config.interface.addresses.v6),
    reserved: String(config.client_id || ''),
    createdAt: new Date().toISOString()
  };
}

export function buildWarpConf(account, endpoint, settings, pro = false) {
  const value = normalizeWarpSettings(settings);
  const lines = [
    '[Interface]',
    `PrivateKey = ${account.privateKey}`,
    `Address = 172.16.0.2/32, ${normalizeIpv6(account.ipv6)}`,
    `DNS = ${value.dns}`,
    `MTU = ${value.mtu}`
  ];
  if (pro) {
    lines.push(
      `Jc = ${value.pro.jc}`,
      `Jmin = ${value.pro.jmin}`,
      `Jmax = ${value.pro.jmax}`,
      `S1 = ${value.pro.s1}`,
      `S2 = ${value.pro.s2}`,
      `H1 = ${value.pro.h1}`,
      `H2 = ${value.pro.h2}`,
      `H3 = ${value.pro.h3}`,
      `H4 = ${value.pro.h4}`
    );
  }
  lines.push(
    '',
    '[Peer]',
    `PublicKey = ${account.peerPublicKey}`,
    'AllowedIPs = 0.0.0.0/0, ::/0',
    `Endpoint = ${String(endpoint).trim()}`,
    `PersistentKeepalive = ${value.keepalive}`,
    ''
  );
  return lines.join('\n');
}

function warpOutbound(account, endpoint, settings, index, options = {}) {
  const parsed = parseEndpoint(endpoint);
  if (!parsed) throw new Error(`Invalid WARP endpoint: ${endpoint}`);
  const reserved = b64ToBytes(account.reserved);
  const peerHost = options.host || parsed.host;
  const peerPort = options.port || parsed.port;
  return {
    type: 'wireguard',
    tag: options.tag || `warp-${index + 1}`,
    address: ['172.16.0.2/32', normalizeIpv6(account.ipv6)],
    private_key: account.privateKey,
    mtu: settings.mtu,
    ...(options.detour ? { detour: options.detour } : {}),
    ...(isDomain(peerHost) ? { domain_resolver: 'dns-bootstrap' } : {}),
    peers: [{
      address: peerHost,
      port: peerPort,
      public_key: account.peerPublicKey,
      ...(reserved.length ? { reserved: Array.from(reserved) } : {}),
      allowed_ips: ['0.0.0.0/0', '::/0'],
      persistent_keepalive_interval: settings.keepalive
    }]
  };
}

export function buildWarpSingbox(account, endpoints, settingsInput, exit = null) {
  const settings = normalizeWarpSettings(settingsInput);
  const list = (Array.isArray(endpoints) ? endpoints : [])
    .map((endpoint) => String(endpoint).trim())
    .filter((endpoint) => parseEndpoint(endpoint));
  if (!list.length) throw new Error('At least one valid WARP endpoint is required.');

  // sing-box 1.13 moved WireGuard to the top-level `endpoints` array. A
  // selector/urltest outbound references the endpoint tags.
  const warpEndpoints = list.map((endpoint, index) => warpOutbound(account, endpoint, settings, index));
  const warpSelector = warpEndpoints.length === 1
    ? { type: 'selector', tag: 'warp', outbounds: ['warp-1'], default: 'warp-1' }
    : {
        type: 'urltest',
        tag: 'warp',
        outbounds: warpEndpoints.map((endpoint) => endpoint.tag),
        interval: '30s',
        idle_timeout: '60s',
        url: 'https://www.gstatic.com/generate_204'
      };

  const exitOutbound = exit
    ? {
        type: exit.type === 'socks5' ? 'socks' : 'http',
        tag: 'exit',
        server: exit.host,
        server_port: exit.port,
        ...(exit.username ? { username: exit.username } : {}),
        ...(exit.password ? { password: exit.password } : {}),
        ...(exit.type === 'socks5' ? { version: '5' } : {}),
        detour: 'warp',
        domain_resolver: 'dns-warp'
      }
    : null;

  const dnsServers = [
    { type: 'local', tag: 'dns-bootstrap' },
    { type: 'https', tag: 'dns-warp', server: settings.dns, detour: 'warp' },
    ...(exitOutbound ? [{ type: 'https', tag: 'dns-exit', server: settings.dns, detour: 'exit' }] : [])
  ];

  return {
    log: { level: 'warn' },
    dns: {
      servers: dnsServers,
      final: exitOutbound ? 'dns-exit' : 'dns-warp',
      strategy: 'prefer_ipv4'
    },
    inbounds: [
      {
        type: 'tun',
        tag: 'tun-in',
        address: ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'],
        mtu: 9000,
        auto_route: true,
        strict_route: true,
        stack: 'mixed'
      },
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '0.0.0.0',
        listen_port: 1080
      }
    ],
    endpoints: warpEndpoints,
    outbounds: [
      warpSelector,
      ...(exitOutbound ? [exitOutbound] : []),
      { type: 'direct', tag: 'direct' },
      { type: 'block', tag: 'block' }
    ],
    route: {
      rules: [
        { network: 'udp', outbound: 'block' }
      ],
      final: exitOutbound ? 'exit' : 'warp',
      auto_detect_interface: true,
      default_domain_resolver: exitOutbound ? 'dns-exit' : 'dns-warp'
    }
  };
}

/**
 * WARP-on-WARP (WoW): the inner WARP handshake is carried by an outer WARP
 * tunnel to a foreign Cloudflare endpoint. Requires two WARP accounts.
 * This is sing-box-only; a normal WireGuard .conf cannot express it.
 */
export function buildWarpWowSingbox(accounts, endpoints, settingsInput, exit = null) {
  if (!Array.isArray(accounts) || accounts.length < 2) {
    throw new Error('Two WARP accounts are required for WARP-on-WARP.');
  }
  const settings = normalizeWarpSettings(settingsInput);
  const first = (Array.isArray(endpoints) ? endpoints : [])
    .map((endpoint) => String(endpoint).trim())
    .find((endpoint) => parseEndpoint(endpoint));
  if (!first) throw new Error('At least one valid WARP endpoint is required.');

  const outer = warpOutbound(accounts[0], first, settings, 0, { tag: 'warp-outer' });
  const inner = warpOutbound(accounts[1], '162.159.192.1:2408', settings, 0, {
    tag: 'wow-inner',
    detour: 'warp-outer'
  });

  const exitOutbound = exit
    ? {
        type: exit.type === 'socks5' ? 'socks' : 'http',
        tag: 'exit',
        server: exit.host,
        server_port: exit.port,
        ...(exit.username ? { username: exit.username } : {}),
        ...(exit.password ? { password: exit.password } : {}),
        ...(exit.type === 'socks5' ? { version: '5' } : {}),
        detour: 'wow',
        domain_resolver: 'dns-wow'
      }
    : null;

  const dnsServers = [
    { type: 'local', tag: 'dns-bootstrap' },
    { type: 'https', tag: 'dns-wow', server: settings.dns, detour: 'wow' },
    ...(exitOutbound ? [{ type: 'https', tag: 'dns-exit', server: settings.dns, detour: 'exit' }] : [])
  ];

  return {
    log: { level: 'warn' },
    dns: {
      servers: dnsServers,
      final: exitOutbound ? 'dns-exit' : 'dns-wow',
      strategy: 'prefer_ipv4'
    },
    inbounds: [
      {
        type: 'tun',
        tag: 'tun-in',
        address: ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'],
        mtu: 9000,
        auto_route: true,
        strict_route: true,
        stack: 'mixed'
      },
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '0.0.0.0',
        listen_port: 1080
      }
    ],
    endpoints: [outer, inner],
    outbounds: [
      { type: 'selector', tag: 'wow', outbounds: ['wow-inner'], default: 'wow-inner' },
      ...(exitOutbound ? [exitOutbound] : []),
      { type: 'direct', tag: 'direct' },
      { type: 'block', tag: 'block' }
    ],
    route: {
      rules: [{ network: 'udp', outbound: 'block' }],
      final: exitOutbound ? 'exit' : 'wow',
      auto_detect_interface: true,
      default_domain_resolver: exitOutbound ? 'dns-exit' : 'dns-wow'
    }
  };
}
