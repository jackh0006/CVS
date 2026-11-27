# Changelog

All notable changes are documented here.

## 1.7.3 — 2026-11-27

- Added a strongly consistent live daily relay-traffic meter with upload/download totals and remaining shared budget.
- Added an optional globally enforced daily relay limit in Setup.

## 1.7.2 — 2026-11-27

- Added a complete, copyable in-panel VPS Raw ProxyIP guide for BPB-style SNI relays.
- Documented the real fallback behavior, supported traffic, verification, recovery steps, and VPS safety boundaries.

## 1.7.1 — 2026-11-27

- Hardened the downloadable Android Xray profile with explicit SOCKS/HTTP fallback listeners, protocol sniffing, deterministic proxy routing, and TCP fallback from blocked UDP/QUIC.
- Updated the panel’s V2rayNG guidance for Android-wide VPN mode.

## 1.7.0 — 2026-11-27

- Added the Server matrix, which creates up to 32 separate VLESS or Trojan nodes from selected Cloudflare IP and ProxyIP relay pairings.
- New dedicated DoH Workers use the standard `/dns-query` endpoint; `/api/resolve` remains supported for existing clients.

## 1.6.2 — 2026-11-27

- Fixed installer health checks when Cloudflare access is intentionally routed through `HTTP(S)_PROXY` or `ALL_PROXY`.

## 1.6.1 — 2026-11-27

- Renamed the project and default installation identity to CVS.
- Added a refreshed, responsive CVS Control interface with an upgraded visual system, accessible focus states, local-only motion effects, and light/dark themes.
- New installations use CVS Worker and KV names; updater support remains for existing installations and their data.

## 1.6.0 — 2026-11-27

- Added dedicated DoH Worker, strongly consistent live-session hub, and forced session removal.
- Added VLESS and Trojan profile generation for Xray, sing-box, Clash/Mihomo, and standard share links.
- Added BPB-compatible Raw ProxyIP retry behavior for Cloudflare-hosted destinations, including retry after a direct connection closes without data.
- Added NAT64 fallback, HTTPS-only resolver validation, IPv6 and LAN controls, chain proxy controls, and custom CDN/fallback settings.
- Added an Android Xray JSON download profile that blocks UDP/QUIC so browsers fall back to TCP.
- Hardened default generated profiles by disabling LAN listener exposure and unnecessary one-node latency probes.
- Expanded tests, CI smoke checks, documentation, threat model, and operational runbook.
