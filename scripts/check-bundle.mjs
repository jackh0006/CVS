#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Public-surface literal check.
 *
 * The edge, the DNS Worker and the session hub are public endpoints. Their
 * source (and therefore the deployed bundle) must not contain strings that
 * identify the project, the panel, or the upstream project this design took
 * inspiration from.
 *
 * This is a mitigation, not a guarantee: the VLESS/Trojan wire format is
 * visible to Cloudflare regardless of what the JavaScript contains. What this
 * does prevent is a probe reading the project name out of an error page or a
 * default string.
 *
 *   node scripts/check-bundle.mjs            # source scan (fast, CI)
 *   node scripts/check-bundle.mjs --bundle   # also bundle the edge with wrangler
 */

import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const FILES = [
  'apps/edge/src/index.js',
  'apps/edge/src/relay.js',
  'apps/edge/src/config.js',
  'apps/dns/src/index.js',
  'apps/sessions/src/index.js',
  'packages/shared/src/cf-ranges.js',
  'packages/shared/src/vless.js',
  'packages/shared/src/trojan.js',
  'packages/shared/src/dns-relay.js',
  'packages/shared/src/doh.js',
  'packages/shared/src/doh-budget.js',
  'packages/shared/src/connection-guard.js',
  'packages/shared/src/upstream-pool.js',
  'packages/shared/src/resolvers.js',
  'packages/shared/src/early-data.js',
  'packages/shared/src/tokens.js'
];

const BANNED = ['CVS Studio', 'CVS Control', 'cvs-edge', 'cvs-panel', 'BPB Worker', 'bia-pain-bache'];

const findings = [];
for (const file of FILES) {
  const text = readFileSync(join(ROOT, file), 'utf8');
  for (const literal of BANNED) {
    if (text.includes(literal)) findings.push(`${file}: contains "${literal}"`);
  }
}

if (findings.length) {
  console.error('Public bundle contains identifying literals:');
  for (const finding of findings) console.error(`  - ${finding}`);
  process.exit(1);
}

if (process.argv.includes('--bundle')) {
  const outdir = join(ROOT, '.wrangler', 'bundle-check');
  execFileSync('npx', ['--yes', 'wrangler@4.70.0', 'deploy', '--dry-run', '--outdir', outdir, '-c', 'apps/edge/wrangler.local.toml'], { cwd: ROOT, stdio: 'inherit' });
  const bundle = readFileSync(join(outdir, 'index.js'), 'utf8');
  for (const literal of BANNED) {
    if (bundle.includes(literal)) {
      console.error(`edge bundle contains "${literal}"`);
      process.exit(1);
    }
  }
}

console.log(`OK: ${FILES.length} public files contain none of ${BANNED.length} banned literals`);
