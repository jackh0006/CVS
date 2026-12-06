#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * CVS installer.
 *
 * Creates one KV namespace, deploys the edge Worker, deploys the hidden panel,
 * sets the panel password + session secret, and prints the panel URL.
 *
 * Usage:
 *   node scripts/install.mjs
 *   node scripts/install.mjs --password '...' --save-secrets
 *   node scripts/install.mjs --dry-run
 */

import { spawn, spawnSync } from 'node:child_process';
import { pbkdf2Sync } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promises as dnsPromises } from 'node:dns';
import { fileURLToPath } from 'node:url';
import { buildEdgeConfig } from '../packages/shared/src/compile.js';
import { isCfIp } from '../packages/shared/src/cf-ranges.js';
import {
  classifyEdgeProbe,
  explainEdgeHealth,
  probeIsInconclusive,
  shouldRetryWithNewName
} from '../packages/shared/src/health.js';
import { addAudit, defaultState, normalizeState } from '../packages/shared/src/schema.js';

// Piping the installer into `head`/`less` should exit quietly, not throw EPIPE.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error) => {
    if (error.code === 'EPIPE') process.exit(0);
    throw error;
  });
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EDGE_DIR = join(ROOT, 'apps', 'edge');
const PANEL_DIR = join(ROOT, 'apps', 'panel');
// CVS_STATE_DIR keeps the install registry out of the checkout (tests, CI).
const STATE_DIR = process.env.CVS_STATE_DIR ? resolve(process.env.CVS_STATE_DIR) : ROOT;
const INSTALL_FILE = join(STATE_DIR, '.cvs-install.json');
const LEGACY_INSTALL_FILE = join(STATE_DIR, '.cv-install.json');
const EDGE_CONFIG = join(EDGE_DIR, 'wrangler.generated.toml');
const PANEL_CONFIG = join(PANEL_DIR, 'wrangler.generated.toml');

let hubName;
let dnsServiceName = '';
let privateDnsUrl;

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const hasProxyRoute = Boolean(process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY);
const C = useColor
  ? { reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m', blue: '\x1b[34m', green: '\x1b[32m', yellow: '\x1b[33m', red: '\x1b[31m', cyan: '\x1b[36m' }
  : { reset: '', dim: '', bold: '', blue: '', green: '', yellow: '', red: '', cyan: '' };

function say(text = '') {
  process.stdout.write(text + '\n');
}

function step(index, total, text) {
  say(`${C.dim}[${index}/${total}]${C.reset} ${text}`);
}

function ok(text) {
  say(`${C.green}✓${C.reset} ${text}`);
}

function warn(text) {
  say(`${C.yellow}!${C.reset} ${text}`);
}

function fail(text) {
  say(`${C.red}✗${C.reset} ${text}`);
}

function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
}

function randHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Write a file that carries a secret (panel path, install registry, generated
 * config) and make sure it is owner-only. Never store the password by default;
 * `--save-secrets` is the explicit opt-in.
 */
function writePrivateFile(path, data) {
  writeFileSync(path, data, { mode: 0o600 });
  try { chmodSync(path, 0o600); } catch {}
}

const WORKER_WORDS = ['atlas', 'ember', 'harbor', 'juniper', 'lumen', 'meadow', 'orbit', 'quartz', 'summit', 'willow'];

/** A neutral worker name: a common word plus random hex, never "cvs"/"vless". */
function randomWorkerName() {
  const buf = new Uint8Array(1);
  crypto.getRandomValues(buf);
  return `${WORKER_WORDS[buf[0] % WORKER_WORDS.length]}-${randHex(5)}`;
}

function randomPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function parseArgs(argv) {
  const out = { flags: new Set(), values: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') out.flags.add('help');
    else if (arg === '--dry-run') out.flags.add('dry-run');
    else if (arg === '--save-secrets') out.flags.add('save-secrets');
    else if (arg === '--no-browser') out.flags.add('no-browser');
    else if (arg === '--quick') { out.flags.add('quick'); out.flags.add('yes'); out.flags.add('no-browser'); }
    else if (arg === '--strict-health') out.flags.add('strict-health');
    else if (arg === '--doctor') out.flags.add('doctor');
    else if (arg === '--yes' || arg === '-y') out.flags.add('yes');
    else if (arg.startsWith('--password=')) out.values.password = arg.slice('--password='.length);
    else if (arg === '--password') out.values.password = argv[++i] || '';
    else if (arg.startsWith('--kv-id=')) out.values.kvId = arg.slice('--kv-id='.length);
    else if (arg === '--kv-id') out.values.kvId = argv[++i] || '';
    else if (arg.startsWith('--edge-name=')) out.values.edgeName = arg.slice('--edge-name='.length);
    else if (arg === '--edge-name') out.values.edgeName = argv[++i] || '';
    else if (arg.startsWith('--panel-name=')) out.values.panelName = arg.slice('--panel-name='.length);
    else if (arg === '--panel-name') out.values.panelName = argv[++i] || '';
    else if (arg.startsWith('--panel-path=')) out.values.panelPath = arg.slice('--panel-path='.length);
    else if (arg === '--panel-path') out.values.panelPath = argv[++i] || '';
    else if (arg.startsWith('--mode=')) out.values.mode = arg.slice('--mode='.length);
    else if (arg === '--mode') out.values.mode = argv[++i] || '';
    else if (arg.startsWith('--account-id=')) out.values.accountId = arg.slice('--account-id='.length);
    else if (arg === '--account-id') out.values.accountId = argv[++i] || '';
    else if (arg === '--reset-password') out.flags.add('reset-password');
    else {
      fail(`Unknown option: ${arg}`);
      process.exit(2);
    }
  }
  return out;
}

function help() {
  say(`CVS installer

Usage:
  node scripts/install.mjs [options]

Options:
  --password <value>     Use a specific panel password (otherwise generated)
  --reset-password       With an existing panel, reset its password
  --mode <mode>          update | new-edge | new-panel | replace-panel | fresh
  --account-id <id>      Select a specific Cloudflare account
  --kv-id <id>           Reuse an existing CVS_KV namespace id
  --edge-name <name>     Edge Worker name (otherwise generated)
  --panel-name <name>    Panel Worker name (otherwise generated)
  --panel-path <path>    Secret panel path, e.g. /c-abc123 (otherwise generated)
  --save-secrets         Write the generated password to cvs-secrets.txt (0600)
  --yes, -y              Accept the smart default (non-interactive)
  --dry-run              Print the plan without creating or deploying anything
  --no-browser           Do not open the Cloudflare token page automatically
  --quick                Non-interactive: update if installed, otherwise install
  --strict-health        Stop if the new Worker's URL does not answer yet
  --doctor               Diagnose DNS, Workers, KV and clean IPs without changing anything
  --help                 Show this help

Cloudflare authorization:
  The installer will use an existing \`wrangler login\`, or ask for an API token
  and open the token page automatically.
  Create a token: My Profile -> API Tokens -> Create Token -> Edit Cloudflare Workers.
    Account -> Workers Scripts -> Edit
    Account -> Workers KV Storage -> Edit
    Account -> Account Settings -> Read
    Zone -> Workers Routes -> Edit       (optional: custom domains)
    Zone -> DNS -> Edit                  (optional: custom domains)
    Zone -> Zone -> Read                 (optional: custom domains)

  export CLOUDFLARE_API_TOKEN="..."
  export CLOUDFLARE_ACCOUNT_ID="..."     # only if you have multiple accounts

Environment:
  CLOUDFLARE_API_TOKEN   Scoped API token (recommended for scripts/CI)
  CLOUDFLARE_ACCOUNT_ID  Select a specific account
  CVS_WRANGLER           Path to a specific wrangler binary
  CVS_WRANGLER_VERSION   Override the pinned Wrangler version
`);
}

let tokenHelpShown = false;
let tokenFailureReported = false;

function tokenHelp() {
  if (tokenHelpShown) return;
  tokenHelpShown = true;

  if (!browserOpened) {
    browserOpened = openBrowser(TOKEN_URL);
    if (browserOpened) say(`${C.dim}Opening ${TOKEN_URL} …${C.reset}`);
  }

  say('');
  say(`${C.bold}Cloudflare API token${C.reset}`);
  say(`${C.bold}Easiest: press Enter at the prompt to sign in through the browser.${C.reset}`);
  say('  No permissions to hunt for; Wrangler handles the OAuth login.');
  say('');
  say(`  1. In the Cloudflare dashboard, click the profile/avatar (top-right) → ${C.bold}My Profile${C.reset} → ${C.bold}API Tokens${C.reset}.`);
  say(`     ${C.dim}Do NOT use "Manage Account → Account API tokens" for this. That page has no templates.${C.reset}`);
  say(`  2. Click ${C.bold}Create Token${C.reset} → ${C.bold}Edit Cloudflare Workers${C.reset} → ${C.bold}Use template${C.reset}.`);
  say('     (Or "Create Custom Token" and add the permissions below.)');
  say('  3. Choose the account under Account resources. Zone resources: all zones, or the zone you use.');
  say('  4. Click Continue to summary → Create Token. Copy the token (shown once).');
  say('  5. Paste it at the hidden prompt below, or press Enter for browser login. Or run:');
  say(`       ${C.dim}export CLOUDFLARE_API_TOKEN="..."${C.reset}`);
  say(`       ${C.dim}export CLOUDFLARE_ACCOUNT_ID="..."   # multiple accounts only${C.reset}`);
  say(`       ${C.dim}bash install.sh${C.reset}`);
  say('');
  say(`${C.bold}If you create a Custom Token instead of the template:${C.reset}`);
  say('       Account → Workers Scripts → Edit');
  say('       Account → Workers KV Storage → Edit');
  say('       Account → Account Settings → Read');
  say('     Optional for custom domains:');
  say('       Zone → Workers Routes → Edit');
  say('       Zone → DNS → Edit');
  say('       Zone → Zone → Read');
  say('');
  say(`  Token page: ${C.cyan}${TOKEN_URL}${C.reset}`);
  say(`  ${C.dim}Disable auto-open with --no-browser or CVS_NO_BROWSER=1.${C.reset}`);
  say('');
}

function accountHelp() {
  say('');
  say(`${C.bold}Multiple Cloudflare accounts${C.reset}`);
  say('  Set the account ID explicitly:');
  say(`    ${C.dim}export CLOUDFLARE_ACCOUNT_ID="..."${C.reset}`);
  say('  Find it in the dashboard URL after dash.cloudflare.com, or under Workers & Pages.');
  say('');
}

function promptLine(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function requestAccountId() {
  if (!process.stdin.isTTY) {
    accountHelp();
    return false;
  }
  accountHelp();
  const accountId = await promptLine('Cloudflare account ID: ');
  if (!accountId) return false;
  process.env.CLOUDFLARE_ACCOUNT_ID = accountId;
  return true;
}

function promptSecret(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const original = rl._writeToOutput.bind(rl);
    rl._writeToOutput = (string) => {
      if (string.includes('\n') || string.includes('\r')) original(string);
      else process.stdout.write('*');
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

function needsToken(result) {
  return /non-interactive environment|CLOUDFLARE_API_TOKEN/i.test(`${result.stdout}\n${result.stderr}`);
}

function needsAccount(result) {
  return /CLOUDFLARE_ACCOUNT_ID|more than one account|multiple accounts/i.test(`${result.stdout}\n${result.stderr}`);
}

async function requestToken() {
  if (!process.stdin.isTTY) {
    tokenHelp();
    if (!tokenFailureReported) {
      fail('This shell is non-interactive. Set CLOUDFLARE_API_TOKEN and rerun.');
      tokenFailureReported = true;
    }
    return false;
  }
  tokenHelp();
  const token = await promptSecret('Paste API token (hidden), or press Enter for browser login: ');
  if (!token) {
    warn('Opening Cloudflare browser login instead…');
    const status = runWranglerInherit(['login']);
    if (status !== 0) {
      fail('Cloudflare browser login failed.');
      return false;
    }
    const who = runWrangler(['whoami']);
    if (who.status === 0 && !/not logged in/i.test(who.stdout + who.stderr)) {
      ok('Cloudflare browser login complete');
      return true;
    }
    fail('Cloudflare browser login did not complete.');
    return false;
  }
  process.env.CLOUDFLARE_API_TOKEN = token;
  const who = runWrangler(['whoami']);
  if (who.status === 0 && !/not logged in/i.test(who.stdout + who.stderr)) {
    ok('Cloudflare API token accepted');
    return true;
  }
  fail('Cloudflare rejected that token. Check the permissions and account resources.');
  return false;
}

function findWrangler() {
  const configured = process.env.CVS_WRANGLER;
  if (configured) return { cmd: configured, prefix: [] };
  const local = process.platform === 'win32'
    ? join(ROOT, 'node_modules', '.bin', 'wrangler.cmd')
    : join(ROOT, 'node_modules', '.bin', 'wrangler');
  if (existsSync(local)) return { cmd: local, prefix: [] };
  // Pinned to the newest line that still supports Node 20. npm verifies the
  // tarball's registry integrity hash and signature on install, and main()
  // re-checks that the binary that actually runs is this exact version.
  // CVS_WRANGLER_VERSION lets advanced users choose a different release.
  return {
    cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx',
    prefix: ['--yes', `wrangler@${WRANGLER_VERSION}`]
  };
}

const WRANGLER_VERSION = process.env.CVS_WRANGLER_VERSION || '4.70.0';
const WRANGLER = findWrangler();
const TOKEN_URL = 'https://dash.cloudflare.com/profile/api-tokens';
let noBrowser = false;
let browserOpened = false;

function commandExists(command) {
  const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', [command], { stdio: 'ignore' });
  return probe.status === 0;
}

function openBrowser(url) {
  if (noBrowser || process.env.CVS_NO_BROWSER) return false;
  if (!process.stdin.isTTY) return false;

  const candidates = [];
  if (process.env.WSL_DISTRO_NAME) candidates.push(['wslview', [url]]);
  if (process.platform === 'darwin') {
    candidates.push(['open', [url]]);
  } else if (process.platform === 'win32') {
    candidates.push(['cmd', ['/c', 'start', '', url]]);
  } else {
    candidates.push(
      ['xdg-open', [url]],
      ['gio', ['open', url]],
      ['sensible-browser', [url]],
      ['x-www-browser', [url]],
      ['python3', ['-m', 'webbrowser', url]]
    );
  }

  for (const [command, args] of candidates) {
    if (command !== 'cmd' && !commandExists(command)) continue;
    try {
      const child = spawn(command, args, { detached: true, stdio: 'ignore' });
      child.unref();
      return true;
    } catch {}
  }
  return false;
}

function runWrangler(args, options = {}) {
  const result = spawnSync(WRANGLER.cmd, [...WRANGLER.prefix, ...args], {
    encoding: 'utf8',
    cwd: ROOT,
    stdio: ['inherit', 'pipe', 'pipe'],
    ...options
  });
  return {
    status: typeof result.status === 'number' ? result.status : 1,
    stdout: stripAnsi(result.stdout || ''),
    stderr: stripAnsi(result.stderr || ''),
    error: result.error
  };
}

function runWranglerInherit(args) {
  const result = spawnSync(WRANGLER.cmd, [...WRANGLER.prefix, ...args], {
    stdio: 'inherit',
    cwd: ROOT
  });
  return typeof result.status === 'number' ? result.status : 1;
}

function parseJson(text) {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end === -1) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

function template(file, replacements) {
  let text = readFileSync(file, 'utf8');
  for (const [key, value] of Object.entries(replacements)) {
    text = text.replaceAll(key, String(value));
  }
  return text;
}

function extractWorkerUrl(text) {
  const matches = text.match(/https:\/\/[a-z0-9][a-z0-9.-]*\.workers\.dev/gi) || [];
  return matches.length ? matches[0].replace(/\/$/, '') : '';
}

async function runWithTokenRetry(args) {
  let result = runWrangler(args);
  if (result.status !== 0 && needsToken(result)) {
    const ready = await requestToken();
    if (ready) result = runWrangler(args);
  }
  if (result.status !== 0 && needsAccount(result)) {
    const ready = await requestAccountId();
    if (ready) result = runWrangler(args);
  }
  return result;
}

async function ensureLogin() {
  let who = runWrangler(['whoami']);
  const firstText = `${who.stdout}\n${who.stderr}`;
  // A transient API/network failure must not be reported as "not logged in":
  // retry once before drawing a conclusion.
  if (who.status !== 0 && !/not logged in/i.test(firstText)) {
    await wait(1500);
    who = runWrangler(['whoami']);
  }
  const whoText = `${who.stdout}\n${who.stderr}`;
  if (who.status === 0 && !/not logged in/i.test(whoText)) {
    return true;
  }
  if (who.status !== 0 && /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|fetch failed|network|timeout|502|503|504/i.test(whoText)) {
    fail('Could not reach the Cloudflare API to verify the login (network error).');
    say('  Check the connection or proxy, then re-run: bash install.sh --quick');
    say(`  ${C.dim}Wrangler said: ${whoText.trim().split('\n').slice(-2).join(' ').slice(0, 200)}${C.reset}`);
    return false;
  }
  if (/9109|Max auth failures/i.test(whoText)) {
    fail('Cloudflare temporarily rejected repeated authentication attempts (code 9109).');
    say('  Wait a minute, then re-run: bash install.sh --quick');
    say('  If it persists: npx wrangler@4.70.0 login');
    return false;
  }
  if (process.env.CLOUDFLARE_API_TOKEN) {
    fail('CLOUDFLARE_API_TOKEN is set but Wrangler could not authenticate. Check the token permissions.');
    tokenHelp();
    return false;
  }
  if (!process.stdin.isTTY) {
    tokenHelp();
    if (!tokenFailureReported) {
      fail('Not logged in to Cloudflare, and this shell is non-interactive. Set CLOUDFLARE_API_TOKEN.');
      tokenFailureReported = true;
    }
    return false;
  }
  return requestToken();
}

async function ensureKv(desiredId) {
  if (desiredId) return desiredId;

  const list = await runWithTokenRetry(['kv', 'namespace', 'list']);
  if (list.status === 0) {
    const namespaces = parseJson(list.stdout) || [];
    const existing = namespaces.find((n) => n && n.title === 'CVS_KV');
    if (existing && existing.id) {
      ok(`Reusing KV namespace CVS_KV (${existing.id})`);
      return existing.id;
    }
  } else if (needsToken(list) || needsAccount(list)) {
    // runWithTokenRetry() already printed the fix.
    return '';
  }

  const created = await runWithTokenRetry(['kv', 'namespace', 'create', 'CVS_KV']);
  const output = created.stdout + created.stderr;
  const match = /id\s*=\s*"([^"]+)"/.exec(output) || /"id"\s*:\s*"([^"]+)"/.exec(output);
  if (match) {
    ok(`Created KV namespace CVS_KV (${match[1]})`);
    return match[1];
  }

  // A simultaneous create can race; try listing once more.
  const retry = await runWithTokenRetry(['kv', 'namespace', 'list']);
  const namespaces = retry.status === 0 ? parseJson(retry.stdout) || [] : [];
  const existing = namespaces.find((n) => n && n.title === 'CVS_KV');
  if (existing && existing.id) {
    ok(`Reusing KV namespace CVS_KV (${existing.id})`);
    return existing.id;
  }

  fail('Could not create the KV namespace. Wrangler said:');
  say(output.trim() || '(no output)');
  if (needsAccount(created) || needsAccount(retry)) accountHelp();
  else tokenHelp();
  return '';
}

async function deploy(configPath, label) {
  let result = await runWithTokenRetry(['deploy', '--config', configPath]);
  if (result.status !== 0 && needsWorkersSubdomain(result)) {
    // The account had no workers.dev subdomain when this deploy ran (a race
    // with the preflight, or a preflight that could not reach the API).
    const registered = await ensureWorkersDevSubdomain('', { force: true });
    if (registered.subdomain) {
      say(`  ${C.dim}workers.dev subdomain ${registered.subdomain} is ready; retrying ${label.toLowerCase()}…${C.reset}`);
      result = await runWithTokenRetry(['deploy', '--config', configPath]);
    }
  }
  if (result.status !== 0 && needsNetworkRetry(result)) {
    // A connectivity blip must not make the installer abandon a healthy name
    // (that used to create a second edge Worker and orphan the first).
    say(`  ${C.dim}Transient error while deploying; retrying ${label.toLowerCase()}…${C.reset}`);
    await wait(3000);
    result = await runWithTokenRetry(['deploy', '--config', configPath]);
  }
  const output = `${result.stdout}\n${result.stderr}`.trim();
  if (result.status !== 0) {
    fail(`${label} deployment failed. Wrangler said:`);
    say(output || '(no output)');
    if (needsWorkersSubdomain(result)) workersSubdomainHelp();
    else if (needsAccount(result)) accountHelp();
    else if (needsToken(result)) tokenHelp();
    return { ok: false, url: '' };
  }
  const url = extractWorkerUrl(output);
  if (!url && label === 'sessions Worker') {
    ok('Private session hub deployed');
  } else if (!url) {
    warn(`${label} deployed, but the workers.dev URL was not found in Wrangler output.`);
  } else {
    ok(`${label} deployed: ${url}`);
  }
  return { ok: true, url };
}

async function setSecret(configPath, name, value) {
  const attempt = () => spawnSync(WRANGLER.cmd, [...WRANGLER.prefix, 'secret', 'put', name, '--config', configPath], {
    input: `${value}\n`,
    stdio: ['pipe', 'inherit', 'inherit'],
    cwd: ROOT
  });
  let result = attempt();
  let status = typeof result.status === 'number' ? result.status : 1;
  if (status !== 0) {
    const ready = await requestToken();
    if (ready) {
      result = attempt();
      status = typeof result.status === 'number' ? result.status : 1;
    }
  }
  return status;
}

let apiToken = process.env.CLOUDFLARE_API_TOKEN || '';
let accountId = process.env.CLOUDFLARE_ACCOUNT_ID || '';
// Overridable so the installer can be tested against a local fake API.
const API_BASE = (process.env.CVS_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/$/, '');

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function captureAuth() {
  // Resolve the account from the OAuth session *before* exporting the OAuth
  // token as CLOUDFLARE_API_TOKEN: Wrangler authenticates `whoami` differently
  // when that variable is set, and the OAuth token is not an API token, so the
  // account id would silently stay empty and the subdomain bootstrap would be
  // skipped.
  for (let attempt = 0; attempt < 2 && !accountId; attempt++) {
    if (attempt) await wait(1200);
    const who = runWrangler(['whoami']);
    const match = /[0-9a-f]{32}/i.exec(who.stdout + who.stderr);
    if (match) accountId = match[0];
  }

  for (let attempt = 0; attempt < 2 && !apiToken; attempt++) {
    if (attempt) await wait(1200);
    const result = runWrangler(['auth', 'token']);
    if (result.status === 0) {
      const line = result.stdout.trim().split('\n').filter(Boolean).pop() || '';
      if (line) apiToken = line;
    }
  }

  // Never export the OAuth access token as CLOUDFLARE_API_TOKEN: Wrangler then
  // authenticates its own commands with it and Cloudflare answers 9109
  // ("Invalid access token" / "Max auth failures reached"). It is only used
  // in-memory for direct REST calls; Wrangler keeps using the OAuth session.
  // A token the user exported themselves is already in process.env.
  if (accountId) process.env.CLOUDFLARE_ACCOUNT_ID = accountId;
}

async function cfApiDetailed(path, { method = 'GET', body = null } = {}) {
  if (!apiToken || !accountId) return { ok: false, status: 0, data: null };
  try {
    // A restricted network or a proxy must not abort the install: listing
    // Workers is an optional convenience, not a requirement.
    const response = await fetch(`${API_BASE}/accounts/${accountId}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiToken}`,
        ...(body ? { 'content-type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000)
    });
    const data = await response.json().catch(() => null);
    return { ok: response.ok && data?.success !== false, status: response.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

async function cfApiText(path) {
  if (!apiToken || !accountId) return { ok: false, status: 0, text: '' };
  try {
    const response = await fetch(`${API_BASE}/accounts/${accountId}${path}`, {
      headers: { Authorization: `Bearer ${apiToken}` },
      signal: AbortSignal.timeout(8000)
    });
    const text = await response.text().catch(() => '');
    return { ok: response.ok, status: response.status, text };
  } catch {
    return { ok: false, status: 0, text: '' };
  }
}

async function cfApi(path, method = 'GET') {
  const result = await cfApiDetailed(path, { method });
  return result.ok ? result.data : null;
}

/*
 * workers.dev subdomain
 *
 * A brand-new Cloudflare account has no workers.dev subdomain: Cloudflare
 * creates it the first time the Workers page is opened. Until then every
 * `wrangler deploy` of a Worker with `workers_dev = true` is rejected with
 *
 *   You need a workers.dev subdomain in order to proceed. [code: 10063]
 *
 * which used to abort the install at step 4/7 (the sessions Worker). Register
 * it through the API before the first deploy instead. The API contract, taken
 * from Wrangler itself:
 *   GET  /accounts/:id/workers/subdomain             -> 10007 when missing
 *   GET  /accounts/:id/workers/subdomains/:candidate -> 10031 when taken
 *   PUT  /accounts/:id/workers/subdomain {subdomain} -> creates it
 */
const SUBDOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
let workersSubdomain = '';

function needsNetworkRetry(result) {
  // Also covers Cloudflare's transient auth throttling (10000 / 9109): a single
  // failed call right after login is not a reason to abandon a Worker.
  return /fetch request failed|connectivity issue|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up|network is unreachable|Authentication error|Max auth failures|\b(?:10000|9109)\b/i
    .test(`${result?.stdout || ''}\n${result?.stderr || ''}`);
}

function needsWorkersSubdomain(result) {
  return /10063|workers\.dev subdomain/i.test(`${result?.stdout || ''}\n${result?.stderr || ''}`);
}

async function getWorkersSubdomain() {
  const result = await cfApiDetailed('/workers/subdomain');
  const value = result.ok ? (result.data?.result?.subdomain || '') : '';
  return SUBDOMAIN_RE.test(value) ? value : '';
}

function subdomainCandidate(attempt) {
  if (attempt === 0) {
    const seed = (accountId || '').slice(0, 8);
    if (seed) return `cvs-${seed}`;
  }
  return `cvs-${randHex(6)}`;
}

async function subdomainIsFree(name) {
  const result = await cfApiDetailed(`/workers/subdomains/${encodeURIComponent(name)}`);
  // 10031 means "already taken"; anything else (including success) means the
  // name can be attempted, and the PUT is authoritative.
  return result.data?.errors?.[0]?.code !== 10031;
}

async function ensureWorkersDevSubdomain(known = '', { force = false } = {}) {
  if (force) { workersSubdomain = ''; known = ''; }
  if (known && SUBDOMAIN_RE.test(known)) {
    workersSubdomain = known;
    return { subdomain: known, created: false };
  }
  if (workersSubdomain) return { subdomain: workersSubdomain, created: false };
  if (!apiToken || !accountId) return { subdomain: '', created: false };
  const detail = await cfApiDetailed('/workers/subdomain');
  const existing = detail.ok ? (detail.data?.result?.subdomain || '') : '';
  if (SUBDOMAIN_RE.test(existing)) {
    workersSubdomain = existing;
    return { subdomain: existing, created: false };
  }
  // Only create when Cloudflare positively says the account has none. A failed
  // read (network, 9109) must never trigger a PUT: PUT replaces the account's
  // subdomain, which would rename it and break every existing Worker URL.
  const missing = detail.status === 404
    || (detail.data?.errors || []).some((error) => error && error.code === 10007);
  if (!missing) return { subdomain: '', created: false };
  for (let attempt = 0; attempt < 4; attempt++) {
    const candidate = subdomainCandidate(attempt);
    if (!SUBDOMAIN_RE.test(candidate)) continue;
    if (!(await subdomainIsFree(candidate))) continue;
    const created = await cfApiDetailed('/workers/subdomain', { method: 'PUT', body: { subdomain: candidate } });
    if (created.ok) {
      const value = created.data?.result?.subdomain || candidate;
      if (SUBDOMAIN_RE.test(value)) {
        workersSubdomain = value;
        return { subdomain: value, created: true };
      }
    }
  }
  return { subdomain: '', created: false };
}

function workersSubdomainHelp() {
  say('');
  say(`${C.bold}This Cloudflare account has no workers.dev subdomain yet.${C.reset}`);
  say('  Cloudflare creates it the first time you open the Workers page:');
  say(`    https://dash.cloudflare.com/${accountId || '<account>'}/workers`);
  say('  then re-run:  bash install.sh --quick');
  if (!apiToken) {
    say('  Or provide CLOUDFLARE_API_TOKEN (Workers Scripts:Edit) and the installer will');
    say('  register one automatically.');
  }
}

async function listWorkers() {
  const data = await cfApi('/workers/scripts');
  if (!data) return [];
  return (data.result || []).map((item) => item.id).filter(Boolean);
}

async function deleteWorker(name) {
  const data = await cfApi(`/workers/scripts/${encodeURIComponent(name)}`, 'DELETE');
  return Boolean(data);
}

/**
 * Read a KV key, keeping "the key is absent" (a 404 from Wrangler) separate from
 * "the read failed". Seeding a fresh install may only happen in the first case.
 */
function kvGetDetail(kvId, key) {
  const result = runWrangler(['kv', 'key', 'get', key, '--namespace-id', kvId, '--remote', '--text']);
  const text = `${result.stdout}\n${result.stderr}`;
  if (result.status === 0) return { ok: true, missing: false, value: result.stdout.trim() };
  return { ok: false, missing: /404|not found|10009/i.test(text), value: '' };
}

function kvGet(kvId, key) {
  const result = kvGetDetail(kvId, key);
  return result.ok ? result.value : null;
}

function kvDelete(kvId, key) {
  const result = runWrangler(['kv', 'key', 'delete', key, '--namespace-id', kvId, '--remote']);
  return result.status === 0;
}

/**
 * The panel stores a PBKDF2 hash in KV when the password is changed from the UI.
 * Compare it with the saved password so the summary can say "unchanged" with
 * confidence instead of warning about a stale file.
 */
function panelPasswordMatches(kvId, password) {
  if (!password) return false;
  const raw = kvGet(kvId, 'panel:auth');
  if (!raw) return false;
  try {
    const auth = JSON.parse(raw);
    if (!auth.salt || !auth.hash) return false;
    const salt = Buffer.from(String(auth.salt).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    const bits = pbkdf2Sync(String(password), salt, Number(auth.iterations) || 100000, 32, 'sha256');
    const actual = bits.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return actual === auth.hash;
  } catch {
    return false;
  }
}

async function kvPut(kvId, key, value) {
  const path = `/tmp/cvs-kv-${process.pid}-${Date.now()}.json`;
  writePrivateFile(path, value);
  try {
    const result = runWrangler(['kv', 'key', 'put', key, '--path', path, '--namespace-id', kvId, '--remote']);
    return result.status === 0;
  } finally {
    try { rmSync(path, { force: true }); } catch {}
  }
}

function deriveSubdomain(url) {
  try {
    const host = new URL(url).hostname;
    const parts = host.split('.');
    return parts.length >= 4 ? parts.slice(-3).join('.') : host;
  } catch { return ''; }
}

function migrateInstall(raw) {
  if (!raw || typeof raw !== 'object') return { panels: [], edge: null, kvId: '', dns: null, hub: null };
  const dns = raw.dns && raw.dns.name
    ? raw.dns
    : raw.dnsName
      ? { name: raw.dnsName, url: raw.privateDnsUrl || '', path: '/api/resolve' }
      : null;
  const hub = raw.hub && raw.hub.name ? raw.hub : raw.hubName ? { name: raw.hubName } : null;
  if (Array.isArray(raw.panels)) {
    return {
      version: 2,
      accountId: raw.accountId || '',
      kvId: raw.kvId || '',
      edge: raw.edge && raw.edge.name ? raw.edge : null,
      panels: raw.panels.filter((p) => p && p.name),
      dns,
      hub,
      workersSubdomain: raw.workersSubdomain || '',
      installedAt: raw.installedAt || '',
      edgeName: raw.edgeName || raw.edge?.name || '',
      edgeHost: raw.edgeHost || raw.edge?.host || '',
      panelName: raw.panelName || raw.panels?.[0]?.name || '',
      panelUrl: raw.panelUrl || raw.panels?.[0]?.url || '',
      panelPath: raw.panelPath || raw.panels?.[0]?.path || ''
    };
  }
  const panels = raw.panelName ? [{
    name: raw.panelName,
    url: raw.panelUrl || '',
    path: raw.panelPath || ''
  }] : [];
  return {
    version: 2,
    accountId: raw.accountId || '',
    kvId: raw.kvId || '',
    edge: raw.edgeName ? { name: raw.edgeName, host: raw.edgeHost || '' } : null,
    panels,
    dns,
    hub,
    workersSubdomain: deriveSubdomain(raw.panelUrl || ''),
    installedAt: raw.installedAt || '',
    edgeName: raw.edgeName || '',
    edgeHost: raw.edgeHost || '',
    panelName: raw.panelName || '',
    panelUrl: raw.panelUrl || '',
    panelPath: raw.panelPath || ''
  };
}

function loadInstall() {
  const source = existsSync(INSTALL_FILE) ? INSTALL_FILE : (existsSync(LEGACY_INSTALL_FILE) ? LEGACY_INSTALL_FILE : '');
  if (!source) return migrateInstall({});
  try { return migrateInstall(JSON.parse(readFileSync(source, 'utf8'))); } catch { return migrateInstall({}); }
}

function saveInstall(reg) {
  const first = reg.panels?.[0] || {};
  const payload = {
    version: 2,
    accountId: reg.accountId || accountId || '',
    kvId: reg.kvId,
    edge: reg.edge,
    panels: reg.panels,
    dns: reg.dns || null,
    hub: reg.hub || null,
    workersSubdomain: reg.workersSubdomain || deriveSubdomain(first.url || reg.edge?.host || ''),
    installedAt: reg.installedAt || new Date().toISOString(),
    edgeName: reg.edge?.name || '',
    edgeHost: reg.edge?.host || '',
    panelName: first.name || '',
    panelUrl: first.url || '',
    panelPath: first.path || ''
  };
  writePrivateFile(INSTALL_FILE, JSON.stringify(payload, null, 2));
  return payload;
}

/**
 * Probe the edge with retries. A fresh workers.dev host answers 404 until its
 * route exists; aborting on the first probe was rejecting good deployments.
 */
async function checkEdge(host, options = {}) {
  if (!host) return { state: 'unknown', kind: 'no-host' };
  const attempts = Number(process.env.CVS_HEALTH_ATTEMPTS) > 0 ? Number(process.env.CVS_HEALTH_ATTEMPTS) : (options.attempts || 8);
  const delay = Number(process.env.CVS_HEALTH_DELAY_MS) >= 0 ? Number(process.env.CVS_HEALTH_DELAY_MS) : (options.delayMs ?? 2500);
  let last = { state: 'unreachable', kind: 'network' };
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(`https://${host}/`, { signal: AbortSignal.timeout(8000) });
      const contentType = response.headers.get('content-type') || '';
      const body = await response.text();
      const result = classifyEdgeProbe({ status: response.status, contentType, body });
      if (result.state === 'healthy') return { ...result, status: response.status, attempts: attempt };
      last = { ...result, status: response.status, attempts: attempt, snippet: body.slice(0, 60) };
    } catch (error) {
      last = {
        state: hasProxyRoute ? 'unknown' : 'unreachable',
        kind: 'network',
        attempts: attempt,
        error: String(error?.message || error).slice(0, 120)
      };
    }
    if (attempt < attempts) await wait(delay);
  }
  return last;
}

async function checkPanel(panel) {
  if (!panel?.url || !panel?.path) return { state: 'unknown' };
  try {
    const response = await fetch(`${panel.url.replace(/\/$/, '')}${panel.path}/api/health`, {
      signal: AbortSignal.timeout(10000)
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.ok) return { state: 'healthy', status: response.status };
    if (response.status === 404) {
      // Same propagation window as the edge: the route is not live yet.
      return { state: 'propagating', kind: 'http-404', status: 404 };
    }
    return { state: 'unhealthy', status: response.status };
  } catch {
    return { state: hasProxyRoute ? 'unknown' : 'unreachable', kind: 'network' };
  }
}

function usableHealth(health) {
  return health?.state === 'healthy' || health?.state === 'unknown';
}

function panelConfig(name, path, edgeHost, kvId) {
  return template(join(PANEL_DIR, 'wrangler.toml.example'), {
    __HUB_NAME__: hubName,
    __DNS_URL__: privateDnsUrl,
    __PANEL_NAME__: name,
    __KV_ID__: kvId,
    __PANEL_PATH__: path,
    __EDGE_HOST__: edgeHost,
    __CF_ACCOUNT_ID__: accountId || ''
  });
}

function edgeConfig(name, kvId) {
  return template(join(EDGE_DIR, 'wrangler.toml.example'), {
    __HUB_NAME__: hubName,
    __DNS_NAME__: dnsServiceName,
    __EDGE_NAME__: name,
    __KV_ID__: kvId
  });
}

async function deployEdge(name, kvId) {
  writePrivateFile(EDGE_CONFIG, edgeConfig(name, kvId));
  const result = await deploy(EDGE_CONFIG, 'Edge Worker');
  if (!result.ok) return { ok: false, name, host: '', url: '' };
  const host = result.url ? new URL(result.url).hostname : '';
  say(`  ${C.dim}Waiting for ${host} to answer (workers.dev can take ~30 s)…${C.reset}`);
  await wait(1000);
  const health = await checkEdge(host);
  return { ok: true, name, host, url: result.url, health };
}

async function deployPanel(name, path, edgeHost, kvId, options = {}) {
  if (!path || !path.startsWith('/') || path === '/' || path.includes('//') || !/^\/[A-Za-z0-9._~/-]+$/.test(path)) path = `/work/${randHex(8)}`;
  writePrivateFile(PANEL_CONFIG, panelConfig(name, path, edgeHost, kvId));
  const result = await deploy(PANEL_CONFIG, `Panel Worker (${name})`);
  if (!result.ok) return { ok: false, name, path, url: '' };
  const url = result.url || '';
  if (options.setSecrets) {
    if ((await setSecret(PANEL_CONFIG, 'PANEL_PASSWORD', options.password)) !== 0) return { ok: false, name, path, url };
    if ((await setSecret(PANEL_CONFIG, 'SESSION_SECRET', randHex(32))) !== 0) return { ok: false, name, path, url };
    // The panel stores a hash in KV when the password is changed from the UI;
    // that hash wins over PANEL_PASSWORD, so a reset must clear it.
    kvDelete(kvId, 'panel:auth');
  }
  if (url) {
    await wait(1500);
    let health = await checkPanel({ url, path });
    for (let attempt = 0; attempt < 3 && !usableHealth(health); attempt++) {
      await wait(1500);
      health = await checkPanel({ url, path });
    }
    if (!usableHealth(health)) {
      if (probeIsInconclusive(health)) {
        warn(`Panel ${name} is deployed; its URL did not answer yet. Open it in a moment.`);
      } else {
        warn(`Panel ${name} returned HTTP ${health.status || '—'}; open it to check.`);
      }
    }
  }
  return { ok: true, name, path, url };
}

async function createKv(title) {
  const result = runWrangler(['kv', 'namespace', 'create', title]);
  const output = result.stdout + result.stderr;
  const match = /id\s*=\s*"([^"]+)"/.exec(output) || /"id"\s*:\s*"([^"]+)"/.exec(output);
  return match ? match[1] : '';
}

/**
 * True only when the KV namespace provably has no panel:state (API 404).
 * A failed read must never be mistaken for "empty", or an update could
 * overwrite a real installation with defaults.
 */
async function panelStateMissing(kvId) {
  if (!apiToken || !accountId) return false;
  const result = await cfApiText(`/storage/kv/namespaces/${encodeURIComponent(kvId)}/values/panel%3Astate`);
  return result.status === 404;
}

/** Publish a default state so a brand-new edge serves its cover page at once. */
async function seedState(kvId, newHost) {
  const env = { EDGE_HOST: newHost };
  let state = normalizeState(defaultState(env), env);
  state.settings.edgeHost = newHost;
  if (privateDnsUrl) state.settings.privateDnsUrl = privateDnsUrl;
  state.settings.defaultAlpn = ['http/1.1'];
  addAudit(state, 'installer', 'install.seed', `Initial state for ${newHost}`);
  const config = buildEdgeConfig(state);
  config.rev = (state.rev || 1) + 1;
  state.lastPublishedAt = config.publishedAt;
  const okState = await kvPut(kvId, 'panel:state', JSON.stringify(state, null, 2));
  const okConfig = await kvPut(kvId, 'edge:config', JSON.stringify(config, null, 2));
  return okState && okConfig;
}

async function syncState(kvId, newHost) {
  const read = kvGetDetail(kvId, 'panel:state');
  const raw = read.ok ? read.value : '';
  if (!raw) {
    // A fresh install has nothing to synchronise: seed a default state so the
    // edge answers with its cover page instead of "Not found" until the first
    // publish. Wrangler's own 404 is enough; the REST probe is a second opinion
    // for the case where the read failed for another reason.
    if (read.missing || await panelStateMissing(kvId)) return seedState(kvId, newHost);
    return false;
  }
  let state;
  try { state = JSON.parse(raw); } catch { return false; }
  const oldHost = state.settings?.edgeHost || '';
  state = normalizeState(state, { EDGE_HOST: newHost });
  state.settings.edgeHost = newHost;
  if (privateDnsUrl && (!state.settings.privateDnsUrl || /\.workers\.dev\//.test(state.settings.privateDnsUrl))) {
    state.settings.privateDnsUrl = privateDnsUrl;
  }
  state.settings.defaultAlpn = ['http/1.1'];
  for (const node of state.nodes || []) {
    node.security.alpn = ['http/1.1'];
    if (node.address.mode === 'domain' && node.address.value) {
      if (!node.security.sni) node.security.sni = node.address.value;
      if (!node.security.host) node.security.host = node.address.value;
    } else {
      if (!node.security.sni || node.security.sni === oldHost) node.security.sni = newHost;
      if (!node.security.host || node.security.host === oldHost) node.security.host = newHost;
    }
    if (node.address.mode === 'workersdev' && node.address.value === oldHost) node.address.value = '';
  }
  state.rev = (state.rev || 1) + 1;
  state.updatedAt = new Date().toISOString();
  addAudit(state, 'installer', 'edge.update', `Edge host set to ${newHost}`);
  const config = buildEdgeConfig(state);
  config.rev = state.rev + 1;
  state.lastPublishedAt = config.publishedAt;
  const okState = await kvPut(kvId, 'panel:state', JSON.stringify(state, null, 2));
  const okConfig = await kvPut(kvId, 'edge:config', JSON.stringify(config, null, 2));
  return okState && okConfig;
}

/**
 * A checkout holds one registry. Workers and KV namespaces are account-scoped,
 * so a registry from another account cannot be updated here. Detect it and
 * start clean instead of deploying into a namespace that does not exist.
 */
async function registryOwnership(reg) {
  if (!reg || !reg.kvId) return 'none';
  if (reg.accountId) return reg.accountId === accountId ? 'same' : 'other';
  // Registries written before 1.18.3 did not record the account. A KV id is
  // account-scoped, so ask the current account instead of guessing.
  const result = await cfApiDetailed(`/storage/kv/namespaces/${encodeURIComponent(reg.kvId)}`);
  if (result.status === 404) return 'other';
  if (result.ok) return 'same';
  return 'unknown';
}

/** Keep the old registry, then install a fresh copy on the current account. */
async function adoptRegistryForAccount(reg, args) {
  if (await registryOwnership(reg) !== 'other') return reg;
  const where = reg.accountId ? `account ${reg.accountId}` : 'another Cloudflare account';
  warn(`This checkout is installed on ${where}, but this session is ${accountId}.`);
  say('  Worker names and the KV namespace belong to one account, so they cannot be reused here.');
  if (!args.flags.has('quick') && !args.flags.has('yes')) {
    const answer = await promptLine('Install a fresh copy on this account now? [Y/n]: ');
    if (/^n/i.test(answer)) { say('  Nothing changed.'); process.exit(0); }
  }
  const backup = `${INSTALL_FILE}.${reg.accountId || 'previous-account'}`;
  try {
    renameSync(INSTALL_FILE, backup);
    ok(`Previous registry kept as ${backup}`);
  } catch {}
  say(`  ${C.dim}Installing a fresh copy on ${accountId}.${C.reset}`);
  workersSubdomain = '';
  return migrateInstall({});
}

async function detectExisting(reg) {
  const workers = await listWorkers().catch(() => []);
  const panelNames = [...new Set([
    ...(reg.panels || []).map((p) => p.name),
    ...workers.filter((name) => name.startsWith('cvs-panel-') || name.startsWith('cv-panel-') || name.startsWith('northline-web-'))
  ])];
  const edgeNames = [...new Set([
    ...(reg.edge?.name ? [reg.edge.name] : []),
    ...workers.filter((name) => name.startsWith('cvs-edge-') || name.startsWith('cv-edge-') || name.startsWith('northline-app-'))
  ])];
  const subdomain = reg.workersSubdomain || deriveSubdomain(reg.panels?.[0]?.url || reg.edge?.host || '');
  const panels = panelNames.map((name) => {
    const known = (reg.panels || []).find((p) => p.name === name);
    return known || {
      name,
      url: subdomain ? `https://${name}.${subdomain}` : '',
      path: ''
    };
  });
  const edges = edgeNames.map((name) => {
    const known = reg.edge?.name === name ? reg.edge : null;
    return known || { name, host: subdomain ? `${name}.${subdomain}` : '' };
  });
  const panelHealth = await Promise.all(panels.map(checkPanel));
  const edgeHealth = await Promise.all(edges.map((edge) => checkEdge(edge.host)));
  return { workers, panels, edges, panelHealth, edgeHealth, subdomain };
}

async function chooseMode(reg, detected, args) {
  const valid = ['install', 'update', 'new-edge', 'new-panel', 'replace-panel', 'fresh'];
  if (args.values.mode) {
    if (!valid.includes(args.values.mode)) {
      fail(`Unknown mode: ${args.values.mode}. Use ${valid.join(', ')}.`);
      process.exit(2);
    }
    return args.values.mode;
  }
  if (!detected.panels.length && !detected.edges.length) return 'install';

  const panelHealthy = detected.panelHealth.some(usableHealth);
  const edgeHealthy = detected.edgeHealth.some(usableHealth);
  const auto = !panelHealthy ? 'replace-panel' : (!edgeHealthy ? 'new-edge' : 'update');

  if (args.flags.has('yes') || !process.stdin.isTTY) return auto;

  say('');
  say(`${C.bold}Existing installation found${C.reset}`);
  say('');
  detected.panels.forEach((panel, i) => {
    const health = detected.panelHealth[i]?.state || 'unknown';
    say(`  Panel: ${panel.name}${panel.path ? `  ${panel.url}${panel.path}/` : ''}  [${health}]`);
  });
  detected.edges.forEach((edge, i) => {
    const health = detected.edgeHealth[i]?.state || 'unknown';
    say(`  Edge:  ${edge.name}  ${edge.host || '(unknown host)'}  [${health}]`);
  });
  say('');
  say(`${C.bold}What do you want to do?${C.reset}`);
  say('  1) Update the existing panel/edge code and keep data + password' + (auto === 'update' ? `  ${C.green}(recommended)${C.reset}` : ''));
  say('  2) Keep the panel, create a NEW edge, and point the panel to it' + (auto === 'new-edge' ? `  ${C.green}(recommended)${C.reset}` : ''));
  say('  3) Keep everything and ADD a second panel (same data)');
  say('  4) Replace the panel: delete old panel(s), make a new one, keep edge/data' + (auto === 'replace-panel' ? `  ${C.green}(recommended)${C.reset}` : ''));
  say('  5) Fresh install: new KV, delete old CVS Workers (data lost)');
  say('  6) Cancel');
  const defaultChoice = auto === 'update' ? 1 : auto === 'new-edge' ? 2 : 4;
  const answer = await promptLine(`Choose [1-6, default ${defaultChoice}]: `);
  const choice = !answer ? defaultChoice : Number(answer);
  if (choice === 1) return 'update';
  if (choice === 2) return 'new-edge';
  if (choice === 3) return 'new-panel';
  if (choice === 4) return 'replace-panel';
  if (choice === 5) return 'fresh';
  process.exit(0);
}

function panelLink(panel) {
  return panel.url && panel.path ? `${panel.url.replace(/\/$/, '')}${panel.path}/` : panel.url || '';
}

function printPanels(panels) {
  for (const panel of panels) {
    say(`  ${panel.name}: ${panelLink(panel) || '(URL not detected)'}`);
  }
}

/**
 * Deploy an edge and decide whether another name could help.
 *
 * Wrangler succeeding is the deployment signal. A 404 from Cloudflare on a
 * brand-new workers.dev hostname is propagation, not failure, and must not
 * trigger a second (orphaned) Worker.
 */
async function deployEdgeWithRetry({ kvId, args, detectedWorkers, attempts = 2, preferName = '', nextName }) {
  if (typeof nextName !== 'function') {
    throw new Error('deployEdgeWithRetry needs a nextName() generator');
  }
  let deployed = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const name = preferName || args.values.edgeName || await nextName();
    deployed = await deployEdge(name, kvId);
    if (deployed.name && !detectedWorkers.includes(deployed.name)) detectedWorkers.push(deployed.name);
    if (!deployed.ok) {
      warn(`Wrangler could not deploy ${name}; trying another name…`);
      continue;
    }
    if (usableHealth(deployed.health) || probeIsInconclusive(deployed.health)) return deployed;
    warn(`Edge ${name} answered ${deployed.health?.kind || deployed.health?.state} (HTTP ${deployed.health?.status || '—'}).`);
    if (!shouldRetryWithNewName(deployed.health)) return deployed;
    warn('That is a Worker-level failure, so a different name may help.');
  }
  return deployed;
}

function reportEdgeProbe(deployed, record, args) {
  if (usableHealth(deployed.health)) return true;
  warn(`Edge ${record.name} is deployed, but the HTTP probe is inconclusive.`);
  say(`  ${explainEdgeHealth(deployed.health, record.host)}`);
  if (args.flags.has('strict-health')) {
    fail('--strict-health is set, so the installer stops here.');
    say(`  Fix the hostname, then run: bash install.sh --mode update --yes`);
    process.exit(1);
  }
  warn('Continuing: Wrangler deployed the Worker successfully. Re-run --mode update once the URL answers.');
  return false;
}

/**
 * Point out Workers that look like leftovers from an earlier attempt. The
 * installer never deletes them automatically: some may be unrelated, and the
 * account owner should decide.
 */
async function reportLeftovers(edgeRecord, panelList) {
  try {
    const workers = await listWorkers();
    const keep = new Set([
      edgeRecord?.name,
      ...(panelList || []).map((panel) => panel.name),
      hubName,
      dnsServiceName
    ].filter(Boolean));
    const leftovers = workers.filter((name) => !keep.has(name) && (
      /^[a-z]+-[0-9a-f]{10}$/.test(name) ||
      /^(cvs|cv)-(edge|panel|dns|hub)-/.test(name) ||
      name.startsWith('northline-')
    ));
    if (leftovers.length) {
      warn(`Other Workers in this account look like earlier CVS attempts: ${leftovers.join(', ')}`);
      say(`  ${C.dim}They are idle and cost nothing, but you can delete the ones you do not use in Cloudflare → Workers & Pages.${C.reset}`);
    }
  } catch {}
}

/**
 * Read-only diagnosis of an existing installation: DNS resolution, whether the
 * hostnames really point at Cloudflare, what each Worker answers, and whether
 * the configured "clean IPs" are Cloudflare addresses at all.
 */
async function runDoctor(reg) {
  await captureAuth();
  if (await registryOwnership(reg) === 'other') {
    warn('This registry belongs to a different Cloudflare account.');
    say('  Run  bash install.sh --quick  to install a fresh copy on the current account.');
  }
  const edgeHost = reg.edge?.host || '';
  const panel = (reg.panels || [])[0];
  const dnsBase = reg.dns?.url ? reg.dns.url.replace(/\/api\/resolve$/, '') : '';

  say(`${C.bold}CVS doctor${C.reset}`);
  say(`  Node ${process.versions.node} · Wrangler ${WRANGLER_VERSION}`);
  say(`  Registry ${INSTALL_FILE}`);
  say('');

  const rows = [];
  const inspect = async (label, host, probe) => {
    if (!host) { rows.push({ label, host: '—', dns: 'not configured', result: '—' }); return; }
    let addresses = [];
    try {
      addresses = (await dnsPromises.lookup(host, { all: true })).map((entry) => entry.address);
    } catch {}
    const cloudflare = addresses.some((address) => isCfIp(address));
    const dnsText = addresses.length
      ? `${addresses.slice(0, 2).join(', ')}${addresses.length > 2 ? '…' : ''}${cloudflare ? ' · Cloudflare' : ' · NOT Cloudflare'}`
      : 'no DNS answer';
    let result;
    try {
      result = await probe(host);
    } catch (error) {
      result = { text: `probe failed: ${error.message || error}`, state: 'unreachable', kind: 'network' };
    }
    rows.push({ label, host, dns: dnsText, result: result.text, state: result.state, kind: result.kind, cloudflare });
  };

  await inspect('edge', edgeHost, async (host) => {
    const health = await checkEdge(host, { attempts: 2, delayMs: 800 });
    const detail = health.status ? `HTTP ${health.status}` : 'no response';
    return { text: `${health.state} · ${detail}${health.kind ? ` · ${health.kind}` : ''}`, state: health.state, kind: health.kind, status: health.status };
  });
  await inspect('panel', panel?.url ? new URL(panel.url).hostname : '', async (host) => {
    const health = await checkPanel({ url: `https://${host}`, path: panel?.path || '' });
    return { text: `${health.state} · HTTP ${health.status || '—'}`, state: health.state, status: health.status };
  });
  await inspect('dns', dnsBase ? new URL(dnsBase).hostname : '', async (host) => {
    const response = await fetch(`https://${host}/`, { signal: AbortSignal.timeout(8000) });
    return { text: `HTTP ${response.status}`, state: response.ok ? 'healthy' : 'unhealthy', status: response.status };
  });

  for (const row of rows) {
    const state = row.state === 'healthy' ? C.green + 'ok' + C.reset : C.yellow + (row.state || '?') + C.reset;
    say(`  ${row.label.padEnd(6)} ${String(row.host || '—').padEnd(46)} ${String(row.dns).padEnd(52)} ${state} ${row.result || ''}`);
  }

  // Extra context: the KV, the workers.dev subdomain, and the clean IPs the
  // panel would hand to a client.
  say('');
  say(`  KV     ${reg.kvId || '(none recorded)'}`);
  if (reg.workersSubdomain) {
    say(`  workers.dev ${reg.workersSubdomain}.workers.dev`);
  } else if (apiToken && accountId) {
    const detail = await cfApiDetailed('/workers/subdomain');
    const value = detail.ok ? (detail.data?.result?.subdomain || '') : '';
    if (value) say(`  workers.dev ${value}.workers.dev`);
    else if (detail.status === 404 || (detail.data?.errors || []).some((error) => error && error.code === 10007)) {
      warn('This account has no workers.dev subdomain yet; the installer registers one on the next run.');
    }
  }
  if (reg.kvId) {
    const raw = await kvGet(reg.kvId, 'panel:state');
    if (raw) {
      try {
        const state = JSON.parse(raw);
        const bad = [];
        for (const node of state.nodes || []) {
          if ((node.address?.mode === 'ip' || node.address?.mode === 'cfip') && node.address?.value && !isCfIp(node.address.value)) {
            bad.push(`${node.name}: ${node.address.value}`);
          }
        }
        for (const pool of state.ipPools || []) {
          for (const address of pool.addresses || []) if (!isCfIp(address)) bad.push(`${pool.name}: ${address}`);
        }
        if (bad.length) {
          warn('These addresses are not in Cloudflare\'s published ranges. A clean-IP front that forwards 443 to Cloudflare does work; a plain non-Cloudflare IP does not:');
          for (const entry of bad) say(`    ${entry}`);
          say('  Check: curl -s -o /dev/null -w "%{http_code}" --connect-to <edge-host>:443:<ip>:443 https://<edge-host>/ (200 = working front).');
          say('  If it does not answer, edit the server and choose "Automatic" or a real Cloudflare IP.');
        } else {
          ok('Every configured clean IP is a Cloudflare address.');
        }
      } catch {}
    }
  }

  say('');
  const edgeRow = rows.find((row) => row.label === 'edge');
  if (edgeRow && (!edgeRow.host || edgeRow.host === '—')) {
    warn('No edge is recorded. Run: bash install.sh --quick');
  } else if (edgeRow && edgeRow.state === 'healthy') {
    ok('The edge is serving requests.');
  } else if (edgeRow && edgeRow.kind === 'cloudflare-404') {
    warn('Cloudflare answers for the edge hostname but not with the Worker.');
    say('  Wait a minute, then re-run. If it persists: enable the workers.dev subdomain or attach a custom domain.');
  } else if (edgeRow && edgeRow.state === 'error') {
    fail('The edge Worker is deployed but throws on request.');
    say('  If this install predates 1.13.0 it enabled nodejs_compat, whose performance');
    say('  polyfill throws on the current runtime (every request becomes 1101). Redeploy:');
    say('    bash install.sh --mode update --yes');
    say('  Otherwise read the exception with:');
    say(`    npx wrangler@${WRANGLER_VERSION} tail ${edgeRow.host.split('.')[0]} --config apps/edge/wrangler.generated.toml`);
  } else if (edgeRow && edgeRow.host && edgeRow.host !== '—' && !edgeRow.cloudflare) {
    warn('The edge hostname does not resolve to Cloudflare from this machine (DNS filtering or a proxy).');
    say('  The Worker can still be fine; a client should use a real Cloudflare IP with this SNI, or DoH.');
  }
  say('');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.flags.has('help')) return help();
  noBrowser = args.flags.has('no-browser');
  if (args.values.accountId) accountId = args.values.accountId;
  const dryRun = args.flags.has('dry-run');

  say('');
  say(`${C.bold}${C.blue}CVS${C.reset} ${C.dim}— private VLESS-over-Workers relay + hidden panel${C.reset}`);
  say('');

  let reg = loadInstall();

  if (dryRun) {
    say(`${C.bold}Plan${C.reset}`);
    say(`  Existing KV:   ${reg.kvId || '(none)'}`);
    say(`  Existing edge: ${reg.edge?.name || '(none)'}`);
    say(`  Existing panels: ${(reg.panels || []).map((p) => p.name).join(', ') || '(none)'}`);
    say(`  Existing DNS:  ${reg.dns?.name || '(none)'}`);
    say(`  Existing hub:  ${reg.hub?.name || '(none)'}`);
    say(`  Mode:          ${args.values.mode || 'auto (detected after auth)'}`);
    say(`  Output file:   ${INSTALL_FILE}`);
    say('');
    return;
  }

  if (args.flags.has('doctor')) {
    await runDoctor(reg);
    return;
  }

  step(1, 7, 'Checking Node.js…');
  if (Number(process.versions.node.split('.')[0]) < 20) {
    fail('Node.js 20 or newer is required (Wrangler 4.70 needs Node 20).');
    process.exit(1);
  }
  ok(`Node ${process.versions.node}`);

  step(2, 7, 'Checking Wrangler and Cloudflare authentication…');
  const version = runWrangler(['--version']);
  if (version.status !== 0) {
    fail('Wrangler is not available.');
    say((version.stderr || version.stdout).trim());
    process.exit(1);
  }
  const reported = /(\d+\.\d+\.\d+)/.exec(`${version.stdout} ${version.stderr}`);
  if (!reported || reported[1] !== WRANGLER_VERSION) {
    fail(`Wrangler ${reported ? reported[1] : '(unknown version)'} does not match the pinned ${WRANGLER_VERSION}.`);
    say('Install the pinned release, or set CVS_WRANGLER_VERSION to the version you intend to use.');
    process.exit(1);
  }
  ok(`Wrangler ${reported[1]} (pinned)`);
  if (!(await ensureLogin())) process.exit(1);
  await captureAuth();
  ok('Cloudflare authentication is ready');

  // A fresh account has no workers.dev subdomain until the Workers dashboard is
  // opened once; register it before the first deploy so step 4 cannot fail with
  // Cloudflare error 10063.
  // A registry from another account must not be updated here, and its recorded
  // subdomain belongs to that account: adopt first, then resolve the subdomain.
  reg = await adoptRegistryForAccount(reg, args);
  const subdomain = await ensureWorkersDevSubdomain(reg.workersSubdomain);
  if (subdomain.subdomain) {
    reg.workersSubdomain = subdomain.subdomain;
    if (subdomain.created) ok(`Registered workers.dev subdomain ${subdomain.subdomain}.workers.dev`);
  }

  step(3, 7, 'Inspecting existing installation…');
  const detected = await detectExisting(reg);
  if (detected.panels.length) {
    say(`${C.dim}Panels:${C.reset}`);
    detected.panels.forEach((p, i) => say(`  ${p.name} [${detected.panelHealth[i]?.state || 'unknown'}] ${panelLink(p)}`));
  }
  if (detected.edges.length) {
    say(`${C.dim}Edges:${C.reset}`);
    detected.edges.forEach((e, i) => say(`  ${e.name} [${detected.edgeHealth[i]?.state || 'unknown'}] ${e.host}`));
  }
  if (!detected.panels.length && !detected.edges.length) ok('No existing panel/edge found');
  // --quick is fully non-interactive: update an existing installation, or
  // install when there is none. It never writes the password to disk.
  const mode = args.flags.has('quick')
    ? (reg.kvId && reg.edge?.name && (reg.panels || []).length ? 'update' : 'install')
    : await chooseMode(reg, detected, args);

  const password = args.values.password || randomPassword();
  if (password.length < 12 || /[\r\n]/.test(password)) {
    fail('Password must be at least 12 characters and contain no newlines.');
    process.exit(1);
  }

  let kvId = args.values.kvId || (mode === 'fresh' ? '' : reg.kvId);
  if (!kvId) {
    step(4, 7, 'Preparing the KV namespace…');
    kvId = mode === 'fresh' ? await createKv(`CVS_KV_${randHex(4)}`) : await ensureKv();
    if (!kvId) process.exit(1);
  } else {
    ok(`Using KV namespace ${kvId}`);
  }

  const sameInstallation = mode !== 'fresh' && kvId === reg.kvId;
  // Save what we know as soon as we know it, so a later failure cannot orphan
  // the KV namespace or a deployed Worker.
  const persist = (partial) => {
    try { saveInstall({ ...reg, ...partial }); } catch {}
  };
  persist({ kvId });
  // Prefer the registry: a generated file can be left over from an install on
  // another account (or another KV) and would deploy a duplicate Worker.
  const previousName = (service) => {
    const recorded = service === 'sessions' ? reg.hub?.name : service === 'dns' ? reg.dns?.name : '';
    if (recorded) return recorded;
    const file = join(ROOT, 'apps', service, 'wrangler.generated.toml');
    if (!sameInstallation || !existsSync(file)) return '';
    return /^name = "([a-z0-9-]+)"$/m.exec(readFileSync(file, 'utf8'))?.[1] || '';
  };
  hubName = previousName('sessions') || reg.hub?.name || `cvs-hub-${kvId.slice(0, 8)}`;
  const dnsName = previousName('dns') || reg.dns?.name || `cvs-dns-${kvId.slice(0, 8)}`;
  dnsServiceName = dnsName;
  for (const [app, replacements] of [['sessions', { __HUB_NAME__: hubName }], ['dns', { __DNS_NAME__: dnsName }]]) {
    const dir = join(ROOT, 'apps', app);
    const file = join(dir, 'wrangler.generated.toml');
    writePrivateFile(file, template(join(dir, 'wrangler.toml.example'), replacements));
    const result = await deploy(file, app + ' Worker');
    if (!result.ok || (app === 'dns' && !result.url)) process.exit(1);
    if (app === 'dns') privateDnsUrl = result.url.replace(/\/$/, '') + '/api/resolve';
  }

  if (args.values.password && !args.flags.has('reset-password') && ['update', 'new-edge', 'new-panel'].includes(mode) && (reg.panels || []).length) {
    warn('Existing panel password is kept. Use --reset-password to apply --password.');
  }

  let edge = reg.edge ? { ...reg.edge } : null;
  let panels = (reg.panels || []).map((p) => ({ ...p }));
  let newPassword = false;

  const newEdgeName = async (existing = []) => {
    for (let i = 0; i < 8; i++) {
      const name = randomWorkerName();
      if (!existing.includes(name)) return name;
    }
    return randomWorkerName();
  };

  if (mode === 'install' || mode === 'fresh') {
    if (mode === 'fresh') {
      if (!args.flags.has('yes')) {
        const answer = await promptLine('Delete ALL existing CVS edge and panel Workers and create a fresh KV? Data will be lost. [y/N]: ');
        if (!/^y/i.test(answer)) process.exit(0);
      }
      for (const panel of detected.panels) {
        if (await deleteWorker(panel.name)) ok(`Deleted panel ${panel.name}`);
        else warn(`Could not delete panel ${panel.name}`);
      }
      for (const oldEdge of detected.edges) {
        if (await deleteWorker(oldEdge.name)) ok(`Deleted edge ${oldEdge.name}`);
        else warn(`Could not delete edge ${oldEdge.name}`);
      }
    }
    step(5, 7, 'Deploying a new edge…');
    const deployed = await deployEdgeWithRetry({ kvId, args, detectedWorkers: detected.workers, attempts: 2, nextName: () => newEdgeName(detected.workers) });
    if (!deployed?.ok) {
      fail('Wrangler could not deploy the edge. The error above is from Cloudflare.');
      process.exit(1);
    }
    edge = { name: deployed.name, host: deployed.host };
    persist({ kvId, edge });
    ok(`Edge: https://${edge.host}`);
    reportEdgeProbe(deployed, edge, args);

    const panelName = args.values.panelName || randomWorkerName();
    let panelPath = args.values.panelPath || `/work/${randHex(8)}`;
    if (!panelPath.startsWith('/')) panelPath = `/${panelPath}`;
    if (panelPath === '/' || !/^\/[A-Za-z0-9._~/-]+$/.test(panelPath)) { fail('Invalid panel path.'); process.exit(1); }
    const panel = await deployPanel(panelName, panelPath, edge.host, kvId, { setSecrets: true, password });
    if (!panel.ok) process.exit(1);
    panels = [panel];
    newPassword = true;
    persist({ kvId, edge, panels });
    await syncState(kvId, edge.host).catch(() => {});
  } else if (mode === 'update') {
    step(5, 7, 'Updating the existing edge…');
    if (!edge?.name) {
      fail('No existing edge to update. Use --mode new-edge or install.');
      process.exit(1);
    }
    let deployed = await deployEdge(edge.name, kvId);
    if (!deployed.ok) {
      warn(`Wrangler could not update ${edge.name}; creating a fresh edge instead.`);
      deployed = await deployEdgeWithRetry({ kvId, args, detectedWorkers: detected.workers, attempts: 2, nextName: () => newEdgeName(detected.workers) });
    } else if (shouldRetryWithNewName(deployed.health)) {
      // Only a Worker-level failure justifies abandoning the known-good name.
      warn(`Existing edge ${edge.name} returned ${deployed.health?.kind || deployed.health?.state}. Trying a fresh name…`);
      deployed = await deployEdgeWithRetry({ kvId, args, detectedWorkers: detected.workers, attempts: 2, nextName: () => newEdgeName(detected.workers) });
    }
    if (!deployed?.ok) {
      fail('Wrangler could not deploy an edge.');
      process.exit(1);
    }
    edge = { name: deployed.name, host: deployed.host };
    persist({ kvId, edge });
    ok(`Edge: https://${edge.host}`);
    reportEdgeProbe(deployed, edge, args);

    step(6, 7, 'Updating the existing panel code…');
    if (!panels.length) {
      const panelName = randomWorkerName();
      const panelPath = `/work/${randHex(8)}`;
      const panel = await deployPanel(panelName, panelPath, edge.host, kvId, { setSecrets: true, password });
      if (!panel.ok) process.exit(1);
      panels = [panel];
      newPassword = true;
      persist({ kvId, edge, panels });
    } else {
      const updated = [];
      for (const panel of panels) {
        const deployedPanel = await deployPanel(panel.name, panel.path || `/work/${randHex(8)}`, edge.host, kvId, {
          setSecrets: args.flags.has('reset-password'),
          password
        });
        if (!deployedPanel.ok) process.exit(1);
        updated.push({ ...panel, url: deployedPanel.url || panel.url, path: deployedPanel.path });
      }
      panels = updated;
      newPassword = args.flags.has('reset-password');
      persist({ kvId, edge, panels });
    }
    await syncState(kvId, edge.host).catch(() => {});
  } else if (mode === 'new-edge') {
    step(5, 7, 'Creating a new edge while keeping the panel/data…');
    const deployed = await deployEdgeWithRetry({ kvId, args, detectedWorkers: detected.workers, attempts: 3, nextName: () => newEdgeName(detected.workers) });
    if (!deployed?.ok) {
      fail('Wrangler could not deploy the new edge.');
      process.exit(1);
    }
    edge = { name: deployed.name, host: deployed.host };
    persist({ kvId, edge });
    ok(`Edge: https://${edge.host}`);
    reportEdgeProbe(deployed, edge, args);

    if (!panels.length) {
      const panel = await deployPanel(randomWorkerName(), `/work/${randHex(8)}`, edge.host, kvId, { setSecrets: true, password });
      if (!panel.ok) process.exit(1);
      panels = [panel];
      newPassword = true;
    } else {
      for (const panel of panels) {
        const refreshed = await deployPanel(panel.name, panel.path, edge.host, kvId);
        if (!refreshed.ok) process.exit(1);
        panel.url = refreshed.url || panel.url;
        panel.path = refreshed.path || panel.path;
      }
    }
    await syncState(kvId, edge.host).catch(() => {});
  } else if (mode === 'new-panel') {
    step(5, 7, 'Adding a second panel…');
    if (!edge?.name) {
      fail('No edge found. Use --mode fresh or install first.');
      process.exit(1);
    }
    const panelName = args.values.panelName || randomWorkerName();
    let panelPath = args.values.panelPath || `/work/${randHex(8)}`;
    if (!panelPath.startsWith('/')) panelPath = `/${panelPath}`;
    if (panelPath === '/' || !/^\/[A-Za-z0-9._~/-]+$/.test(panelPath)) { fail('Invalid panel path.'); process.exit(1); }
    const panel = await deployPanel(panelName, panelPath, edge.host, kvId, { setSecrets: true, password });
    if (!panel.ok) process.exit(1);
    panels.push(panel);
    newPassword = true;
  } else if (mode === 'replace-panel') {
    step(5, 7, 'Replacing the panel…');
    if (!edge?.name) {
      fail('No edge found. Use --mode fresh or install first.');
      process.exit(1);
    }
    if (!args.flags.has('yes')) {
      const answer = await promptLine('Delete the existing panel Worker(s) and create a new one? [y/N]: ');
      if (!/^y/i.test(answer)) process.exit(0);
    }
    const panelName = args.values.panelName || randomWorkerName();
    let panelPath = args.values.panelPath || `/work/${randHex(8)}`;
    if (!panelPath.startsWith('/')) panelPath = `/${panelPath}`;
    if (panelPath === '/' || !/^\/[A-Za-z0-9._~/-]+$/.test(panelPath)) { fail('Invalid panel path.'); process.exit(1); }
    const panel = await deployPanel(panelName, panelPath, edge.host, kvId, { setSecrets: true, password });
    if (!panel.ok) process.exit(1);
    for (const oldPanel of panels) {
      if (await deleteWorker(oldPanel.name)) ok(`Deleted old panel ${oldPanel.name}`);
      else warn(`Could not delete ${oldPanel.name}; it may remain in Cloudflare.`);
    }
    panels = [panel];
    newPassword = true;
  }

  step(7, 7, 'Saving installation details…');
  const saved = saveInstall({
    kvId,
    edge,
    panels,
    dns: { name: dnsName, url: privateDnsUrl ? new URL(privateDnsUrl).origin : '', path: '/api/resolve' },
    hub: { name: hubName },
    workersSubdomain: workersSubdomain || detected.subdomain || deriveSubdomain(panels[0]?.url || ''),
    installedAt: new Date().toISOString()
  });
  ok(`Saved ${INSTALL_FILE}`);

  if (newPassword && args.flags.has('save-secrets')) {
    const secretPath = join(ROOT, 'cvs-secrets.txt');
    writePrivateFile(secretPath, `Panel: ${panelLink(panels[0])}\nPassword: ${password}\n`);
    ok(`Password saved to ${secretPath} (mode 0600)`);
  }

  await reportLeftovers(edge, panels);

  say('');
  say(`${C.green}${C.bold}Done — mode: ${mode}${C.reset}`);
  say('');
  say(`${C.bold}Panel${C.reset}`);
  printPanels(panels);
  if (newPassword) {
    say('');
    say(`${C.bold}Password (new)${C.reset}`);
    say(`  ${password}`);
  } else {
    say('');
    say(`${C.bold}Password${C.reset}`);
    const saved = join(ROOT, 'cvs-secrets.txt');
    const savedPassword = existsSync(saved)
      ? (/-?Password:\s*(\S+)/.exec(readFileSync(saved, 'utf8')) || [])[1] || ''
      : '';
    const changedInPanel = kvGetDetail(kvId, 'panel:auth').ok;
    if (savedPassword && panelPasswordMatches(kvId, savedPassword)) {
      say(`  unchanged — saved in ${saved}`);
      say(`  ${C.dim}cat ${saved}  (mode 0600)${C.reset}`);
    } else if (changedInPanel) {
      say(`  changed from inside the panel — cvs-secrets.txt may be out of date.`);
      say(`  ${C.dim}Reset it with:${C.reset}`);
      say(`    bash install.sh --mode update --yes --reset-password --save-secrets`);
    } else if (savedPassword) {
      say(`  unchanged — saved in ${saved}`);
      say(`  ${C.dim}cat ${saved}  (mode 0600)${C.reset}`);
    } else {
      say(`  unchanged — existing panel secrets were kept.`);
      say(`  ${C.dim}If you do not have it, set a new one:${C.reset}`);
      say(`    bash install.sh --mode update --yes --reset-password --save-secrets`);
    }
  }
  say('');
  say(`${C.bold}Edge host${C.reset}`);
  say(`  ${edge?.host || '(not set)'}`);
  say('');
  say(`${C.bold}Next${C.reset}`);
  say('  1. Open the panel and sign in.');
  say('  2. Home → Create my server.');
  say('  3. Copy the subscription/QR into V2rayNG.');
  say('  4. For Chrome/Android: enable DNS DoH and Block UDP 443 (QUIC).');
  say('');
  say(`${C.bold}Plan limits${C.reset}`);
  say('  Free: 100k requests/day, 10 ms CPU, 50 subrequests/request.');
  say('  For sustained heavy use, Workers Paid is recommended (30 s CPU default,');
  say('  10,000+ subrequests). Then add to the edge config and redeploy:');
  say('    [limits]');
  say('    cpu_ms = 30_000');
  say('    subrequests = 10_000');
  say('  and set Setup -> DoH queries per connection to 0 (no guard).');
  say('');
  say(`${C.dim}Cloudflare may limit or suspend accounts for undue burden or for`);
  say(`getting around usage limits. Use a separate account, keep volume low, no resale.${C.reset}`);
  say('');
  say(`${C.dim}Keep the panel URL and password private. workers.dev cannot use ECH;`);
  say(`Cloudflare-hosted destinations still need an upstream relay/VPS.${C.reset}`);
  say('');
}

main().catch((error) => {
  fail(error?.message || String(error));
  process.exit(1);
});
