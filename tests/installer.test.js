// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('installer templates retain every generated Worker-name placeholder', () => {
  assert.match(text('../apps/edge/wrangler.toml.example'), /^name = "__EDGE_NAME__"$/m);
  assert.match(text('../apps/panel/wrangler.toml.example'), /^name = "__PANEL_NAME__"$/m);
  assert.match(text('../apps/dns/wrangler.toml.example'), /^name = "__DNS_NAME__"$/m);
  assert.match(text('../apps/sessions/wrangler.toml.example'), /^name = "__HUB_NAME__"$/m);
});

test('edge and panel templates use the CVS KV binding', () => {
  assert.match(text('../apps/edge/wrangler.toml.example'), /binding = "CVS_KV"/);
  assert.match(text('../apps/panel/wrangler.toml.example'), /binding = "CVS_KV"/);
});

test('the installer pins one Wrangler version everywhere', () => {
  const installer = text('../scripts/install.mjs');
  const pkg = JSON.parse(text('../package.json'));
  assert.match(installer, /const WRANGLER_VERSION = process\.env\.CVS_WRANGLER_VERSION \|\| '(4\.70\.\d+)';/);
  const pin = /const WRANGLER_VERSION = process\.env\.CVS_WRANGLER_VERSION \|\| '(4\.70\.\d+)';/.exec(installer)[1];
  assert.match(installer, new RegExp(`wrangler@\\$\\{WRANGLER_VERSION\\}`));
  assert.match(installer, /reported\[1\] !== WRANGLER_VERSION/, 'the binary that runs must match the pin');
  for (const [name, command] of Object.entries(pkg.scripts)) {
    for (const match of command.matchAll(/wrangler@([0-9.]+)/g)) {
      assert.equal(match[1], pin, `${name} uses wrangler@${match[1]}`);
    }
  }
});

test('no secret is written to disk unless explicitly requested', () => {
  const installer = text('../scripts/install.mjs');
  assert.match(installer, /if \(newPassword && args\.flags\.has\('save-secrets'\)\)/);
  assert.match(installer, /writePrivateFile\(secretPath/);
  assert.match(installer, /writePrivateFile\(INSTALL_FILE/);
  assert.match(installer, /function writePrivateFile[\s\S]*?mode: 0o600/);
  // The password is only printed when it was just generated or explicitly reset;
  // otherwise the summary points at the saved file or at --reset-password.
  assert.match(installer, /unchanged — existing panel secrets were kept\./);
  assert.match(installer, /--reset-password --save-secrets/);
});

test('resetting the password also clears the panel-side hash', () => {
  const installer = text('../scripts/install.mjs');
  assert.match(installer, /kvDelete\(kvId, 'panel:auth'\)/);
  assert.match(installer, /changed from inside the panel/);
});

test('the dashboard loads the quota when it boots', () => {
  const app = text('../apps/panel/public/app.js');
  assert.match(app, /try \{ app\.quota = await api\('\/quota'\); \}/);
});

test('panel assets are cache-busted with the package version', () => {
  const version = JSON.parse(text('../package.json')).version;
  const html = text('../apps/panel/public/index.html');
  const asset = /(?:src|href)="\.\/(?:app|styles)\.(?:js|css)\?v=([0-9.]+)"/.exec(html);
  assert.ok(asset, 'app.js/styles.css carry a ?v= cache-buster');
  assert.equal(asset[1], version, 'update the ?v= value with the release');
});

test('the panel receives the account id for the quota card', () => {
  const template = text('../apps/panel/wrangler.toml.example');
  assert.match(template, /CF_ACCOUNT_ID = "__CF_ACCOUNT_ID__"/);
  assert.match(text('../scripts/install.mjs'), /__CF_ACCOUNT_ID__: accountId/);
});

test('generated config and install files are gitignored', () => {
  const ignore = text('../.gitignore');
  for (const pattern of ['.cvs-install.json', 'cvs-secrets.txt', 'wrangler.generated.toml', '.dev.vars', '.env']) {
    assert.ok(ignore.split('\n').some((line) => line.trim() === pattern || line.trim().endsWith(pattern)), `${pattern} ignored`);
  }
});

test('new Worker names are neutral and do not advertise the project', () => {
  const installer = text('../scripts/install.mjs');
  assert.match(installer, /function randomWorkerName/);
  assert.doesNotMatch(installer, /`cvs-edge-\$\{randHex/);
  assert.doesNotMatch(installer, /`cvs-panel-\$\{randHex/);
  // Legacy names are still detected so upgrades keep working.
  assert.match(installer, /name\.startsWith\('cvs-edge-'\)/);
  assert.match(installer, /name\.startsWith\('cvs-panel-'\)/);
});

test('edge probe results are classified instead of treated as a boolean', async () => {
  const { classifyEdgeProbe, probeIsInconclusive, shouldRetryWithNewName, explainEdgeHealth } = await import('../packages/shared/src/health.js');

  assert.deepEqual(classifyEdgeProbe({ status: 200, contentType: 'text/html', body: '<h1>cover</h1>' }), { state: 'healthy', kind: 'cover' });
  assert.deepEqual(classifyEdgeProbe({ status: 404, contentType: 'text/plain', body: 'Not found\n' }), { state: 'healthy', kind: 'unconfigured' });
  assert.deepEqual(classifyEdgeProbe({ status: 404, contentType: 'text/html', body: '<html>cloudflare</html>' }), { state: 'propagating', kind: 'cloudflare-404' });
  assert.deepEqual(classifyEdgeProbe({ status: 404, contentType: 'text/plain', body: 'nope' }), { state: 'propagating', kind: 'other-404' });
  assert.equal(classifyEdgeProbe({ status: 502 }).state, 'error');
  assert.equal(classifyEdgeProbe({ status: 0 }).state, 'unreachable');

  assert.equal(probeIsInconclusive({ state: 'propagating' }), true, 'a new hostname is not a failure');
  assert.equal(probeIsInconclusive({ state: 'unreachable' }), true);
  assert.equal(probeIsInconclusive({ state: 'healthy' }), false);
  assert.equal(shouldRetryWithNewName({ state: 'error' }), false, 'a Worker error is never fixed by another name');
  assert.equal(shouldRetryWithNewName({ state: 'propagating' }), false, 'never orphan a second Worker');

  const hint = explainEdgeHealth({ state: 'propagating', kind: 'cloudflare-404' }, 'orbit-1234.workers.dev');
  assert.match(hint, /propagate/);
  assert.match(hint, /workers\.dev subdomain|custom domain/);
});

test('the installer exposes quick and strict-health modes', () => {
  const installer = text('../scripts/install.mjs');
  assert.match(installer, /arg === '--strict-health'/);
  assert.match(installer, /--quick/);
  assert.match(installer, /persist\(\{ kvId \}\)/, 'state is saved as soon as the KV is known');
  assert.match(installer, /reportEdgeProbe/, 'an inconclusive probe does not abort the install');
});

test('no Worker enables nodejs_compat (its performance polyfill throws on the current runtime)', () => {
  for (const app of ['edge', 'panel', 'dns', 'sessions']) {
    const toml = text(`../apps/${app}/wrangler.toml.example`);
    assert.doesNotMatch(toml, /nodejs_compat/i, `${app} must not request Node compatibility`);
    assert.match(toml, /^compatibility_date = "/m, `${app} keeps a compatibility date`);
  }
});

test('Worker sources import no Node built-ins', () => {
  for (const app of ['edge', 'panel', 'dns', 'sessions']) {
    const source = text(`../apps/${app}/src/index.js`);
    assert.doesNotMatch(source, /from ['"]node:/, `${app} must stay runtime-neutral`);
  }
  const shared = ['trojan.js', 'vless.js', 'dns-relay.js', 'doh.js', 'cf-ranges.js', 'resolvers.js', 'upstream-pool.js'];
  for (const file of shared) {
    assert.doesNotMatch(text(`../packages/shared/src/${file}`), /from ['"]node:/, `${file} must stay runtime-neutral`);
  }
});
