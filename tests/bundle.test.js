// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test('public Worker sources contain no identifying literals', () => {
  const output = execFileSync(process.execPath, ['scripts/check-bundle.mjs'], { encoding: 'utf8' });
  assert.match(output, /^OK:/);
});

test('the default public cover does not name the project', () => {
  const schema = readFileSync(new URL('../packages/shared/src/schema.js', import.meta.url), 'utf8');
  const cover = /export const DEFAULT_COVER_HTML = `([\s\S]*?)`;/.exec(schema);
  assert.ok(cover);
  assert.doesNotMatch(cover[1], /CVS|VLESS|Trojan|panel/i);
});
