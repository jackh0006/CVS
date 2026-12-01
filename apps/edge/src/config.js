// SPDX-License-Identifier: MIT
// Short enough that a delete/disable takes effect quickly, long enough that a
// busy install stays inside the Free KV read budget (6 reads/min per isolate).
const CACHE_MS = 10_000;
let cached = null;
let cachedAt = 0;
let lastError = '';

/** Why the last load returned null, for the diagnostic response. */
export function configError() {
  return lastError;
}

/**
 * Read `edge:config`.
 *
 * A missing binding or a corrupt value must never turn into an opaque
 * "error code: 1101": the caller needs to know whether this is an empty install
 * (serve the cover) or a broken one (answer with a diagnostic).
 */
export async function loadConfig(env) {
  const now = Date.now();
  if (cached && now - cachedAt < CACHE_MS) return cached;
  if (!env || !env.CVS_KV || typeof env.CVS_KV.get !== 'function') {
    lastError = 'KV binding CVS_KV is missing from this Worker';
    cached = null;
    cachedAt = 0;
    return null;
  }
  try {
    const raw = await env.CVS_KV.get('edge:config');
    if (!raw) {
      // A deleted or unpublished config must take effect immediately instead of
      // being masked by the previous cached value.
      cached = null;
      cachedAt = 0;
      lastError = '';
      return null;
    }
    const config = JSON.parse(raw);
    if (!config || typeof config !== 'object') {
      lastError = 'edge:config is not a JSON object';
      cached = null;
      cachedAt = 0;
      return null;
    }
    cached = config;
    cachedAt = now;
    lastError = '';
    return config;
  } catch (error) {
    lastError = `edge:config could not be read: ${error && error.message ? error.message : String(error)}`;
    cached = null;
    cachedAt = 0;
    return null;
  }
}

export function clearConfigCache() {
  cached = null;
  cachedAt = 0;
  lastError = '';
}
