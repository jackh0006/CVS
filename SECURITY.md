# Security policy

## Supported version

Security fixes are made on the latest `main` revision.

## Reporting a vulnerability

Do not open a public issue for a vulnerability that exposes credentials, panel paths, subscription tokens, or a bypass. Use GitHub's private vulnerability reporting for this repository, or contact the repository owner privately through GitHub.

Include a minimal reproduction, impact, and affected revision. Do not include live passwords, UUIDs, subscription URLs, API tokens, or customer data.

## Operational guidance

- Keep `PANEL_PASSWORD`, `SESSION_SECRET`, subscription tokens, UUIDs, and panel paths private.
- Use the generated Android Xray JSON profile for browser traffic. It blocks UDP/QUIC because the Worker relay is TCP-only.
- Use a custom Cloudflare domain plus ECH if ISP-facing server-name privacy matters. This does not hide metadata from Cloudflare.
- Treat third-party ProxyIP and upstream services as separate trust boundaries.
