// SPDX-License-Identifier: MIT
/**
 * Tiny i18n layer. CVS ships English only; the t() indirection stays so a
 * translation can be added later without touching every view.
 */

const EN = {
  'app.title': 'Control panel',
  'app.loading': 'Loading…',
  'app.skip': 'Skip to content',
  'nav.home': 'Home',
  'nav.servers': 'Servers',
  'nav.users': 'Users',
  'nav.vpn': 'VPN',
  'nav.network': 'Network',
  'nav.setup': 'Setup',
  'nav.sessions': 'Sessions',
  'nav.history': 'History',
  'nav.donate': 'Donate',
  'nav.guides': 'Guides',
  'nav.faq': 'FAQ',
  'common.save': 'Save',
  'common.publish': 'Publish',
  'common.cancel': 'Cancel',
  'common.delete': 'Delete',
  'common.copy': 'Copy',
  'common.copied': 'Copied',
  'common.close': 'Close',
  'common.back': 'Back',
  'common.edit': 'Edit',
  'common.add': 'Add',
  'common.refresh': 'Refresh',
  'common.test': 'Test',
  'common.download': 'Download',
  'common.import': 'Import',
  'common.export': 'Export',
  'common.reset': 'Reset',
  'common.search': 'Search',
  'common.theme': 'Theme',
  'common.effects': 'Effects',
  'common.effects.full': 'Full',
  'common.effects.balanced': 'Balanced',
  'common.effects.light': 'Light',
  'common.loading': 'Loading…',
  'common.empty': 'Nothing here yet',
  'common.retry': 'Retry',
  'common.saved': 'Saved',
  'login.title': 'Sign in',
  'login.subtitle': 'Private network workspace.',
  'login.password': 'Password',
  'login.signin': 'Continue',
  'login.show': 'Show password',
  'login.hide': 'Hide password',
  'login.locked': 'Too many attempts. Wait a few minutes and try again.',
  'dash.title': 'Home',
  'dash.heroTitle': 'One click: create a server and get your link',
  'dash.heroReady': 'We create the server, a personal subscription, publish it and show the link to paste into your app.',
  'dash.heroSetup': 'First set the edge host. The installer prints it, or paste it in Setup.',
  'dash.create': 'Create my server',
  'dash.setupEdge': 'Set up edge host',
  'dash.health': 'Health',
  'dash.usage': 'Daily relay usage',
  'dash.unlimited': 'unlimited',
  'dash.published': 'Published',
  'dash.notPublished': 'Not published',
  'dash.publishNow': 'Publish now',
  'dash.quick': 'Quick actions',
  'dash.recent': 'Recent changes',
  'link.title': 'Your link',
  'link.copySub': 'Copy subscription',
  'link.copyLink': 'Copy single link',
  'link.download': 'Download Xray JSON',
  'link.qr': 'QR code',
  'link.whichApp': 'Which app should I use?',
  'nodes.title': 'Servers',
  'nodes.new': 'New server',
  'users.title': 'Users',
  'users.new': 'New user',
  'settings.title': 'Setup',
  'network.title': 'Network',
  'sessions.title': 'Sessions',
  'audit.title': 'History',
  'donate.title': 'Donate',
  'donate.lead': 'CVS is free, open source, and runs on Cloudflare\'s free plan. Donations pay for servers, testing devices, and maintenance.',
  'donate.note': 'Donations are optional. Only send the matching asset on the matching network — a wrong network can permanently lose the funds.',
  'donate.copyAll': 'Copy all addresses',
  'donate.builder': 'Builder',
  'donate.builtBy': 'Built and maintained by jackh0006.',
  'donate.contact': 'Security reports, bugs, or questions: jackh109867@gmail.com',
  'faq.title': 'FAQ',
  'palette.placeholder': 'Jump to a page or run an action…',
  'palette.hint': 'Ctrl K',
  'palette.empty': 'No match',
  'toast.offline': 'Connection lost. Retrying…',
  'toast.online': 'Back online'
};

const dictionaries = { en: EN };
let active = EN;

export function languages() {
  return [{ code: 'en', label: 'English', dir: 'ltr' }];
}

export function language() {
  return 'en';
}

export function direction() {
  return 'ltr';
}

/** Kept for callers that awaited the old loader; English is always ready. */
export async function setLanguage() {
  active = EN;
  document.documentElement.lang = 'en';
  document.documentElement.dir = 'ltr';
  return active;
}

function interpolate(text, vars) {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (_, key) => (vars[key] == null ? '' : String(vars[key])));
}

export function t(key, vars) {
  const value = active[key] ?? EN[key] ?? key;
  return interpolate(value, vars);
}

/** Locale-aware number formatting. */
export function nf(value, options = {}) {
  try {
    return new Intl.NumberFormat(undefined, options).format(Number(value) || 0);
  } catch {
    return String(value);
  }
}

export function df(value, options = { dateStyle: 'medium', timeStyle: 'short' }) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat(undefined, options).format(date);
  } catch {
    return date.toLocaleString();
  }
}
