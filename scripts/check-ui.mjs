#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * UI consistency gate.
 *
 * Fails when:
 *  - a colour literal appears outside a design-token declaration,
 *  - an inline event handler (onclick= …) appears in any panel file,
 *  - a class used by the SPA is not defined in styles.css,
 *  - index.html loads an inline script or an external origin,
 *  - a translation key exists in English but not in Persian.
 *
 * Run: node scripts/check-ui.mjs
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');

const problems = [];

/* ---------- 1. colours only on token declarations ------------------------ */
const css = read('apps/panel/public/styles.css');
const colour = /(#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\()/;
css.split('\n').forEach((line, index) => {
  const trimmed = line.trim();
  if (trimmed.startsWith('/*') || trimmed.startsWith('*')) return;
  if (!colour.test(trimmed)) return;
  if (/^--[a-z0-9-]+\s*:/i.test(trimmed)) return; // token declaration
  if (/var\(--/.test(trimmed) && !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(trimmed)) return;
  problems.push(`styles.css:${index + 1}: colour literal outside tokens → ${trimmed}`);
});

/* ---------- 2. no inline handlers, no external origins ------------------- */
for (const file of ['app.js', 'ui.js', 'i18n.js', 'theme.js', 'escape.js']) {
  const text = read(`apps/panel/public/${file}`);
  if (/\son[a-z]+\s*=/i.test(text)) problems.push(`${file}: inline event handler`);
  if (/\bsrc=["']https?:/.test(text) || /@import\s+url\(\s*["']?https?:/.test(text)) {
    problems.push(`${file}: loads a remote asset`);
  }
}

/* ---------- 3. every class used by the SPA exists ------------------------ */
const app = read('apps/panel/public/app.js');
const used = new Set();
for (const match of app.matchAll(/class="([^"$`]+)"/g)) {
  for (const name of match[1].split(/\s+/)) if (name) used.add(name);
}
const dynamicStates = new Set(['active', 'open', 'checked', 'selected', 'off', 'warn', 'danger', 'ok', 'info', 'primary', 'ghost', 'small', 'tight', 'full', 'three', 'hero', 'view']);
for (const name of used) {
  if (dynamicStates.has(name)) continue;
  const pattern = new RegExp(`\\.${name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?![\\w-])`);
  if (!pattern.test(css)) problems.push(`app.js: class "${name}" is not styled in styles.css`);
}

/* ---------- 4. index.html stays self-contained -------------------------- */
const html = read('apps/panel/public/index.html');
if (/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/.test(html)) {
  problems.push('index.html: inline script (CSP would block it)');
}
if (/(src|href)="https?:\/\//.test(html)) problems.push('index.html: remote asset');

/* ---------- 5. translation parity --------------------------------------- */
const en = read('apps/panel/public/i18n.js');
const enKeys = new Set([...en.matchAll(/'([a-z]+\.[a-zA-Z0-9_.]+)'\s*:/g)].map((match) => match[1]));
const fa = JSON.parse(read('apps/panel/public/i18n/fa.json'));
for (const key of enKeys) if (!(key in fa)) problems.push(`i18n: "${key}" missing from fa.json`);
for (const key of Object.keys(fa)) if (!enKeys.has(key)) problems.push(`i18n: "${key}" is not an English key`);

/* ---------- report ------------------------------------------------------- */
if (problems.length) {
  console.error('UI check failed:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`UI check OK: ${used.size} classes, ${enKeys.size} translation keys, no remote assets`);
