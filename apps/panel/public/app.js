// SPDX-License-Identifier: MIT
import { escapeHtml as esc } from './escape.js';
import { df, nf, t } from './i18n.js';

const VERSION = '1.15.0';
const BASE = location.pathname.replace(/\/index\.html$/, '').replace(/\/+$/, '');
const root = document.getElementById('app');
const app = {
  S: null, META: null, view: 'dashboard', edit: null, dirty: false,
  linkNodeId: null, linkArtifacts: null, linkWarnings: [],
  sessions: [], sessionTimer: null, usage: null, usageTimer: null,
  online: true, palette: false, menuOpen: false, warnings: []
};

const UI_KEY = 'cvs-ui';
function loadUi() {
  try { return JSON.parse(localStorage.getItem(UI_KEY) || '{}') || {}; } catch { return {}; }
}
function saveUi(patch) {
  const next = { ...loadUi(), ...patch };
  try { localStorage.setItem(UI_KEY, JSON.stringify(next)); } catch {}
  if (patch.theme) document.documentElement.dataset.theme = patch.theme;
  if (patch.effects) document.documentElement.dataset.effects = patch.effects;
  return next;
}
function themeName() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}
function effectsName() {
  return document.documentElement.dataset.effects || 'full';
}

const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  server: '<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3"/><path d="M1 14h6M9 8h6M17 16h6"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.5 12.5 20 3M16 7l3 3"/>',
  link: '<path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  shield: '<path d="M12 3l7 3v5c0 4.4-2.9 8.3-7 9.5C7.9 19.3 5 15.4 5 11V6l7-3z"/>',
  zap: '<path d="M13 2 3 14h8l-1 8 10-12h-8l1-8z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  upload: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/>',
  arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8z"/>'
};

const BUILDER = {
  name: 'jackh0006',
  email: 'jackh109867@gmail.com',
  github: 'https://github.com/jackh0006',
  repo: 'https://github.com/jackh0006/CVS'
};

const DONATIONS = [
  { asset: 'Bitcoin', network: 'BTC', address: 'bc1q8t0fn2yrsy4lh3m0pz34uj27t8vxjeavkjym83' },
  { asset: 'Dogecoin', network: 'DOGE', address: 'D6ZdMQ7mHGGmuH9prpZ2zjpnG5Q3WVRDtC' },
  { asset: 'Ethereum', network: 'ETH', address: '0xdad428900a4359be8f76b3062df34211582e09eb' },
  { asset: 'Tether', network: 'USDT ERC-20', address: '0xdad428900a4359be8f76b3062df34211582e09eb' },
  { asset: 'BNB', network: 'BEP-20', address: '0xdad428900a4359be8f76b3062df34211582e09eb' },
  { asset: 'Tether', network: 'USDT BEP-20', address: '0xdad428900a4359be8f76b3062df34211582e09eb' },
  { asset: 'TRON', network: 'TRX', address: 'TMpb6RNTuGNM1eTakm9kjds1mRTPYYJesf' },
  { asset: 'Tether', network: 'USDT TRC-20', address: 'TMpb6RNTuGNM1eTakm9kjds1mRTPYYJesf' },
  { asset: 'Solana', network: 'SOL', address: 'BDCCrRez1yD1RpkAtiqKKDk3BfxPD8P7nkL26jCYrzgL' },
  { asset: 'Tether', network: 'USDT SPL', address: 'BDCCrRez1yD1RpkAtiqKKDk3BfxPD8P7nkL26jCYrzgL' },
  { asset: 'USD Coin', network: 'USDC SPL', address: 'BDCCrRez1yD1RpkAtiqKKDk3BfxPD8P7nkL26jCYrzgL' },
  { asset: 'XRP', network: 'XRP Ledger', address: 'rNUAhaATFLvosdu9m9M95bupRBtZ8eqpj9' },
  { asset: 'Toncoin', network: 'TON', address: 'UQCu6-3yGyQ5dzvcCxr2gobuvx5ddbS9EC690qtey92P5_wX' },
  { asset: 'Litecoin', network: 'LTC', address: 'ltc1q2gs89cfy3mumr7gu9w0zl9rllf80q67m5rmma8' }
];

function icon(name, size = 17) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function rid(prefix) {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function token(bytes = 24) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let binary = '';
  for (const b of buf) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function toast(message, kind = 'ok') {
  let wrap = document.getElementById('toasts');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'toasts';
    wrap.className = 'toasts';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-live', 'polite');
    document.body.appendChild(wrap);
  }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function fmt(iso) {
  if (!iso) return '—';
  return df(iso);
}

/**
 * Subscription state for a user: disabled, expired, or active. Expiry is
 * enforced by the edge (the token disappears from the published config) but
 * the panel must say so instead of silently showing "Active".
 */
function userState(user) {
  if (!user.enabled) return { label: 'Disabled', kind: 'off' };
  const ts = Date.parse(user.expiresAt || '');
  if (Number.isFinite(ts) && ts <= Date.now()) return { label: 'Expired', kind: 'warn' };
  return { label: 'Active', kind: 'ok' };
}

function fmtBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let amount = bytes / 1024;
  let unit = 0;
  while (amount >= 1024 && unit < units.length - 1) { amount /= 1024; unit++; }
  return `${amount >= 10 ? amount.toFixed(1) : amount.toFixed(2)} ${units[unit]}`;
}

async function api(path, options = {}) {
  const init = {
    method: options.method || 'GET',
    credentials: 'same-origin',
    headers: { ...(options.headers || {}) }
  };
  if (options.body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.headers['x-studio-request'] = '1';
    init.body = JSON.stringify(options.body);
  } else if (init.method !== 'GET' && init.method !== 'HEAD') {
    init.headers['x-studio-request'] = '1';
  }
  const response = await fetch(BASE + '/api' + path, init);
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { error: raw }; }
  if (!response.ok) {
    const first = data.errors && data.errors[0] ? data.errors[0].message : '';
    const detail = data.error && first ? `${data.error} ${first}` : (data.error || first || `Request failed (${response.status})`);
    const error = new Error(detail);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function blankNode() {
  const S = app.S;
  const suffix = token(6).toLowerCase().replace(/[^a-z0-9]/g, '') || 'live';
  return {
    id: rid('node'),
    name: 'New node',
    enabled: true,
    protocol: 'vless',
    address: { mode: 'workersdev', value: '', values: [], port: 443 },
    transport: { type: 'ws', path: `/api/${suffix}`, earlyData: S.settings.defaultEarlyData || 2048 },
    security: {
      tls: true,
      ech: false,
      echConfig: '',
      sni: '',
      host: '',
      alpn: [...(S.settings.defaultAlpn || ['http/1.1'])],
      fingerprint: S.settings.defaultFingerprint || 'chrome',
      fragment: false
    },
    auth: { uuids: [crypto.randomUUID()] },
    upstreamId: '',
    forceUpstream: false,
    destPorts: [],
    allowCf: false,
    notes: ''
  };
}

function blankUser() {
  return {
    id: rid('usr'),
    name: 'New user',
    token: token(24),
    enabled: true,
    nodeIds: [],
    expiresAt: '',
    createdAt: new Date().toISOString()
  };
}

function subUrl(userToken, format) {
  const host = (app.META && app.META.edgeHost) || 'EDGE_HOST';
  const query = format ? `?format=${encodeURIComponent(format)}` : '';
  return `https://${host}/sub/${userToken}${query}`;
}

function dnsUrl() {
  const configured = app.S?.settings.remoteDns || app.S?.settings.privateDnsUrl;
  if (configured) return configured;
  const host = (app.META && app.META.edgeHost) || (app.S && app.S.settings.edgeHost) || '';
  const path = (app.S && app.S.settings.dnsPath) || '/dns-query';
  return host ? `https://${host}${path}` : '';
}

function nodeAddress(node) {
  if (node.address.mode === 'workersdev') return (app.S && app.S.settings.customCdn) || (app.META && app.META.edgeHost) || '(set edge host)';
  return node.address.value || '—';
}

function option(value, label, selected) {
  return `<option value="${esc(value)}"${selected === value ? ' selected' : ''}>${esc(label)}</option>`;
}

function codeBlock(id, value) {
  return `<div class="code-block"><pre class="code" id="${id}">${esc(value)}</pre><button type="button" class="btn small copy" data-action="copy-target" data-target="${id}">${icon('copy', 14)} Copy</button></div>`;
}

function badge(text, kind = '') {
  return `<span class="badge ${kind}">${esc(text)}</span>`;
}

function qrSvg(text) {
  try {
    const lib = window.qrcode;
    if (typeof lib !== 'function' || !text) return '';
    const qr = lib(0, 'M');
    qr.addData(text);
    qr.make();
    return `<div class="qr" aria-label="QR code">${qr.createSvgTag(4, 4)}</div>`;
  } catch {
    return '';
  }
}

function pageTitle() {
  if (app.view === 'node') return app.edit && app.edit.name ? app.edit.name : t('nodes.new');
  if (app.view === 'link') {
    const node = app.S.nodes.find((n) => n.id === app.linkNodeId);
    return node ? `${t('link.title')} — ${node.name}` : t('link.title');
  }
  if (app.view === 'user') return app.edit && app.edit.name ? app.edit.name : t('users.new');
  return ({
    dashboard: t('nav.home'),
    nodes: t('nav.servers'),
    users: t('nav.users'),
    addresses: t('nav.network'),
    settings: t('nav.setup'),
    sessions: t('nav.sessions'),
    audit: t('nav.history'),
    donate: t('nav.donate'),
    faq: t('nav.faq')
  })[app.view] || t('app.title');
}

function navItem(view, labelKey, iconName, count, mobile = false) {
  const active = app.view === view
    || (view === 'nodes' && (app.view === 'node' || app.view === 'link'))
    || (view === 'users' && app.view === 'user');
  const label = t(labelKey);
  return `<button type="button" class="${mobile ? 'tab' : 'nav-item'}${active ? ' active' : ''}" data-nav="${view}"${active ? ' aria-current="page"' : ''} title="${esc(label)}">
    ${icon(iconName, mobile ? 20 : 17)}<span>${esc(label)}</span>${count != null ? `<span class="count">${nf(count)}</span>` : ''}
  </button>`;
}

function paletteCommands() {
  return [
    { label: t('nav.home'), view: 'dashboard' },
    { label: t('nav.servers'), view: 'nodes' },
    { label: t('nav.users'), view: 'users' },
    { label: t('nav.network'), view: 'addresses' },
    { label: t('nav.setup'), view: 'settings' },
    { label: t('nav.sessions'), view: 'sessions' },
    { label: t('nav.history'), view: 'audit' },
    { label: t('nav.donate'), view: 'donate' },
    { label: t('nav.faq'), view: 'faq' },
    { label: t('dash.create'), action: 'quick-create' },
    { label: t('common.publish'), action: 'publish' },
    { label: t('common.refresh'), action: 'reload' },
    { label: t('common.theme'), action: 'theme' }
  ];
}

function paletteItems(query) {
  const needle = String(query || '').toLowerCase();
  app.paletteCommands = paletteCommands().filter((command) => command.label.toLowerCase().includes(needle));
  if (!app.paletteCommands.length) return `<div class="empty">${esc(t('palette.empty'))}</div>`;
  return app.paletteCommands.map((command, index) => `
    <button type="button" class="palette-item" role="option" data-palette="${index}" aria-selected="${index === 0}">
      ${esc(command.label)}<span class="hint">${command.view ? 'page' : 'action'}</span>
    </button>`).join('');
}

function paletteMarkup() {
  return `<div class="scrim" data-action="palette-close">
    <div class="sheet palette" role="dialog" aria-modal="true" aria-label="${esc(t('common.search'))}">
      <input id="palette-input" type="text" autocomplete="off" spellcheck="false"
        placeholder="${esc(t('palette.placeholder'))}" aria-label="${esc(t('palette.placeholder'))}" aria-controls="palette-list">
      <div class="palette-list" id="palette-list" role="listbox">${paletteItems('')}</div>
      <div class="help">${esc(t('palette.hint'))} · Esc</div>
    </div>
  </div>`;
}

function afterRender() {
  const content = document.getElementById('content');
  if (content) content.scrollTop = 0;
  const input = document.getElementById('palette-input');
  if (input) {
    input.focus();
    input.select();
  }
}

function runPaletteCommand(command) {
  app.palette = false;
  if (!command) return render();
  if (command.view) {
    app.view = command.view;
    app.edit = null;
    return render();
  }
  render();
  handleAction(command.action, document.body).catch((error) => toast(error.message, 'err'));
}

function render() {
  const S = app.S;
  if (!S) return renderLogin();
  // Neutral browser title: no project or panel name.
  document.title = t('app.title');
  const published = S.lastPublishedAt;
  const unpublished = app.dirty || (published && (app.META.publishedRev || 0) < S.rev);
  const dirtyBadge = unpublished
    ? badge(t('dash.notPublished'), 'warn')
    : published
      ? badge(t('dash.published'), 'ok')
      : badge(t('dash.notPublished'), 'off');

  root.className = 'app';
  root.innerHTML = `
    <aside class="sidebar${app.menuOpen ? ' open' : ''}" id="sidebar" aria-label="Main">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true"><span class="brand-letter">C</span></div>
        <div><div class="brand-name">${esc(S.settings.panelTitle || 'Control')}</div><div class="brand-sub">${esc(t('login.subtitle'))}</div></div>
      </div>
      <nav class="nav" aria-label="Primary">
        ${navItem('dashboard', 'nav.home', 'grid')}
        ${navItem('nodes', 'nav.servers', 'server', S.nodes.length)}
        ${navItem('users', 'nav.users', 'users', S.users.length)}
        ${navItem('addresses', 'nav.network', 'globe', S.domains.length + S.ipPools.length + S.upstreams.length)}
        ${navItem('settings', 'nav.setup', 'sliders')}
        ${navItem('sessions', 'nav.sessions', 'eye')}
        ${navItem('audit', 'nav.history', 'list')}
        ${navItem('donate', 'nav.donate', 'heart')}
        ${navItem('faq', 'nav.faq', 'shield')}
      </nav>
      <div class="sidebar-foot">
        <span class="dot"></span>${unpublished ? esc(t('dash.notPublished')) : published ? `${esc(t('dash.published'))} · ${esc(df(published))}` : esc(t('dash.notPublished'))}
        <span class="spacer"></span><span class="mono">v${esc(VERSION)}</span>
      </div>
    </aside>
    ${app.menuOpen ? '<div class="sidebar-scrim" data-action="menu-close"></div>' : ''}
    <div class="main">
      <header class="topbar">
        <button type="button" class="btn ghost icon" data-action="menu" aria-label="Menu" aria-expanded="${app.menuOpen ? 'true' : 'false'}">${icon('list', 18)}</button>
        <h1>${esc(pageTitle())}</h1>
        <span class="spacer"></span>
        <button type="button" class="btn ghost icon" data-action="palette" title="${esc(t('common.search'))} (Ctrl+K)" aria-label="${esc(t('common.search'))}">${icon('eye', 17)}</button>
        <button type="button" class="btn ghost icon" data-action="theme" title="${esc(t('common.theme'))}" aria-label="${esc(t('common.theme'))}">${icon(themeName() === 'light' ? 'eye' : 'zap', 17)}</button>
        ${dirtyBadge}
        <button type="button" class="btn primary" data-action="publish">${icon('zap', 15)} ${esc(t('common.publish'))}</button>
        <button type="button" class="btn ghost icon" data-action="logout" title="${esc(t('common.close'))}" aria-label="Sign out">${icon('logout')}</button>
      </header>
      <main class="content" id="content" tabindex="-1">
        ${app.online ? '' : `<div class="notice warn" role="alert">${esc(t('toast.offline'))}</div>`}
        ${(app.warnings && app.warnings.length) ? `<div class="notice warn" role="status">
          <b>${esc(app.warnings.length === 1 ? 'Warning' : `${app.warnings.length} warnings`)}</b>
          ${app.warnings.slice(0, 3).map((warning) => `<div style="margin-top:4px">${esc(warning)}</div>`).join('')}
          ${app.warnings.length > 3 ? `<div style="margin-top:4px">…and ${app.warnings.length - 3} more</div>` : ''}
        </div>` : ''}
        ${page()}
      </main>
    </div>
    <nav class="tabbar" aria-label="Primary mobile">
      ${navItem('dashboard', 'nav.home', 'grid', null, true)}
      ${navItem('nodes', 'nav.servers', 'server', null, true)}
      ${navItem('users', 'nav.users', 'users', null, true)}
      ${navItem('addresses', 'nav.network', 'globe', null, true)}
      ${navItem('settings', 'nav.setup', 'sliders', null, true)}
    </nav>
    <div id="toasts" class="toasts" role="status" aria-live="polite" aria-atomic="false"></div>
    ${app.palette ? paletteMarkup() : ''}`;
  afterRender();
}

function page() {
  switch (app.view) {
    case 'dashboard': return renderDashboard();
    case 'nodes': return renderNodes();
    case 'node': return renderNodeEditor();
    case 'link': return renderLink();
    case 'users': return renderUsers();
    case 'user': return renderUserEditor();
    case 'addresses': return renderAddresses();
    case 'settings': return renderSettings();
    case 'sessions': return renderSessions();
    case 'audit': return renderAudit();
    case 'donate': return renderDonate();
    case 'faq': return renderFaq();
    default: return renderDashboard();
  }
}

function renderDashboard() {
  const S = app.S;
  const enabled = S.nodes.filter((n) => n.enabled).length;
  const edgeHost = S.settings.edgeHost;
  const ready = Boolean(edgeHost);
  const usage = app.usage;
  const used = Number(usage?.total) || 0;
  const limit = Number(usage?.limitBytes) || 0;
  const remaining = limit ? Math.max(0, limit - used) : null;
  const percent = limit ? Math.min(100, (used / limit) * 100) : 0;

  return `
    <div class="panel hero">
      <div class="hero-copy">
        <div class="eyebrow">Start here</div>
        <h2>One click: create a server and get your V2rayNG link</h2>
        <p>${ready
          ? 'We will create a server, a personal subscription, publish it, and show you a link to paste into V2rayNG.'
          : 'First set the edge host. It is printed by the installer, or you can paste it in Setup.'}</p>
      </div>
      <div class="hero-visual" aria-hidden="true"><span class="signal-ring ring-one"></span><span class="signal-ring ring-two"></span><span class="signal-core"><b></b></span><span class="signal-node node-one"></span><span class="signal-node node-two"></span></div>
      <div class="hero-actions">${ready
        ? `<button type="button" class="btn primary" data-action="quick-create">${icon('zap', 16)} Create my server</button>`
        : `<button type="button" class="btn primary" data-nav="settings">${icon('sliders', 16)} Set up edge host</button>`}</div>
    </div>

    <section class="panel">
      <div class="panel-head"><h2>${esc(t('dash.health'))}</h2><span class="spacer"></span>${S.lastPublishedAt ? badge(t('dash.published'), 'ok') : badge(t('dash.notPublished'), 'warn')}</div>
      <div class="kv"><span class="k">Edge</span><span class="v mono">${esc(S.settings.edgeHost || '—')}</span></div>
      <div class="kv"><span class="k">Routes</span><span class="v">${nf(app.META.routeCount || 0)} · ${nf(app.META.subCount || 0)} subscriptions</span></div>
      <div class="kv"><span class="k">DoH budget</span><span class="v">${Number(S.settings.dohSubrequestBudget) === 0 ? 'no guard (Paid)' : `${nf(S.settings.dohSubrequestBudget ?? 40)} per connection`}</span></div>
      <div class="kv"><span class="k">Daily relay cap</span><span class="v">${Number(S.settings.dailyLimitGiB) > 0 ? `${nf(S.settings.dailyLimitGiB, { maximumFractionDigits: 2 })} GiB` : esc(t('dash.unlimited'))}</span></div>
      <div class="btn-row" style="margin-top:12px">
        <button type="button" class="btn small primary" data-action="quick-create">${icon('zap', 14)} ${esc(t('dash.create'))}</button>
        <button type="button" class="btn small" data-nav="nodes">${icon('link', 14)} ${esc(t('link.copyLink'))}</button>
        <button type="button" class="btn small" data-action="publish">${icon('zap', 14)} ${esc(t('dash.publishNow'))}</button>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>DNS over HTTPS</h2></div>
      ${dnsUrl() ? codeBlock('dashboard-dns-url', dnsUrl()) : '<p>Set a Private DNS URL in Setup.</p>'}
      ${S.settings.privateDnsUrl && S.settings.privateDnsUrl !== dnsUrl() ? `<details><summary>Private DNS endpoint</summary>${codeBlock('dashboard-private-dns-url', S.settings.privateDnsUrl)}</details>` : ''}
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Daily relay usage</h2><span class="spacer"></span>${limit ? badge(remaining > 0 ? `${fmtBytes(remaining)} left` : 'Limit reached', remaining > 0 ? 'ok' : 'warn') : badge('No cap', 'off')}<button class="btn small" data-action="refresh-usage">${icon('refresh', 14)} Refresh</button></div>
      <div class="usage-reading"><strong>${fmtBytes(used)}</strong><span>transferred today · ${limit ? `${fmtBytes(limit)} daily limit` : 'unlimited'}</span></div>
      <div class="usage-bar" aria-label="Daily relay usage"><i style="width:${percent}%"></i></div>
      <div class="usage-meta"><span>↑ ${fmtBytes(usage?.up || 0)} upload</span><span>↓ ${fmtBytes(usage?.down || 0)} download</span><span>${usage?.updatedAt ? `updated ${esc(fmt(usage.updatedAt))}` : 'Waiting for relay traffic'}</span></div>
      <div class="notice" style="margin-top:12px">Counts encrypted bytes through CVS, refreshed during active traffic and when a connection closes. Set <b>Daily relay limit</b> in Setup to show and enforce a shared daily budget; 0 means unlimited.</div>
    </section>

    <div class="panel">
      <div class="panel-head"><h2>How it works</h2><span class="spacer"></span><span class="faint">No networking knowledge needed</span></div>
      <div class="steps">
        <div class="step"><div class="n">1</div><h3>Create</h3><p>Click “Create my server”. We choose a safe path, UUID, TLS, and port 443 for you.</p></div>
        <div class="step"><div class="n">2</div><h3>Copy the link</h3><p>A ready subscription link and QR code appear. Tap copy.</p></div>
        <div class="step"><div class="n">3</div><h3>Paste into V2rayNG</h3><p>Subscription → + → paste → Update. Then connect and browse.</p></div>
      </div>
    </div>

    <div class="cards">
      <div class="stat stat-cyan"><div class="label">${icon('server', 15)} Servers</div><div class="value">${enabled}<span class="faint" style="font-size:14px"> / ${S.nodes.length}</span></div><div class="hint">enabled / total</div></div>
      <div class="stat stat-violet"><div class="label">${icon('users', 15)} Users</div><div class="value">${S.users.filter((u) => u.enabled).length}<span class="faint" style="font-size:14px"> / ${S.users.length}</span></div><div class="hint">personal subscriptions</div></div>
      <div class="stat stat-mint"><div class="label">${icon('globe', 15)} IPs & proxies</div><div class="value">${S.ipPools.reduce((n, p) => n + p.addresses.length, 0)}<span class="faint" style="font-size:14px"> IPs</span></div><div class="hint">${S.upstreams.length} proxy IPs · ${S.domains.length} domains</div></div>
      <div class="stat stat-amber"><div class="label">${icon('zap', 15)} Published</div><div class="value">${app.META.routeCount || 0}</div><div class="hint">${app.META.subCount || 0} subscriptions</div></div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Connection</h2><span class="spacer"></span>${badge(S.lastPublishedAt ? 'Live' : 'Not published', S.lastPublishedAt ? 'ok' : 'warn')}</div>
      <div class="kv"><span class="k">Worker address</span><span class="v mono">${esc(edgeHost || 'not set — run the installer')}</span></div>
      <div class="kv"><span class="k">Workspace path</span><span class="v mono">${esc(app.META.panelPath)}</span></div>
      <div class="kv"><span class="k">Last publish</span><span class="v">${esc(fmt(S.lastPublishedAt))}</span></div>
      ${app.dirty || (S.lastPublishedAt && (app.META.publishedRev || 0) < S.rev) ? '<div class="notice warn">You have changes that are not published. Click Publish.</div>' : ''}
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Where do I put Cloudflare IPs and proxy IPs?</h2></div>
      <div class="notice info">
        <b>Cloudflare IPs are optional.</b> Put clean IPs in <b>IPs & proxies</b>. Then in a server choose <b>“A Cloudflare IP from my list”</b>. The app connects to the IP, but the camouflage domain stays your Worker/domain. That is normal and correct.
      </div>
      <div class="notice info" style="margin-top:10px">
        <b>ProxyIP fallbacks are for websites behind Cloudflare.</b> Add a <b>Raw ProxyIP (BPB)</b> on the provider’s port, normally 443, in <b>IPs & proxies</b>, then select it in the server. The Worker retries it only after direct egress fails. SOCKS5/HTTP entries are only for real relay services.
      </div>
      <div class="notice" style="margin-top:10px">
        <b>No clean IP yet?</b> Leave the server on “Automatic — Worker address”. It works without any IPs.
      </div>
    </div>

    <div class="panel warn">
      <div class="panel-head"><h2>${icon('shield', 16)} What this can and cannot do</h2></div>
      <p style="margin:0 0 8px">TCP plus DNS on port 53 (answered through DoH). No QUIC, WireGuard, Telegram calls, or games. HTTPS content stays encrypted to the destination; Cloudflare sees metadata.</p>
      <p style="margin:0 0 8px">ECH hides your domain from the ISP but needs a custom domain. A <span class="mono">workers.dev</span> address cannot use ECH.</p>
      <p style="margin:0 0 8px"><b>Free plan:</b> 100k requests/day, 10 ms CPU, 50 subrequests per request. The <b>DoH queries per connection</b> setting is the subrequest safety valve: at the limit the edge answers from cache and closes cleanly so the client reconnects. <b>Workers Paid</b> is recommended for sustained heavy use (30 s CPU default, up to 5 min; 10,000+ subrequests). Set <span class="mono">[limits] cpu_ms</span> and <span class="mono">subrequests</span> in the generated edge config and redeploy.</p>
      <p style="margin:0">This runs on <b>your</b> Cloudflare account. Cloudflare may limit or suspend accounts for undue burden or for getting around usage limits. Use a separate account, keep volume low, do not resell. See the <a href="https://www.cloudflare.com/service-specific-terms-developer-platform/" target="_blank" rel="noreferrer noopener">Developer Platform terms</a>; we make no claim either way about whether a relay is permitted.</p>
    </div>`;
}

function renderNodes() {
  const S = app.S;
  if (!S.nodes.length) {
    return `<div class="panel"><div class="empty"><strong>No servers yet</strong><p>Create one and we will show you the exact V2rayNG link. No networking knowledge needed.</p><div class="btn-row" style="justify-content:center"><button class="btn primary" data-action="quick-create">${icon('zap', 15)} Create my server</button><button class="btn" data-action="new-node">${icon('plus', 15)} Custom server</button></div></div></div>`;
  }
  return `
    <div class="panel tight">
      <div class="panel-head" style="padding:18px 20px 0"><h2>Servers</h2><span class="spacer"></span><button class="btn" data-action="quick-create">${icon('zap', 14)} Quick create</button><button class="btn primary" data-action="new-node">${icon('plus', 15)} New server</button></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>App connects to</th><th>Camouflage domain</th><th>Path</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${S.nodes.map((node) => `
              <tr>
                <td><strong>${esc(node.name)}</strong><div class="sub">port ${node.address.port}${node.security.ech ? ' · ECH' : ''}${node.forceUpstream ? ' · via proxy' : ''}</div></td>
                <td class="mono">${esc(nodeAddress(node))}</td>
                <td class="mono">${esc(node.security.sni || 'auto')}</td>
                <td class="mono">${esc(node.transport.path)}</td>
                <td>${node.enabled ? badge('On', 'ok') : badge('Off', 'off')}</td>
                <td class="right"><div class="btn-row" style="justify-content:flex-end">
                  <button class="btn small primary" data-action="show-link" data-id="${esc(node.id)}">${icon('link', 14)} Link</button>
                  <button class="btn small" data-action="edit-node" data-id="${esc(node.id)}">${icon('edit', 14)} Edit</button>
                  <button class="btn small" data-action="clone-node" data-id="${esc(node.id)}">${icon('copy', 14)}</button>
                  <button class="btn small danger" data-action="delete-node" data-id="${esc(node.id)}">${icon('trash', 14)}</button>
                </div></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
}

function renderNodeEditor() {
  const n = app.edit;
  const S = app.S;
  const edge = S.settings.edgeHost || '';
  const ips = [...new Set(S.ipPools.flatMap((p) => p.addresses))];
  const selectedIps = n.address.values?.length ? n.address.values : (n.address.value ? [n.address.value] : []);
  const upstreams = S.upstreams.map((u) => option(u.id, `${u.name} — ${u.host}:${u.port} (${u.type})`, n.upstreamId)).join('');

  return `
    <form data-form="node" data-id="${esc(n.id)}">
      <div class="panel">
        <div class="panel-head"><h2>Easy setup</h2><span class="spacer"></span>${n.enabled ? badge('On', 'ok') : badge('Off', 'off')}</div>
        <div class="notice info" style="margin-bottom:14px">
          <b>Just want it to work?</b> Leave “Automatic” selected, keep port 443, and click <b>Save &amp; see V2rayNG link</b>. Cloudflare IPs and proxy IPs are optional.
          <div class="pill-row">
            ${badge('Recommended: 443', 'ok')}
            ${badge('TLS on', 'ok')}
            ${badge('ALPN http/1.1', 'ok')}
            ${badge('Early data 2048', 'ok')}
            ${badge('Fingerprint chrome', 'ok')}
          </div>
        </div>
        <div class="form-grid">
          <label class="field"><span>Name</span><input type="text" name="name" value="${esc(n.name)}" required maxlength="64" placeholder="My server"></label>
          <label class="check"><input type="checkbox" name="enabled" ${n.enabled ? 'checked' : ''}><span>Turn this server on</span></label>

          <label class="field full"><span>Where should V2rayNG connect?</span>
            <select name="addressMode" id="address-mode">
              ${option('workersdev', 'Automatic — use the Worker address (easiest)', n.address.mode)}
              ${option('domain', 'My own domain (attached to the Worker)', n.address.mode)}
              ${option('ip', 'A Cloudflare IP from my list', n.address.mode)}
              ${option('cfip', 'A Cloudflare IP (advanced)', n.address.mode)}
            </select>
            <span class="help">“Automatic” needs no IPs. Choose a Cloudflare IP only if you have a clean IP saved under IPs & proxies.</span>
          </label>

          <label class="field"><span>Address (optional)</span>
            <input type="text" name="addressValue" id="address-value" value="${esc(n.address.value)}" class="mono" list="address-suggestions" placeholder="Leave empty for Automatic, or paste 104.16.x.x">
            <span class="help">For “A Cloudflare IP”, paste the IP here. For “My own domain”, paste the domain.</span>
          </label>
          <label class="field"><span>Pick a saved Cloudflare IP</span>
            <select data-ip-pick id="ip-pick">
              <option value="">— choose —</option>
              ${ips.map((ip) => `<option value="${esc(ip)}">${esc(ip)}</option>`).join('')}
            </select>
            <span class="help">${ips.length ? 'Fills the address above.' : 'No IPs saved yet. Add some under IPs & proxies.'}</span>
          </label>

          <div class="field full"><span>Cloudflare IPs in this config</span>
            <div class="btn-row" style="margin-bottom:8px">
              <button type="button" class="btn small" data-action="node-ips-all">${icon('check', 14)} Select all</button>
              <button type="button" class="btn small" data-action="node-ips-none">Clear</button>
              <span class="help">${ips.length} saved · up to 128 per config</span>
            </div>
            <div class="matrix-picks">
              ${ips.map((ip) => `<label class="check"><input type="checkbox" name="nodeIp" value="${esc(ip)}" ${selectedIps.includes(ip) ? 'checked' : ''}><span class="mono">${esc(ip)}</span></label>`).join('') || '<div class="notice">No saved IPs yet. Add them under IPs &amp; proxies, or leave Automatic.</div>'}
            </div>
            <span class="help">Checked IPs become separate outbounds in this server's Best Ping profile; every one uses the same path and UUID. Leave empty for Automatic/domain nodes to race every saved IP.</span>
          </div>

          <label class="field"><span>Port</span><input type="number" name="port" value="${n.address.port}" min="1" max="65535"><span class="help">Keep 443 unless your network blocks it.</span></label>

          <label class="field full"><span>Camouflage domain (the name the network sees)</span>
            <input type="text" name="sni" id="sni-input" value="${esc(n.security.sni)}" class="mono" placeholder="${esc(edge || 'your-worker.workers.dev')}">
            <span class="help">Leave empty to use the Worker address. If you connect to a Cloudflare IP, <b>keep this as the Worker/domain</b> — never paste the IP here.</span>
          </label>

          <label class="field full"><span>ProxyIP fallback (optional — BPB-compatible)</span>
            <select name="upstreamId"><option value="">No proxy IP (direct)</option>${S.upstreams.some((u) => u.type === 'raw') ? `<option value="pool"${n.upstreamId === 'pool' ? ' selected' : ''}>Random from ProxyIP pool (${S.upstreams.filter((u) => u.type === 'raw').length})</option>` : ''}${upstreams}</select>
            <span class="help">For a BPB-style ProxyIP, choose a saved <b>Raw ProxyIP</b>. By default the Worker retries it only when a direct destination connection fails. Your phone still connects to the Cloudflare Worker.</span>
          </label>

          <label class="check full"><input type="checkbox" name="forceUpstream" ${n.forceUpstream ? 'checked' : ''}><span><b>Use this proxy as the main exit</b> (not just fallback)</span></label>
          <span class="help full">All traffic goes through the selected proxy and fails closed if it is down — it never leaks through Cloudflare. Raw ProxyIP only carries TLS/443; SOCKS5 or HTTP CONNECT is better for all TCP. The destination then sees the proxy IP, not Cloudflare.</span>

          <label class="field full"><span>NAT64 prefix (optional — fallback for IPv4-only destinations)</span>
            <input type="text" name="nat64" value="${esc(n.nat64 || '')}" class="mono" placeholder="2a02:898:146:64::">
            <span class="help">Only used if the direct connection fails. Use a public /96 prefix such as <span class="mono">2a02:898:146:64::</span>. NAT64 is slower but can reach some IPv4-only sites. Leave empty for normal mode.</span>
          </label>
        </div>

        <details class="panel" style="margin:14px 0 0;background:var(--panel-2)">
          <summary>Add a new proxy IP</summary>
          <div class="details-body">
            <div class="form-grid three">
              <label class="field"><span>Type</span><select name="proxyType">${option('raw', 'Raw ProxyIP (BPB)', 'raw')}${option('socks5', 'SOCKS5', 'raw')}${option('http', 'HTTP CONNECT', 'raw')}</select></label>
              <label class="field"><span>Proxy host / IP</span><input type="text" name="proxyHost" class="mono" placeholder="relay.example.net"></label>
              <label class="field"><span>Port</span><input type="number" name="proxyPort" value="443" min="1" max="65535"></label>
              <label class="field"><span>Username (optional)</span><input type="text" name="proxyUsername" autocomplete="off"></label>
              <label class="field"><span>Password (optional)</span><input type="password" name="proxyPassword" autocomplete="new-password"></label>
            </div>
            <div class="notice" style="margin-top:10px">Only needed when a destination is itself hosted on Cloudflare. It is saved to IPs & proxies automatically.</div>
          </div>
        </details>

      </div>

      <details class="panel">
        <summary>Advanced settings (path, UUID, TLS, ECH, ports)</summary>
        <div class="details-body">
          <div class="form-grid">
            <label class="field"><span>Secret path</span><input type="text" name="path" value="${esc(n.transport.path)}" required class="mono" maxlength="96"><span class="help">Must start with /. Keep it secret. Reserved: /, /sub/, /_cv.</span></label>
            <label class="field"><span>Early data (bytes)</span><input type="number" name="earlyData" value="${Number(n.transport.earlyData) || 0}" min="0" max="4096"><span class="help">2048 is good for v2rayNG.</span></label>
            <label class="field"><span>Protocol</span><select name="protocol">${option('vless', 'VLESS', n.protocol)}${option('trojan', 'Trojan', n.protocol)}</select></label>
            <label class="field"><span>Trojan password</span><input type="password" name="trojanPassword" value="${esc(n.auth.password || '')}" autocomplete="new-password"></label>
            <label class="field full"><span>UUIDs (one per line)</span><textarea name="uuids" id="uuid-box" class="code">${esc(n.auth.uuids.join('\n'))}</textarea><button type="button" class="btn small" data-action="gen-uuid" data-target="uuid-box">${icon('refresh', 14)} Add UUID</button></label>
            <label class="check"><input type="checkbox" name="tls" ${n.security.tls ? 'checked' : ''}><span>TLS</span></label>
            <label class="check"><input type="checkbox" name="ech" ${n.security.ech ? 'checked' : ''}><span>ECH (needs a custom domain)</span></label>
            <label class="check"><input type="checkbox" name="fragment" ${n.security.fragment ? 'checked' : ''}><span>Fragment (client-side)</span></label>
            <label class="field"><span>Host header</span><input type="text" name="host" value="${esc(n.security.host)}" class="mono" placeholder="same as camouflage domain"><span class="help">Leave empty to reuse the camouflage domain.</span></label>
            <label class="field"><span>ALPN</span><input type="text" name="alpn" value="${esc((n.security.alpn || []).join(', '))}" class="mono"></label>
            <label class="field"><span>uTLS fingerprint</span><select name="fingerprint">${['chrome', 'firefox', 'safari', 'edge', 'ios', 'android', 'random'].map((f) => option(f, f, n.security.fingerprint)).join('')}</select></label>
            <label class="field"><span>ECH server name (optional)</span><input type="text" name="echServerName" value="${esc(n.security.echServerName || '')}" class="mono" placeholder="same as camouflage domain"><span class="help">Outer SNI used when ECH is on. Xray, sing-box 1.13+ and Mihomo 1.19.20+.</span></label>
            <label class="field full"><span>ECH config (base64, optional)</span><textarea name="echConfig" class="code" placeholder="Fetch it under IPs & proxies → Domains.">${esc(n.security.echConfig)}</textarea><span class="help">Leave empty and use DoH in the client if the client supports ECH.</span></label>
            <label class="field"><span>Destination ports (empty = all)</span><input type="text" name="destPorts" value="${esc(n.destPorts.join(', '))}" class="mono" placeholder="443, 80, 8443"></label>
            <label class="check"><input type="checkbox" name="allowCf" ${n.allowCf ? 'checked' : ''}><span>Try direct even for Cloudflare IPs</span></label>
            <label class="field full"><span>Notes</span><textarea name="notes">${esc(n.notes)}</textarea></label>
          </div>
        </div>
      </details>

      <div class="form-actions">
        <button type="submit" class="btn primary">Save server</button>
        <button type="button" class="btn" data-action="save-and-link">${icon('eye', 15)} Save & see V2rayNG link</button>
        <span class="spacer"></span>
        <button type="button" class="btn danger" data-action="delete-node" data-id="${esc(n.id)}">${icon('trash', 14)} Delete</button>
        <button type="button" class="btn ghost" data-nav="nodes">Back</button>
      </div>
      <div id="form-error" class="form-error"></div>
      <div id="node-preview"></div>
    </form>`;
}

function renderLink() {
  const node = app.S.nodes.find((n) => n.id === app.linkNodeId);
  if (!node) {
    return `<div class="panel"><div class="empty"><strong>No server selected</strong><p>Go to Servers and click “Link”.</p><button class="btn primary" data-nav="nodes">Servers</button></div></div>`;
  }
  const user = app.S.users.find((u) => u.enabled && (!u.nodeIds.length || u.nodeIds.includes(node.id)));
  const subscription = user ? subUrl(user.token) : '';
  const androidProfile = subscription ? `${subscription}?format=xray` : '';
  const vless = app.linkArtifacts?.vless || '';
  const warnings = app.linkWarnings || [];
  const qr = qrSvg(vless);

  return `
    <div class="panel">
      <div class="panel-head"><h2>Your V2rayNG link</h2><span class="spacer"></span>${badge(node.enabled ? 'Server is on' : 'Server is off', node.enabled ? 'ok' : 'warn')}</div>
      <div class="notice info" style="margin-bottom:16px">
        <b>This is the only thing you need.</b> Copy the subscription link, or scan the QR code with V2rayNG. The subscription updates automatically when you change the panel.
      </div>
      <div class="link-grid">
        <div class="link-actions">
          ${qr || '<div class="notice">QR unavailable. Use Copy.</div>'}
          <button type="button" class="btn primary" data-action="copy" data-value="${esc(subscription || vless)}">${icon('copy', 15)} Copy subscription</button>
          <button type="button" class="btn" data-action="copy" data-value="${esc(vless)}">${icon('link', 15)} Copy single link</button>
          ${androidProfile ? `<button type="button" class="btn" data-action="download-xray-profile" data-value="${esc(androidProfile)}">${icon('download', 15)} Download Android VPN-ready Xray JSON</button>` : ''}
          <button type="button" class="btn ghost" data-action="show-link" data-id="${esc(node.id)}">${icon('refresh', 15)} Refresh</button>
        </div>
        <div class="stack">
          ${subscription ? `<div><div class="field"><span>Subscription link (recommended)</span></div><div class="big-link">${esc(subscription)}</div></div>` : '<div class="notice warn">No user/subscription yet. Create one under Users; the single link below still works.</div>'}
          <div><div class="field"><span>Single server link</span></div><div class="big-link">${esc(vless)}</div></div>
          ${warnings.length ? `<div class="notice warn">${warnings.map((w) => esc(w)).join('<br>')}</div>` : ''}
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>How to use it</h2></div>
      <ol class="checklist">
        <li>Install <b>V2rayNG</b> from your app store.</li>
        <li>Copy the subscription link, then in V2rayNG open <b>Subscription settings → +</b> and paste it. Tap <b>Update</b>.</li>
        <li>Or tap <b>+ → Import config from clipboard</b> for the single link.</li>
        <li>For Chrome and Android-wide use, download the <b>Android VPN-ready Xray JSON</b>, then import it in V2rayNG.</li>
        <li>In V2rayNG choose <b>Core: Xray</b>, <b>Mode: VPN</b>, and <b>Routing: Global/Proxy</b>. Start the VPN permission prompt, then connect.</li>
        <li>The profile blocks UDP/QUIC so Chrome falls back to TCP/TLS. TCP websites and normal apps work through the VPN; UDP-only apps cannot work through a Workers relay.</li>
      </ol>
      <div class="notice" style="margin-top:12px">
        Changes save and publish automatically. In V2rayNG, tap <b>Update</b> to refresh the subscription. The subscription link stays the same.
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Private DNS (DoH)</h2><span class="spacer"></span>${badge(dnsUrl() ? 'Ready' : 'Set edge host', dnsUrl() ? 'ok' : 'warn')}</div>
      <p style="margin:0 0 10px">Use this DNS URL in V2rayNG or Chrome. Queries go to the HTTPS resolver shown below.</p>
      ${dnsUrl() ? codeBlock('dns-url', dnsUrl()) : '<div class="notice warn">Set the edge host first.</div>'}
      <div class="kv"><span class="k">V2rayNG</span><span class="v">Settings → DNS settings → Remote DNS</span></div>
      <div class="kv"><span class="k">Chrome</span><span class="v">Privacy and security → Use secure DNS → Custom</span></div>
      <div class="notice" style="margin-top:12px">Android’s system Private DNS needs DoT on port 853, which a Worker cannot serve. Use this DoH URL inside V2rayNG/Chrome; for system-wide DNS, use a public DoT hostname or your own VPS.</div>
      <div class="notice warn" style="margin-top:10px">This URL is for <b>direct</b> client DNS. Do not point a <b>tunneled</b> resolver at 1.1.1.1 or cloudflare-dns.com: a Worker cannot dial Cloudflare IP ranges. Generated profiles use 8.8.8.8 / 9.9.9.9 for tunneled DNS.</div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Recommended client settings</h2><span class="spacer"></span>${badge('Copy these', 'ok')}</div>
      <div class="kv"><span class="k">Remote DNS (DoH)</span><span class="v mono">${esc(dnsUrl() || 'set the edge host first')}</span></div>
      <div class="kv"><span class="k">Block QUIC / UDP 443</span><span class="v">On</span></div>
      <div class="kv"><span class="k">Android Private DNS</span><span class="v">Off (or Automatic)</span></div>
      <div class="kv"><span class="k">V2rayNG mode</span><span class="v">Core Xray, Mode VPN, Routing Global</span></div>
      <div class="notice info" style="margin-top:12px">Plain-link imports now resolve names too: the edge answers UDP/53 DNS through DoH. Every other UDP flow is refused on purpose so Chrome retries over TCP.</div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Which app should I use?</h2><span class="spacer"></span><span class="faint">Xray JSON array import</span></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Client</th><th>Platform</th><th>Import</th><th>Minimum</th></tr></thead>
          <tbody>
            <tr><td><strong>v2rayNG</strong></td><td>Android</td><td>Xray JSON file or subscription</td><td class="mono">1.8.5+</td></tr>
            <tr><td><strong>v2rayN</strong></td><td>Windows</td><td>Xray JSON file</td><td class="mono">6.23+</td></tr>
            <tr><td><strong>MahsaNG</strong></td><td>Android</td><td>Xray JSON file (Knocker core)</td><td>recent release</td></tr>
            <tr><td><strong>Streisand</strong></td><td>iOS</td><td>Xray JSON file</td><td>recent release</td></tr>
            <tr><td><strong>sing-box</strong></td><td>all</td><td>sing-box JSON</td><td class="mono">1.12+</td></tr>
            <tr><td><strong>Hiddify</strong></td><td>all</td><td>subscription (sing-box core)</td><td class="mono">2.0+</td></tr>
            <tr><td><strong>Karing</strong></td><td>Android / iOS</td><td>subscription</td><td>recent release</td></tr>
            <tr><td><strong>NekoBox</strong></td><td>Android</td><td>subscription (sing-box)</td><td class="mono">1.3+</td></tr>
            <tr><td><strong>husi</strong></td><td>iOS</td><td>sing-box JSON</td><td>recent release</td></tr>
            <tr><td><strong>Clash Meta / Mihomo</strong></td><td>all</td><td>Clash YAML</td><td class="mono">1.18+</td></tr>
            <tr><td><strong>Clash Verge Rev</strong></td><td>desktop</td><td>Clash YAML</td><td class="mono">2.0+</td></tr>
            <tr><td><strong>FlClash</strong></td><td>all</td><td>Clash YAML</td><td>recent release</td></tr>
            <tr><td><strong>Stash</strong></td><td>iOS</td><td>Clash YAML</td><td>recent release</td></tr>
            <tr><td><strong>WireGuard / Amnezia / WG Tunnel</strong></td><td>all</td><td>WireGuard profile (if configured)</td><td>current release</td></tr>
          </tbody>
        </table>
      </div>
      <div class="notice" style="margin-top:12px">“recent release” means the project does not publish a stable minimum; use the latest. ECH needs Xray, sing-box 1.13+ or Mihomo 1.19.20+. Mux must stay off.</div>
    </div>

    <div class="panel warn">
      <div class="panel-head"><h2>What still cannot work</h2></div>
      <p style="margin:0 0 10px"><b>UDP is not relayed</b> except DNS on port 53 (answered through DoH). QUIC/HTTP3, WireGuard, game traffic and Telegram calls need a UDP-capable server. Chrome and normal apps work because they fall back to TCP/TLS.</p>
      <p style="margin:0">A destination that is <b>itself hosted on Cloudflare</b> cannot be reached by a Worker directly. Add a Raw ProxyIP (BPB), a SOCKS5/HTTP relay, or a NAT64 prefix under <b>IPs &amp; proxies</b>. <b>Do not test example.com</b> for that reason.</p>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>What this server uses</h2><span class="spacer"></span><button class="btn small" data-action="edit-node" data-id="${esc(node.id)}">${icon('edit', 14)} Edit</button></div>
      <div class="kv"><span class="k">V2rayNG connects to</span><span class="v mono">${esc(nodeAddress(node))}:${node.address.port}</span></div>
      <div class="kv"><span class="k">Camouflage domain</span><span class="v mono">${esc(node.security.sni || 'automatic')}</span></div>
      <div class="kv"><span class="k">Proxy IP</span><span class="v">${esc(node.upstreamId ? (app.S.upstreams.find((u) => u.id === node.upstreamId)?.name || 'configured') : 'none')}</span></div>
      <div class="kv"><span class="k">Path</span><span class="v mono">${esc(node.transport.path)}</span></div>
    </div>`;
}

function renderUsers() {
  const S = app.S;
  if (!S.users.length) {
    return `<div class="panel"><div class="empty"><strong>No users yet</strong><p>A user gets a private subscription token. V2rayNG imports the subscription URL and updates itself.</p><div class="btn-row" style="justify-content:center"><button class="btn primary" data-action="new-user">${icon('plus', 15)} New user</button></div></div></div>`;
  }
  return `
    <div class="panel tight">
      <div class="panel-head" style="padding:18px 20px 0"><h2>Subscriptions</h2><span class="spacer"></span><button class="btn primary" data-action="new-user">${icon('plus', 15)} New user</button></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Token</th><th>Nodes</th><th>Expires</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${S.users.map((user) => `
              <tr>
                <td><strong>${esc(user.name)}</strong><div class="sub">${esc(user.id)}</div></td>
                <td class="mono">${esc(user.token.slice(0, 10))}…</td>
                <td>${user.nodeIds.length ? user.nodeIds.length : 'all enabled'}</td>
                <td>${user.expiresAt ? esc(user.expiresAt.slice(0, 10)) : 'never'}</td>
                <td>${badge(userState(user).label, userState(user).kind)}</td>
                <td class="right"><div class="btn-row" style="justify-content:flex-end">
                  <button class="btn small" data-action="copy" data-value="${esc(subUrl(user.token))}">${icon('link', 14)} Sub</button>
                  <button class="btn small" data-action="edit-user" data-id="${esc(user.id)}">${icon('edit', 14)} Edit</button>
                  <button class="btn small danger" data-action="delete-user" data-id="${esc(user.id)}">${icon('trash', 14)}</button>
                </div></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
}

function renderUserEditor() {
  const u = app.edit;
  const S = app.S;
  return `
    <form data-form="user" data-id="${esc(u.id)}">
      <div class="panel">
        <div class="panel-head"><h2>User</h2><span class="spacer"></span>${badge(userState(u).label, userState(u).kind)}</div>
        ${userState(u).label === 'Expired' ? '<div class="notice warn" style="margin-bottom:12px">This subscription expired. The edge already stops serving its token; extend the expiry and save to restore it.</div>' : ''}
        <div class="form-grid">
          <label class="field"><span>Name</span><input type="text" name="name" value="${esc(u.name)}" required maxlength="64"></label>
          <label class="check"><input type="checkbox" name="enabled" ${u.enabled ? 'checked' : ''}><span>Enabled</span></label>
          <label class="field"><span>Expiry</span><input type="date" name="expiresAt" value="${esc(u.expiresAt ? u.expiresAt.slice(0, 10) : '')}"><span class="help">Empty means no expiry.</span></label>
          <label class="field"><span>Subscription token</span><input type="text" name="token" id="user-token" value="${esc(u.token)}" class="mono" required></label>
        </div>
        <div class="form-actions"><button type="button" class="btn small" data-action="rotate-token">${icon('refresh', 14)} Regenerate token</button></div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>Nodes in this subscription</h2></div>
        <div class="grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:9px">
          ${S.nodes.map((node) => `<label class="check"><input type="checkbox" name="nodeIds" value="${esc(node.id)}" ${u.nodeIds.includes(node.id) ? 'checked' : ''}><span>${esc(node.name)}${node.enabled ? '' : ' (disabled)'}</span></label>`).join('') || '<div class="muted">No nodes yet.</div>'}
        </div>
        <div class="notice" style="margin-top:12px">If nothing is checked, the user receives every enabled node. That is convenient, but it means a new node is automatically exposed to every user.</div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>Subscription links</h2><span class="spacer"></span><span class="faint">${esc(app.META.edgeHost || 'set edge host first')}</span></div>
        <div class="stack">
          ${[['vless', 'V2rayNG / v2rayN (base64)'], ['clash', 'Clash Meta / Mihomo'], ['singbox', 'sing-box JSON'], ['xray', 'Xray JSON']].map(([format, label]) => `
            <div class="kv"><span class="k">${esc(label)}</span><span class="v mono">${esc(subUrl(u.token, format === 'vless' ? '' : format))}</span>
              <button type="button" class="btn small" data-action="copy" data-value="${esc(subUrl(u.token, format === 'vless' ? '' : format))}">${icon('copy', 14)} Copy</button>
            </div>`).join('')}
        </div>
        <div class="notice" style="margin-top:12px">V2rayNG: <b>Subscription settings → + → paste the base64 URL → Update</b>. The server sends <span class="mono">profile-update-interval</span>, so the client refreshes automatically.</div>
      </div>

      <div class="form-actions">
        <button type="submit" class="btn primary">Save user</button>
        <span class="spacer"></span>
        <button type="button" class="btn danger" data-action="delete-user" data-id="${esc(u.id)}">${icon('trash', 14)} Delete</button>
        <button type="button" class="btn ghost" data-nav="users">Back</button>
      </div>
      <div id="form-error" class="form-error"></div>
    </form>`;
}

function renderAddresses() {
  const S = app.S;
  const matrixIps = [...new Map(S.ipPools
    .flatMap((pool) => pool.addresses.map((address) => ({ pool, address })))
    .map((item) => [item.address, item])).values()];
  const vpsInstall = `sudo apt-get update
sudo apt-get install -y sniproxy
sudo ufw allow OpenSSH
sudo ufw allow 443/tcp
sudo ufw enable`;
  const vpsConfig = `user daemon
group daemon
pidfile /var/run/sniproxy.pid

resolver {
  nameserver 1.1.1.1
  nameserver 1.0.0.1
  mode ipv4_first
}

error_log {
  syslog daemon
  priority notice
}

listen 0.0.0.0 443 {
  proto tls
  table tls_destinations
}

table tls_destinations {
  .*  *:443
}`;
  const vpsVerify = `sudo sniproxy -t -c /etc/sniproxy.conf
sudo systemctl enable --now sniproxy
sudo systemctl status sniproxy --no-pager
sudo ss -ltnp | grep ':443'`;
  const vpsExternalTest = `curl -I --resolve www.google.com:443:YOUR_VPS_PUBLIC_IP https://www.google.com`;
  return `
    <div class="panel hero">
      <div>
        <div class="eyebrow">Optional</div>
        <h2>Cloudflare IPs, proxy IPs, and domains</h2>
        <p>You do not need any of these for a working server. They are for speed, stealth, or fixing sites that are themselves behind Cloudflare.</p>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Server matrix</h2><span class="spacer"></span><span class="faint">One IP + one relay per generated server</span></div>
      <div class="notice info"><b>Generate separate, valid profiles at scale.</b> Choose as many Cloudflare IPs as you like and optional ProxyIP relays. CVS creates an individual server with its own path and credentials for every pairing; the “Best Ping” profile then carries all of them in one config, so one import can race every IP. It never puts multiple competing dial addresses into one VLESS profile.</div>
      <form data-form="matrix" class="form-grid" style="margin-top:14px">
        <label class="field"><span>Server name prefix</span><input name="prefix" maxlength="42" value="CVS" placeholder="CVS"></label>
        <label class="field"><span>Protocol</span><select name="protocol">${option('vless', 'VLESS', 'vless')}${option('trojan', 'Trojan', 'vless')}</select></label>
        <div class="field full"><span>Cloudflare IPs</span>
          <div class="btn-row" style="margin-bottom:8px"><button type="button" class="btn small" data-action="matrix-all">Select all IPs</button><span class="help">${matrixIps.length} unique IP${matrixIps.length === 1 ? '' : 's'} available</span></div>
          <div class="matrix-picks">${matrixIps.map(({ pool, address }) => `<label class="check"><input type="checkbox" name="cfIp" value="${esc(address)}"><span class="mono">${esc(address)}</span><small>${esc(pool.name)}</small></label>`).join('') || '<div class="notice">Add Cloudflare IPs above first. You can still create a normal automatic server from Servers.</div>'}</div>
        </div>
        <div class="field full"><span>ProxyIP relays (optional)</span><div class="matrix-picks">${S.upstreams.map((u) => `<label class="check"><input type="checkbox" name="upstreamId" value="${esc(u.id)}"><span>${esc(u.name)}</span><small class="mono">${esc(u.host)}:${u.port}</small></label>`).join('') || '<div class="notice">No relay selected means direct Workers egress for each IP.</div>'}</div></div>
        <div class="field full"><span class="help">Maximum 128 generated servers per run. Generated nodes are saved and published immediately. Existing users with no node restriction receive new enabled nodes automatically.</span><button class="btn primary" type="submit" ${matrixIps.length ? '' : 'disabled'}>${icon('plus', 14)} Generate server matrix</button></div>
      </form>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Cloudflare IPs (clean IPs)</h2><span class="spacer"></span><span class="faint">Optional · speed / reachability</span></div>
      <div class="notice info">
        <b>What this is:</b> a list of Cloudflare IPs that V2rayNG connects to instead of the Worker hostname. The <b>camouflage domain stays your Worker/domain</b>; that is correct and intentional.
        <br><b>How to use:</b> paste an IP here, then edit a server and choose <b>“A Cloudflare IP from my list”</b>.
      </div>
      <form data-form="pool" class="form-grid">
        <label class="field"><span>Add to</span>
          <select name="poolId"><option value="">Create a new list</option>${S.ipPools.map((p) => option(p.id, `${p.name} (${p.addresses.length} IPs)`, '')).join('')}</select>
        </label>
        <label class="field"><span>New list name</span><input type="text" name="name" placeholder="EU mobile" maxlength="64"></label>
        <label class="field"><span>Tag (optional)</span><input type="text" name="tag" placeholder="EU mobile" maxlength="32"></label>
        <label class="field full"><span>IPs (one per line or comma separated)</span><textarea name="addresses" class="code" placeholder="104.16.1.1&#10;2606:4700::1" required></textarea></label>
        <div class="field full"><span class="help">Select an existing list to append, or leave “Create a new list” and give it a name. No list is created behind your back when you save a server.</span><button class="btn" type="submit">${icon('plus', 14)} Save IPs</button></div>
      </form>
      <div class="notice" style="margin-top:12px"><b>Find clean IPs:</b> download the helper for your OS, run it, then paste the fastest lines above.
        <div class="btn-row" style="margin-top:8px">
          <a class="btn small" href="${BASE}/api/scanner?os=linux">Linux / macOS helper</a>
          <a class="btn small" href="${BASE}/api/scanner?os=windows">Windows helper</a>
          <button type="button" class="btn small" data-action="check-ip">${icon('globe', 14)} My exit IP</button>
        </div>
      </div>
      <div class="table-wrap" style="margin-top:14px">
        <table><thead><tr><th>List</th><th>IPs</th><th></th></tr></thead><tbody>
          ${S.ipPools.map((p) => `<tr><td><strong>${esc(p.name)}</strong><div class="sub">${esc(p.tag || '')}</div></td><td class="mono">${p.addresses.slice(0, 4).map(esc).join(', ')}${p.addresses.length > 4 ? ` … +${p.addresses.length - 4}` : ''}</td><td class="right"><button class="btn small danger" data-action="del-pool" data-id="${esc(p.id)}">${icon('trash', 14)}</button></td></tr>`).join('') || '<tr><td colspan="3" class="empty">No IPs yet. That is fine — use Automatic in a server.</td></tr>'}
        </tbody></table>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>ProxyIP fallbacks and upstream relays</h2><span class="spacer"></span><span class="faint">Only when direct egress fails</span></div>
      <div class="notice info">
        <b>BPB-style ProxyIP:</b> select <b>Raw ProxyIP</b>, enter the provider IP/domain, and normally use port <b>443</b>. By default the Worker retries the raw TLS stream through this address only when a direct connection fails. Enable <b>Use this proxy as the main exit</b> in a server to force every connection through it, so the destination sees the proxy IP instead of Cloudflare. Your V2RayNG connection still goes to the Cloudflare Worker.
        <br><b>SOCKS5 / HTTP:</b> use these only for a real relay that explicitly supports that protocol.
      </div>
      <details class="vps-guide" open>
        <summary><span class="guide-mark">1</span><span><b>Make your own Raw ProxyIP on a VPS</b><small>Debian 12 / Ubuntu 24.04 · SNI TCP relay · compatible with CVS and BPB-style Raw ProxyIP</small></span></summary>
        <div class="vps-guide-body">
          <div class="notice warn"><b>What this is:</b> a small relay on your VPS. It reads only the TLS server name (SNI), opens a connection to that hostname on port 443, and passes encrypted bytes through. It does <b>not</b> decrypt HTTPS. A normal VLESS/Xray server, a web server, or a fixed TCP forwarder is <b>not</b> a Raw ProxyIP.</div>
          <div class="guide-steps">
            <article class="guide-step"><span>1</span><div><h3>Prepare one VPS</h3><p>Use a VPS with a public IPv4 address and root or sudo SSH access. Do not install a control panel or another web server on port 443. Keep its IP somewhere safe; that is the address you will enter in CVS.</p></div></article>
            <article class="guide-step"><span>2</span><div><h3>Install the relay and open only what it needs</h3><p>Run this on the VPS. The SSH rule is placed before enabling UFW so your SSH session stays reachable.</p>${codeBlock('vps-raw-install', vpsInstall)}</div></article>
            <article class="guide-step"><span>3</span><div><h3>Put in the relay configuration</h3><p>Open <code>/etc/sniproxy.conf</code> with <code>sudoedit /etc/sniproxy.conf</code>, replace its contents with this, save, and exit. This listens on IPv4 TCP 443 and forwards TLS sites by their SNI name.</p>${codeBlock('vps-raw-config', vpsConfig)}</div></article>
            <article class="guide-step"><span>4</span><div><h3>Validate before starting</h3><p>The first command must say the configuration is valid. Then the last command should show a listener on <code>:443</code>. From your own computer, replace the placeholder in the next command with the VPS IPv4; an HTTP status line confirms that SNI forwarding works. If either check fails, stop here and read the troubleshooting notes below.</p>${codeBlock('vps-raw-verify', vpsVerify)}<p>External TLS test:</p>${codeBlock('vps-raw-external-test', vpsExternalTest)}</div></article>
            <article class="guide-step"><span>5</span><div><h3>Add it to CVS</h3><p>Below this guide, enter a name such as <b>My VPS SNI relay</b>, select <b>Raw ProxyIP (BPB)</b>, paste the VPS public IPv4 address, keep port <b>443</b>, and press <b>Save proxy IP</b>. Press <b>Test</b>; it checks whether CVS can open TCP to your VPS.</p></div></article>
            <article class="guide-step"><span>6</span><div><h3>Attach it to each server</h3><p>Open <b>Servers</b>, edit the server, choose this entry in <b>ProxyIP fallback</b>, and save. Then refresh the subscription or download a new Xray JSON profile and reconnect V2rayNG. Each CVS server chooses its own fallback.</p></div></article>
          </div>
          <div class="guide-grid">
            <div><h3>How traffic moves</h3><p><b>Phone → Cloudflare Worker → VPS SNI relay → HTTPS site.</b> The VPS is used only after the Worker’s direct TCP connection fails or returns no data. Raw ProxyIP is a fallback, not an always-on exit chain; the normal direct path remains fastest.</p></div>
            <div><h3>What it can reach</h3><p>This configuration is for TLS websites on port 443 with a hostname/SNI. It cannot repair UDP, QUIC, IP-literal connections, or arbitrary non-TLS ports. Keep UDP/QUIC blocked in the client so browsers use normal TCP/TLS.</p></div>
            <div><h3>Keep the VPS safe</h3><p>A wildcard SNI relay is publicly reachable and can be abused if discovered. Use a small dedicated VPS, keep it patched, do not place private services on the same network, monitor <code>journalctl -u sniproxy</code>, and remove the CVS relay entry when retiring it. CVS cannot reliably firewall this to Cloudflare Workers: Workers TCP egress does not use Cloudflare’s published web-proxy IP ranges.</p></div>
          </div>
          <div class="notice"><b>Quick fixes:</b> <code>Address already in use</code> means another service owns port 443—remove it or use an unused port in both the Sniproxy listener and CVS. <code>configuration invalid</code> means do not start the service; restore the file and correct the reported line. A successful TCP test but failed sites usually means the server was not saved with this ProxyIP selected, the client has not refreshed, or the destination is not TLS on port 443.</div>
        </div>
      </details>
      <form data-form="upstream" class="form-grid three">
        <label class="field"><span>Name</span><input type="text" name="name" placeholder="My VPS SNI relay" required></label>
        <label class="field"><span>Type</span><select name="type">${option('raw', 'Raw ProxyIP (BPB)', 'raw')}${option('socks5', 'SOCKS5', 'raw')}${option('http', 'HTTP CONNECT', 'raw')}</select></label>
        <label class="field"><span>Host / IP</span><input type="text" name="host" placeholder="VPS public IPv4 or relay.example.net" required class="mono"></label>
        <label class="field"><span>Port</span><input type="number" name="port" value="443" min="1" max="65535"></label>
        <label class="field"><span>Username</span><input type="text" name="username" autocomplete="off"></label>
        <label class="field"><span>Password</span><input type="password" name="password" autocomplete="new-password"></label>
        <div class="field full"><button class="btn" type="submit">${icon('plus', 14)} Save proxy IP</button></div>
      </form>
      <div class="table-wrap" style="margin-top:14px">
        <table><thead><tr><th>Name</th><th>Type</th><th>Address</th><th></th></tr></thead><tbody>
          ${S.upstreams.map((u) => `<tr><td><strong>${esc(u.name)}</strong></td><td>${badge(u.type)}</td><td class="mono">${esc(u.host)}:${u.port}</td><td class="right"><div class="btn-row" style="justify-content:flex-end"><button class="btn small" data-action="test-upstream" data-id="${esc(u.id)}">${icon('zap', 14)} Test</button><button class="btn small danger" data-action="del-upstream" data-id="${esc(u.id)}">${icon('trash', 14)}</button></div></td></tr>`).join('') || '<tr><td colspan="4" class="empty">No proxy IPs yet. Most users do not need one.</td></tr>'}
        </tbody></table>
      </div>
      <div class="panel-head" style="margin-top:14px"><h2>ProxyIP pool health</h2><span class="spacer"></span><button class="btn small" data-action="test-pool">${icon('zap', 14)} Test all ProxyIPs</button></div>
      <div id="pool-results" class="notice">Tests run from this panel Worker: TCP connect latency to every Raw ProxyIP. Choose “Random from ProxyIP pool” in a server to spread connections across them.</div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>My domains (for ECH)</h2><span class="spacer"></span><span class="faint">Only if you attached a domain to the Worker</span></div>
      <div class="notice info">
        Add a domain only after you attach it to the edge Worker in Cloudflare: <b>Workers → edge Worker → Settings → Domains &amp; Routes → Add custom domain</b>. Then click Fetch ECH.
      </div>
      <form data-form="domain" class="form-grid three">
        <label class="field"><span>Domain</span><input type="text" name="host" placeholder="cdn.example.com" required class="mono"></label>
        <label class="field"><span>ECH</span><select name="ech">${option('auto', 'Auto', 'auto')}${option('on', 'On', 'auto')}${option('off', 'Off', 'auto')}</select></label>
        <div class="field"><span>&nbsp;</span><button class="btn" type="submit">${icon('plus', 14)} Save domain</button></div>
      </form>
      <div class="table-wrap" style="margin-top:14px">
        <table><thead><tr><th>Domain</th><th>ECH</th><th>Config</th><th></th></tr></thead><tbody>
          ${S.domains.map((d) => `<tr>
            <td class="mono">${esc(d.host)}</td>
            <td>${badge(d.ech)}</td>
            <td>${d.echConfig ? badge('stored', 'ok') : badge('DNS', 'off')}</td>
            <td class="right"><div class="btn-row" style="justify-content:flex-end">
              <button class="btn small" data-action="fetch-ech" data-id="${esc(d.id)}">${icon('refresh', 14)} Fetch ECH</button>
              <button class="btn small danger" data-action="del-domain" data-id="${esc(d.id)}">${icon('trash', 14)}</button>
            </div></td>
          </tr>`).join('') || '<tr><td colspan="4" class="empty">No domains yet. workers.dev is fine to start.</td></tr>'}
        </tbody></table>
      </div>
    </div>`;
}

function renderSettings() {
  const S = app.S;
  const s = S.settings;
  return `
    <form data-form="settings">
      <div class="panel">
        <div class="panel-head"><h2>Edge</h2></div>
        <div class="form-grid">
          <label class="field full"><span>Edge host / custom domain</span><input type="text" name="edgeHost" value="${esc(s.edgeHost)}" class="mono" placeholder="your-domain.com or worker.workers.dev"><span class="help">The hostname of the deployed edge Worker or a custom domain bound to it (no https://). Nodes that used the old host for SNI/Host are updated automatically.</span></label>
          <label class="field"><span>Workspace title</span><input type="text" name="panelTitle" value="${esc(s.panelTitle)}" maxlength="40"></label>
          <label class="field"><span>Subscription update interval (hours)</span><input type="number" name="subscriptionUpdateHours" value="${s.subscriptionUpdateHours}" min="1" max="168"></label>
          <label class="field full"><span>Private DNS path</span><input type="text" name="dnsPath" value="${esc(s.dnsPath || '/dns-query')}" class="mono"><span class="help">The DoH endpoint on the edge, e.g. <span class="mono">/dns-query</span>. Publishing applies it.</span></label>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>Client defaults</h2></div>
        <div class="form-grid three">
          <label class="field"><span>uTLS fingerprint</span><select name="defaultFingerprint">${['chrome', 'firefox', 'safari', 'edge', 'ios', 'android', 'random'].map((f) => option(f, f, s.defaultFingerprint)).join('')}</select></label>
          <label class="field"><span>ALPN</span><input type="text" name="defaultAlpn" value="${esc((s.defaultAlpn || []).join(', '))}" class="mono"><span class="help">Keep http/1.1; WebSocket needs it.</span></label>
          <label class="field"><span>Early data</span><input type="number" name="defaultEarlyData" value="${s.defaultEarlyData || 0}" min="0" max="4096"></label>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>Client &amp; network</h2></div>
        <div class="form-grid three">
          <label class="check"><input type="checkbox" name="ipv6" ${s.ipv6 !== false ? 'checked' : ''}><span>Allow IPv6</span></label>
          <label class="check"><input type="checkbox" name="localDns" ${s.localDns !== false ? 'checked' : ''}><span>Local DNS (client)</span></label>
          <label class="check"><input type="checkbox" name="allowLan" ${s.allowLan ? 'checked' : ''}><span>Allow LAN</span></label>
          <label class="check"><input type="checkbox" name="tcpFastOpen" ${s.tcpFastOpen ? 'checked' : ''}><span>TCP Fast Open</span></label>
          <label class="check"><input type="checkbox" name="liveSessions" ${s.liveSessions !== false ? 'checked' : ''}><span>Track live sessions</span></label>
          <label class="check"><input type="checkbox" name="clientTun" ${s.clientTun ? 'checked' : ''}><span>TUN inbound in sing-box / Clash profiles</span></label>
          <label class="field"><span>Best ping interval (minutes)</span><input type="number" name="pingInterval" value="${s.pingInterval || 0}" min="0" max="1440"><span class="help">0 disables latency checks.</span></label>
          <label class="field full"><span>Private DNS URL (DoH)</span><input type="text" name="privateDnsUrl" value="${esc(s.privateDnsUrl || '')}" class="mono" placeholder="https://.../dns-query"><span class="help">Used by full client profiles when Remote DNS is empty. For direct client use only: a resolver you reach <b>through</b> the tunnel must not be Cloudflare-hosted (1.1.1.1, cloudflare-dns.com), because a Worker cannot dial Cloudflare IPs. Generated profiles use 8.8.8.8 / 9.9.9.9 for tunneled DNS.</span></label>
          <label class="field"><span>Remote DNS</span><input type="text" name="remoteDns" value="${esc(s.remoteDns || '')}" class="mono" placeholder="Leave empty to use Private DNS"><span class="help">HTTPS resolver URL for generated profiles. A Cloudflare-hosted resolver is skipped for tunneled DNS and kept only for direct use. Leave empty for 8.8.8.8 / 9.9.9.9.</span></label>
          <label class="field"><span>Custom CDN</span><input type="text" name="customCdn" value="${esc(s.customCdn || '')}" class="mono" placeholder="cdn.example.com or IP"><span class="help">Overrides the address for workers.dev nodes. SNI/Host stay the edge host.</span></label>
          <label class="field"><span>Fallback domain</span><input type="text" name="fallbackDomain" value="${esc(s.fallbackDomain || '')}" class="mono" placeholder="example.com"><span class="help">Unknown edge paths are fetched from this site.</span></label>
          <label class="field full"><span>Camouflage reverse proxy</span><input type="text" name="camouflageUrl" value="${esc(s.camouflageUrl || '')}" class="mono" placeholder="https://example.org"><span class="help">Unknown paths are proxied to this public HTTPS site so the edge looks like it. Leave empty for the static cover. Some sites block Workers; test before relying on it.</span>
            <div class="btn-row" style="margin-top:6px"><button type="button" class="btn small" data-action="test-camouflage">${icon('zap', 14)} Test camouflage site</button></div>
          </label>
        </div>
        <details class="panel" style="margin-top:14px;background:var(--panel-2)">
          <summary>Chain proxy (client-side)</summary>
          <div class="details-body">
            <div class="form-grid three">
              <label class="field"><span>Type</span><select name="chainType">${option('', 'Off', s.chainProxy?.type || '')}${option('socks5', 'SOCKS5', s.chainProxy?.type)}${option('http', 'HTTP CONNECT', s.chainProxy?.type)}</select></label>
              <label class="field"><span>Host</span><input type="text" name="chainHost" value="${esc(s.chainProxy?.host || '')}" class="mono"></label>
              <label class="field"><span>Port</span><input type="number" name="chainPort" value="${s.chainProxy?.port || 1080}" min="1" max="65535"></label>
              <label class="field"><span>Username</span><input type="text" name="chainUsername" value="${esc(s.chainProxy?.username || '')}" autocomplete="off"></label>
              <label class="field"><span>Password</span><input type="password" name="chainPassword" value="${esc(s.chainProxy?.password || '')}" autocomplete="new-password"></label>
            </div>
            <div class="notice">Download a full Xray, sing-box or Mihomo profile to use the chain proxy.</div>
          </div>
        </details>
        <div class="notice" style="margin-top:12px">Full profiles listen on port 1080 (Xray or sing-box) or 7890 (Mihomo). Local DNS adds port 1053. Allow LAN binds the listeners to all IPv4 interfaces. The optional TUN inbound needs root on desktop, so it is off by default; Android clients manage their own VPN interface.</div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>Routing &amp; DNS</h2><span class="spacer"></span><span class="faint">Xray · sing-box · Clash</span></div>
        <div class="notice info" style="margin-bottom:12px">These build the rule set inside every generated profile. Order is fixed: DNS → private IPs → block → domestic bypass → sanction → QUIC/UDP → proxy.</div>
        <div class="form-grid three">
          <label class="check"><input type="checkbox" name="bypassIran" ${s.bypassIran ? 'checked' : ''}><span>Bypass Iran (direct)</span></label>
          <label class="check"><input type="checkbox" name="bypassChina" ${s.bypassChina ? 'checked' : ''}><span>Bypass China (direct)</span></label>
          <label class="check"><input type="checkbox" name="bypassRussia" ${s.bypassRussia ? 'checked' : ''}><span>Bypass Russia (direct)</span></label>
          <label class="check"><input type="checkbox" name="blockAds" ${s.blockAds ? 'checked' : ''}><span>Block ads</span></label>
          <label class="check"><input type="checkbox" name="blockMalware" ${s.blockMalware ? 'checked' : ''}><span>Block malware</span></label>
          <label class="check"><input type="checkbox" name="blockPhishing" ${s.blockPhishing ? 'checked' : ''}><span>Block phishing</span></label>
          <label class="check"><input type="checkbox" name="blockPorn" ${s.blockPorn ? 'checked' : ''}><span>Block adult content</span></label>
          <label class="check"><input type="checkbox" name="blockCrypto" ${s.blockCrypto ? 'checked' : ''}><span>Block miners</span></label>
          <label class="check"><input type="checkbox" name="blockQuic" ${s.blockQuic ? 'checked' : ''}><span>Block QUIC / UDP</span></label>
        </div>
        <div class="notice" style="margin-top:12px">Public geo datasets do not publish malware, phishing or miner categories, so those toggles use the community ad/abuse list (<span class="mono">category-ads-all</span>). Adult content uses <span class="mono">category-porn</span>.</div>
        <div class="form-grid three" style="margin-top:12px">
          <label class="check"><input type="checkbox" name="sanctionBypass" ${s.sanctionBypass ? 'checked' : ''}><span>Sanction bypass (AI / dev sites)</span></label>
          <label class="check"><input type="checkbox" name="useLocalDns" ${s.useLocalDns ? 'checked' : ''}><span>Use a local DNS for bypass domains</span></label>
          <label class="check"><input type="checkbox" name="fakeDns" ${s.fakeDns ? 'checked' : ''}><span>Fake DNS (Clash only; breaks some apps)</span></label>
          <label class="field"><span>Anti-sanction DoH</span><input type="text" name="antiSanctionDns" value="${esc(s.antiSanctionDns || '')}" class="mono" placeholder="https://9.9.9.9/dns-query"></label>
          <label class="field"><span>Local DNS address</span><input type="text" name="localDnsAddress" value="${esc(s.localDnsAddress || '')}" class="mono" placeholder="10.0.0.2"><span class="help">Used only for bypass domains. Leave empty to skip.</span></label>
        </div>
        <div class="form-grid three" style="margin-top:12px">
          <label class="field full"><span>Custom bypass (one per line: domain, full:, keyword:, regexp:, CIDR)</span><textarea name="customBypass" class="code" style="min-height:80px">${esc(s.customBypass || '')}</textarea></label>
          <label class="field full"><span>Custom block</span><textarea name="customBlock" class="code" style="min-height:80px">${esc(s.customBlock || '')}</textarea></label>
          <label class="field full"><span>Custom sanction bypass</span><textarea name="customSanction" class="code" style="min-height:80px">${esc(s.customSanction || '')}</textarea></label>
        </div>
        <details class="panel" style="margin-top:12px;background:var(--panel-2)">
          <summary>Geo assets and stale data</summary>
          <div class="details-body"><div class="notice">Xray needs <span class="mono">geosite.dat</span>/<span class="mono">geoip.dat</span>, sing-box downloads <span class="mono">.srs</span> rule sets, and Clash Meta downloads its geo database. If a client says a rule set is missing, update the geo assets in the app (v2rayNG: Settings → Geo asset files; sing-box/Clash: restart once online). Profiles keep working with the built-in lists until the download succeeds.</div></div>
        </details>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>Profile generation</h2><span class="spacer"></span><span class="faint">many configs from one setup</span></div>
        <div class="form-grid three">
          <label class="field"><span>Client ports</span><input type="text" name="clientPorts" value="${esc((s.clientPorts || [443]).join(', '))}" class="mono"><span class="help">TLS: 443/8443/2053/2083/2087/2096. One config per port.</span></label>
          <label class="field"><span>IP version</span><select name="ipVersion">${option('both', 'IPv4 + IPv6', s.ipVersion)}${option('v4', 'IPv4 only', s.ipVersion)}${option('v6', 'IPv6 only', s.ipVersion)}</select></label>
          <label class="field"><span>Best-ping probe (seconds)</span><input type="number" name="probeIntervalSeconds" value="${Number(s.probeIntervalSeconds) || 30}" min="10" max="90"><span class="help">10–90 s. Used by the Best Ping config.</span></label>
          <label class="check"><input type="checkbox" name="bestPing" ${s.bestPing !== false ? 'checked' : ''}><span>Generate a Best Ping config</span></label>
          <label class="check"><input type="checkbox" name="includeServerless" ${s.includeServerless !== false ? 'checked' : ''}><span>Include direct (worker-less) fragment configs</span></label>
          <label class="field"><span>TLS fragment profile</span><select name="fragmentProfile">${option('off', 'Off', s.fragmentProfile)}${option('low', 'Low (10 B / 1 ms)', s.fragmentProfile)}${option('medium', 'Medium (100 B / 2 ms)', s.fragmentProfile)}${option('high', 'High (200 B / 5 ms)', s.fragmentProfile)}${option('severe', 'Severe (400 B / 10 ms)', s.fragmentProfile)}${option('custom', 'Custom', s.fragmentProfile)}</select></label>
          <label class="field"><span>Fragment length (bytes)</span><input type="number" name="fragmentLength" value="${Number(s.fragmentLength) || 100}" min="1" max="500"></label>
          <label class="field"><span>Fragment delay (ms)</span><input type="number" name="fragmentDelay" value="${Number(s.fragmentDelay) || 0}" min="0" max="30"></label>
          <label class="field"><span>Fragment packets</span><select name="fragmentPackets">${option('tlshello', 'tlshello', s.fragmentPackets)}${option('1-3', '1-3', s.fragmentPackets)}</select></label>
          <label class="field"><span>Max split</span><input type="number" name="fragmentMaxSplit" value="${Number(s.fragmentMaxSplit) || 0}" min="0" max="500"><span class="help">0 = client default.</span></label>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>Policy</h2></div>
        <div class="form-grid three">
          <label class="field"><span>Blocked destination ports</span><input type="text" name="blockPorts" value="${esc((s.blockPorts || []).join(', '))}" class="mono"><span class="help">25 is always blocked by Workers.</span></label>
          <label class="check"><input type="checkbox" name="allowCfDest" ${s.allowCfDest ? 'checked' : ''}><span>Attempt direct to Cloudflare IPs</span></label>
          <label class="field"><span>Max header bytes</span><input type="number" name="maxHeaderBytes" value="${s.maxHeaderBytes}" min="1024" max="16384"></label>
          <label class="field"><span>Daily relay limit (GiB)</span><input type="number" name="dailyLimitGiB" value="${Number(s.dailyLimitGiB) || 0}" min="0" max="1048576" step="0.01"><span class="help">Shared across all CVS traffic. 0 means unlimited. The edge closes active connections after the measured cap is reached.</span></label>
          <label class="field"><span>DoH queries per connection</span><input type="number" name="dohSubrequestBudget" value="${Number.isFinite(Number(s.dohSubrequestBudget)) ? Number(s.dohSubrequestBudget) : 40}" min="0" max="10000"><span class="help">Subrequest safety valve. Free plan allows 50 subrequests per invocation; 40 is the safe default. The edge answers from cache, then closes the connection cleanly so the client reconnects with a fresh budget. 0 disables the guard (Workers Paid).</span></label>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>Cover site</h2><span class="spacer"></span><label class="check"><input type="checkbox" name="coverEnabled" ${s.coverEnabled ? 'checked' : ''}><span>Serve cover HTML</span></label></div>
        <div class="stack">
          <label class="field"><span>Cover HTML (served for HTML requests on the edge)</span><textarea name="coverHtml" class="code" style="min-height:220px">${esc(s.coverHtml)}</textarea></label>
          <label class="field"><span>404 HTML</span><textarea name="notFoundHtml" class="code" style="min-height:110px">${esc(s.notFoundHtml)}</textarea></label>
        </div>
      </div>

      <div class="form-actions">
        <button type="submit" class="btn primary">Save settings</button>
        <span class="spacer"></span>
        <a class="btn" href="${BASE}/api/backup">${icon('download', 15)} Download backup</a>
        <button type="button" class="btn" data-action="restore">${icon('upload', 15)} Restore backup</button>
        <input type="file" id="restore-file" accept="application/json" hidden>
      </div>
      <div id="form-error" class="form-error"></div>
    </form>

    <div class="panel">
      <div class="panel-head"><h2>Workspace address</h2></div>
      <form data-form="workspace">
        <div class="form-grid">
          <label class="field full"><span>Current path</span><input type="text" value="${esc(app.META.panelPath)}" class="mono" readonly></label>
          <label class="field"><span>New path</span><input type="text" name="path" class="mono" placeholder="/work/xxxx" required></label>
          <label class="field"><span>Current password</span><input type="password" name="current" autocomplete="current-password" required></label>
        </div>
        <div class="notice">Changing the path moves the workspace immediately. The old URL stops working and you will sign in again.</div>
        <div class="form-actions"><button type="submit" class="btn primary">Change path</button></div>
        <div class="form-error"></div>
      </form>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Password</h2></div>
      <form data-form="password">
        <div class="form-grid three">
          <label class="field"><span>Current password</span><input type="password" name="current" autocomplete="current-password" required></label>
          <label class="field"><span>New password</span><input type="password" name="next" autocomplete="new-password" minlength="12" required></label>
          <label class="field"><span>Confirm new password</span><input type="password" name="confirm" autocomplete="new-password" minlength="12" required></label>
        </div>
        <div class="notice">Changing the password signs out every device, including this one.</div>
        <div class="form-actions"><button type="submit" class="btn primary">Change password</button></div>
        <div class="form-error"></div>
      </form>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Settings tools</h2></div>
      <div class="notice info" style="margin-bottom:12px">Export a backup, restore it, or reset every setting to the shipped defaults. Nodes, users and IP lists are kept on reset; cover HTML and routing go back to defaults.</div>
      <div class="btn-row">
        <a class="btn" href="${BASE}/api/backup">${icon('download', 15)} Export all</a>
        <button type="button" class="btn" data-action="restore">${icon('upload', 15)} Import backup</button>
        <button type="button" class="btn" data-action="reset-settings">${icon('refresh', 15)} Reset settings</button>
        <button type="button" class="btn" data-action="check-ip">${icon('globe', 15)} My exit IP</button>
      </div>
      <div class="notice" style="margin-top:10px">Import/export uses the same JSON as before, so old backups keep working. Settings-only export: <span class="mono">/api/backup?settings=1</span>.</div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Appearance</h2><span class="spacer"></span><span class="faint">Saved in this browser</span></div>
      <div class="form-grid three">
        <label class="field"><span>${esc(t('common.theme'))}</span>
          <select id="ui-theme">
            ${option('dark', 'Dark', themeName())}
            ${option('light', 'Light', themeName())}
          </select>
        </label>
        <label class="field"><span>${esc(t('common.effects'))}</span>
          <select id="ui-effects">
            ${option('full', t('common.effects.full'), effectsName())}
            ${option('balanced', t('common.effects.balanced'), effectsName())}
            ${option('light', t('common.effects.light'), effectsName())}
          </select>
        </label>
      </div>
      <div class="notice" style="margin-top:12px">Effects: <b>Light</b> disables motion, blur and shadows for old phones. The default is picked from device memory and Save-Data.</div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Session</h2></div>
      <div class="kv"><span class="k">Session</span><span class="v">HMAC-signed, HttpOnly, Secure, SameSite=Strict, 12 hours.</span></div>
      <div class="kv"><span class="k">Logging</span><span class="v">The edge does not log destinations, UUIDs, or paths. The panel stores an audit log of configuration changes only.</span></div>
      <div class="notice" style="margin-top:12px">Keep this workspace private. It is optional; the network keeps working if you close it.</div>
    </div>`;
}

function renderSessions() {
  const rows = app.sessions || [];
  return `
    <div class="panel tight">
      <div class="panel-head" style="padding:18px 20px 0"><h2>Live sessions</h2><span class="spacer"></span>${badge(`${rows.length} active`, rows.length ? 'ok' : 'off')}<button class="btn" data-action="refresh-sessions">${icon('refresh', 14)} Refresh</button></div>
      <div class="table-wrap"><table><thead><tr><th>Node</th><th>IP</th><th>Country</th><th>Started</th><th>Last seen</th><th></th></tr></thead><tbody>
        ${rows.map((s) => `<tr><td><strong>${esc(s.node || '—')}</strong><div class="sub mono">${esc(s.path || '')}</div></td><td class="mono">${esc(s.ip || '—')}</td><td>${esc(s.country || '—')}</td><td class="nowrap">${esc(fmt(s.startedAt))}</td><td class="nowrap">${esc(fmt(s.lastSeen))}</td><td class="right"><button class="btn small danger" data-action="kill-session" data-id="${esc(s.id)}">${icon('trash', 14)} Remove</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">No live sessions.</td></tr>'}
      </tbody></table></div>
      <div class="notice" style="margin:12px 16px">This list refreshes every 10 seconds while open. Remove closes the selected connection. Clients with valid credentials can reconnect.</div>
    </div>`;
}

async function refreshSessions() {
  const data = await api('/sessions');
  app.sessions = data.sessions || [];
  if (app.view === 'sessions') render();
}

async function refreshUsage() {
  const data = await api('/usage');
  app.usage = data;
  if (app.view === 'dashboard') render();
}

function renderAudit() {
  const rows = [...(app.S.audit || [])].reverse();
  return `
    <div class="panel tight">
      <div class="panel-head" style="padding:18px 20px 0"><h2>Audit log</h2><span class="spacer"></span><span class="faint">${rows.length} entries</span></div>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>Action</th><th>Detail</th></tr></thead><tbody>
        ${rows.map((a) => `<tr><td class="nowrap">${esc(fmt(a.at))}</td><td>${badge(a.action)}</td><td class="muted">${esc(a.detail)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">No changes yet.</td></tr>'}
      </tbody></table></div>
    </div>`;
}


function renderDonate() {
  const all = DONATIONS.map((item) => `${item.asset} (${item.network}): ${item.address}`).join('\n');
  return `
    <div class="panel hero">
      <div>
        <div class="eyebrow">Support</div>
        <h2>${esc(t('donate.title'))}</h2>
        <p>${esc(t('donate.lead'))}</p>
      </div>
      <div class="btn-row">
        <a class="btn" href="${esc(BUILDER.repo)}" target="_blank" rel="noreferrer">${icon('link', 15)} GitHub</a>
        <button type="button" class="btn" data-action="copy" data-value="${esc(all)}">${icon('copy', 15)} ${esc(t('donate.copyAll'))}</button>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Crypto wallets</h2><span class="spacer"></span><span class="faint">${DONATIONS.length} wallets</span></div>
      <div class="notice warn">${esc(t('donate.note'))}</div>
      <div class="stack">
        ${DONATIONS.map((item) => `<div class="kv">
          <span class="k"><b>${esc(item.asset)}</b><br><span class="faint">${esc(item.network)}</span></span>
          <span class="v mono">${esc(item.address)}</span>
          <button type="button" class="btn small" data-action="copy" data-value="${esc(item.address)}">${icon('copy', 14)} ${esc(t('common.copy'))}</button>
        </div>`).join('')}
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(t('donate.builder'))}</h2></div>
      <p style="margin:0 0 8px">${esc(t('donate.builtBy'))} <a href="${esc(BUILDER.github)}" target="_blank" rel="noreferrer">${esc(BUILDER.name)}</a></p>
      <p class="help" style="margin:0">${esc(t('donate.contact'))} · <a href="mailto:${esc(BUILDER.email)}">${esc(BUILDER.email)}</a></p>
    </div>`;
}

function renderFaq() {
  const items = [
    ['Chrome works but a site hangs', 'QUIC is probably not blocked. Enable “Block QUIC / UDP” and re-download the Xray JSON. Chrome falls back to TCP within about a second when UDP/443 is refused.'],
    ['example.com fails, everything else works', 'example.com is hosted on Cloudflare. A Worker cannot dial Cloudflare ranges. Add a Raw ProxyIP or a NAT64 prefix under IPs & proxies — or ignore it.'],
    ['Telegram text works, calls do not', 'Calls are UDP. A Worker relays TCP and DNS/53 only. Calls need a UDP-capable server (VPS with VLESS + Reality, or a WireGuard/WARP endpoint of your own).'],
    ['Client says “geo assets missing”', 'Update the geo databases in the app: v2rayNG → Settings → Geo asset files; sing-box/Clash download rule sets on first run. Profiles still work with the built-in rules until then.'],
    ['Mux must stay off', 'CVS does not implement Xray smux. Every generated profile disables it. If you enable Mux in the client, connections break.'],
    ['Which DNS format goes where', 'Remote DNS accepts a DoH URL (https://…/dns-query). Through-the-tunnel resolvers must not be Cloudflare-hosted; generated profiles use 8.8.8.8 / 9.9.9.9.'],
    ['Tuning fragment for a strict ISP', 'Start at Low; if the connection dies during the handshake try Medium/High, then Severe. Higher values slow the handshake. “Direct · TLS fragment” configs work without a Worker.'],
    ['ChatGPT / Claude / Gemini fail', 'They sit behind Cloudflare. Turn on “Sanction bypass”, set an anti-sanction DoH, and add a clean ProxyIP. The rule resolves them through the anti-sanction resolver and connects directly.'],
    ['IPv6 on or off', 'Some mobile operators are more reliable on IPv6, others break. Generate both (IP version = both) and switch in the client if a network misbehaves.'],
    ['Error 1101 / 1027 / 1102', '1101: the Worker threw. 1027: daily request limit (Free). 1102: CPU limit. See Cloudflare → Workers → Metrics → Errors. Paid raises CPU to 30 s by default.'],
    ['I forgot the panel password', 'Run bash install.sh --reset-password. It keeps data and rotates only the panel password and session secret.'],
    ['The client disconnects every few minutes', 'Either the DoH subrequest budget closed the tunnel cleanly (code 1001 — raise “DoH queries per connection”) or Cloudflare rotated the runtime (up to 20 min). Enable auto-reconnect in the client.'],
    ['Subscription stopped working', 'The user may be disabled or expired (Users → status), the token rotated, or the state not published. Publish and refresh the subscription.'],
    ['Nothing loads after a deploy', 'KV propagates in ~30 s. Wait and publish again. Check that the client still has the right path and UUID.']
  ];
  return `
    <div class="panel">
      <div class="panel-head"><h2>FAQ & troubleshooting</h2><span class="spacer"></span><span class="faint">${items.length} answers</span></div>
      <div class="stack">
        ${items.map(([question, answer]) => `<details class="panel" style="background:var(--panel-2)"><summary>${esc(question)}</summary><div class="details-body"><p style="margin:0">${esc(answer)}</p></div></details>`).join('')}
      </div>
    </div>
    <div class="panel warn">
      <div class="panel-head"><h2>Still stuck?</h2></div>
      <p style="margin:0">Collect: client name and version, error text, panel → History (last changes), and whether Telegram works while Chrome does not. That single fact separates a DNS/QUIC problem from a credentials problem.</p>
    </div>`;
}

function renderLogin(error = '') {
  document.title = t('app.title');
  root.className = '';
  root.innerHTML = `
    <div class="login-wrap">
      <main class="login-card" aria-labelledby="login-title">
        <div class="login-mark" aria-hidden="true"><span class="login-letter">C</span></div>
        <h1 id="login-title">${esc(t('login.title'))}</h1>
        <p>${esc(t('login.subtitle'))}</p>
        <form data-form="login" novalidate>
          <label class="field"><span>${esc(t('login.password'))}</span>
            <div class="password-wrap">
              <input type="password" name="password" id="login-password" autocomplete="current-password" required autofocus aria-describedby="login-error">
              <button type="button" class="reveal" data-action="toggle-password" aria-label="${esc(t('login.show'))}">${icon('eye', 18)}</button>
            </div>
          </label>
          <button class="btn primary w-full" type="submit">${esc(t('login.signin'))}</button>
          <div class="login-error" id="login-error" role="alert">${esc(error)}</div>
        </form>
        <p class="help" style="text-align:center;margin-top:16px">Built by <a href="${esc(BUILDER.github)}" target="_blank" rel="noreferrer">${esc(BUILDER.name)}</a> · <a href="mailto:${esc(BUILDER.email)}">${esc(BUILDER.email)}</a></p>
      </main>
    </div>`;
}

function markDirty() {
  if (!app.S) return;
  if (!app.dirty) {
    app.dirty = true;
    const el = document.querySelector('.topbar .badge');
    if (el) {
      el.className = 'badge warn';
      el.textContent = 'Unpublished changes';
    }
  }
}

async function save(options = {}) {
  if (!app.S) return false;
  try {
    const result = await api('/state', { method: 'PUT', body: { state: app.S, rev: app.S.rev } });
    app.S = result.state;
    app.META = result.meta;
    app.dirty = false;
    app.warnings = Array.isArray(result.warnings) ? result.warnings : [];
    if (!options.silent) {
      if (app.warnings.length) toast(app.warnings[0], 'warn');
      else toast('Saved');
    }
    return true;
  } catch (error) {
    if (error.status === 409) {
      await reload();
      toast('State changed elsewhere; reloaded.', 'err');
      return false;
    }
    if (error.status === 400) await reload();
    throw error;
  }
}

async function publish(options = {}) {
  try {
    if (app.dirty) await save({ silent: true });
    const result = await api('/publish', { method: 'POST' });
    app.S = result.state;
    app.META = result.meta;
    app.dirty = false;
    app.warnings = Array.isArray(result.warnings) ? result.warnings : [];
    if (!options.silent) {
      if (app.warnings.length) toast(app.warnings[0], 'warn');
      else toast(`Published ${result.routes} route(s), ${result.subscriptions} subscription(s).${result.closedSessions ? ` Closed ${result.closedSessions} live connection(s).` : ''}`);
    }
    render();
    return true;
  } catch (error) {
    const first = error.data && error.data.errors && error.data.errors[0] ? ` ${error.data.errors[0].message}` : '';
    toast(`${error.message}${first}`, 'err');
    return false;
  }
}

async function reload() {
  const data = await api('/state');
  app.S = data.state;
  app.META = data.meta;
  app.dirty = false;
  app.warnings = [];
  render();
}

function parseList(value, separator = /[\s,]+/) {
  return String(value || '').split(separator).map((x) => x.trim()).filter(Boolean);
}

function parseNodeForm(form) {
  const fd = new FormData(form);
  const id = form.dataset.id;
  const existing = app.S.nodes.find((n) => n.id === id) || blankNode();
  const port = Number(fd.get('port'));
  const mode = String(fd.get('addressMode') || 'workersdev');
  const selectedIps = [...new Set(fd.getAll('nodeIp').map((value) => String(value).trim()).filter(Boolean))];
  const addressValue = String(fd.get('addressValue') || fd.get('ipPick') || '').trim() || ((mode === 'ip' || mode === 'cfip') ? (selectedIps[0] || '') : '');

  let sni = String(fd.get('sni') || '').trim();
  let host = String(fd.get('host') || '').trim();
  const fallbackDomain = app.S.settings.edgeHost || app.S.domains[0]?.host || '';
  if (!sni) {
    if (mode === 'domain') sni = addressValue;
    else if (mode === 'workersdev') sni = app.S.settings.edgeHost || addressValue;
    else sni = fallbackDomain;
  }
  if (!host) host = sni;

  let echConfig = String(fd.get('echConfig') || '').trim();
  if (!echConfig && fd.get('ech') === 'on' && mode === 'domain') {
    const domain = app.S.domains.find((d) => d.host === addressValue);
    if (domain) echConfig = domain.echConfig || '';
  }

  const proxyHost = String(fd.get('proxyHost') || '').trim();
  const newUpstream = proxyHost ? {
    type: String(fd.get('proxyType') || 'raw'),
    host: proxyHost,
    port: Number(fd.get('proxyPort')) || 443,
    username: String(fd.get('proxyUsername') || ''),
    password: String(fd.get('proxyPassword') || '')
  } : null;

  return {
    ...existing,
    id,
    name: String(fd.get('name') || '').trim(),
    enabled: fd.get('enabled') === 'on',
    protocol: String(fd.get('protocol') || 'vless'),
    address: {
      mode,
      value: addressValue,
      values: selectedIps,
      port: Number.isFinite(port) ? port : 443
    },
    transport: {
      type: 'ws',
      path: String(fd.get('path') || '').trim(),
      earlyData: Number(fd.get('earlyData')) || 0
    },
    security: {
      tls: fd.get('tls') === 'on',
      ech: fd.get('ech') === 'on',
      echConfig,
      sni,
      host,
      echServerName: String(fd.get('echServerName') || '').trim(),
      alpn: parseList(fd.get('alpn')),
      fingerprint: String(fd.get('fingerprint') || 'chrome'),
      fragment: fd.get('fragment') === 'on'
    },
    auth: { uuids: parseList(fd.get('uuids')), password: String(fd.get('trojanPassword') || '') },
    upstreamId: String(fd.get('upstreamId') || ''),
    forceUpstream: fd.get('forceUpstream') === 'on',
    nat64: String(fd.get('nat64') || '').trim(),
    destPorts: parseList(fd.get('destPorts')).map(Number).filter((p) => Number.isInteger(p)),
    allowCf: fd.get('allowCf') === 'on',
    notes: String(fd.get('notes') || ''),
    _newUpstream: newUpstream
  };
}

function parseUserForm(form) {
  const fd = new FormData(form);
  const id = form.dataset.id;
  const existing = app.S.users.find((u) => u.id === id) || blankUser();
  const rawDate = String(fd.get('expiresAt') || '').trim();
  return {
    ...existing,
    id,
    name: String(fd.get('name') || '').trim(),
    enabled: fd.get('enabled') === 'on',
    token: String(fd.get('token') || '').trim(),
    nodeIds: fd.getAll('nodeIds').map(String),
    expiresAt: rawDate ? `${rawDate}T23:59:59.000Z` : ''
  };
}

async function handleForm(form) {
  const name = form.dataset.form;
  if (name === 'login') {
    try {
      const fd = new FormData(form);
      await api('/login', { method: 'POST', body: { password: fd.get('password') } });
      await boot();
    } catch (error) {
      renderLogin(error.message);
    }
    return;
  }

  if (name === 'node') {
    const node = parseNodeForm(form);

    if (node._newUpstream) {
      const draft = node._newUpstream;
      let upstream = app.S.upstreams.find((u) => u.host === draft.host && u.port === draft.port && u.type === draft.type && u.username === draft.username);
      if (!upstream) {
        upstream = {
          id: rid('up'),
          name: `Proxy ${draft.host}`,
          type: draft.type,
          host: draft.host,
          port: draft.port,
          username: draft.username,
          password: draft.password,
          notes: ''
        };
        app.S.upstreams.push(upstream);
      }
      node.upstreamId = upstream.id;
    }
    delete node._newUpstream;

    const index = app.S.nodes.findIndex((n) => n.id === node.id);
    if (index === -1) app.S.nodes.push(node);
    else app.S.nodes[index] = node;
    await save();
    await publish({ silent: true });
    app.view = 'nodes';
    app.edit = null;
    render();
    return;
  }

  if (name === 'user') {
    const user = parseUserForm(form);
    const index = app.S.users.findIndex((u) => u.id === user.id);
    if (index === -1) app.S.users.push(user);
    else app.S.users[index] = user;
    await save();
    await publish({ silent: true });
    app.view = 'users';
    app.edit = null;
    render();
    return;
  }

  if (name === 'workspace') {
    const fd = new FormData(form);
    const result = await api('/path', { method: 'POST', body: { path: fd.get('path'), current: fd.get('current') } });
    toast('Workspace path changed. Sign in again.', 'ok');
    location.href = `${result.path}/`;
    return;
  }

  if (name === 'password') {
    const fd = new FormData(form);
    if (fd.get('next') !== fd.get('confirm')) throw new Error('New passwords do not match.');
    await api('/password', { method: 'POST', body: { current: fd.get('current'), next: fd.get('next') } });
    toast('Password changed. Sign in again.', 'ok');
    location.href = `${BASE}/`;
    return;
  }

  if (name === 'settings') {
    const fd = new FormData(form);
    const oldHost = app.S.settings.edgeHost || '';
    const newHost = String(fd.get('edgeHost') || '').trim();
    if (newHost && newHost !== oldHost) {
      for (const node of app.S.nodes) {
        if (!node.security.sni || node.security.sni === oldHost) node.security.sni = newHost;
        if (!node.security.host || node.security.host === oldHost) node.security.host = newHost;
        if (node.address.mode === 'workersdev' && (!node.address.value || node.address.value === oldHost)) node.address.value = '';
      }
    }
    app.S.settings = {
      ...app.S.settings,
      edgeHost: newHost,
      panelTitle: String(fd.get('panelTitle') || '').trim() || 'CVS',
      defaultFingerprint: String(fd.get('defaultFingerprint') || 'chrome'),
      defaultAlpn: parseList(fd.get('defaultAlpn')),
      defaultEarlyData: Number(fd.get('defaultEarlyData')) || 0,
      subscriptionUpdateHours: Number(fd.get('subscriptionUpdateHours')) || 12,
      dnsPath: String(fd.get('dnsPath') || '').trim() || '/dns-query',
      privateDnsUrl: String(fd.get('privateDnsUrl') || '').trim(),
      ipv6: fd.get('ipv6') === 'on',
      localDns: fd.get('localDns') === 'on',
      allowLan: fd.get('allowLan') === 'on',
      tcpFastOpen: fd.get('tcpFastOpen') === 'on',
      clientTun: fd.get('clientTun') === 'on',
      liveSessions: fd.get('liveSessions') === 'on',
      remoteDns: String(fd.get('remoteDns') || '').trim(),
      pingInterval: Number(fd.get('pingInterval')) || 0,
      customCdn: String(fd.get('customCdn') || '').trim(),
      fallbackDomain: String(fd.get('fallbackDomain') || '').trim(),
      camouflageUrl: String(fd.get('camouflageUrl') || '').trim(),
      chainProxy: {
        type: String(fd.get('chainType') || ''),
        host: String(fd.get('chainHost') || '').trim(),
        port: Number(fd.get('chainPort')) || 0,
        username: String(fd.get('chainUsername') || ''),
        password: String(fd.get('chainPassword') || '')
      },
      blockPorts: parseList(fd.get('blockPorts')).map(Number).filter((p) => Number.isInteger(p)),
      allowCfDest: fd.get('allowCfDest') === 'on',
      maxHeaderBytes: Number(fd.get('maxHeaderBytes')) || 4096,
      clientPorts: parseList(fd.get('clientPorts')).map(Number).filter((port) => Number.isInteger(port)),
      ipVersion: String(fd.get('ipVersion') || 'both'),
      bestPing: fd.get('bestPing') === 'on',
      probeIntervalSeconds: Number(fd.get('probeIntervalSeconds')) || 30,
      includeServerless: fd.get('includeServerless') === 'on',
      fragmentProfile: String(fd.get('fragmentProfile') || 'off'),
      fragmentLength: Number(fd.get('fragmentLength')) || 100,
      fragmentDelay: Number(fd.get('fragmentDelay')) || 0,
      fragmentPackets: String(fd.get('fragmentPackets') || 'tlshello'),
      fragmentMaxSplit: Number(fd.get('fragmentMaxSplit')) || 0,
      bypassIran: fd.get('bypassIran') === 'on',
      bypassChina: fd.get('bypassChina') === 'on',
      bypassRussia: fd.get('bypassRussia') === 'on',
      blockAds: fd.get('blockAds') === 'on',
      blockMalware: fd.get('blockMalware') === 'on',
      blockPhishing: fd.get('blockPhishing') === 'on',
      blockPorn: fd.get('blockPorn') === 'on',
      blockCrypto: fd.get('blockCrypto') === 'on',
      blockQuic: fd.get('blockQuic') === 'on',
      sanctionBypass: fd.get('sanctionBypass') === 'on',
      useLocalDns: fd.get('useLocalDns') === 'on',
      fakeDns: fd.get('fakeDns') === 'on',
      antiSanctionDns: String(fd.get('antiSanctionDns') || '').trim(),
      localDnsAddress: String(fd.get('localDnsAddress') || '').trim(),
      customBypass: String(fd.get('customBypass') || ''),
      customBlock: String(fd.get('customBlock') || ''),
      customSanction: String(fd.get('customSanction') || ''),
      dohSubrequestBudget: fd.get('dohSubrequestBudget') === '' || fd.get('dohSubrequestBudget') === null
        ? 40
        : Math.max(0, Number(fd.get('dohSubrequestBudget')) || 0),
      dailyLimitGiB: Math.max(0, Number(fd.get('dailyLimitGiB')) || 0),
      coverEnabled: fd.get('coverEnabled') === 'on',
      coverHtml: String(fd.get('coverHtml') || ''),
      notFoundHtml: String(fd.get('notFoundHtml') || '')
    };
    await save();
    await publish({ silent: true });
    render();
    return;
  }

  if (name === 'domain') {
    const fd = new FormData(form);
    app.S.domains.push({
      id: rid('dom'),
      host: String(fd.get('host') || '').trim().toLowerCase(),
      zoneId: '',
      ech: String(fd.get('ech') || 'auto'),
      echConfig: '',
      notes: ''
    });
    await save();
    await publish({ silent: true });
    render();
    return;
  }

  if (name === 'pool') {
    const fd = new FormData(form);
    const addresses = parseList(fd.get('addresses'));
    if (!addresses.length) throw new Error('Add at least one IP address.');
    const poolId = String(fd.get('poolId') || '');
    const existing = poolId ? app.S.ipPools.find((pool) => pool.id === poolId) : null;
    if (existing) {
      existing.addresses = [...new Set([...existing.addresses, ...addresses])].slice(0, 256);
    } else {
      const listName = String(fd.get('name') || '').trim();
      if (!listName) throw new Error('Give the new list a name, or choose an existing list.');
      app.S.ipPools.push({
        id: rid('pool'),
        name: listName,
        tag: String(fd.get('tag') || '').trim(),
        addresses: [...new Set(addresses)].slice(0, 256)
      });
    }
    await save();
    await publish({ silent: true });
    render();
    return;
  }

  if (name === 'upstream') {
    const fd = new FormData(form);
    app.S.upstreams.push({
      id: rid('up'),
      name: String(fd.get('name') || '').trim(),
      type: String(fd.get('type') || 'raw'),
      host: String(fd.get('host') || '').trim(),
      port: Number(fd.get('port')) || 443,
      username: String(fd.get('username') || ''),
      password: String(fd.get('password') || ''),
      notes: ''
    });
    await save();
    await publish({ silent: true });
    render();
    return;
  }

  if (name === 'matrix') {
    const fd = new FormData(form);
    const ips = [...new Set(fd.getAll('cfIp').map(String).filter(Boolean))];
    const upstreamIds = [...new Set(fd.getAll('upstreamId').map(String).filter(Boolean))];
    if (!ips.length) throw new Error('Select at least one Cloudflare IP.');
    const relays = upstreamIds.length ? upstreamIds : [''];
    const count = ips.length * relays.length;
    if (count > 128) throw new Error(`This selection would create ${count} servers. Limit one batch to 128.`);
    const prefix = String(fd.get('prefix') || '').trim() || 'CVS';
    const protocol = String(fd.get('protocol') || 'vless') === 'trojan' ? 'trojan' : 'vless';
    const host = app.S.settings.edgeHost || app.META.edgeHost || '';
    let number = 0;
    for (const address of ips) {
      for (const upstreamId of relays) {
        number += 1;
        const relay = app.S.upstreams.find((item) => item.id === upstreamId);
        const node = blankNode();
        node.name = `${prefix} ${number} · ${address}${relay ? ` · ${relay.name}` : ''}`.slice(0, 64);
        node.protocol = protocol;
        node.address = { mode: 'cfip', value: address, port: 443 };
        node.security.sni = host;
        node.security.host = host;
        node.upstreamId = upstreamId;
        if (protocol === 'trojan') node.auth = { uuids: [], password: token(24) };
        app.S.nodes.push(node);
      }
    }
    await save();
    await publish({ silent: true });
    toast(`Created and published ${count} server${count === 1 ? '' : 's'}.`, 'ok');
    app.view = 'nodes';
    render();
  }
}

async function openLinkView(nodeId) {
  const node = app.S.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  try {
    const result = await api('/preview', { method: 'POST', body: { node } });
    if (!result.ok) {
      const message = result.errors?.[0]?.message || 'Fix this server first.';
      toast(message, 'err');
      app.edit = node;
      app.view = 'node';
      render();
      return;
    }
    app.linkNodeId = nodeId;
    app.linkArtifacts = result.links;
    app.linkWarnings = result.warnings || [];
    app.view = 'link';
    render();
  } catch (error) {
    toast(error.message, 'err');
  }
}

async function quickCreate() {
  if (!app.S.settings.edgeHost) {
    toast('Set the edge host first. Run the installer or open Setup.', 'err');
    app.view = 'settings';
    render();
    return;
  }
  const node = blankNode();
  node.name = app.S.nodes.length ? `Server ${app.S.nodes.length + 1}` : 'My server';
  node.address.mode = 'workersdev';
  node.address.value = '';
  node.transport.path = `/api/${token(6).toLowerCase().replace(/[^a-z0-9]/g, '') || 'live'}`;
  node.security.sni = app.S.settings.edgeHost;
  node.security.host = app.S.settings.edgeHost;
  node.security.tls = true;
  app.S.nodes.push(node);

  let user = app.S.users.find((u) => u.enabled && (!u.nodeIds.length || u.nodeIds.includes(node.id)));
  if (!user) {
    user = app.S.users.find((u) => u.enabled);
    if (user) {
      if (user.nodeIds.length) user.nodeIds.push(node.id);
    } else {
      user = blankUser();
      user.name = 'Me';
      user.nodeIds = [];
      app.S.users.push(user);
    }
  }

  await save();
  await publish();
  await openLinkView(node.id);
}

async function previewNode(form) {
  const node = parseNodeForm(form);
  const box = document.getElementById('node-preview');
  if (!box) return;
  box.innerHTML = '<div class="panel"><span class="muted">Building preview…</span></div>';
  try {
    const result = await api('/preview', { method: 'POST', body: { node } });
    const errors = result.errors || [];
    const warnings = result.warnings || [];
    if (!result.ok) {
      box.innerHTML = `<div class="panel danger"><div class="panel-head"><h2>Preview failed</h2></div>${errors.map((e) => `<div class="notice" style="margin-bottom:8px">${esc(e.message)}</div>`).join('')}</div>`;
      return;
    }
    box.innerHTML = `
      <div class="panel">
        <div class="panel-head"><h2>Client preview</h2><span class="spacer"></span>${warnings.length ? badge(`${warnings.length} warning(s)`, 'warn') : badge('Valid', 'ok')}</div>
        ${warnings.length ? `<div class="notice" style="margin-bottom:12px">${warnings.map((w) => esc(w)).join('<br>')}</div>` : ''}
        <div class="stack">
          <div><div class="field"><span>V2rayNG / single link</span></div>${codeBlock('preview-vless', result.links.vless)}</div>
          <div><div class="field"><span>Clash Meta</span></div>${codeBlock('preview-clash', result.links.clash)}</div>
          <div><div class="field"><span>sing-box outbound</span></div>${codeBlock('preview-singbox', result.links.singbox)}</div>
          <div><div class="field"><span>Xray outbound</span></div>${codeBlock('preview-xray', result.links.xray)}</div>
        </div>
      </div>`;
  } catch (error) {
    box.innerHTML = `<div class="panel danger"><div class="panel-head"><h2>Preview failed</h2></div><div class="notice">${esc(error.message)}</div></div>`;
  }
}

async function handleAction(action, el) {
  if (action === 'menu') { app.menuOpen = !app.menuOpen; render(); return; }
  if (action === 'matrix-all') {
    const boxes = [...document.querySelectorAll('input[name="cfIp"]')];
    const all = boxes.length > 0 && boxes.every((box) => box.checked);
    boxes.forEach((box) => { box.checked = !all; });
    return;
  }
  if (action === 'node-ips-all' || action === 'node-ips-none') {
    const checked = action === 'node-ips-all';
    document.querySelectorAll('input[name="nodeIp"]').forEach((box) => { box.checked = checked; });
    return;
  }
  if (action === 'menu-close') { app.menuOpen = false; render(); return; }
  if (action === 'palette') { app.palette = true; render(); return; }
  if (action === 'palette-close') { app.palette = false; render(); return; }
  if (action === 'toggle-password') {
    const input = document.getElementById('login-password');
    if (!input) return;
    input.type = input.type === 'password' ? 'text' : 'password';
    el.setAttribute('aria-label', input.type === 'password' ? t('login.show') : t('login.hide'));
    return;
  }
  if (action === 'reload') { await reload(); return; }
  if (action === 'logout') {
    try { await api('/logout', { method: 'POST' }); } catch {}
    app.S = null;
    renderLogin();
    return;
  }
  if (action === 'theme') {
    saveUi({ theme: themeName() === 'light' ? 'dark' : 'light' });
    if (app.S) render();
    return;
  }
  if (action === 'publish') return publish();
  if (action === 'quick-create') return quickCreate();
  if (action === 'show-link') return openLinkView(el.dataset.id);
  if (action === 'new-node') {
    app.edit = blankNode();
    app.view = 'node';
    render();
    return;
  }
  if (action === 'edit-node') {
    app.edit = app.S.nodes.find((n) => n.id === el.dataset.id);
    app.view = 'node';
    render();
    return;
  }
  if (action === 'clone-node') {
    const source = app.S.nodes.find((n) => n.id === el.dataset.id);
    if (!source) return;
    const clone = JSON.parse(JSON.stringify(source));
    clone.id = rid('node');
    clone.name = `${source.name} copy`;
    clone.transport.path = `/api/${token(6).toLowerCase().replace(/[^a-z0-9]/g, '') || 'live'}`;
    clone.auth.uuids = [crypto.randomUUID()];
    app.S.nodes.push(clone);
    await save();
    app.edit = clone;
    app.view = 'node';
    render();
    return;
  }
  if (action === 'delete-node') {
    const node = app.S.nodes.find((n) => n.id === el.dataset.id);
    if (!node) return;
    if (!confirm(`Delete server "${node.name}"?\n\nThe link stops working, and live connections through it are closed now. This cannot be undone.`)) return;
    app.S.nodes = app.S.nodes.filter((n) => n.id !== node.id);
    for (const user of app.S.users) {
      user.nodeIds = (user.nodeIds || []).filter((id) => id !== node.id);
    }
    const saved = await save();
    if (!saved) return;
    const published = await publish({ silent: true });
    if (!published) toast('Server removed and its route revoked. Publish again to refresh subscriptions.', 'warn');
    app.view = 'nodes';
    app.edit = null;
    render();
    return;
  }
  if (action === 'new-user') {
    app.edit = blankUser();
    app.view = 'user';
    render();
    return;
  }
  if (action === 'edit-user') {
    app.edit = app.S.users.find((u) => u.id === el.dataset.id);
    app.view = 'user';
    render();
    return;
  }
  if (action === 'delete-user') {
    const user = app.S.users.find((u) => u.id === el.dataset.id);
    if (!user) return;
    if (!confirm(`Delete user "${user.name}" and revoke the subscription?`)) return;
    app.S.users = app.S.users.filter((u) => u.id !== user.id);
    await save();
    app.view = 'users';
    app.edit = null;
    render();
    return;
  }
  if (action === 'save-and-link') {
    const form = document.querySelector('form[data-form="node"]');
    if (!form) return;
    const nodeId = form.dataset.id;
    await handleForm(form);
    await openLinkView(nodeId);
    return;
  }
  if (action === 'preview-node') {
    const form = document.querySelector('form[data-form="node"]');
    if (form) await previewNode(form);
    return;
  }
  if (action === 'gen-uuid') {
    const box = document.getElementById(el.dataset.target);
    if (box) {
      box.value = (box.value.trim() ? box.value.trim() + '\n' : '') + crypto.randomUUID();
      markDirty();
    }
    return;
  }
  if (action === 'rotate-token') {
    const form = document.querySelector('form[data-form="user"]');
    const id = form?.dataset.id;
    if (!id) return;
    if (!confirm('Rotate this subscription token now?\n\nThe old link stops working immediately, a new link is published, and every device must import it again.')) return;
    const result = await api('/users/rotate', { method: 'POST', body: { id } });
    app.S = result.state;
    app.META = result.meta;
    app.dirty = false;
    app.edit = app.S.users.find((user) => user.id === id) || app.edit;
    toast('New token generated and published. Re-import the subscription.');
    render();
    return;
  }
  if (action === 'check-ip') {
    try {
      const result = await api('/ip');
      const direct = result.direct?.ok ? result.direct.value : (result.direct?.error || 'unavailable');
      const cf = result.cloudflare?.ok ? `${result.cloudflare.value.ip} (colo ${result.cloudflare.value.colo})` : 'unavailable';
      toast(`Direct exit: ${direct} · Cloudflare path: ${cf}`, 'ok');
    } catch (error) {
      toast(error.message, 'err');
    }
    return;
  }
  if (action === 'reset-settings') {
    if (!confirm('Reset every setting to the shipped defaults? Nodes, users and IP lists are kept.')) return;
    const result = await api('/settings/reset', { method: 'POST', body: {} });
    app.S = result.state;
    app.META = result.meta;
    app.dirty = false;
    toast('Settings reset to defaults.');
    render();
    return;
  }
  if (action === 'test-camouflage') {
    const form = document.querySelector('form[data-form="settings"]');
    const value = form ? String(new FormData(form).get('camouflageUrl') || '').trim() : '';
    if (!value) { toast('Enter a camouflage URL first.', 'err'); return; }
    try {
      const result = await api('/site', { method: 'POST', body: { url: value } });
      toast(result.ok ? `Camouflage site answered ${result.status}` : `Site failed: ${result.error || result.status}`, result.ok ? 'ok' : 'err');
    } catch (error) {
      toast(error.message, 'err');
    }
    return;
  }
  if (action === 'test-pool') {
    const box = document.getElementById('pool-results');
    if (box) box.textContent = 'Testing…';
    try {
      const result = await api('/proxy-ip');
      if (box) {
        box.innerHTML = result.results.length
          ? result.results.map((row) => `<div class="kv"><span class="k">${esc(row.name)}</span><span class="v mono">${esc(row.host)}:${row.port} — ${row.ok ? `${row.ms} ms` : `failed: ${esc(row.error)}`}</span></div>`).join('')
          : 'No Raw ProxyIP saved yet.';
      }
      toast('Pool tested.', 'ok');
    } catch (error) {
      if (box) box.textContent = error.message;
      toast(error.message, 'err');
    }
    return;
  }
  if (action === 'refresh-sessions') {
    await refreshSessions();
    return;
  }
  if (action === 'refresh-usage') {
    await refreshUsage();
    return;
  }
  if (action === 'kill-session') {
    await api('/sessions', { method: 'POST', body: { id: el.dataset.id, action: 'kill' } });
    toast('Disconnect requested.', 'ok');
    await refreshSessions();
    return;
  }
  if (action === 'copy' || action === 'copy-target') {
    let value = el.dataset.value || '';
    if (action === 'copy-target') {
      const target = document.getElementById(el.dataset.target);
      value = target ? target.textContent : '';
    }
    try {
      await navigator.clipboard.writeText(value);
      toast('Copied');
    } catch {
      const area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      toast('Copied');
    }
    return;
  }
  if (action === 'download-xray-profile') {
    const href = el.dataset.value;
    if (!href) return;
    window.open(href, '_blank', 'noopener');
    return;
  }
  if (action === 'fetch-ech') {
    const domain = app.S.domains.find((d) => d.id === el.dataset.id);
    if (!domain) return;
    try {
      const result = await api(`/ech?domain=${encodeURIComponent(domain.host)}`);
      if (!result.ech) {
        toast('No ECH record returned for this domain.', 'err');
        return;
      }
      domain.echConfig = result.ech;
      domain.ech = 'on';
      await save();
      toast('ECH config stored.');
      render();
    } catch (error) {
      toast(error.message, 'err');
    }
    return;
  }
  if (action === 'test-upstream') {
    const upstream = app.S.upstreams.find((u) => u.id === el.dataset.id);
    if (!upstream) return;
    try {
      const result = await api('/test', { method: 'POST', body: { host: upstream.host, port: upstream.port } });
      toast(`TCP connect: ${result.ms} ms`);
    } catch (error) {
      toast(error.message, 'err');
    }
    return;
  }
  if (action === 'del-domain') {
    app.S.domains = app.S.domains.filter((d) => d.id !== el.dataset.id);
    await save();
    render();
    return;
  }
  if (action === 'del-pool') {
    app.S.ipPools = app.S.ipPools.filter((p) => p.id !== el.dataset.id);
    await save();
    render();
    return;
  }
  if (action === 'del-upstream') {
    app.S.upstreams = app.S.upstreams.filter((u) => u.id !== el.dataset.id);
    await save();
    render();
    return;
  }
  if (action === 'restore') {
    document.getElementById('restore-file')?.click();
    return;
  }
}

function syncCamouflage(force = false) {
  const sni = document.getElementById('sni-input');
  if (!sni) return;
  if (!force && sni.value.trim()) return;
  const mode = document.getElementById('address-mode')?.value;
  const address = document.getElementById('address-value')?.value.trim();
  if (mode === 'domain' && address) sni.value = address;
  else if (app.S.settings.edgeHost) sni.value = app.S.settings.edgeHost;
}

root.addEventListener('click', async (event) => {
  const paletteButton = event.target.closest('[data-palette]');
  if (paletteButton) {
    const command = (app.paletteCommands || [])[Number(paletteButton.dataset.palette)];
    runPaletteCommand(command);
    return;
  }
  const nav = event.target.closest('[data-nav]');
  if (nav) {
    if (app.sessionTimer) { clearInterval(app.sessionTimer); app.sessionTimer = null; }
    if (app.usageTimer) { clearInterval(app.usageTimer); app.usageTimer = null; }
    app.view = nav.dataset.nav;
    app.edit = null;
    app.menuOpen = false;
    render();
    if (app.view === 'sessions') {
      refreshSessions().catch((error) => toast(error.message, 'err'));
      app.sessionTimer = setInterval(() => refreshSessions().catch(() => {}), 10000);
    }
    if (app.view === 'dashboard') {
      refreshUsage().catch((error) => toast(error.message, 'err'));
      app.usageTimer = setInterval(() => refreshUsage().catch(() => {}), 10000);
    }
    return;
  }
  const el = event.target.closest('[data-action]');
  if (!el) return;
  if (el.dataset.action === 'palette-close' && event.target.closest('.sheet')) return;
  try {
    await handleAction(el.dataset.action, el);
  } catch (error) {
    toast(error.message, 'err');
    const box = document.getElementById('form-error');
    if (box) box.textContent = error.message;
  }
});

root.addEventListener('submit', async (event) => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  try {
    await handleForm(form);
  } catch (error) {
    toast(error.message, 'err');
    const box = form.querySelector('.form-error') || document.getElementById('form-error');
    if (box) box.textContent = error.message;
  }
});

root.addEventListener('input', (event) => {
  if (event.target.id === 'palette-input') {
    const list = document.getElementById('palette-list');
    if (list) list.innerHTML = paletteItems(event.target.value);
    return;
  }
  if (event.target.closest('form[data-form="login"]')) return;
  markDirty();
});

document.addEventListener('keydown', (event) => {
  const openPalette = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k';
  if (openPalette) {
    event.preventDefault();
    if (!app.S) return;
    app.palette = true;
    render();
    return;
  }
  if (event.key === 'Escape' && (app.palette || app.menuOpen)) {
    app.palette = false;
    app.menuOpen = false;
    if (app.S) render();
    return;
  }
  const input = document.getElementById('palette-input');
  if (input && event.target === input && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault();
    const items = [...document.querySelectorAll('[data-palette]')];
    if (!items.length) return;
    const current = items.findIndex((item) => item.getAttribute('aria-selected') === 'true');
    const next = event.key === 'ArrowDown'
      ? (current + 1) % items.length
      : (current - 1 + items.length) % items.length;
    items.forEach((item, index) => item.setAttribute('aria-selected', String(index === next)));
    items[next].scrollIntoView({ block: 'nearest' });
    return;
  }
  if (input && event.target === input && event.key === 'Enter') {
    event.preventDefault();
    const selected = document.querySelector('[data-palette][aria-selected="true"]') || document.querySelector('[data-palette]');
    if (selected) {
      const command = (app.paletteCommands || [])[Number(selected.dataset.palette)];
      runPaletteCommand(command);
    }
  }
});

root.addEventListener('change', (event) => {
  if (event.target.id === 'ip-pick') {
    const input = document.getElementById('address-value');
    if (input && event.target.value) input.value = event.target.value;
    syncCamouflage(false);
    markDirty();
    return;
  }
  if (event.target.id === 'address-mode') syncCamouflage(true);
  if (event.target.id === 'address-value') syncCamouflage(false);

  if (event.target.id === 'ui-theme') {
    saveUi({ theme: event.target.value });
    render();
    return;
  }
  if (event.target.id === 'ui-effects') {
    saveUi({ effects: event.target.value });
    render();
    return;
  }
  if (event.target.id === 'restore-file') {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const result = await api('/restore', { method: 'POST', body: { state: parsed.state || parsed } });
        app.S = result.state;
        app.META = result.meta;
        app.dirty = false;
        toast('Backup restored.');
        render();
      } catch (error) {
        toast(error.message, 'err');
      }
    };
    reader.readAsText(file);
    return;
  }
  if (event.target.closest('form[data-form="login"]')) return;
  markDirty();
});

async function boot() {
  const ui = loadUi();
  if (ui.theme) document.documentElement.dataset.theme = ui.theme;
  if (ui.effects) document.documentElement.dataset.effects = ui.effects;
  window.addEventListener('offline', () => {
    app.online = false;
    if (app.S) render();
  });
  window.addEventListener('online', () => {
    app.online = true;
    if (app.S) render();
    refreshSessions().catch(() => {});
    refreshUsage().catch(() => {});
  });
  try {
    const session = await api('/session');
    if (!session.authenticated) return renderLogin();
    const data = await api('/state');
    app.S = data.state;
    app.META = data.meta;
    app.dirty = false;
    app.view = 'dashboard';
    try { app.usage = await api('/usage'); } catch { app.usage = null; }
    render();
    if (app.usageTimer) clearInterval(app.usageTimer);
    app.usageTimer = setInterval(() => refreshUsage().catch(() => {}), 10000);
  } catch (error) {
    renderLogin(error.message);
  }
}

boot();
