#!/usr/bin/env node
/**
 * CV installer.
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
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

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
const INSTALL_FILE = join(ROOT, '.cv-install.json');
const EDGE_CONFIG = join(EDGE_DIR, 'wrangler.generated.toml');
const PANEL_CONFIG = join(PANEL_DIR, 'wrangler.generated.toml');

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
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
    else {
      fail(`Unknown option: ${arg}`);
      process.exit(2);
    }
  }
  return out;
}

function help() {
  say(`CV installer

Usage:
  node scripts/install.mjs [options]

Options:
  --password <value>     Use a specific panel password (otherwise generated)
  --kv-id <id>           Reuse an existing CV_KV namespace id
  --edge-name <name>     Edge Worker name (otherwise generated)
  --panel-name <name>    Panel Worker name (otherwise generated)
  --panel-path <path>    Secret panel path, e.g. /c-abc123 (otherwise generated)
  --save-secrets         Write the generated password to cv-secrets.txt (0600)
  --dry-run              Print the plan without creating or deploying anything
  --no-browser           Do not open the Cloudflare token page automatically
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
  CV_WRANGLER            Path to a specific wrangler binary
  CV_WRANGLER_VERSION    Override the pinned Wrangler version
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
  say(`  ${C.dim}Disable auto-open with --no-browser or CV_NO_BROWSER=1.${C.reset}`);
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
  const configured = process.env.CV_WRANGLER;
  if (configured) return { cmd: configured, prefix: [] };
  const local = process.platform === 'win32'
    ? join(ROOT, 'node_modules', '.bin', 'wrangler.cmd')
    : join(ROOT, 'node_modules', '.bin', 'wrangler');
  if (existsSync(local)) return { cmd: local, prefix: [] };
  // Pinned to the newest line that still supports Node 20. Override with
  // CV_WRANGLER_VERSION if you keep Node 22+ and want a newer release.
  const version = process.env.CV_WRANGLER_VERSION || '4.70.0';
  return {
    cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx',
    prefix: ['--yes', `wrangler@${version}`]
  };
}

const WRANGLER = findWrangler();
const TOKEN_URL = 'https://dash.cloudflare.com/profile/api-tokens';
let noBrowser = false;
let browserOpened = false;

function commandExists(command) {
  const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', [command], { stdio: 'ignore' });
  return probe.status === 0;
}

function openBrowser(url) {
  if (noBrowser || process.env.CV_NO_BROWSER) return false;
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
  const who = runWrangler(['whoami']);
  if (who.status === 0 && !/not logged in/i.test(who.stdout + who.stderr)) {
    return true;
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
    const existing = namespaces.find((n) => n && n.title === 'CV_KV');
    if (existing && existing.id) {
      ok(`Reusing KV namespace CV_KV (${existing.id})`);
      return existing.id;
    }
  } else if (needsToken(list) || needsAccount(list)) {
    // runWithTokenRetry() already printed the fix.
    return '';
  }

  const created = await runWithTokenRetry(['kv', 'namespace', 'create', 'CV_KV']);
  const output = created.stdout + created.stderr;
  const match = /id\s*=\s*"([^"]+)"/.exec(output) || /"id"\s*:\s*"([^"]+)"/.exec(output);
  if (match) {
    ok(`Created KV namespace CV_KV (${match[1]})`);
    return match[1];
  }

  // A simultaneous create can race; try listing once more.
  const retry = await runWithTokenRetry(['kv', 'namespace', 'list']);
  const namespaces = retry.status === 0 ? parseJson(retry.stdout) || [] : [];
  const existing = namespaces.find((n) => n && n.title === 'CV_KV');
  if (existing && existing.id) {
    ok(`Reusing KV namespace CV_KV (${existing.id})`);
    return existing.id;
  }

  fail('Could not create the KV namespace. Wrangler said:');
  say(output.trim() || '(no output)');
  if (needsAccount(created) || needsAccount(retry)) accountHelp();
  else tokenHelp();
  return '';
}

async function deploy(configPath, label) {
  const result = await runWithTokenRetry(['deploy', '--config', configPath]);
  const output = `${result.stdout}\n${result.stderr}`.trim();
  if (result.status !== 0) {
    fail(`${label} deployment failed. Wrangler said:`);
    say(output || '(no output)');
    if (needsAccount(result)) accountHelp();
    else if (needsToken(result)) tokenHelp();
    return { ok: false, url: '' };
  }
  const url = extractWorkerUrl(output);
  if (!url) {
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

function loadInstall() {
  if (!existsSync(INSTALL_FILE)) return {};
  try { return JSON.parse(readFileSync(INSTALL_FILE, 'utf8')); } catch { return {}; }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.flags.has('help')) return help();

  const previous = loadInstall();
  const edgeName = args.values.edgeName || previous.edgeName || `cv-edge-${randHex(3)}`;
  const panelName = args.values.panelName || previous.panelName || `cv-panel-${randHex(3)}`;
  let panelPath = (args.values.panelPath || previous.panelPath || `/c-${randHex(8)}`).replace(/\/+$/, '');
  if (!panelPath.startsWith('/')) panelPath = `/${panelPath}`;
  if (panelPath === '/' || panelPath.includes('//') || !/^\/[A-Za-z0-9._~/-]+$/.test(panelPath)) {
    fail('Panel path must be a non-root path using only letters, numbers, dot, underscore, tilde, slash, and hyphen.');
    process.exit(1);
  }
  const password = args.values.password || randomPassword();
  const saveSecrets = args.flags.has('save-secrets');
  const dryRun = args.flags.has('dry-run');
  noBrowser = args.flags.has('no-browser');

  if (password.length < 12 || /[\r\n]/.test(password)) {
    fail('Password must be at least 12 characters and contain no newlines.');
    process.exit(1);
  }
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(edgeName) || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(panelName)) {
    fail('Worker names must be lowercase letters, numbers, or hyphens, start with a letter/number, and be at most 63 characters.');
    process.exit(1);
  }

  say('');
  say(`${C.bold}${C.blue}CV${C.reset} ${C.dim}— private VLESS-over-Workers relay + hidden panel${C.reset}`);
  say('');

  if (dryRun) {
    say(`${C.bold}Plan${C.reset}`);
    say(`  KV namespace:  CV_KV (reuse if it exists)`);
    say(`  Edge Worker:   ${edgeName}`);
    say(`  Panel Worker:  ${panelName}`);
    say(`  Panel path:    ${panelPath}`);
    say(`  Password:      ${password}`);
    say(`  Output file:   ${INSTALL_FILE}`);
    say('');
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
    fail('Wrangler is not available. Run `npm install` or install it globally.');
    say((version.stderr || version.stdout).trim());
    process.exit(1);
  }
  ok(version.stdout.trim().split('\n')[0] || 'wrangler available');
  if (!(await ensureLogin())) process.exit(1);
  ok('Cloudflare authentication is ready');

  step(3, 7, 'Preparing the KV namespace…');
  const kvId = await ensureKv(args.values.kvId || previous.kvId);
  if (!kvId) process.exit(1);

  step(4, 7, 'Deploying the edge Worker…');
  const edgeToml = template(join(EDGE_DIR, 'wrangler.toml.example'), {
    __EDGE_NAME__: edgeName,
    __KV_ID__: kvId
  });
  writeFileSync(EDGE_CONFIG, edgeToml);
  const edge = await deploy(EDGE_CONFIG, 'Edge Worker');
  if (!edge.ok) process.exit(1);
  const edgeHost = edge.url ? new URL(edge.url).hostname : '';
  if (!edgeHost) {
    fail('Could not determine the edge hostname. Open the Cloudflare dashboard, copy the Worker URL, and set it in the panel Settings.');
  }

  step(5, 7, 'Deploying the hidden panel…');
  const panelToml = template(join(PANEL_DIR, 'wrangler.toml.example'), {
    __PANEL_NAME__: panelName,
    __KV_ID__: kvId,
    __PANEL_PATH__: panelPath,
    __EDGE_HOST__: edgeHost
  });
  writeFileSync(PANEL_CONFIG, panelToml);
  const panel = await deploy(PANEL_CONFIG, 'Panel Worker');
  if (!panel.ok) process.exit(1);

  step(6, 7, 'Setting the panel password and session secret…');
  if ((await setSecret(PANEL_CONFIG, 'PANEL_PASSWORD', password)) !== 0) {
    fail('Could not set PANEL_PASSWORD.');
    process.exit(1);
  }
  const sessionSecret = randHex(32);
  if ((await setSecret(PANEL_CONFIG, 'SESSION_SECRET', sessionSecret)) !== 0) {
    fail('Could not set SESSION_SECRET.');
    process.exit(1);
  }
  ok('Secrets set');

  step(7, 7, 'Saving installation details…');
  const panelUrl = panel.url || '';
  const panelLink = panelUrl ? `${panelUrl}${panelPath}/` : `(open the Cloudflare dashboard → Workers → ${panelName})`;
  const install = {
    edgeName,
    panelName,
    edgeHost,
    panelUrl,
    panelPath,
    kvId,
    installedAt: new Date().toISOString()
  };
  writeFileSync(INSTALL_FILE, JSON.stringify(install, null, 2));
  ok(`Saved ${INSTALL_FILE}`);

  if (saveSecrets) {
    const secretPath = join(ROOT, 'cv-secrets.txt');
    writeFileSync(secretPath, `Panel: ${panelLink}\nPassword: ${password}\n`, { mode: 0o600 });
    try { chmodSync(secretPath, 0o600); } catch {}
    ok(`Password saved to ${secretPath}`);
  }

  say('');
  say(`${C.green}${C.bold}Installation complete.${C.reset}`);
  say('');
  say(`${C.bold}Panel${C.reset}`);
  say(`  ${panelLink}`);
  say('');
  say(`${C.bold}Password${C.reset}`);
  say(`  ${password}`);
  say('');
  say(`${C.bold}Edge host${C.reset} ${C.dim}(set automatically)${C.reset}`);
  say(`  ${edgeHost || '(not detected — set it in Settings)'}`);
  say('');
  say(`${C.bold}Next${C.reset}`);
  say('  1. Open the panel and sign in.');
  say('  2. Nodes → New node → choose workers.dev, a custom domain, or an IP.');
  say('  3. Users → New user → copy the V2rayNG subscription URL.');
  say('  4. Publish. The edge picks up the config within ~30 seconds.');
  say('  5. In V2rayNG: Subscription settings → + → paste → Update.');
  say('');
  say(`${C.dim}workers.dev cannot use ECH. Add a custom domain on Cloudflare and`);
  say(`recreate the node in domain mode for the strongest stealth.${C.reset}`);
  say('');
  say(`${C.dim}Keep the panel URL and password private. Re-running the installer`);
  say(`reuses the KV namespace and worker names, and resets the password.${C.reset}`);
  say('');
}

main().catch((error) => {
  fail(error?.message || String(error));
  process.exit(1);
});
