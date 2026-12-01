// SPDX-License-Identifier: MIT
/**
 * Secret comparison helpers shared by the edge and the panel.
 *
 * Subscription tokens are bearer secrets carried in a URL. They are compared
 * in constant time so a remote attacker cannot learn a token one character at
 * a time, and their entropy is enforced at validation time.
 */

export const TOKEN_MIN_LENGTH = 22;

/** Constant-time string comparison. Length differences return false. */
export function constantTimeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Approximate entropy of a URL-safe token. base64url has a 64-character
 * alphabet, so every character carries 6 bits. A 22-character token therefore
 * carries 132 bits, which clears the 128-bit bar.
 */
export function tokenEntropyBits(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+$/.test(token)) return 0;
  return token.length * 6;
}

export function isStrongToken(token) {
  return tokenEntropyBits(token) >= 128;
}

/**
 * Look up a subscription without leaking which key matched through timing.
 * Every key is compared; the caller only sees the matching value.
 */
export function findSubscription(subs, token, options = {}) {
  if (!subs || typeof subs !== 'object' || typeof token !== 'string') return null;
  const minLength = Number.isInteger(options.minLength) ? options.minLength : TOKEN_MIN_LENGTH;
  const maxLength = Number.isInteger(options.maxLength) ? options.maxLength : 256;
  if (token.length < minLength || token.length > maxLength) return null;
  let found = null;
  for (const key of Object.keys(subs)) {
    if (constantTimeEqualString(key, token)) found = subs[key];
  }
  return found;
}
