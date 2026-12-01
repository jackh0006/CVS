// SPDX-License-Identifier: MIT
/**
 * Xray early data (the `?ed=` / `Sec-WebSocket-Protocol` payload).
 *
 * Xray sends base64.RawURLEncoding. Some clients send a comma-separated list,
 * and a few send a padded variant. Anything malformed must degrade to the
 * normal first-frame path instead of breaking the handshake.
 */

export const MAX_EARLY_DATA_ENCODED = 8192;

export function decodeEarlyData(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const token = value.split(',')[0].trim();
  if (!token || token.length > MAX_EARLY_DATA_ENCODED) return null;
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(token)) return null;
  try {
    const padded = token.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (token.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}
