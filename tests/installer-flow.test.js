// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const GENERATED = [
  'apps/sessions/wrangler.generated.toml',
  'apps/dns/wrangler.generated.toml',
  'apps/edge/wrangler.generated.toml',
  'apps/panel/wrangler.generated.toml'
];

const FAKE_WRANGLER = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
const out = (t) => process.stdout.write(t + '\\n');
if (args.includes('--version')) { out('4.70.0'); process.exit(0); }
if (args[0] === 'whoami') {
  out('You are logged in with an OAuth Token.');
  out('Account ID: 0123456789abcdef0123456789abcdef');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'token') { out('fake-oauth-token'); process.exit(0); }
if (args[0] === 'kv' && args[1] === 'namespace' && args[2] === 'list') {
  out(JSON.stringify([{ id: '0123456789abcdef0123456789abcdef', title: 'CVS_KV' }]));
  process.exit(0);
}
if (args[0] === 'kv' && args[1] === 'key') { process.exit(0); }
if (args[0] === 'secret') { process.exit(0); }
if (args[0] === 'deploy') {
  const index = args.indexOf('--config');
  let name = 'worker';
  try {
    const toml = fs.readFileSync(args[index + 1], 'utf8');
    const match = /^name = "([^"]+)"/m.exec(toml);
    if (match) name = match[1];
  } catch {}
  out('Total Upload: 10.00 KiB / gzip: 3.00 KiB');
  out('Deployed ' + name + ' triggers (0.20 sec)');
  out('  https://' + name + '.demo-account.workers.dev');
  process.exit(0);
}
process.exit(0);
`;

function installOnce(dir, fake) {
  return spawnSync(process.execPath, ['scripts/install.mjs', '--quick'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 180000,
    env: {
      ...process.env,
      CVS_STATE_DIR: dir,
      CVS_WRANGLER: fake,
      CVS_HEALTH_ATTEMPTS: '1',
      CVS_HEALTH_DELAY_MS: '0',
      CVS_NO_BROWSER: '1',
      NO_COLOR: '1'
    }
  });
}

test('install --quick finishes when the new hostname does not answer, and a rerun updates it', () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);

  const backups = new Map();
  for (const file of GENERATED) {
    if (existsSync(join(ROOT, file))) backups.set(file, readFileSync(join(ROOT, file)));
  }

  try {
    const first = installOnce(dir, fake);
    const output = `${first.stdout}\n${first.stderr}`;
    assert.equal(first.status, 0, output.slice(-2000));
    assert.match(output, /Edge Worker deployed/);
    assert.equal((output.match(/Edge Worker deployed/g) || []).length, 1,
      'a 404 from a fresh hostname must not deploy a second Worker');
    assert.match(output, /inconclusive|did not answer/);
    assert.match(output, /Done — mode: install/);

    const saved = JSON.parse(readFileSync(join(dir, '.cvs-install.json'), 'utf8'));
    assert.ok(saved.edge?.name, 'edge recorded');
    assert.ok(saved.panels?.[0]?.name, 'panel recorded');

    const second = installOnce(dir, fake);
    const secondOutput = `${second.stdout}\n${second.stderr}`;
    assert.equal(second.status, 0, secondOutput.slice(-2000));
    assert.match(secondOutput, /Done — mode: update/);
    const updated = JSON.parse(readFileSync(join(dir, '.cvs-install.json'), 'utf8'));
    assert.equal(updated.edge.name, saved.edge.name, 'rerun keeps the same edge instead of orphaning it');
    assert.equal(updated.panels[0].name, saved.panels[0].name, 'rerun keeps the same panel');
  } finally {
    for (const file of GENERATED) {
      if (backups.has(file)) writeFileSync(join(ROOT, file), backups.get(file));
      else if (existsSync(join(ROOT, file))) rmSync(join(ROOT, file), { force: true });
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
