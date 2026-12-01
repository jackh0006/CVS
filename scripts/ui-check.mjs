#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Real-browser UI check (headless Chromium over CDP, no dependencies).
 *
 *   CVS_PANEL_URL=http://127.0.0.1:8788/work/dev \
 *   CVS_PANEL_PASSWORD=... node scripts/ui-check.mjs
 *
 * It logs in, visits every view, toggles theme and language, captures
 * screenshots into docs/screens/, and fails on console errors, exceptions,
 * CSP violations, horizontal overflow, unlabelled buttons, low contrast text,
 * small touch targets or API responses >= 400.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.CVS_PANEL_URL || 'http://127.0.0.1:8788/work/dev').replace(/\/$/, '');
const PASSWORD = process.env.CVS_PANEL_PASSWORD || '';
const OUT = join(ROOT, 'docs', 'screens');
const CHROME = process.env.CHROME_BIN || '/usr/bin/chromium';
const PORT = 9333;

mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForDevtools() {
  for (let i = 0; i < 120; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      if (response.ok) return (await response.json()).find((target) => target.type === 'page');
    } catch {}
    await sleep(250);
  }
  throw new Error('devtools did not start');
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
        return;
      }
      this.events.push(message);
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`${method} timed out`));
        }
      }, 20000);
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'evaluate failed');
    return result.result.value;
  }
}

const problems = [];
const record = (message) => { if (!problems.includes(message)) problems.push(message); };

function auditExpression() {
  return `(() => {
    const issues = [];
    const visible = (el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    };
    const rgb = (value) => {
      const match = String(value).match(/rgba?\\(([^)]+)\\)/);
      if (!match) return null;
      const parts = match[1].split(',').map(Number);
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    };
    const lum = ({ r, g, b }) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const gradient = (el) => {
      let node = el;
      while (node) {
        const style = getComputedStyle(node);
        if (style.backgroundImage && style.backgroundImage !== 'none') return true;
        node = node.parentElement;
      }
      return false;
    };
    const background = (el) => {
      let node = el;
      while (node) {
        const style = getComputedStyle(node);
        const color = rgb(style.backgroundColor);
        if (color && color.a > 0.5) return color;
        node = node.parentElement;
      }
      return rgb(getComputedStyle(document.body).backgroundColor) || { r: 11, g: 13, b: 17, a: 1 };
    };
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      issues.push('horizontal overflow: ' + document.documentElement.scrollWidth + '>' + window.innerWidth);
    }
    for (const el of document.querySelectorAll('button, [role="button"], a')) {
      if (!visible(el)) continue;
      if (el.tagName === 'A' && el.closest('p, li, .notice')) continue; // inline text links are exempt
      const name = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim();
      if (!name) issues.push('control without a name: <' + el.tagName.toLowerCase() + ' class="' + el.className + '">');
      const rect = el.getBoundingClientRect();
      if (window.innerWidth <= 900 && (rect.width < 40 || rect.height < 40)) {
        issues.push('small target ' + Math.round(rect.width) + 'x' + Math.round(rect.height) + ': ' + name.slice(0, 30));
      }
    }
    for (const el of document.querySelectorAll('p, span, td, th, label, h1, h2, h3, a, button, li, .badge, .kv')) {
      if (!visible(el) || !el.textContent.trim()) continue;
      if (gradient(el)) continue; // gradients cannot be measured reliably
      const style = getComputedStyle(el);
      const fg = rgb(style.color);
      if (!fg) continue;
      const bg = background(el);
      const ratio = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const min = large ? 3 : 4.5;
      if (ratio < min && style.opacity !== '0') {
        issues.push('contrast ' + ratio.toFixed(2) + ' < ' + min + ': ' + el.textContent.trim().slice(0, 40));
      }
    }
    return [...new Set(issues)].slice(0, 40);
  })()`;
}

async function main() {
  const chrome = spawn(CHROME, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${PORT}`,
    '--user-data-dir=/tmp/cvs-ui-profile',
    'about:blank'
  ], { stdio: 'ignore' });

  let cdp;
  try {
    const target = await waitForDevtools();
    cdp = new Cdp(target.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');
    // Never trust the browser cache during the audit: versioned assets are
    // immutable in production, so a stale copy would mask a real regression.
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));`
    });

    const consoleErrors = [];
    const apiErrors = [];

    const pump = () => {
      for (const event of cdp.events.splice(0)) {
        if (event.method === 'Runtime.exceptionThrown') {
          consoleErrors.push(event.params.exceptionDetails?.exception?.description || event.params.exceptionDetails?.text || 'exception');
        }
        if (event.method === 'Runtime.consoleAPICalled' && event.params.type === 'error') {
          consoleErrors.push(event.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
        }
        if (event.method === 'Log.entryAdded' && event.params.entry.level === 'error') {
          consoleErrors.push(event.params.entry.text);
        }
        if (event.method === 'Network.responseReceived' && event.params.response.url.includes('/api/')) {
          const status = event.params.response.status;
          if (status >= 400 && !event.params.response.url.includes('/api/session')) {
            apiErrors.push(status + ' ' + event.params.response.url.split('/api/')[1]);
          }
        }
      }
    };

    const navigate = async (url) => {
      await cdp.send('Page.navigate', { url });
      await sleep(1200);
      pump();
    };

    const setup = async (width, height) => cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: width <= 480
    });

    const shot = async (name) => {
      pump();
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
    };

    await setup(1366, 768);
    await navigate(`${BASE}/`);
    await shot('1366-dark-login');
    await setup(360, 740);
    await shot('360-dark-login');
    await setup(1366, 768);
    if (PASSWORD) {
      const login = await cdp.evaluate(`fetch('${BASE}/api/login', {method:'POST', headers:{'content-type':'application/json','x-studio-request':'1'}, body: JSON.stringify({password: ${JSON.stringify(PASSWORD)}})}).then(r => r.status)`);
      if (login !== 200) throw new Error(`login failed with ${login}`);
      await navigate(`${BASE}/`);
    }

    const views = ['dashboard', 'nodes', 'users', 'addresses', 'settings', 'sessions', 'audit', 'faq'];
    const visit = async (view) => {
      await cdp.evaluate(`document.querySelector('[data-nav="${view}"]')?.click()`);
      await sleep(500);
      pump();
      const state = await cdp.evaluate(`(() => {
        const title = document.querySelector('.topbar h1');
        const content = document.getElementById('content');
        return { title: title ? title.textContent.trim() : '', children: content ? content.children.length : 0, body: document.body.innerText.length };
      })()`);
      if (!state.title || state.children === 0) record(`view ${view} did not render`);
    };

    // Desktop, dark, all views.
    for (const view of views) {
      await visit(view);
      await shot(`1366-dark-${view}`);
    }
    await visit('dashboard');
    await cdp.evaluate(`document.querySelector('[data-action="theme"]')?.click()`);
    await sleep(300);
    await shot('1366-light-dashboard');
    await cdp.evaluate(`document.querySelector('[data-action="theme"]')?.click()`);
    await sleep(200);

    // Link page with QR (desktop).
    await visit('nodes');
    await cdp.evaluate(`document.querySelector('[data-action="show-link"]')?.click()`);
    await sleep(900);
    pump();
    await shot('1366-dark-link');

    // Mobile, dark, all views.
    await setup(360, 740);
    for (const view of views) {
      await visit(view);
      await shot(`360-dark-${view}`);
    }
    await visit('nodes');
    await cdp.evaluate(`document.querySelector('[data-action="show-link"]')?.click()`);
    await sleep(900);
    pump();
    await shot('360-dark-link');

    // Mobile light + Persian RTL.
    await cdp.evaluate(`document.querySelector('[data-action="theme"]')?.click()`);
    await visit('dashboard');
    await shot('360-light-dashboard');
    await cdp.evaluate(`document.querySelector('[data-action="lang"]')?.click()`);
    await sleep(800);
    await visit('dashboard');
    await shot('360-light-fa-dashboard');
    await visit('settings');
    await shot('360-light-fa-settings');
    const dir = await cdp.evaluate('document.documentElement.dir');
    const lang = await cdp.evaluate('document.documentElement.lang');
    if (!(dir === 'rtl' && lang === 'fa')) record(`language switch failed (lang=${lang} dir=${dir})`);

    // Tablet.
    await cdp.evaluate(`document.querySelector('[data-action="lang"]')?.click()`);
    await sleep(600);
    await cdp.evaluate(`document.querySelector('[data-action="theme"]')?.click()`);
    await setup(768, 1024);
    await visit('dashboard');
    await shot('768-dark-dashboard');
    await visit('nodes');
    await shot('768-dark-nodes');

    // Command palette.
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', modifiers: 2 });
    await sleep(400);
    await shot('360-dark-palette');
    await cdp.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await sleep(200);

    // Audit the mobile dashboard in both themes.
    for (const [label, run] of [
      ['mobile-dark', async () => { await cdp.evaluate(`document.querySelector('[data-action="theme"]')?.click()`); await sleep(200); await visit('dashboard'); }],
      ['mobile-light', async () => { await cdp.evaluate(`document.querySelector('[data-action="theme"]')?.click()`); await sleep(200); await visit('dashboard'); }]
    ]) {
      await run();
      const issues = await cdp.evaluate(auditExpression());
      for (const issue of issues) record(`${label}: ${issue}`);
    }

    const csp = await cdp.evaluate('window.__csp || []');
    for (const violation of csp) record('CSP: ' + violation);
    for (const error of consoleErrors) record('console: ' + error);
    for (const error of apiErrors) record('api: ' + error);

    const size = await cdp.evaluate(`({w: innerWidth, h: innerHeight, scroll: document.documentElement.scrollWidth})`);
    console.log('viewport', size, 'screenshots in docs/screens');
  } finally {
    try { cdp?.ws.close(); } catch {}
    chrome.kill('SIGKILL');
  }

  if (problems.length) {
    console.error(`\n${problems.length} UI problem(s):`);
    for (const problem of problems) console.error('  - ' + problem);
    process.exit(1);
  }
  console.log('UI check: no console errors, no CSP violations, no overflow, contrast and targets OK');
}

main().catch((error) => {
  console.error('ui-check failed:', error.message);
  process.exit(1);
});
