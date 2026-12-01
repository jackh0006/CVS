// SPDX-License-Identifier: MIT
const CACHE_MS = 30000;
let cached = null;
let cachedAt = 0;

export async function loadConfig(env) {
  const now = Date.now();
  if (cached && now - cachedAt < CACHE_MS) return cached;
  const config = await env.CVS_KV.get('edge:config', 'json');
  if (!config) {
    // A deleted or unpublished config must take effect immediately instead of
    // being masked by the previous cached value.
    cached = null;
    cachedAt = 0;
    return null;
  }
  cached = config;
  cachedAt = now;
  return config;
}

export function clearConfigCache() {
  cached = null;
  cachedAt = 0;
}
