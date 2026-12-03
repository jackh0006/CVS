// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const text = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the UI consistency gate passes', () => {
  const output = execFileSync(process.execPath, ['scripts/check-ui.mjs'], { encoding: 'utf8' });
  assert.match(output, /^UI check OK/);
});

test('the panel shell has no inline script and no remote asset', () => {
  const html = text('../apps/panel/public/index.html');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
  assert.doesNotMatch(html, /(src|href)="https?:\/\//);
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.doesNotMatch(html, /CVS|VLESS|Trojan/i, 'browser title and shell stay neutral');
});

test('theme bootstrap applies saved preferences before paint', () => {
  const theme = text('../apps/panel/public/theme.js');
  assert.match(theme, /cvs-ui/);
  assert.match(theme, /dataset\.theme/);
  assert.match(theme, /dataset\.effects/);
  assert.doesNotMatch(theme, /\blang\b|\bdir\b|Persian|rtl/i);
});

test('the panel is English only', () => {
  assert.equal(existsSync(new URL('../apps/panel/public/i18n/fa.json', import.meta.url)), false);
  const i18n = text('../apps/panel/public/i18n.js');
  assert.doesNotMatch(i18n, /\bfa\b|rtl|Persian|فارسی/i);
  assert.match(i18n, /languages\(\)/);
  const app = text('../apps/panel/public/app.js');
  assert.doesNotMatch(app, /setLanguage|ui-lang|data-action="lang"|language\(\)/);
  assert.match(app, /nav\.donate/);
});

test('every panel response is protected and cache-busted', () => {
  const server = text('../apps/panel/src/index.js');
  assert.match(server, /frame-ancestors 'none'/);
  assert.match(server, /base-uri 'none'/);
  assert.match(server, /form-action 'self'/);
  assert.match(server, /immutable/);
  assert.match(server, /x-robots-tag/);
});

test('the panel version matches package.json', async () => {
  const pkg = JSON.parse(text('../package.json'));
  const app = text('../apps/panel/public/app.js');
  const match = /const VERSION = '([0-9.]+)'/.exec(app);
  assert.ok(match, 'panel exposes a version string');
  assert.equal(match[1], pkg.version);
});
