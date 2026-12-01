// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { escapeHtml, isSafeAttributeValue } from '../apps/panel/public/escape.js';

const text = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('escapeHtml neutralises every HTML metacharacter', () => {
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(escapeHtml('a"b'), 'a&quot;b');
  assert.equal(escapeHtml("a'b"), 'a&#39;b');
  assert.equal(escapeHtml('a&b'), 'a&amp;b');
  assert.equal(escapeHtml('a`b'), 'a&#96;b');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(0), '0');
});

test('attribute safety rejects quotes and control characters', () => {
  assert.equal(isSafeAttributeValue('node_1234'), true);
  assert.equal(isSafeAttributeValue('a"b'), false);
  assert.equal(isSafeAttributeValue("a'b"), false);
  assert.equal(isSafeAttributeValue('<x>'), false);
  assert.equal(isSafeAttributeValue('a\u0000b'), false);
});

/**
 * The panel builds HTML strings. Any state-derived value that lands inside an
 * attribute must go through esc(); a small allowlist covers numeric fields that
 * cannot carry markup.
 */
test('every dynamic attribute in app.js is escaped or numeric', () => {
  const source = text('../apps/panel/public/app.js');
  const numeric = /(?:\.port|\.length|\.rev|\.routeCount|\.subCount|percent|maxHeaderBytes|subscriptionUpdateHours|defaultEarlyData|pingInterval|dailyLimitGiB|Number\()/;
  const problems = [];
  source.split('\n').forEach((line, index) => {
    const matches = line.matchAll(/=\s*"\$\{([^}]*)\}"/g);
    for (const match of matches) {
      const expression = match[1].trim();
      if (expression.includes('esc(')) continue;
      if (numeric.test(expression)) continue;
      if (/^[a-zA-Z0-9_$]+$/.test(expression) && ['id', 'view', 'count', 'percent', 'size', 'kind', 'prefix', 'target', 'index'].includes(expression)) continue;
      if (/^[a-zA-Z0-9_$.]+\s*===\s*[0-9]+$/.test(expression)) continue;
      if (/^[a-zA-Z0-9_$.]+\s*\?\s*'true'\s*:\s*'false'$/.test(expression)) continue;
      problems.push(`${index + 1}: ${expression}`);
    }
  });
  assert.deepEqual(problems, []);
});

test('rendered user and session fields are escaped', () => {
  const source = text('../apps/panel/public/app.js');
  // Names, ids, tokens, log details and session metadata must be escaped.
  for (const field of ['user.name', 'user.id', 'user.token', 'node.name', 'node.transport.path', 's.node', 's.ip', 's.country', 's.path', 'a.detail', 'a.action', 'p.name', 'u.name', 'd.host', 'n.notes', 'n.security.sni']) {
    const escaped = new RegExp(`(?:esc|badge)\\([^)]*${field.replace('.', '\\.')}`);
    assert.match(source, escaped, `${field} must be escaped before rendering`);
  }
});

test('the operator-supplied cover HTML is only ever inserted as text in the panel', () => {
  const source = text('../apps/panel/public/app.js');
  assert.match(source, /<textarea name="coverHtml"[^>]*>\$\{esc\(s\.coverHtml\)\}<\/textarea>/);
  assert.match(source, /<textarea name="notFoundHtml"[^>]*>\$\{esc\(s\.notFoundHtml\)\}<\/textarea>/);
  // The panel must never inject cover HTML as markup.
  assert.doesNotMatch(source, /innerHTML\s*=\s*[^;]*coverHtml/);
});
