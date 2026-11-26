# Changelog

## 1.1.1 — 2026-11-26

- **Fix the 1101 relay failure:** the edge hot path is now fully self-contained (no shared parser import). The Worker no longer gets disabled after a VLESS session.
- **Fix V2rayNG/Xray compatibility:** ALPN is now `http/1.1` only. `h2,http/1.1` negotiates HTTP/2 in some clients and breaks the WebSocket upgrade.
- Verified with the clean IP `104.24.1.229`: GitHub 200, Google 204, edge stays alive.
- Updated existing panel state/subscriptions to the healthy edge and ALPN.
- Cloudflare-hosted destinations still need an upstream relay (not active in this hotfix); use a VPS/relay for those.


## 1.1.0 — 2026-11-26

### Panel — x-ui-style guided flow

- **Home → Create my server**: creates a server, a personal user/subscription, publishes it, and opens the link page.
- **Your V2rayNG link**: big subscription link, single `vless://` link, copy buttons, and a local QR code.
- **Easy setup** card with plain-language fields:
  - “Where should V2rayNG connect?” (Automatic / domain / Cloudflare IP)
  - auto-filled **camouflage domain** (SNI/Host stays the Worker/domain when using an IP)
  - saved Cloudflare IP picker
  - inline **Add a new proxy IP** form
- Pasting a Cloudflare IP in a server saves it to **My Cloudflare IPs** automatically.
- **IPs & proxies** page renamed/reordered with plain explanations:
  - Cloudflare IPs (clean IPs)
  - Proxy IPs (upstream relays)
  - My domains (ECH)
- Advanced settings collapsed under one disclosure.
- Fixed default selections for proxy type and ECH.
- Added a favicon and the MIT-licensed `qrcode-generator` (local only; no network).

### Quick start

- README now uses the tested sequence: `npx wrangler@4.70.0 login` → `bash install.sh`.

## 1.0.4 — 2026-11-26

- Pressing **Enter** at the token prompt now runs browser login directly and retries the operation. No API token or permission selection is required.
- Token help explicitly warns that **Manage Account → Account API tokens** has no `Edit Cloudflare Workers` template; use **My Profile → API Tokens**.
- Browser login is now the recommended path; the API token is optional.
- If the token-prompt Enter path completes login, KV/deploy operations retry automatically.

## 1.0.3 — 2026-11-26

- The installer automatically opens the Cloudflare API Tokens page when authorization is needed.
- Token instructions now match the current dashboard: **My Profile → API Tokens → Create Token → Edit Cloudflare Workers → Use template**.
- Added `--no-browser` / `CV_NO_BROWSER=1`.
- Clarified Account-owned tokens vs. My Profile tokens.
- Added a copy-paste Custom Token permission list.

## 1.0.2 — 2026-11-26

- The installer now passes a real stdin to Wrangler, so `wrangler login` works for KV and deploy operations.
- If Wrangler still refuses a non-interactive operation, the installer prints the exact API-token link and scopes, and offers a hidden token prompt.
- API tokens are accepted in-memory and never written to disk.
- `CLOUDFLARE_ACCOUNT_ID` is documented for multi-account setups.
- Clearer failure messages; no stack trace on auth errors.

## 1.0.1 — 2026-11-26

- Fix `install.sh` resolving the parent directory when run as `bash install.sh` from the repository root.
- Resolve the installer path from `BASH_SOURCE` so it works from any current directory.
- Add an installer smoke test to CI.
- Exit quietly on `EPIPE` when installer output is piped.

## 1.0.0 — 2026-11-26

Initial release.

### Edge

- VLESS over WebSocket + TLS relay on Cloudflare Workers.
- TCP-only destination relay via `connect()`; IPv4, IPv6, and domain destinations.
- UUID authentication with constant-time comparison and secret WS paths.
- Xray/Clash/sing-box early data (`Sec-WebSocket-Protocol`).
- Backpressure, connect/header timeouts, idempotent close, no destination logging.
- Destination policy: private/loopback/metadata IPs, port 25, optional port allowlist.
- Optional SOCKS5 / HTTP CONNECT / raw upstream for Cloudflare-hosted destinations.
- Cover HTML and 404 page.
- Subscriptions: base64 VLESS, raw VLESS, Clash Meta, sing-box, Xray.

### Panel

- Hidden path, password login, HMAC session cookie, CSRF header, login rate limit.
- Nodes: address modes, ports, paths, multiple UUIDs, SNI/Host, ALPN, uTLS fingerprint, ECH, Fragment, early data, upstream, destination ports.
- Cloning, publish, revision conflict handling, audit log.
- Users and subscription tokens with expiry and per-user node selection.
- Domains with ECH lookup over DoH, IP pools, upstream relays with TCP test.
- Cover site editor, settings, backup/restore.

### Installer

- One command: KV namespace, edge deploy, hidden panel deploy, secrets, panel URL.
- Idempotent names/path/KV reuse.
- Node 20+ with pinned Wrangler 4.70.0.
- `--dry-run`, `--password`, `--kv-id`, `--save-secrets`, `--panel-path`.

### Docs

- README quick start, threat model, compatibility matrix, runbook, security policy.
