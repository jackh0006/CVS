// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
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
  if (process.env.CVS_FAKE_FAIL_FIRST_WHOAMI) {
    const marker = require('path').join(process.env.CVS_STATE_DIR || '.', '.fake-whoami-attempted');
    if (!fs.existsSync(marker)) {
      fs.writeFileSync(marker, '1');
      process.stderr.write('fetch failed: network error\\n');
      process.exit(1);
    }
  }
  out('You are logged in with an OAuth Token.');
  out('Account ID: 0123456789abcdef0123456789abcdef');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'token') { out('fake-oauth-token'); process.exit(0); }
if (args[0] === 'kv' && args[1] === 'namespace' && args[2] === 'list') {
  out(JSON.stringify([{ id: '0123456789abcdef0123456789abcdef', title: 'CVS_KV' }]));
  process.exit(0);
}
if (args[0] === 'kv' && args[1] === 'key') {
  try { fs.appendFileSync(require('path').join(process.env.CVS_STATE_DIR || '.', 'kv-calls.log'), args.join(' ') + '\\n'); } catch {}
  if (args[2] === 'get' && process.env.CVS_FAKE_KV_MISSING) {
    process.stderr.write('404: Not Found\\n');
    process.exit(1);
  }
  process.exit(0);
}
if (args[0] === 'secret') { process.exit(0); }
if (args[0] === 'deploy') {
  if (process.env.CVS_FAKE_FAIL_FIRST_DEPLOY_NETWORK) {
    const marker = require('path').join(process.env.CVS_STATE_DIR || '.', '.fake-deploy-network-attempted');
    if (!fs.existsSync(marker)) {
      fs.writeFileSync(marker, '1');
      process.stderr.write('A fetch request failed, likely due to a connectivity issue.\\n');
      process.exit(1);
    }
  }
  if (process.env.CVS_FAKE_FAIL_FIRST_DEPLOY) {
    const marker = require('path').join(process.env.CVS_STATE_DIR || '.', '.fake-deploy-attempted');
    if (!fs.existsSync(marker)) {
      fs.writeFileSync(marker, '1');
      process.stderr.write('You need a workers.dev subdomain in order to proceed. [code: 10063]\\n');
      process.exit(1);
    }
  }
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

function installOnce(dir, fake, extraEnv = {}) {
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
      NO_COLOR: '1',
      ...extraEnv
    }
  });
}

/** Like installOnce, but asynchronous so an in-process fake API can answer. */
function installOnceAsync(dir, fake, extraEnv = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/install.mjs', '--quick'], {
      cwd: ROOT,
      env: {
        ...process.env,
        CVS_STATE_DIR: dir,
        CVS_WRANGLER: fake,
        CVS_HEALTH_ATTEMPTS: '1',
        CVS_HEALTH_DELAY_MS: '0',
        CVS_NO_BROWSER: '1',
        NO_COLOR: '1',
        ...extraEnv
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 120000);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr });
    });
  });
}

async function withGeneratedBackup(fn) {
  const backups = new Map();
  for (const file of GENERATED) {
    if (existsSync(join(ROOT, file))) backups.set(file, readFileSync(join(ROOT, file)));
  }
  try {
    return await fn();
  } finally {
    for (const file of GENERATED) {
      if (backups.has(file)) writeFileSync(join(ROOT, file), backups.get(file));
      else if (existsSync(join(ROOT, file))) rmSync(join(ROOT, file), { force: true });
    }
  }
}

/** Minimal stand-in for api.cloudflare.com, just enough for the installer. */
async function startFakeApi() {
  const state = { subdomain: '', puts: [], gets: 0, panelState: '', kvIds: new Set(), failSubdomainGet: false };
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const json = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method === 'GET' && /\/workers\/subdomain$/.test(url.pathname)) {
      state.gets += 1;
      if (state.failSubdomainGet) {
        return json(500, { success: false, errors: [{ code: 10000, message: 'internal error' }], result: null });
      }
      if (!state.subdomain) {
        return json(404, { success: false, errors: [{ code: 10007, message: 'subdomain not found' }], result: null });
      }
      return json(200, { success: true, errors: [], result: { subdomain: state.subdomain } });
    }
    if (request.method === 'GET' && /\/workers\/subdomains\/[a-z0-9-]+$/.test(url.pathname)) {
      return json(200, { success: true, errors: [], result: {} });
    }
    if (request.method === 'PUT' && /\/workers\/subdomain$/.test(url.pathname)) {
      let raw = '';
      request.on('data', (chunk) => { raw += chunk; });
      request.on('end', () => {
        const parsed = JSON.parse(raw || '{}');
        if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(parsed.subdomain || '')) {
          return json(400, { success: false, errors: [{ code: 10000, message: 'invalid subdomain' }], result: null });
        }
        state.puts.push(parsed.subdomain);
        state.subdomain = parsed.subdomain;
        json(200, { success: true, errors: [], result: { subdomain: state.subdomain } });
      });
      return;
    }
    if (request.method === 'GET' && /\/workers\/scripts$/.test(url.pathname)) {
      return json(200, { success: true, errors: [], result: [] });
    }
    if (request.method === 'GET' && /\/storage\/kv\/namespaces\/[^/]+$/.test(url.pathname)) {
      const id = url.pathname.split('/').pop();
      if (!state.kvIds.has(id)) {
        return json(404, { success: false, errors: [{ code: 10034, message: 'namespace not found' }], result: null });
      }
      return json(200, { success: true, errors: [], result: { id, title: 'CVS_KV' } });
    }
    if (request.method === 'GET' && /\/storage\/kv\/namespaces\/[^/]+\/values\//.test(url.pathname)) {
      if (!state.panelState) {
        return json(404, { success: false, errors: [{ code: 10009, message: 'key not found' }], result: null });
      }
      return json(200, { success: true, errors: [], result: state.panelState });
    }
    return json(200, { success: true, errors: [], result: [] });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    server,
    state,
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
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

test('a fresh account gets a workers.dev subdomain before the first deploy (10063)', async () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}-sub`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);
  const api = await startFakeApi();
  try {
    await withGeneratedBackup(async () => {
      const run = await installOnceAsync(dir, fake, { CVS_API_BASE: api.base });
      const output = `${run.stdout}\n${run.stderr}`;
      assert.equal(run.status, 0, output.slice(-2500));
      assert.match(output, /Registered workers\.dev subdomain cvs-[0-9a-f]+\.workers\.dev/);
      assert.equal(api.state.puts.length, 1, 'the subdomain must be registered exactly once');
      assert.match(api.state.puts[0], /^cvs-[0-9a-f]{8}$/, 'name derives from the account id');
      const saved = JSON.parse(readFileSync(join(dir, '.cvs-install.json'), 'utf8'));
      assert.equal(saved.workersSubdomain, api.state.puts[0], 'the registered subdomain is recorded');
      assert.match(output, /Done — mode: install/);
    });
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a deploy that still answers 10063 is retried after registering the subdomain', async () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}-retry`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);
  const api = await startFakeApi();
  try {
    await withGeneratedBackup(async () => {
      // The preflight registers the subdomain, then the very first deploy still
      // answers 10063 (the race the dashboard normally triggers). The installer
      // must recover instead of aborting at step 4/7.
      const run = await installOnceAsync(dir, fake, {
        CVS_API_BASE: api.base,
        CVS_FAKE_FAIL_FIRST_DEPLOY: '1'
      });
      const output = `${run.stdout}\n${run.stderr}`;
      assert.equal(run.status, 0, output.slice(-2500));
      assert.match(output, /retrying sessions worker/i);
      assert.equal(api.state.puts.length, 1, 'no duplicate registration');
      assert.match(output, /sessions Worker deployed/);
      assert.match(output, /Done — mode: install/);
    });
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a transient whoami failure is retried instead of reported as "not logged in"', async () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}-whoami`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);
  try {
    await withGeneratedBackup(async () => {
      const run = await installOnceAsync(dir, fake, { CVS_FAKE_FAIL_FIRST_WHOAMI: '1' });
      const output = `${run.stdout}\n${run.stderr}`;
      assert.equal(run.status, 0, output.slice(-2000));
      assert.doesNotMatch(output, /Not logged in to Cloudflare/);
      assert.match(output, /Cloudflare authentication is ready/);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a fresh install seeds a default config so the edge has something to serve', async () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}-seed`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);
  const api = await startFakeApi();
  try {
    await withGeneratedBackup(async () => {
      const run = await installOnceAsync(dir, fake, { CVS_API_BASE: api.base });
      const output = `${run.stdout}\n${run.stderr}`;
      assert.equal(run.status, 0, output.slice(-2000));
      const calls = readFileSync(join(dir, 'kv-calls.log'), 'utf8');
      assert.match(calls, /^kv key put panel:state /m, 'default panel state written');
      assert.match(calls, /^kv key put edge:config /m, 'edge config written, so the cover page is served');
    });
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a network blip during a deploy is retried instead of orphaning the edge name', async () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}-net`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);
  try {
    await withGeneratedBackup(async () => {
      const run = await installOnceAsync(dir, fake, { CVS_FAKE_FAIL_FIRST_DEPLOY_NETWORK: '1' });
      const output = `${run.stdout}\n${run.stderr}`;
      assert.equal(run.status, 0, output.slice(-2000));
      assert.match(output, /Transient error while deploying; retrying/i);
      assert.doesNotMatch(output, /creating a fresh edge instead/i);
      assert.match(output, /Done — mode: install/);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a registry from another account is detected and replaced with a fresh install', async () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}-foreign`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);
  // Legacy registry: no accountId, and its KV id belongs to the other account.
  writeFileSync(join(dir, '.cvs-install.json'), JSON.stringify({
    version: 2,
    kvId: 'ffffffffffffffffffffffffffffffff',
    edge: { name: 'old-edge', host: 'old-edge.old-account.workers.dev' },
    panels: [{ name: 'old-panel', url: 'https://old-panel.old-account.workers.dev', path: '/work/abcdef' }],
    hub: { name: 'old-hub' },
    dns: { name: 'old-dns', url: 'https://old-dns.old-account.workers.dev', path: '/api/resolve' },
    installedAt: '2026-12-01T00:00:00.000Z'
  }, null, 2));
  const api = await startFakeApi();
  try {
    await withGeneratedBackup(async () => {
      const run = await installOnceAsync(dir, fake, { CVS_API_BASE: api.base });
      const output = `${run.stdout}\n${run.stderr}`;
      assert.equal(run.status, 0, output.slice(-2500));
      assert.match(output, /installed on another Cloudflare account/i);
      assert.match(output, /Previous registry kept as/);
      assert.match(output, /Done — mode: install/);
      assert.ok(existsSync(join(dir, '.cvs-install.json.previous-account')), 'old registry kept');
      const saved = JSON.parse(readFileSync(join(dir, '.cvs-install.json'), 'utf8'));
      assert.equal(saved.kvId, '0123456789abcdef0123456789abcdef', 'a KV from this account is used');
      assert.notEqual(saved.edge?.name, 'old-edge', 'old names are not reused');
    });
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a registry that records another account id is detected without a KV probe', async () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}-account`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);
  writeFileSync(join(dir, '.cvs-install.json'), JSON.stringify({
    version: 2,
    accountId: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    kvId: '0123456789abcdef0123456789abcdef',
    edge: { name: 'other-edge', host: 'other-edge.other.workers.dev' },
    panels: [{ name: 'other-panel', url: 'https://other-panel.other.workers.dev', path: '/work/abcdef' }],
    installedAt: '2026-12-01T00:00:00.000Z'
  }, null, 2));
  try {
    await withGeneratedBackup(async () => {
      const run = await installOnceAsync(dir, fake);
      const output = `${run.stdout}\n${run.stderr}`;
      assert.equal(run.status, 0, output.slice(-2500));
      assert.match(output, /installed on account eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee/i);
      const saved = JSON.parse(readFileSync(join(dir, '.cvs-install.json'), 'utf8'));
      assert.equal(saved.accountId, '0123456789abcdef0123456789abcdef', 'the current account is recorded');
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed subdomain lookup never tries to create or rename one', async () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}-subfail`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);
  const api = await startFakeApi();
  api.state.failSubdomainGet = true;
  try {
    await withGeneratedBackup(async () => {
      const run = await installOnceAsync(dir, fake, { CVS_API_BASE: api.base });
      const output = `${run.stdout}\n${run.stderr}`;
      assert.equal(run.status, 0, output.slice(-2500));
      assert.equal(api.state.puts.length, 0, 'PUT would rename the account subdomain');
      assert.match(output, /Done — mode: install/);
    });
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a foreign registry never donates its subdomain to the new account', async () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}-subreuse`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);
  writeFileSync(join(dir, '.cvs-install.json'), JSON.stringify({
    version: 2,
    accountId: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    kvId: '0123456789abcdef0123456789abcdef',
    edge: { name: 'other-edge', host: 'other-edge.cvs-other.workers.dev' },
    panels: [{ name: 'other-panel', url: 'https://other-panel.cvs-other.workers.dev', path: '/work/abcdef' }],
    workersSubdomain: 'cvs-other',
    installedAt: '2026-12-01T00:00:00.000Z'
  }, null, 2));
  const api = await startFakeApi();   // this account has no subdomain yet
  try {
    await withGeneratedBackup(async () => {
      const run = await installOnceAsync(dir, fake, { CVS_API_BASE: api.base });
      const output = `${run.stdout}\n${run.stderr}`;
      assert.equal(run.status, 0, output.slice(-2500));
      assert.match(output, /Registered workers\.dev subdomain cvs-[0-9a-f]+\.workers\.dev/);
      assert.notEqual(api.state.puts[0], 'cvs-other', "the other account's subdomain must not be reused");
      assert.match(output, /Done — mode: install/);
    });
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a fresh install seeds its config even when the REST API is unavailable', async () => {
  const dir = join(tmpdir(), `cvs-flow-${process.pid}-${Date.now()}-seed-offline`);
  mkdirSync(dir, { recursive: true });
  const fake = join(dir, 'wrangler');
  writeFileSync(fake, FAKE_WRANGLER);
  chmodSync(fake, 0o755);
  try {
    await withGeneratedBackup(async () => {
      // No CVS_API_BASE and Wrangler answers "404: Not Found" for the key.
      const run = await installOnceAsync(dir, fake, { CVS_FAKE_KV_MISSING: '1' });
      const output = `${run.stdout}\n${run.stderr}`;
      assert.equal(run.status, 0, output.slice(-2000));
      const calls = readFileSync(join(dir, 'kv-calls.log'), 'utf8');
      assert.match(calls, /^kv key put edge:config /m, 'seeded without the REST API');
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
