# CVS

[![CI](https://github.com/jackh0006/CVS/actions/workflows/ci.yml/badge.svg)](https://github.com/jackh0006/CVS/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-6ea8fe.svg)](LICENSE)
[![Node 20+](https://img.shields.io/badge/node-20%2B-34d399.svg)](https://nodejs.org/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f59e0b.svg)](https://workers.cloudflare.com/)

**CVS** is a private **VLESS-over-Cloudflare-Workers** relay with a secure control panel and a one-command installer. No VPS, no database server, no build step for the panel.

<p align="center">
  <img src="docs/assets/architecture.svg" alt="CVS architecture: clients → Cloudflare edge → cvs-edge Worker → destination; panel controls KV" width="100%">
</p>

The panel is the **control plane**. The edge Worker is the **data plane**. They share one KV namespace, so publishing a node does not redeploy the edge.

---

## Taste it in 60 seconds

```bash
git clone https://github.com/jackh0006/CVS.git
cd CVS
npx wrangler@4.70.0 login
bash install.sh
```

Already have the folder? Skip the clone:

```bash
cd /home/mhh06/CVS
git fetch --tags
git pull
npx wrangler@4.70.0 login
bash install.sh
```

If `login` says you are already logged in, that is fine — continue. If the installer asks for a token, press **Enter** to use browser login.

The installer creates the KV namespace, deploys the edge, panel, DNS Worker, and private session hub, sets the panel password, and prints your **panel link**:

```
Panel
  https://cvs-panel-8f3a1c.<your-subdomain>.workers.dev/c-4d9e2a7b1c8f6305/

Password
  <generated>

Edge host
  cvs-edge-2b7c9d.<your-subdomain>.workers.dev
```

Then:

1. Open the panel link and sign in.
2. Click **Create my server**.
3. The panel creates the server, the user, publishes it, and opens **Your V2rayNG link**.
4. For V2rayNG-only use, copy the subscription link or scan the QR code.
5. For Android browsers and all-app VPN use, click **Download Android VPN-ready Xray JSON**, import it in V2rayNG, select **Xray + VPN mode**, and accept the Android VPN prompt.

That is the whole loop. No manual node/user/publish steps.

## Update without rebuilding your setup

Run this from the same checkout whenever you want the latest release:

```bash
git pull --ff-only
bash install.sh --mode update --yes
```

This updates the DNS Worker, session hub, edge, and panel while retaining the existing KV data, secret panel path, panel password, users, UUIDs, subscriptions, and profile URLs. Use `--reset-password` only when you intentionally want to rotate the panel password.

---

## Where do I put Cloudflare IPs and proxy IPs?

Open **IPs & proxies** in the panel. None of these are required for a working server.

| What | Where it goes | What it does |
|---|---|---|
| **Cloudflare IPs** (clean IPs) | **IPs & proxies → Cloudflare IPs** | The app connects to this IP instead of the Worker hostname. In a server choose **“A Cloudflare IP from my list”**. The **camouflage domain stays the Worker/domain** — that is correct. |
| **ProxyIP fallback** | **IPs & proxies → ProxyIP fallbacks and upstream relays** | For BPB-style Cloudflare-target fallback, choose **Raw ProxyIP** and normally port `443`. The Worker retries the raw TLS stream only after a direct connection fails. |
| **Your domain** | **IPs & proxies → My domains** | Required only for ECH. Attach it to the edge Worker in Cloudflare first, then click **Fetch ECH**. |

In the server editor, the **Easy setup** card has:
- **Where should V2rayNG connect?** — Automatic, my domain, or a Cloudflare IP.
- **Camouflage domain** — auto-filled; if you connect to an IP, keep this as the Worker/domain.
- **ProxyIP fallback** — optional. Use **Raw ProxyIP (BPB)** for a provider-supplied ProxyIP, usually on port `443`; use SOCKS5/HTTP only for an actual relay service.
- **Save & see V2rayNG link** — saves, publishes, and opens the link page with the exact link and QR.

If you paste a Cloudflare IP into a server, it is saved to **My Cloudflare IPs** automatically.

---

## What you get

- **VLESS and Trojan over WebSocket + TLS** links that import directly into V2rayNG.
- **Subscriptions** in four formats: base64 share links, Clash Meta YAML, sing-box JSON, Xray JSON.
- **x-ui-style panel**: one-click **Create my server**, big V2rayNG link page with QR, users, IPs & proxies, domains, cover site, audit, backups.
- **Guided server editor**: plain-language “Where should V2rayNG connect?”, auto-filled camouflage domain, inline Cloudflare IP picker and proxy-IP form.
- **ECH** support for custom domains (Cloudflare enables ECH by default on Free zones).
- **Stealth options**: custom domain, ECH, uTLS fingerprint, early data, Fragment hint, IPv4/IPv6 addresses, alternative ports, cover website, secret panel path.
- **Policy controls**: block ports, destination-port allowlists, private/Cloudflare IP guards, optional SOCKS5 / HTTP CONNECT / raw upstream.
- **One-command installer** that creates the KV namespace, deploys the edge, panel, DNS Worker, and private session hub, sets secrets, and prints the panel URL.

## Network settings and live sessions

In the server editor, choose VLESS and edit its UUIDs, or choose Trojan and enter its password. Publish and refresh the client subscription after rotating credentials. A published custom domain must also be bound to the edge Worker in Cloudflare. The custom CDN setting changes the dial address of default workers.dev nodes while preserving the TLS and WebSocket host.

The DNS Worker accepts RFC 8484 GET and POST queries at the standard `/dns-query` endpoint (the legacy `/api/resolve` path remains available for existing clients). Under **Settings → Client & network**, Remote DNS overrides the private DoH URL for full profiles. Local DNS opens port 1053 on the client. Allow LAN is off by default because it exposes local listeners to the network. Xray and sing-box use proxy port 1080 and Mihomo uses 7890. Keep best-ping disabled for a single node. A node’s Raw ProxyIP fallback is an edge-side retry after direct dialing fails or returns no data. The chain proxy is a client-side hop on the way to the edge.

Under **IPs & proxies**, the Server matrix can create up to 32 distinct VLESS or Trojan nodes in one operation. Each selected Cloudflare IP and optional ProxyIP relay pairing receives its own route and credentials; update subscriptions after publishing.

Enable live tracking, publish, then open **Sessions**. Each row represents an authenticated TCP connection. Remove closes that stream. The client can reconnect until its credentials are changed. Session metadata includes the node, path, client IP, country, user agent and timestamps while the connection is open.

## Panel preview

| Easy server setup | Cloudflare IPs & proxy IPs |
|---|---|
| <img src="docs/assets/panel-editor.png" alt="Guided server editor" width="100%"> | <img src="docs/assets/panel-ips.png" alt="IPs and proxies page" width="100%"> |

---

## Honest limitations

These are properties of Cloudflare Workers, not bugs:

| Limitation | Consequence |
|---|---|
| **TCP only** | No UDP, QUIC, WireGuard, Hysteria, TUIC, Telegram calls, or game traffic. |
| **Cloudflare terminates TLS** | Cloudflare can see the VLESS header (destination, UUID, path), timing, and volume. HTTPS content is still end-to-end encrypted to the destination. ECH hides your domain from the ISP, not from Cloudflare. |
| **Outbound to Cloudflare IPs is blocked** | Sites hosted behind Cloudflare need a **Raw ProxyIP** fallback, NAT64, or a real SOCKS5/HTTP relay. A Raw ProxyIP can see SNI, timing, and traffic volume; HTTPS content remains encrypted end-to-end. |
| **100k requests/day (Free)** | One WebSocket connection = one request. Realistically 2–3 users. Every reconnect counts. |
| **10 ms CPU/invocation (Free)** | Sustained high throughput can hit Error 1102. Workers Paid ($5/mo) gives far more headroom. |
| **No mux** | The edge does not implement Xray's smux. Generated configs disable mux. |
| **`workers.dev` cannot use ECH** | ECH requires a zone on Cloudflare. Add a custom domain for the strongest stealth. |
| **Long-lived TLS is visible** | A persistent, high-volume TLS session to a CDN is statistically unusual. ECH hides the name, not the shape. |
| **Terms of service** | Workers are intended for applications, not arbitrary proxying. Accounts can be suspended. Use a separate account, keep volume low, never resell. |

---

## Requirements

- **Node.js 20+** (the installer pins Wrangler 4.70.0, the newest line that supports Node 20).
- A **Cloudflare account**.
- `npx` (comes with Node).
- Optional: a **domain on Cloudflare** for ECH and a credible SNI.

No `npm install` is required. Wrangler is fetched with `npx`.

---

## Cloudflare authorization

The easiest path is **browser login**: run the installer, and if it asks for a token, just press **Enter**. It will open Cloudflare OAuth login, authorize Wrangler, then retry the KV/deploy step automatically.

You do **not** need to create a token or find permissions.

If you prefer a token, the installer also opens the token page and offers a hidden prompt.

Manual token path:

1. In the Cloudflare dashboard, click the **profile/avatar** (top-right) → **My Profile** → **API Tokens**.
   If you are on **Manage Account → Account API tokens**, switch to **My Profile** first — that is where the templates live. The account-owned token page has no `Edit Cloudflare Workers` template.
2. Click **Create Token** → **Edit Cloudflare Workers** → **Use template**.
   Or **Create Custom Token** with:
   - Account → **Workers Scripts** → Edit
   - Account → **Workers KV Storage** → Edit
   - Account → **Account Settings** → Read
   - Optional for custom domains: Zone → **Workers Routes** → Edit, Zone → **DNS** → Edit, Zone → **Zone** → Read
3. Include your account under Account resources. Use all zones (or the specific zone).
4. **Continue to summary** → **Create Token** → copy the token (shown once). Export it and rerun:

```bash
export CLOUDFLARE_API_TOKEN="your-token"
# Only if you have multiple accounts:
export CLOUDFLARE_ACCOUNT_ID="your-account-id"
bash install.sh
```

The installer can also prompt for the token with hidden input. It is kept in memory only and is never written to disk.

---

## Installer options

Already cloned? The installer is idempotent. On Windows use `install.cmd` or `install.ps1`, or run the Node script directly:

```bash
node scripts/install.mjs
```

Windows also has `install.cmd` and `install.ps1`. The installer pins **Wrangler 4.70.0** because it still supports Node 20. On Node 22+, you can use a newer release:

```bash
CVS_WRANGLER_VERSION=latest node scripts/install.mjs
```

The installer first **detects what already exists** — from `.cvs-install.json`, your Cloudflare account (`cvs-panel-*`, `cvs-edge-*`), and a live health check — then offers the right choices:

1. **Update** the existing panel and edge, keeping data and the panel password *(recommended when both are healthy)*.
2. Keep the panel, create a **new edge**, and point the panel at it *(recommended when the edge is unhealthy)*.
3. Keep everything and **add a second panel** (same KV/data).
4. **Replace the panel**: deploy a new one first, then delete the old panel(s); edge/data kept *(recommended when the panel is unhealthy)*.
5. **Fresh install**: new KV and new Workers; old `cvs-*` Workers are deleted after confirmation.
6. Cancel.

On a first run it just installs. Example output:

```
Installation complete.

Panel
  https://cvs-panel-1a2b3c.username.workers.dev/c-9f8e7d6c5b4a3210/

Password (new)
  Xk7Qm2Np9Rt4Vw8Y

Edge host
  cvs-edge-9c8b7a.username.workers.dev
```

If Cloudflare is not logged in, the installer opens `wrangler login`. For automation, set `CLOUDFLARE_API_TOKEN` with **Workers Scripts:Edit**, **Workers KV Storage:Edit**, and **Account Settings:Read** permissions.

Useful flags:

```bash
node scripts/install.mjs --dry-run
node scripts/install.mjs --mode update --yes
node scripts/install.mjs --mode new-edge
node scripts/install.mjs --password 'a-long-password' --save-secrets
node scripts/install.mjs --kv-id <existing-id>
node scripts/install.mjs --panel-path /c-mysecret
node scripts/install.mjs --reset-password
```

`--mode` accepts `update`, `new-edge`, `new-panel`, `replace-panel`, or `fresh`. Without it, the installer picks a health-based default and asks. **Update, new-edge, and new-panel keep the existing panel password and secrets**; only new or replaced panels generate a new password. `--reset-password` rotates it deliberately. `--yes` accepts the smart default in scripts/CI.

---

## First run in the panel

**The one-click route:**

1. Open the printed panel URL and sign in.
2. **Setup → Edge host** should already be filled. If not, paste the edge hostname (without `https://`).
3. On **Home**, click **Create my server**.
4. The panel creates the server and a personal subscription, publishes it, and opens **Your V2rayNG link**.
5. For Android browsers, click **Download Android Xray JSON** and import the file in **V2rayNG → + → Import config from file**. It blocks UDP/QUIC so browsers fall back to TCP.
6. For a bare VLESS profile, copy the subscription link or scan the QR code.
7. Connect. If a Cloudflare-hosted site fails, open **IPs & proxies**, add a Raw ProxyIP fallback, and select it in the server.

**The manual route:** **Servers → New server**. The Easy setup card asks only:
- **Where should V2rayNG connect?** Automatic, my domain, or a Cloudflare IP.
- **Camouflage domain** — auto-filled; keep it as the Worker/domain even when connecting to an IP.
- **Proxy IP** — optional, with an inline “Add a new proxy IP” form.
- **Save & see V2rayNG link** — saves, publishes, and opens the link page with the exact link and QR.

The edge picks up published changes within ~30 seconds.

---

## V2rayNG fields (manual import)

If you import a single link, these are the values it encodes:

| Field | Value |
|---|---|
| Address | the edge host, or a clean IP |
| Port | `443` |
| UUID | your node UUID |
| Encryption | `none` |
| Flow | empty |
| Network | `ws` |
| Path | your secret path (early data is off by default for widest compatibility) |
| TLS | on |
| SNI | a hostname Cloudflare serves (never a bare IP) |
| Host | same as SNI |
| ALPN | `http/1.1` |
| Fingerprint | `chrome` |
| Allow insecure | off |

Example:

```
vless://UUID@edge-host.workers.dev:443?encryption=none&security=tls&sni=edge-host.workers.dev&fp=chrome&alpn=http%2F1.1&type=ws&host=edge-host.workers.dev&path=%2Fapi%2Flive#Node
```

When the address is an IP, **SNI and Host must remain the domain Cloudflare serves**. A bare IP in SNI produces Cloudflare errors 1003/1016/525.

---

## Chrome/Android apps fail, but Telegram works

This is the **UDP/DNS** limitation, not the node. Telegram uses TCP; Chrome and many apps use **QUIC (UDP 443)** and **UDP DNS**, which a Cloudflare Worker cannot relay.

The reliable path is **Download Android VPN-ready Xray JSON** in the panel, then **V2rayNG → + → Import config from file → Core: Xray → Mode: VPN**. Accept Android’s VPN prompt. The profile blocks UDP/QUIC and includes local SOCKS (10808) and HTTP (10809) fallback listeners. If you use a bare VLESS link instead, configure the phone manually:

1. **V2rayNG → Settings → DNS settings**
   - **Enable local DNS**: ON
   - **Remote DNS**: `https://cloudflare-dns.com/dns-query` or the panel’s copied DoH URL
   - **Domain strategy**: `IPIfNonMatch`
2. **V2rayNG → Routing settings**
   - Enable **Block UDP 443** (QUIC)
   - Keep **Bypass LAN** on
3. **Android → Network & Internet → Private DNS**: **Off** (or Automatic)
4. **Chrome → Privacy → Use secure DNS**: **Off** (or Automatic)
5. Stop/start V2rayNG. Test `https://www.google.com` or `https://github.com` in incognito.

Do **not** test `example.com` — it is itself hosted on Cloudflare, so a direct Worker cannot reach it. That is expected.

If UDP-only apps (calls, games, some streaming) still fail, they need a UDP-capable VPS; a Worker cannot do UDP.

---

## Proxy IP and NAT64 fallback (Cloudflare-hosted sites)

A Worker cannot open TCP to Cloudflare-hosted destinations. The edge now supports three fallback paths, tried in order:

1. **Direct** connection for normal sites.
2. **Raw ProxyIP** (`IPs & proxies → type Raw ProxyIP (BPB)`), normally `host:443`, used only when direct dialing fails or the direct connection returns no data. The ProxyIP sees TLS SNI, timing, and volume, so use a provider you trust.
3. **NAT64 prefix** (server editor → NAT64 prefix), used only after the prior paths fail. It needs a trusted, working `/96` provider prefix and can be slower.

SOCKS5 and HTTP CONNECT are separate upstream protocols. Select them only when your provider explicitly supplies that protocol and any required credentials. They are not BPB ProxyIP values.

### Make a BPB-style Raw ProxyIP with your own VPS

CVS has the same Raw ProxyIP model used by BPB panels: the Worker first tries its normal direct TCP connection, then (only if that connection fails or returns no bytes) it connects to the Raw ProxyIP and sends the destination TLS stream through it. The client still connects to the CVS Worker.

For a VPS, this means you need an **SNI-aware TCP relay**. A VLESS/Xray server, Nginx website, or fixed TCP forwarder is not compatible: CVS sends the destination TLS ClientHello after connecting to the VPS, so the VPS must read the SNI hostname and relay it to that hostname on port 443. [SNIProxy](https://github.com/renaudallard/sniproxy) is a suitable implementation; it relays TLS by SNI without holding the HTTPS private keys.

The **IPs & proxies** page in the panel contains the complete copyable Debian 12 / Ubuntu 24.04 guide. In short:

1. Create a small VPS with a public IPv4 address and SSH/sudo access. Keep port 443 unused by other software.
2. Install `sniproxy`, allow SSH and TCP 443 in the VPS firewall, then place the supplied wildcard SNI configuration in `/etc/sniproxy.conf`.
3. Validate with `sudo sniproxy -t -c /etc/sniproxy.conf`, start it with `sudo systemctl enable --now sniproxy`, and confirm a listener on TCP 443.
4. In CVS, save its public IP as **Raw ProxyIP (BPB)** on port `443`, test it, then choose it as **ProxyIP fallback** in each server and republish/refresh the client profile.

This is for hostname-based TLS sites on TCP 443. It cannot carry UDP/QUIC, IP-literal traffic, or arbitrary non-TLS ports. Treat it as a public-facing service: use a dedicated, patched VPS; do not keep private services reachable from it; and monitor the service. The Worker’s TCP egress source IP is not Cloudflare’s public web-proxy IP list, so a reliable “Cloudflare IPs only” firewall rule cannot be used for this relay. The relay can see SNI, timing, and volume, but not encrypted HTTPS contents. The current [SNIProxy guide](https://github.com/renaudallard/sniproxy#quick-start) documents why SNI routing works without TLS decryption.

## Private DNS (DoH) and self-service settings

## Live daily relay usage

The dashboard shows the encrypted traffic that crossed CVS today, split into upload and download, with a strongly consistent live counter. In **Setup → Policy**, set **Daily relay limit (GiB)** to a shared cap for all CVS traffic; the dashboard then shows the amount left and the edge closes active connections after the next measured traffic batch reaches the cap. Set it to `0` for unlimited traffic. This is relay byte accounting, not a Cloudflare billing or request-quota meter. Because a subscription can share node credentials, the cap is global rather than falsely claiming per-user attribution.

The edge serves its own **DNS-over-HTTPS** endpoint, normally at:

```text
https://<edge-host>/dns-query
```

It relays to Cloudflare DoH over the same normal-looking host as the connection, so the local network sees only one HTTPS site. Use it as:

- **V2rayNG:** Settings → DNS settings → Remote DNS
- **Chrome:** Privacy and security → Use secure DNS → Custom

Android’s system **Private DNS** uses DoT on port 853, which a Cloudflare Worker cannot serve. Use the DoH URL inside V2rayNG/Chrome; for system-wide DNS use a public DoT hostname or a VPS.

The panel’s **Setup** page can change:

- workspace title and **private DNS path**
- **edge host** (updates nodes that used the old host for SNI/Host, then republishes)
- **workspace path** (`/work/...`) — the old URL stops working and you sign in again
- **panel password** — signs out every device, including the current one
- cover/404 HTML, client defaults, policy, domains and ECH

If the panel password is lost, delete the `panel:auth` key from the KV namespace to fall back to the Worker `PANEL_PASSWORD` secret, or set a new secret and delete `panel:auth`.

## Custom domain + ECH (recommended for stealth)

1. Add your domain as a **zone** in Cloudflare (Free plan is fine).
2. In the panel: **IPs & proxies → My domains → Save domain** (e.g. `cdn.example.com`).
3. Click **Fetch ECH**. The panel reads the HTTPS DNS record via DoH and stores the `ech=` value.
4. Edit the server:
   - **Where should V2rayNG connect?** → **My own domain**.
   - Address value: `cdn.example.com`.
   - Camouflage domain: `cdn.example.com` (auto-filled).
   - Advanced → ECH: on.
5. Changes save and publish automatically.
6. In the client, enable **DoH** (otherwise the DNS lookup leaks the domain). If the client supports ECH, the outer SNI becomes `cloudflare-ech.com`; otherwise it falls back to your domain.
7. Point the domain at the edge Worker:
   - Workers & Pages → your edge Worker → Settings → Domains & Routes → Add custom domain.
   - Or create a DNS record and a Worker route.

Cloudflare enables ECH by default on Free zones. Client support varies; recent Xray/v2rayNG and sing-box releases are the best bet. Always keep a non-ECH fallback node.

---

## Why no VPS?

A Worker can open **outbound TCP** with `connect()` and relay it over a WebSocket. That is enough for VLESS. You are borrowing Cloudflare's anycast network instead of renting a machine.

What you cannot borrow:

- A stable **residential** egress IP (Cloudflare egress is datacenter).
- **UDP**.
- **Arbitrary inbound ports**.
- Access to **Cloudflare-hosted** destinations without an upstream relay.

If you need those, you need a VPS or a different provider. CVS is honest about the tradeoff instead of promising "unlimited 4K".

---

## Security model

| Layer | What it sees | Mitigation |
|---|---|---|
| ISP / DPI | Cloudflare IP, port, SNI, DNS, TLS fingerprint, traffic shape | ECH, DoH, uTLS `chrome`, port 443, Fragment fallback |
| Cloudflare | VLESS header (destination, UUID, path), SNI, timing, volume; HTTPS content is inner-TLS ciphertext | ECH does not help here; use HTTPS destinations and accept metadata visibility |
| Public upstream relay | Plaintext of everything routed through it | Use only a relay you control |
| Destination | A Cloudflare datacenter IP | Inherent |
| Panel | Configuration, UUIDs, upstream credentials, audit log | Secret path, password, HMAC session, optional Cloudflare Access |

The panel never logs destinations or payloads. The edge has no logging.

**Practical hardening:**

- Keep the panel on its own hostname; never link it from the cover site.
- Put **Cloudflare Access** in front of the panel if available.
- Use a separate Cloudflare account for this project.
- Rotate node UUIDs and user tokens if a link leaks.
- Do not share or resell access.
- Keep traffic volume plausible; a 24/7 saturated CDN tunnel is conspicuous.

---

## Manual deploy (no installer)

```bash
# 1. Create a KV namespace and copy its id
npx wrangler@4.70.0 kv namespace create CVS_KV

# 2. Create configs from the examples
cp apps/edge/wrangler.toml.example apps/edge/wrangler.generated.toml
cp apps/panel/wrangler.toml.example apps/panel/wrangler.generated.toml
# Replace __KV_ID__, __EDGE_NAME__, __PANEL_NAME__, __PANEL_PATH__, __EDGE_HOST__

# 3. Deploy the edge
npx wrangler@4.70.0 deploy --config apps/edge/wrangler.generated.toml

# 4. Deploy the panel
npx wrangler@4.70.0 deploy --config apps/panel/wrangler.generated.toml

# 5. Set secrets
npx wrangler@4.70.0 secret put PANEL_PASSWORD --config apps/panel/wrangler.generated.toml
npx wrangler@4.70.0 secret put SESSION_SECRET --config apps/panel/wrangler.generated.toml
```

Open `https://<panel-worker>.<subdomain>.workers.dev<panel-path>/`.

---

## Project layout

```
apps/edge/            VLESS relay + subscriptions + cover (zero dependencies)
apps/panel/           Hono-free API + static SPA (D1 not needed; KV state)
apps/panel/public/    index.html, app.js, styles.css
packages/shared/      schema, VLESS parser, client compiler, IP guards
scripts/install.mjs   the installer
tests/                parser, compiler, CIDR, validation
docs/                 threat model, compatibility, runbook
```

State lives in **one KV key** (`panel:state`) plus the compiled **`edge:config`**. This keeps the installer to a single namespace and avoids D1 migrations. For a private panel with one owner, the eventual consistency of KV is acceptable; the UI is optimistic and reloads on a revision conflict.

---

## Development

```bash
npm test                         # 18 unit tests, no dependencies
node --check apps/panel/public/app.js
npx wrangler@4.70.0 dev --config apps/panel/wrangler.test.toml --local
```

For local dev, create `apps/panel/.dev.vars`:

```
PANEL_PASSWORD=replace-with-a-long-password
SESSION_SECRET=replace-with-64-hex-characters
```

Then open `http://127.0.0.1:8787/<panel-path>/`.

The panel and edge can share local KV state with `--persist-to /tmp/cvs-state`.

---

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Error 1102` | CPU limit. Lower throughput, or use Workers Paid. |
| `Error 1016` / `1003` / `525` | SNI/Host does not match a domain Cloudflare serves. Set SNI to the edge/domain hostname, not the IP. |
| `proxy request failed` | Destination is on Cloudflare IP ranges. Add an upstream relay or accept the failure. |
| `101` then immediate close | Wrong UUID, wrong path, UDP command, blocked port, or invalid destination. Check the panel preview and the edge route. |
| Subscription empty | No enabled nodes, user disabled/expired, or not published. |
| Panel 404 | Wrong secret path. The path is printed by the installer and stored in `wrangler.generated.toml`. |
| Panel login 500 | `PANEL_PASSWORD` or `SESSION_SECRET` not set. Re-run the installer or use `wrangler secret put`. |
| `non-interactive environment` / `CLOUDFLARE_API_TOKEN` | Create a token at <https://dash.cloudflare.com/profile/api-tokens>, `export CLOUDFLARE_API_TOKEN=...`, then rerun. The installer also prompts for it with hidden input. |
| `More than one account available` | `export CLOUDFLARE_ACCOUNT_ID=...` and rerun. |
| `Network connection lost` in local dev | Known Miniflare/`wrangler dev` socket-close issue; the relay itself works. It does not appear in production. |
| ECH not negotiated | Custom domain required; client must support ECH; use DoH; some networks block ECH. Keep a fallback node. |

---

## Legal

You are responsible for complying with Cloudflare's terms and your local law. This project is for private, low-volume use. Do not use it for spam, attacks, fraud, or resale. Cloudflare can suspend the account; keep a separate account and a rollback plan.

MIT licensed. See `LICENSE`. The panel vendors the MIT-licensed `qrcode-generator`; see `THIRD_PARTY.md`.
