// SPDX-License-Identifier: MIT
/**
 * Subrequest accounting for the edge relay.
 *
 * Cloudflare's limits (verified 2026-12-01):
 *   - Free: 50 subrequests per invocation, 1,000 to internal services
 *   - Paid: 10,000 (configurable up to 10M), internal matches the configured limit
 *
 * A DNS-over-DoH query through `fetch()` is one *external* subrequest. A query
 * forwarded through a service binding to the DNS Worker is one *internal*
 * subrequest, of which the Free plan allows 1,000. The relay keeps the DNS
 * traffic inside the internal allowance and, when that is used up, closes the
 * WebSocket cleanly so the client reconnects with a fresh budget.
 */

export const FREE_EXTERNAL_SUBREQUESTS = 50;
export const FREE_INTERNAL_SUBREQUESTS = 1000;

/** Conservative defaults for the Free plan: stay clear of the hard cap. */
export const DEFAULT_EXTERNAL_BUDGET = 40;
export const DEFAULT_INTERNAL_BUDGET = 900;

/** A limit of 0 (or less) means "unlimited", for Workers Paid. */
export class SubrequestBudget {
  constructor(options = {}) {
    this.externalLimit = Number.isInteger(options.externalLimit) ? options.externalLimit : DEFAULT_EXTERNAL_BUDGET;
    this.internalLimit = Number.isInteger(options.internalLimit) ? options.internalLimit : DEFAULT_INTERNAL_BUDGET;
    this.external = 0;
    this.internal = 0;
  }

  static unlimited() {
    return new SubrequestBudget({ externalLimit: 0, internalLimit: 0 });
  }

  get externalRemaining() {
    return this.externalLimit > 0 ? Math.max(0, this.externalLimit - this.external) : Infinity;
  }

  get internalRemaining() {
    return this.internalLimit > 0 ? Math.max(0, this.internalLimit - this.internal) : Infinity;
  }

  /** Reserve one external subrequest. Returns false when the budget is spent. */
  takeExternal() {
    if (this.externalLimit > 0 && this.external >= this.externalLimit) return false;
    this.external += 1;
    return true;
  }

  /** Reserve one internal (service-binding) subrequest. */
  takeInternal() {
    if (this.internalLimit > 0 && this.internal >= this.internalLimit) return false;
    this.internal += 1;
    return true;
  }
}
