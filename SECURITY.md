# Security policy

## Supported versions

| Version | Supported |
|---|---|
| 1.x | yes |

## Reporting a vulnerability

Please **do not open a public issue** for a vulnerability.

Use GitHub's private vulnerability reporting:

<https://github.com/jackh0006/CV/security/advisories/new>

Include:

- A description and impact.
- Reproduction steps or a proof of concept.
- The affected version/commit.
- Any suggested fix.

You can expect an initial response within a few days. Please allow time for a fix before public disclosure.

## Scope

In scope:

- VLESS parser crashes, memory exhaustion, or authentication bypass.
- Policy bypass (private IPs, port 25, destination allowlists).
- Panel authentication, session, CSRF, or secret exposure.
- Installer behavior that writes secrets to the wrong place.
- Supply-chain issues in the shipped code.

Out of scope:

- Cloudflare account suspension or Workers terms-of-service enforcement.
- Guarantees about DPI bypass or traffic-analysis resistance.
- Issues in third-party clients (V2rayNG, sing-box, Clash, Xray) or upstream relays.
- Anyone can run a proxy; abuse of a deployment by its owner is not a CV vulnerability.

## Secret handling

The panel password and session secret are Cloudflare Worker secrets. Never paste them into an issue, a log, or a screenshot. If a secret leaks, rotate it immediately with `wrangler secret put` and rotate node UUIDs and paths in the panel.
