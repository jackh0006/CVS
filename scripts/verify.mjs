#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * One command that proves the repository: tests, syntax/security gates,
 * installer dry-run, panel asset budget, and (with --full) Worker bundles and
 * the local edge end-to-end suite.
 *
 *   node scripts/verify.mjs
 *   node scripts/verify.mjs --full
 *
 * Writes docs/verification/latest.json and prints a summary table.
 */

import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FULL = process.argv.includes('--full');
const results = [];

function run(name, command, args, options = {}) {
  const started = Date.now();
  try {
    const output = execFileSync(command, args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: options.timeout || 600000,
      env: { ...process.env, NO_COLOR: '1' }
    });
    const checks = (output.match(/(\d+)\/\d+ checks passed/) || [])[1];
    const tests = (output.match(/ℹ pass (\d+)/) || [])[1];
    const detail = checks
      ? `${checks} end-to-end checks passed`
      : tests
        ? `${tests} unit tests passed`
        : (output.match(/UI check OK[^\n]*/) || output.trim().split('\n').slice(-1))[0].trim().slice(0, 160);
    results.push({ name, ok: true, ms: Date.now() - started, detail });
  } catch (error) {
    const text = `${error.stdout || ''}${error.stderr || ''}`.trim().split('\n').slice(-6).join(' | ');
    results.push({ name, ok: false, ms: Date.now() - started, detail: text.slice(0, 400) });
  }
}

function dirSize(path) {
  let total = 0;
  for (const entry of readdirSync(path)) {
    const full = join(path, entry);
    const stat = statSync(full);
    total += stat.isDirectory() ? dirSize(full) : stat.size;
  }
  return total;
}

function assetBudget() {
  const files = ['index.html', 'styles.css', 'app.js', 'escape.js', 'i18n.js', 'theme.js', 'i18n/fa.json', 'vendor/qrcode.js', 'favicon.svg'];
  const raw = files.reduce((total, file) => total + readFileSync(join(ROOT, 'apps/panel/public', file)).length, 0);
  const gzip = files.reduce((total, file) => total + gzipSync(readFileSync(join(ROOT, 'apps/panel/public', file))).length, 0);
  return { raw, gzip, files: files.length, limit: 350 * 1024, ok: gzip < 350 * 1024 };
}

const started = new Date();
run('unit and golden tests', process.execPath, ['--test', ...JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts.test.match(/tests\/[\w.-]+/g).map((file) => file)]);
run('syntax, bundle literals, UI gate', 'npm', ['run', 'check']);
run('installer dry-run', 'bash', ['install.sh', '--dry-run']);

const assets = assetBudget();
results.push({
  name: 'panel asset budget',
  ok: assets.ok,
  ms: 0,
  detail: `${(assets.gzip / 1024).toFixed(1)} KiB gzip of ${(assets.limit / 1024).toFixed(0)} KiB (${assets.files} files, ${(assets.raw / 1024).toFixed(0)} KiB raw)`
});

if (FULL) {
  run('edge bundle', 'npx', ['--yes', 'wrangler@4.70.0', 'deploy', '--dry-run', '-c', 'apps/edge/wrangler.local.toml'], { timeout: 300000 });
  const service = process.env.CVS_EDGE_URL || 'http://127.0.0.1:8787';
  let reachable = false;
  try {
    const response = await fetch(`${service}/`, { signal: AbortSignal.timeout(2000) });
    reachable = response.ok;
  } catch {}
  if (reachable) {
    run('local edge end-to-end', process.execPath, ['scripts/local-edge-check.mjs', 'run'], { timeout: 300000 });
  } else {
    results.push({ name: 'local edge end-to-end', ok: null, ms: 0, detail: 'skipped: no edge on 127.0.0.1:8787' });
  }
}

const summary = {
  generatedAt: started.toISOString(),
  node: process.version,
  full: FULL,
  results,
  failed: results.filter((item) => item.ok === false).length,
  skipped: results.filter((item) => item.ok === null).length
};

mkdirSync(join(ROOT, 'docs/verification'), { recursive: true });
writeFileSync(join(ROOT, 'docs/verification/latest.json'), JSON.stringify(summary, null, 2) + '\n');

console.log(`\nCVS verification — ${summary.generatedAt} — Node ${summary.node}\n`);
for (const item of results) {
  const mark = item.ok === true ? 'PASS' : item.ok === false ? 'FAIL' : 'SKIP';
  console.log(`${mark.padEnd(4)} ${item.name.padEnd(34)} ${String(item.ms).padStart(6)} ms  ${item.detail}`);
}
console.log(`\n${results.length - summary.failed - summary.skipped}/${results.length} passed, ${summary.skipped} skipped`);
process.exit(summary.failed ? 1 : 0);
