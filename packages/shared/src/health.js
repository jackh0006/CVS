// SPDX-License-Identifier: MIT
/**
 * Edge health classification used by the installer.
 *
 * A fresh workers.dev hostname can answer with Cloudflare's own 404 for up to a
 * minute before the Worker route exists. That is not a failed deployment, so the
 * probe result has to be classified instead of treated as a boolean.
 */

export const EDGE_UNCONFIGURED_BODY = 'Not found';

export function classifyEdgeProbe({ status, contentType = '', body = '' }) {
  const code = Number(status) || 0;
  if (code >= 200 && code < 400) return { state: 'healthy', kind: 'cover' };
  if (code === 404 && String(body).trim() === EDGE_UNCONFIGURED_BODY) {
    return { state: 'healthy', kind: 'unconfigured' };
  }
  if (code === 404) {
    return {
      state: 'propagating',
      kind: /html/i.test(String(contentType)) ? 'cloudflare-404' : 'other-404'
    };
  }
  if (code >= 500) return { state: 'error', kind: 'server-error' };
  if (!code) return { state: 'unreachable', kind: 'network' };
  return { state: 'unhealthy', kind: 'unexpected' };
}

/** True when the deployment succeeded and only the HTTP probe is inconclusive. */
export function probeIsInconclusive(health) {
  return ['propagating', 'unreachable', 'unknown'].includes(health?.state);
}

/**
 * A different Worker name never fixes a runtime error or propagation, and
 * deploying one leaves an orphan. Only a failed `wrangler deploy` retries.
 */
export function shouldRetryWithNewName() {
  return false;
}

export function explainEdgeHealth(health, host = '') {
  const url = host ? `https://${host}` : 'the Worker URL';
  switch (health?.kind) {
    case 'cloudflare-404':
      return `Cloudflare answered with its own 404 page for ${url}, not the Worker. A new workers.dev hostname can take up to a minute to propagate. If it still shows that page in a browser, enable the workers.dev subdomain (Workers & Pages → the Worker → Settings → Domains & Routes) or attach a custom domain.`;
    case 'other-404':
      return `${url} returned 404 without the Worker's marker. It is probably still propagating; retry in a minute.`;
    case 'unreachable':
      return `${url} did not resolve from this machine. The Worker is deployed; check DNS, a local proxy, or your network.`;
    case 'server-error':
      return `${url} returned HTTP ${health.status}. Open Cloudflare → Workers → the Worker → Logs to read the exception.`;
    default:
      return `Probe result: ${health?.state || 'unknown'}${health?.status ? ` (HTTP ${health.status})` : ''}.`;
  }
}
