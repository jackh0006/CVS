# Clean-room statement

CVS is MIT-licensed. BPB Worker Panel is **GPL-3.0**. No BPB source code was
copied, translated, or mechanically ported into this repository.

## What was read

- BPB Worker Panel **user documentation** (public site), only to learn *what*
  features exist and *which behaviours* users expect. No source files were
  opened, downloaded, or consulted.
- Official specifications and documentation for:
  - Xray-core (VLESS/Trojan, routing, DNS, `sockopt`, `observatory`,
    `fragment`, WireGuard outbound),
  - sing-box (outbounds, `dns.rules`, `rule_set`, TUN),
  - Clash Meta / Mihomo (`rule-providers`, `nameserver-policy`, `sniffer`),
  - Cloudflare Workers (limits, TCP sockets, service bindings, KV),
  - the VLESS and Trojan wire formats (as already implemented in CVS).
- WireGuard's public protocol description for key format and peer fields.

## How the code was produced

Every generator and rule builder in `packages/shared/src/routing.js`,
`fragment.js` and `profiles.js` was written from those specifications, then
covered by unit tests that assert the *emitted* behaviour (rule order, DNS
mapping, profile shape). The data (geo asset names, client minimum versions) is
public metadata, not code.

## What is deliberately different from BPB

- No shared or hard-coded WARP accounts or keys.
- No account-wide Cloudflare API token embedded in a Worker.
- No per-connection logging of destination host/port.
- The DoH relay keeps a subrequest budget.
- Configuration is validated and SSRF-guarded server-side.
- No obfuscation of protocol keywords: the VLESS/Trojan wire format is visible
  to Cloudflare regardless, so hiding the word in the bundle would be security
  theatre. Project-name literals are kept out of deployed strings instead, and
  the build checks for them.

If a future change needs BPB code, stop: CVS would have to become GPL-3.0.
