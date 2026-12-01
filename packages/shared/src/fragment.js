// SPDX-License-Identifier: MIT
/**
 * TLS fragment profiles.
 *
 * Fragmentation splits the TLS ClientHello into several TCP writes so DPI that
 * matches on a single packet loses the signature. It is a client-side
 * mitigation only: Cloudflare still terminates TLS and sees the destination.
 *
 * Xray expects `length` and `interval` as "min-max" strings; sing-box only has
 * booleans; Clash leaves it to the client UI.
 */

export const FRAGMENT_PROFILES = {
  off: null,
  low: { length: 10, interval: 1, packets: 'tlshello' },
  medium: { length: 100, interval: 2, packets: 'tlshello' },
  high: { length: 200, interval: 5, packets: 'tlshello' },
  severe: { length: 400, interval: 10, packets: 'tlshello' }
};

export const FRAGMENT_LIMITS = {
  length: { min: 1, max: 500 },
  interval: { min: 0, max: 30 },
  maxSplit: { min: 0, max: 500 }
};

export function normalizeFragment(settings = {}) {
  const profile = Object.keys(FRAGMENT_PROFILES).includes(settings.fragmentProfile)
    ? settings.fragmentProfile
    : settings.fragmentProfile === 'custom' ? 'custom' : 'off';
  const base = FRAGMENT_PROFILES[profile] || { length: 100, interval: 2, packets: 'tlshello' };
  return {
    profile,
    length: clamp(Number(settings.fragmentLength) || base.length, FRAGMENT_LIMITS.length.min, FRAGMENT_LIMITS.length.max),
    interval: clamp(Number(settings.fragmentDelay) || base.interval, FRAGMENT_LIMITS.interval.min, FRAGMENT_LIMITS.interval.max),
    packets: ['tlshello', '1-3'].includes(settings.fragmentPackets) ? settings.fragmentPackets : 'tlshello',
    maxSplit: clamp(Number(settings.fragmentMaxSplit) || 0, FRAGMENT_LIMITS.maxSplit.min, FRAGMENT_LIMITS.maxSplit.max)
  };
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** Xray `tlsSettings.fragment` object, or null when disabled. */
export function xrayFragment(settings) {
  const fragment = normalizeFragment(settings);
  if (fragment.profile === 'off') return null;
  const out = {
    packets: fragment.packets,
    length: `${fragment.length}-${fragment.length}`,
    interval: `${fragment.interval}-${fragment.interval}`
  };
  if (fragment.maxSplit > 0) out.maxSplit = fragment.maxSplit;
  return out;
}

export function fragmentEnabled(settings) {
  return normalizeFragment(settings).profile !== 'off';
}

/**
 * Values used by the "Smart Fragment" profile: the client tries these in a
 * latency race and keeps the fastest one.
 */
export function smartFragmentVariants() {
  const lengths = [10, 30, 50, 70, 100, 130, 160, 200, 250, 300, 350, 400, 450, 500];
  const intervals = [0, 1, 2, 3, 5, 8, 10, 15, 20, 30];
  const pairs = [];
  for (let i = 0; i < 18; i++) {
    pairs.push({ length: lengths[i % lengths.length], interval: intervals[i % intervals.length] });
  }
  pairs.push({ length: 100, interval: 1 }, { length: 200, interval: 2 });
  return pairs;
}
