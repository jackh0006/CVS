// SPDX-License-Identifier: MIT
/**
 * ProxyIP pool selection with per-isolate health memory.
 *
 * A dead ProxyIP should cost one failed connection, not every connection.
 * Entries that fail are skipped for a cooldown window and retried later.
 */

export const UPSTREAM_COOLDOWN_MS = 60_000;

export function createUpstreamPool(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const cooldown = Number.isInteger(options.cooldownMs) ? options.cooldownMs : UPSTREAM_COOLDOWN_MS;
  const random = typeof options.random === 'function' ? options.random : Math.random;
  const health = new Map();

  const healthy = (id) => {
    const entry = health.get(id);
    return !entry || entry.until <= now();
  };

  return {
    health,
    healthy,
    mark(id, ok) {
      if (!id) return;
      if (ok) {
        health.delete(id);
        return;
      }
      const entry = health.get(id);
      health.set(id, { failures: (entry?.failures || 0) + 1, until: now() + cooldown });
    },
    /** Pick one entry, preferring healthy ones; falls back to the whole pool. */
    pick(pool) {
      if (!Array.isArray(pool) || !pool.length) return null;
      const alive = pool.filter((entry) => healthy(entry.id));
      const candidates = alive.length ? alive : pool;
      return candidates[Math.floor(random() * candidates.length) % candidates.length];
    },
    /** A different healthy entry, for one retry. */
    alternative(pool, excludeId) {
      if (!Array.isArray(pool)) return null;
      const candidates = pool.filter((entry) => entry.id !== excludeId && healthy(entry.id));
      if (!candidates.length) return null;
      return candidates[Math.floor(random() * candidates.length) % candidates.length];
    }
  };
}

export const upstreamPool = createUpstreamPool();
