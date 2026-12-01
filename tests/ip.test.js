// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isCfIp,
  isIpLiteral,
  isPrivateIp,
  isValidHostname,
  parseIPv4,
  parseIPv6,
  formatIPv6
} from '../packages/shared/src/cf-ranges.js';

test('CIDR checks for Cloudflare and private ranges', () => {
  assert.equal(isCfIp('104.16.1.1'), true);
  assert.equal(isCfIp('1.1.1.1'), false); // resolver address is not in the published CDN ranges
  assert.equal(isCfIp('2606:4700::1111'), true);
  assert.equal(isCfIp('8.8.8.8'), false);
  assert.equal(isPrivateIp('10.0.0.1'), true);
  assert.equal(isPrivateIp('192.168.1.1'), true);
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('8.8.8.8'), false);
  assert.equal(isPrivateIp('::1'), true);
  assert.equal(isPrivateIp('fc00::1'), true);
  assert.equal(isPrivateIp('fe80::1'), true);
  assert.equal(isPrivateIp('2001:4860:4860::8888'), false);
});

test('parses addresses', () => {
  assert.equal(parseIPv4('255.255.255.255'), 0xffffffff);
  assert.equal(parseIPv4('256.0.0.1'), null);
  assert.equal(parseIPv4('1.2.3'), null);
  assert.equal(parseIPv6('::1')?.length, 16);
  assert.equal(parseIPv6('2001:db8::1')?.length, 16);
  assert.equal(parseIPv6('::ffff:1.2.3.4')?.length, 16);
  assert.equal(parseIPv6('nope'), null);
  assert.equal(isIpLiteral('1.2.3.4'), true);
  assert.equal(isIpLiteral('[2001:db8::1]'), true);
  assert.equal(isIpLiteral('example.com'), false);
});

test('formats IPv6', () => {
  assert.equal(formatIPv6(parseIPv6('2001:db8::1')), '2001:db8:0:0:0:0:0:1');
  assert.equal(formatIPv6(parseIPv6('::ffff:1.2.3.4')), '::ffff:1.2.3.4');
});

test('hostname validation', () => {
  assert.equal(isValidHostname('example.com'), true);
  assert.equal(isValidHostname('cdn.example.com'), true);
  assert.equal(isValidHostname('localhost'), false);
  assert.equal(isValidHostname('1.2.3.4'), false);
  assert.equal(isValidHostname('-bad.com'), false);
  assert.equal(isValidHostname('bad-.com'), false);
  assert.equal(isValidHostname('bad..com'), false);
});
