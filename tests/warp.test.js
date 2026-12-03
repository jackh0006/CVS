// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWarpConf,
  buildWarpSingbox,
  buildWarpWowSingbox,
  createWarpAccount,
  defaultWarpSettings,
  normalizeWarpSettings
} from '../packages/shared/src/warp.js';
import { zipStore } from '../packages/shared/src/zip.js';

const account = {
  privateKey: 'priv-key',
  peerPublicKey: 'peer-key',
  ipv6: '2606:4700:110:8a55::1/128',
  reserved: 'AAAA',
  createdAt: '2026-12-03T00:00:00.000Z'
};

test('WARP settings clamp and keep safe defaults', () => {
  const settings = normalizeWarpSettings({
    endpoints: ['162.159.192.1:2408', 'bad', '[2606:4700::1]:939'],
    dns: '1.1.1.1',
    mtu: 9999,
    keepalive: -5,
    pro: { jc: 0, jmin: 1, jmax: 9999, h1: 0, h4: 9 }
  });
  assert.deepEqual(settings.endpoints, ['162.159.192.1:2408', '[2606:4700::1]:939']);
  assert.equal(settings.mtu, 1420);
  assert.equal(settings.keepalive, 0);
  assert.equal(settings.pro.jc, 5, '0 falls back to the default');
  assert.equal(settings.pro.jmax, 1280);
  assert.equal(settings.pro.h1, 1);
  assert.equal(settings.pro.h4, 4);
});

test('standard and Amnezia WARP .conf files contain the right fields', () => {
  const settings = defaultWarpSettings();
  const conf = buildWarpConf(account, '162.159.192.1:2408', settings, false);
  assert.match(conf, /^\[Interface\]/);
  assert.match(conf, /PrivateKey = priv-key/);
  assert.match(conf, /Address = 172\.16\.0\.2\/32, 2606:4700:110:8a55::1\/128/);
  assert.match(conf, /Endpoint = 162\.159\.192\.1:2408/);
  assert.doesNotMatch(conf, /^Jc = /m);
  const pro = buildWarpConf(account, '162.159.192.1:2408', settings, true);
  assert.match(pro, /^Jc = 5$/m);
  assert.match(pro, /^H1 = 1$/m);
  assert.match(pro, /^H4 = 4$/m);
});

test('sing-box WARP direct and proxy-exit profiles are valid shapes', () => {
  const settings = defaultWarpSettings();
  const direct = buildWarpSingbox(account, settings.endpoints, settings, null);
  assert.equal(direct.route.final, 'warp');
  assert.equal(direct.dns.final, 'dns-warp');
  assert.equal(direct.endpoints[0].type, 'wireguard');
  assert.equal(direct.endpoints[0].peers[0].public_key, 'peer-key');
  assert.deepEqual(direct.route.rules, [{ network: 'udp', outbound: 'block' }]);

  const chain = buildWarpSingbox(account, settings.endpoints, settings, {
    type: 'socks5', host: '127.0.0.1', port: 1080, username: 'u', password: 'p'
  });
  assert.equal(chain.route.final, 'exit');
  assert.equal(chain.dns.final, 'dns-exit');
  const exit = chain.outbounds.find((outbound) => outbound.tag === 'exit');
  assert.equal(exit.type, 'socks');
  assert.equal(exit.version, '5');
  assert.equal(exit.detour, 'warp');
  assert.equal(exit.domain_resolver, 'dns-warp');
});

test('WARP-on-WARP requires two accounts and chains the endpoints', () => {
  const settings = defaultWarpSettings();
  assert.throws(() => buildWarpWowSingbox([account], settings.endpoints, settings, null), /Two WARP accounts/);
  const wow = buildWarpWowSingbox([account, { ...account, privateKey: 'priv-key-2' }], settings.endpoints, settings, null);
  assert.equal(wow.route.final, 'wow');
  assert.equal(wow.endpoints[0].tag, 'warp-outer');
  assert.equal(wow.endpoints[1].tag, 'wow-inner');
  assert.equal(wow.endpoints[1].detour, 'warp-outer');
  assert.equal(wow.outbounds.find((outbound) => outbound.tag === 'wow').type, 'selector');
});

test('WARP account registration uses the public API shape', async () => {
  const calls = [];
  const fakeFetch = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({
      config: {
        client_id: 'AAAA',
        interface: { addresses: { v6: '2606:4700:110:8a55::1' } },
        peers: [{ public_key: 'peer-key' }]
      }
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const created = await createWarpAccount(fakeFetch);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /api\.cloudflareclient\.com/);
  assert.equal(calls[0].body.warp_enabled, true);
  assert.ok(calls[0].body.key);
  assert.equal(created.peerPublicKey, 'peer-key');
  assert.equal(created.ipv6, '2606:4700:110:8a55::1/128');
  assert.equal(created.reserved, 'AAAA');
  assert.ok(created.privateKey);
});

test('ZIP writer stores readable entries', () => {
  const zip = zipStore([{ name: 'a.conf', data: 'hello' }, { name: 'b.conf', data: 'world' }]);
  const head = new TextDecoder().decode(zip.slice(0, 4));
  assert.equal(head, 'PK\u0003\u0004');
  const text = new TextDecoder().decode(zip);
  assert.match(text, /a\.conf/);
  assert.match(text, /b\.conf/);
  assert.match(text, /hello/);
  assert.match(text, /world/);
});
