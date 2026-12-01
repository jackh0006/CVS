// SPDX-License-Identifier: MIT
/**
 * Outbound-connection accounting.
 *
 * Cloudflare allows six simultaneous connections per invocation while they are
 * waiting for response headers. The relay must never need more than:
 *   - one destination socket for the tunnel, and
 *   - one fallback attempt (ProxyIP / SOCKS5 / HTTP / NAT64) after the first
 *     attempt is closed.
 *
 * This guard makes that a hard invariant instead of a convention and is the
 * testable part of the rule.
 */

export const MAX_TUNNEL_OPENS = 2;

export class ConnectionGuard {
  constructor(max = MAX_TUNNEL_OPENS) {
    this.max = max;
    this.active = 0;
    this.peak = 0;
    this.attempts = 0;
  }

  /** True when another outbound attempt may start. */
  get available() {
    return this.active < this.max;
  }

  /**
   * Run one outbound attempt. Rejects immediately when the invariant would be
   * broken, so a bug cannot quietly consume the platform's six-connection
   * budget.
   */
  async run(open) {
    if (!this.available) throw new Error('outbound connection limit reached');
    this.active += 1;
    this.attempts += 1;
    if (this.active > this.peak) this.peak = this.active;
    try {
      return await open();
    } finally {
      this.active -= 1;
    }
  }
}
