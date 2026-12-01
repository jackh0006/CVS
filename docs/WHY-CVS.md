# Why CVS, and how it compares

CVS is a **private relay you own**, built on Cloudflare Workers, with a control
panel that turns a Cloudflare account into something that behaves like a small
proxy service: many servers, per-user subscriptions, client profiles for every
popular app, and a hidden panel to manage it.

It exists for the case where you **do not have a VPS**: you are behind CGNAT, a
restrictive network, or you simply want a working TCP tunnel in ten minutes
without renting a machine.

---

## What it actually does

| Piece | What it is | What it is not |
|---|---|---|
| **Edge Worker** | Terminates a WebSocket, speaks VLESS/Trojan, opens a TCP socket to the destination, relays bytes | Not a VPN server; it does not own an IP you can hide behind |
| **Control panel** | Private, secret-path SPA that writes config to KV: nodes, users, routing, DNS, cover site | Not public; not a dashboard for other people's traffic |
| **DNS Worker** | A DoH endpoint (standard `/dns-query`) you can point clients at | Not a recursive resolver you can resell |
| **Session hub** | Durable Object that lists live connections and can close them | Not a traffic log — no destinations are stored |
| **Profiles** | Xray JSON array, sing-box, Clash, base64, single links, QR | Not a proprietary client; everything imports into standard apps |

Traffic path:

```
phone/app ──TLS──► Cloudflare edge ──VLESS/Trojan over WebSocket──► Worker ──TCP──► destination
                                  └── DoH for DNS/53 (no UDP socket exists)
```

Cloudflare terminates the outer TLS, so it sees the destination, timing, volume
and the VLESS header. Your HTTPS to the destination stays end-to-end encrypted.
ECH hides your domain from your ISP, not from Cloudflare. That is stated
everywhere in this repository because it is the honest limit of the design.

---

## Who needs it

- You want a **working tunnel without a VPS**, on a network that only allows
  HTTPS to CDNs.
- You want **a few people** (family, a small team) to have separate
  subscriptions you can disable or expire, without running a server.
- You want profiles that **actually work in Chrome and every app** without
  hand-editing JSON — including the DNS problem that breaks V2rayNG by default.
- You want something **auditable**: MIT, no build step, no CDN, no telemetry, no
  third-party runtime dependency.

## Who should not use it

- You need **UDP** (games, QUIC-only apps, Telegram calls). A Worker has no UDP
  socket. Use a VPS with VLESS + Reality, Hysteria, or TUIC.
- You need the destination **hidden from Cloudflare**. It is not, and cannot be.
- You need **many users, resale, or high volume**. That is abuse-shaped usage and
  will get an account limited.
- You are in a jurisdiction where this is illegal. That is your call to make.

---

## Comparison

Legend: ✅ yes · ⚠️ partial / with caveats · ❌ no.

| | **CVS** (this project) | Worker-panel projects (e.g. BPB) | **VPS + Xray/Reality** | Commercial VPN | Plain WireGuard VPS |
|---|---|---|---|---|---|
| **Cost** | Free plan works; Paid ≈ $5/mo | Free plan works | VPS $3–6/mo | $3–12/mo per person | VPS $3–6/mo |
| **Setup** | One command, ~5 min | One command | Manual (Xray, TLS, firewall, panel) | Install an app | Manual (wg, keys, firewall) |
| **Own the exit IP** | ❌ (Cloudflare's IP) | ❌ | ✅ | ❌ (provider's) | ✅ |
| **Hides your IP from the destination** | ✅ (Cloudflare's IP) | ✅ | ✅ | ✅ | ✅ |
| **Hides traffic from Cloudflare** | ❌ (documented) | ❌ | ✅ (no Cloudflare in path) | Depends on provider | ✅ |
| **UDP / QUIC / games** | ❌ (DNS/53 only, via DoH) | ❌ | ✅ | ✅ | ✅ |
| **Telegram calls** | ❌ | ❌ | ✅ | ✅ | ✅ |
| **Works when UDP is blocked** | ✅ (TCP only) | ✅ | ✅ | ⚠️ | ⚠️ |
| **DPI resistance** | ⚠️ fragment, ECH, uTLS, real cover site, neutral names | ⚠️ similar | ✅ Reality is strongest | ⚠️ provider-specific | ❌ |
| **No domain / TLS cert needed** | ✅ | ✅ | ❌ | ✅ | ⚠️ |
| **Multi-user subscriptions** | ✅ tokens, expiry, per-node, rotate | ✅ | ⚠️ panel-dependent | ❌ per seat | ❌ |
| **Client formats** | Xray array, sing-box, Clash, base64, link, QR | Similar | Manual or panel | Own app | `.conf` |
| **Panel** | Secret path, CSP, noindex, 2 languages, dark/light | Yes (GPL) | Panel-dependent | Provider app | None |
| **No shared accounts/keys shipped** | ✅ | ⚠️ WARP sharing exists | ✅ | n/a | ✅ |
| **License** | **MIT** | GPL-3.0 | varies | proprietary | varies |
| **Runtime dependencies** | **none** | varies | many | n/a | wireguard-tools |
| **Daily limit** | 100k requests (Free) | same platform limit | bandwidth of the VPS | provider quota | VPS bandwidth |
| **Account risk** | Cloudflare may limit an account for undue burden — documented | same | none from CF | none | none |

### Reading the table honestly

- CVS wins on **setup effort and cost** and loses on **protocol breadth**. That is
  the trade: a Worker has TCP and DoH, nothing else.
- A **VPS with Reality** is strictly more capable. If you can rent one, it is the
  better tool for DPI-heavy networks and for UDP.
- **BPB** solves the same problem in the same place. CVS differs by being MIT,
  dependency-free, with a subrequest budget for DoH, constant-time token
  handling, SSRF guards, and a tested multi-format profile generator. See
  [`CLEAN-ROOM.md`](../CLEAN-ROOM.md) for the licensing boundary.
- A **commercial VPN** is easier but you trust a company with your traffic and
  usually cannot run your own profiles or share with a small group.

---

## What "encrypted" means here, precisely

| Hop | Encryption |
|---|---|
| App → Cloudflare edge | TLS 1.3 (outer). ECH hides the domain from the ISP when a custom domain is used. |
| Edge → Worker | Inside Cloudflare. The VLESS/Trojan header is visible to Cloudflare. |
| Worker → destination | Your app's own TLS/QUIC-to-TCP session, end-to-end encrypted. The Worker only forwards bytes. |
| Panel → browser | TLS to Cloudflare; `HttpOnly`, `Secure`, `SameSite=Strict` session cookie; strict CSP; no third-party requests. |
| Secrets at rest | Worker secrets (`PANEL_PASSWORD` hash, `SESSION_SECRET`), KV for state. The installer writes files `0600` and never persists the password unless asked. |

It is **not** a system that hides metadata from Cloudflare, and no Worker-based
design can be.
