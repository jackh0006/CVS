# Security policy

CVS is a self-hosted relay and control panel. Its threat model is documented in
[`docs/THREAT-MODEL.md`](docs/THREAT-MODEL.md). This file explains how to report
a problem and what is in scope.

## Supported versions

| Version | Supported |
|---|---|
| Latest release tag | ✅ security fixes |
| `main` | ✅ security fixes |
| Older tags | ❌ upgrade to the latest release |

## Reporting a vulnerability

**Do not open a public issue** for anything that could expose credentials, panel
paths, subscription tokens, UUIDs, or a network bypass.

Use **GitHub private vulnerability reporting** on this repository
(*Security → Report a vulnerability*). If that is unavailable, open a minimal
issue that says only "security report, please contact me" and the maintainer
will move it to a private channel.

Please include:

- affected version or commit,
- a minimal reproduction (commands, request, or config),
- impact and what an attacker gains,
- any suggested fix.

Never include live passwords, UUIDs, subscription URLs, API tokens, or third-party
data. Redact them.

### What to expect

| Step | Target |
|---|---|
| Acknowledgement | within 3 days |
| Initial assessment | within 7 days |
| Fix or mitigation plan | within 30 days for high severity |
| Public disclosure | coordinated, after a release with the fix |

This is a volunteer project, so these are targets, not contractual guarantees.
Credit is given in the release notes unless you ask to stay anonymous.

## Scope

In scope:

- the edge Worker (`apps/edge`), panel Worker (`apps/panel`), DNS Worker
  (`apps/dns`), session hub (`apps/sessions`), shared modules, and installer,
- authentication, session handling, token and UUID handling,
- SSRF, private-address and loopback reachability,
- XSS/HTML injection in the panel,
- Denial of service that is specific to CVS code (not Cloudflare platform limits),
- supply-chain issues in our own files (pinned Wrangler, vendored QR library).

Out of scope:

- anything that requires the Cloudflare account or the owner's credentials,
- Cloudflare platform behaviour (TLS termination, IP ranges, rate limits, plan
  limits, runtime updates),
- the fact that Cloudflare can see destinations and metadata — that is
  documented, not a vulnerability,
- reports produced only by an automated scanner without a concrete impact,
- self-XSS where the victim pastes code into their own console.

## Safe harbour

We will not pursue legal action for good-faith research that follows this policy,
stays within your own deployment, does not access other users' data, does not
degrade service, and gives us reasonable time to fix the issue before disclosure.

## Hardening checklist for operators

- Run a **separate Cloudflare account**; keep volume low; do not resell.
- Keep `PANEL_PASSWORD`, `SESSION_SECRET`, subscription tokens, UUIDs, and the
  panel path private. The installer writes them with mode `0600` only on request.
- Rotate a leaked node: Servers → edit → new UUID/path → publish → update clients.
- Rotate a leaked token: Users → Regenerate token (publishes immediately).
- Keep the panel behind Cloudflare Access if you can; it is already `noindex`
  with a strict CSP and no third-party requests.
- Enable secret scanning and push protection on your fork (see
  [`docs/RUNBOOK.md`](docs/RUNBOOK.md)).
- Treat every ProxyIP, WARP endpoint, or external resolver as a separate trust
  boundary you chose.
