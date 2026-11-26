# Changelog

## 1.4.0 — 2026-11-26

- **Private DNS (DoH):** a configurable DoH endpoint on the edge (`/api/resolve` by default), relayed over the same normal-looking host. Works with V2rayNG and Chrome; Android system Private DNS still needs DoT, which Workers cannot serve.
- **Panel self-service:** change the panel password and workspace path from Setup, with current-password confirmation and session invalidation.
- **Edge host changes propagate:** saving a new edge host updates node SNI/Host values that used the old host and republishes.
- Panel passwords are stored as a PBKDF2 hash in KV after the first change; the Worker secret remains the fallback.
- Added DoH path validation and unit coverage.

## 1.3.1 — 2026-11-26

- **Neutralized default panel branding:** the default workspace title, monogram, login copy, cookie name, request header, backup filename and favicon no longer expose the project name.
- No protocol, routing or subscription changes.

## 1.3.0 — 2026-11-26

- **Upstream fallback in the edge:** direct first, then a **proxy IP** (`raw`), then **NAT64**, with SOCKS5 and HTTP CONNECT support. The edge finally honors the panel's upstream settings.
- **NAT64:** optional per-server prefix. Domains are resolved over DoH and mapped to IPv6; bracketed IPv6 literals are required by Workers and are handled correctly.
- **Panel:** new “NAT64 prefix” field in the server editor; existing proxy-IP UI is now functional.
- **Verified live through `104.24.1.229`:** proxy IP `204.11.2.93` → example.com 200, GitHub 200, Google 204; NAT64 `2602:fc59:b0:64::` → example.com 200, cloudflare.com 200, GitHub 200, Google 204.
- **Requested prefix `2a02:898:146:64::` did not work:** the NAT64 gateway times out from Cloudflare Workers; mapping is correct. Use `2602:fc59:b0:64::` or `2602:fc59:11:64::` instead.
- Added unit coverage for NAT64 normalization/validation/compilation.

## 1.2.0 — 2026-11-26

- **Smart installer:** detects existing panels/edges from `.cv-install.json` and the Cloudflare account, health-checks each, and offers keep / new edge / add panel / replace panel / fresh install. Picks a health-based default and supports `--yes`.
- **Modes:** `--mode update`, `new-edge`, `new-panel`, `replace-panel`, `fresh`; plus `--account-id`, `--reset-password`, and `--dry-run` showing the current registry.
- **Password safety:** update/new-edge/new-panel keep existing panel secrets. New or replaced panels get a new password; `--reset-password` rotates deliberately.
- **No broken edges:** update mode verifies edge health and automatically falls back to a fresh name if the old Worker is quarantined. Fresh mode deletes old `cv-*` Workers only after confirmation and creates a new KV.
- **Panel UI:** recommended-settings badges (443, TLS, ALPN `http/1.1`, early data 2048, chrome fingerprint) and a Chrome/Telegram DNS/QUIC fix card on the link page.
- **README:** documents the installer menu, modes, and the Android/Chrome UDP/QUIC setup.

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
