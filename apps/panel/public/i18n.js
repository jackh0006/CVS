// SPDX-License-Identifier: MIT
/**
 * Tiny i18n layer. English lives in this file (so the default never needs a
 * network round trip); other languages are static JSON files fetched once.
 *
 * t(key, vars?) returns the translated string or the English fallback.
 */

const EN = {
  'app.title': 'Control panel',
  'app.loading': 'Loading…',
  'app.skip': 'Skip to content',
  'nav.home': 'Home',
  'nav.servers': 'Servers',
  'nav.users': 'Users',
  'nav.network': 'Network',
  'nav.setup': 'Setup',
  'nav.sessions': 'Sessions',
  'nav.history': 'History',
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
  'common.language': 'Language',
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
  'faq.title': 'FAQ',
  'palette.placeholder': 'Jump to a page or run an action…',
  'palette.hint': 'Ctrl K',
  'palette.empty': 'No match',
  'toast.offline': 'Connection lost. Retrying…',
  'toast.online': 'Back online'
};

const dictionaries = { en: EN };
let current = 'en';
let active = EN;

export function languages() {
  return [
    { code: 'en', label: 'English', dir: 'ltr' },
    { code: 'fa', label: 'فارسی', dir: 'rtl' }
  ];
}

export function language() {
  return current;
}

export function direction(lang = current) {
  return lang === 'fa' ? 'rtl' : 'ltr';
}

/** Load a language file once. Missing file or offline keeps English. */
export async function setLanguage(lang) {
  const code = lang === 'fa' ? 'fa' : 'en';
  current = code;
  if (dictionaries[code]) {
    active = dictionaries[code];
  } else {
    try {
      const response = await fetch(`./i18n/${code}.json`, { headers: { accept: 'application/json' } });
      if (response.ok) {
        dictionaries[code] = { ...EN, ...(await response.json()) };
        active = dictionaries[code];
      } else {
        active = EN;
      }
    } catch {
      active = EN;
    }
  }
  document.documentElement.lang = code;
  document.documentElement.dir = direction(code);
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

/** Locale-aware number formatting (Persian digits when the UI is Persian). */
export function nf(value, options = {}) {
  try {
    return new Intl.NumberFormat(current === 'fa' ? 'fa-IR' : undefined, options).format(Number(value) || 0);
  } catch {
    return String(value);
  }
}

export function df(value, options = { dateStyle: 'medium', timeStyle: 'short' }) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat(current === 'fa' ? 'fa-IR' : undefined, options).format(date);
  } catch {
    return date.toLocaleString();
  }
}
