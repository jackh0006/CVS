# CVS

[![CI](https://github.com/jackh0006/CVS/actions/workflows/ci.yml/badge.svg)](https://github.com/jackh0006/CVS/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-6ea8fe.svg)](LICENSE)
[![Node 20+](https://img.shields.io/badge/node-20%2B-34d399.svg)](https://nodejs.org/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f59e0b.svg)](https://workers.cloudflare.com/)

**CVS** is a private **VLESS-over-Cloudflare-Workers** relay with a secure control panel and a one-command installer. No VPS, no database server, no build step for the panel.

<p align="center">
  <img src="docs/assets/architecture.svg" alt="CVS architecture: clients → Cloudflare edge → cvs-edge Worker → destination; panel controls KV" width="100%">
</p>

<p align="center">
  <img src="docs/screens/1366-dark-dashboard.png" alt="Control panel dashboard" width="72%">
  <img src="docs/screens/360-dark-dashboard.png" alt="Dashboard on a phone" width="20%">
</p>

The panel is the **control plane**. The edge Worker is the **data plane**. They share one KV namespace, so publishing a node does not redeploy the edge.

---

## Why people use it

- **No VPS.** One Cloudflare account, one command, a working TCP tunnel in minutes.
- **It fixes the real failure.** Chrome and V2rayNG used to break because UDP DNS was rejected; the edge now answers UDP/53 through DoH and the profiles resolve DNS correctly.
- **Profiles that import everywhere.** One Xray JSON array with `remarks`, plus sing-box, Clash, base64 and QR — including Best Ping and chain variants.
- **A small private group, not a service.** Per-user tokens with expiry and one-click rotation; disable a user and their next subscription update stops.
- **Auditable.** MIT, zero runtime dependencies, no build step, no CDN, no telemetry, no bundled fonts. Every claim has a test or a reproducible command.

### Honest comparison

| | **CVS** | Worker-panel projects | **VPS + Xray/Reality** | Commercial VPN |
|---|---|---|---|---|
| Cost | Free plan / ≈$5 mo | Free plan | $3–6 mo | $3–12 mo per seat |
| Setup | one command | one command | manual | app install |
| Own the exit IP | ❌ | ❌ | ✅ | ❌ |
| UDP / QUIC / games | ❌ (DNS/53 only) | ❌ | ✅ | ✅ |
| DPI resistance | ⚠️ fragment + ECH + cover | ⚠️ similar | ✅ strongest | ⚠️ |
| Multi-user subscriptions | ✅ | ✅ | panel-dependent | ❌ |
| License | **MIT** | GPL-3.0 | varies | proprietary |
| Runtime dependencies | **0** | varies | many | n/a |

Full reasoning, including why a VPS is the better tool for UDP and for hiding
metadata from Cloudflare: **[docs/WHY-CVS.md](docs/WHY-CVS.md)**.

### Prove it yourself

```bash
node scripts/verify.mjs          # tests, gates, installer, asset budget
node scripts/verify.mjs --full   # + Worker bundle + local edge e2e
```

Results land in [`docs/verification/latest.json`](docs/verification/latest.json);
the narrative with real output is in [`docs/VERIFICATION.md`](docs/VERIFICATION.md).
The panel is checked in a real headless browser (`scripts/ui-check.mjs`, 27
screenshots in [`docs/screens/`](docs/screens/)).

---

## Quick start

```bash
git clone --depth 1 https://github.com/jackh0006/CVS.git 2>/dev/null || git -C CVS pull --ff-only
cd CVS
npx wrangler@4.70.0 login
bash install.sh --quick
```

`--quick` is non-interactive: it updates an existing install or creates one, and
never writes the password to disk. Prefer one command? `bash quick-install.sh`
clones into `./CVS` and runs the same installer. Full walkthrough:
[`docs/QUICKSTART.md`](docs/QUICKSTART.md).

The installer creates the KV namespace, deploys the edge, panel, DNS Worker and session hub, sets a generated password, and prints your panel link:

```
Panel
  https://juniper-8f3a1c.<your-subdomain>.workers.dev/work/4d9e2a7b1c8f6305/

Password
  <generated>

Edge host
  juniper-2b7c9d.<your-subdomain>.workers.dev
```

Then, in the panel:

1. **Home → Create my server.** It picks a random path, a UUID, TLS and port 443, publishes, and opens the link page.
2. Pick the format:
   - **Xray JSON array** for v2rayNG / v2rayN / MahsaNG / Streisand (many ready configs in one file, including Best Ping and chain variants),
   - **sing-box** for Karing / Hiddify / NekoBox / husi,
   - **Clash** for Mihomo / Clash Verge Rev / FlClash / Stash,
   - **Base64 or single link** for anything else.
3. Import it, reconnect, done.

### What you get

- **Many configs from one setup:** Worker address, every saved clean IP or a checked subset per server, each port you enable, IPv4/IPv6, VLESS and Trojan, Best Ping and chain variants — all in one Xray JSON array with `remarks`.
- **Routing and DNS** inside every profile: domestic bypass (Iran/China/Russia), LAN direct, ad/malware/phishing/adult/miner/QUIC blocking, sanction bypass through an anti-sanction DoH, custom rules, optional local DNS for bypass domains.
- **DPI resistance:** TLS fragment profiles (Low→Severe/Custom), direct “worker-less” configs that survive a blocked workers.dev, extra TLS/HTTP ports, ECH, uTLS fingerprints, camouflage reverse proxy.
- **DNS that works:** the edge answers UDP/53 through DoH with a subrequest budget; profiles resolve DNS in the core over non-Cloudflare resolvers (8.8.8.8 / 9.9.9.9).
- **ProxyIP pool** for Cloudflare-hosted sites, with health tracking and a latency test page. Any server can also use a Raw ProxyIP, SOCKS5 or HTTP CONNECT proxy as its **main exit**, so destinations see the proxy IP instead of Cloudflare (fail-closed). Build one with the [VPS exit-proxy guide](docs/VPS-EXIT-PROXY.md) and `scripts/setup-exit-proxy.sh`.
- **Panel extras:** a full **Guides** field manual for every feature, client compatibility table, FAQ/troubleshooting, clean-IP scanner generator, exit-IP check, settings export/reset, and a Donate page with the builder's crypto wallets.
- **VPN downloads:** a panel page with one-click sing-box, Xray, Clash and VLESS profile downloads for full-device TUN/VPN mode, plus Cloudflare WARP/WireGuard profiles: standard `.conf`, AmneziaWG/Warp Pro, WARP-on-WARP, and WARP → HTTP/SOCKS proxy exits. The official WireGuard/OpenVPN apps cannot carry VLESS through Cloudflare; the page explains the difference and gives the Cloudflare-safe alternatives. See [docs/VPN-PROFILES.md](docs/VPN-PROFILES.md).
- **Modern control panel:** design-token UI with dark/light themes, an English-only interface, a command palette (Ctrl/Cmd+K), effects levels for old phones, and a UI consistency gate in CI. Screenshots of every screen live in `docs/screens/`; the device checklist is [docs/UI-DEVICE-MATRIX.md](docs/UI-DEVICE-MATRIX.md).

## Update without rebuilding your setup

Run this from the same checkout whenever you want the latest release:

```bash
git pull --ff-only
bash install.sh --mode update --yes
```

This updates the DNS Worker, session hub, edge, and panel while retaining the existing KV data, secret panel path, panel password, users, UUIDs, subscriptions, and profile URLs. Use `--reset-password` only when you intentionally want to rotate the panel password.

**What users must do after upgrading to 1.8.0:**

1. **Re-download the profile once.** The edge changed how DNS is handled, and the generated Xray/sing-box/Clash profiles changed with it. In the panel, open **Your V2rayNG link** and either refresh the subscription or download **Android VPN-ready Xray JSON** again.
2. **Existing UUIDs, paths and subscription tokens keep working.** No client needs a new link; only the profile contents should be refreshed.
3. **V2rayNG:** re-import the refreshed Xray JSON, or keep the plain link (DNS now works through the tunnel). Reconnect.
4. **Karing / sing-box / Clash:** pull the subscription again so the new QUIC/DNS rules apply.
5. If you rotated anything, use **Users → Edit → Regenerate token** (it now publishes immediately and kills the old link).

Nothing else is required to *keep* browsing; the edge is backwards compatible with the old profiles.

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
| **TCP + DNS/53 only** | VLESS/Trojan UDP is accepted **only** for destination port 53 and is answered through DoH. QUIC, WireGuard, Hysteria, TUIC, Telegram calls and game traffic still cannot work. |
| **No UDP sockets** | The DNS relay is an HTTPS (TCP) call to a DoH resolver, not a real UDP socket. It cannot carry arbitrary UDP payloads. |
| **Private destinations are refused** | Loopback, RFC1918, link-local, multicast and cloud-metadata addresses (including `::ffff:127.0.0.1` and `64:ff9b::a00:1` forms) are closed with `1008`. |
| **Cloudflare terminates TLS** | Cloudflare can see the VLESS header (destination, UUID, path), timing, and volume. HTTPS content is still end-to-end encrypted to the destination. ECH hides your domain from the ISP, not from Cloudflare. |
| **Outbound to Cloudflare IPs is blocked** | Sites hosted behind Cloudflare need a **Raw ProxyIP** fallback, NAT64, or a real SOCKS5/HTTP relay. A Raw ProxyIP can see SNI, timing, and traffic volume; HTTPS content remains encrypted end-to-end. |
| **100k requests/day (Free)** | One WebSocket connection = one request. Realistically 2–3 users. Every reconnect counts. |
| **10 ms CPU/invocation (Free)** | Sustained high throughput can hit Error 1102 (`exceededCpu`). Workers Paid gives 30 s CPU by default and up to 5 min. |
| **50 subrequests/request (Free)** | The DoH relay counts one subrequest per uncached DNS query. The edge stops at a configurable budget (default 40), answers from cache, then closes cleanly with `1001` so the client reconnects with a fresh budget. |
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

The installer first **detects what already exists** — from `.cvs-install.json`, your Cloudflare account (legacy `cvs-panel-*` / `cvs-edge-*` names, plus the neutral names it creates now), and a live health check — then offers the right choices:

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
  https://juniper-1a2b3c.username.workers.dev/work/9f8e7d6c5b4a3210/

Password (new)
  Xk7Qm2Np9Rt4Vw8Y

Edge host
  willow-9c8b7a.username.workers.dev
```

New deployments use neutral `word-<hex>` Worker names, so the public hostname does not advertise the project. Upgrades keep your existing names. The install registry, generated TOML files and the optional `cvs-secrets.txt` are written with mode `0600`.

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

There were two separate bugs. Both are fixed in 1.8.0:

1. **The edge refused every UDP command.** V2rayNG's default Remote DNS is plain UDP `1.1.1.1`/`8.8.8.8`, and VPN mode forwards DNS as UDP. The old edge closed the WebSocket, so names never resolved. Telegram worked only because it dials hard-coded IPs. The edge now accepts **VLESS/Trojan UDP only for destination port 53**, relays each DNS message to a DoH resolver, and returns `[2-byte length][answer]` frames. Every other UDP destination is refused immediately with close code `1008`, so clients fail fast instead of stalling.
2. **The generated Xray profile had no DNS path.** `settings.udp` was `false`, DNS was blocked with the rest of UDP, and `routeOnly` kept the locally resolved (often poisoned) IP. The Xray profile now uses `udp: true`, answers port 53 from the core's DoH resolver, rejects QUIC and other UDP, and sniffs the real hostname (`routeOnly: false`) so the edge resolves it.

What still cannot work: **UDP other than DNS/53** (QUIC, WireGuard, games, Telegram calls). That is a Workers platform limit, not a setting.

### Recommended setup (works on every client)

| Client | What to do |
|---|---|
| **V2rayNG, plain link** | Import the link, keep default settings, choose **Core: Xray**, **Mode: VPN**. DNS now works through the tunnel. |
| **V2rayNG, Xray JSON** | Download **Android VPN-ready Xray JSON**, import it, keep **Core: Xray** and **Mode: VPN**. |
| **Karing / sing-box / Clash Meta** | Import the subscription. DNS is resolved by the client core (DoH), QUIC is rejected. |
| **Desktop** | Use the sing-box / Clash / Xray profile; TUN is opt-in because it needs root. |

Verify the important bits:

1. **V2rayNG → Settings → DNS settings**: Remote DNS is the panel's DoH URL (`https://<edge>/dns-query`) or `https://cloudflare-dns.com/dns-query`; **Block UDP 443 / QUIC** is on.
2. **Android → Network & Internet → Private DNS**: **Off** (or Automatic). A Worker cannot serve DoT on port 853.
3. **Chrome → Privacy → Use secure DNS**: **Automatic** (or Off). Let the VPN handle DNS.
4. Stop/start the client, then open `https://www.google.com` and `https://github.com` in an incognito tab.
5. QUIC fallback check: Chrome should reach sites within about a second even though UDP/443 is refused. If a site hangs, UDP blocking is off in the client.

Do **not** test `example.com` — it is hosted on Cloudflare, so a direct Worker cannot reach it. Add a Raw ProxyIP, a SOCKS5/HTTP relay, or a NAT64 prefix if you need Cloudflare-hosted destinations.

The full device-by-device checklist (V2rayNG VPN with the Xray JSON, V2rayNG with a plain link and default settings, Karing, desktop, DNS leak and QUIC fallback checks, Telegram, 5-minute download) is in **[docs/DEVICE-MATRIX.md](docs/DEVICE-MATRIX.md)**.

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

## Free plan vs Workers Paid

| | Free | Paid |
|---|---|---|
| Requests/day | 100,000 | no limit |
| CPU per request | 10 ms | 30 s default (up to 5 min) |
| Subrequests per request | 50 (1,000 internal) | 10,000 (up to 10M) |
| Simultaneous connections | 6 while waiting for headers | same |

A single WebSocket is one request, so the request count is rarely the bottleneck. **CPU and subrequests are.** For sustained heavy use, Workers Paid is recommended: hardware limits on an idle proxy are small, but a busy 5-minute download keeps the isolate hot.

After upgrading, raise the limits in the generated edge config and redeploy:

```toml
# apps/edge/wrangler.generated.toml
[limits]
cpu_ms = 30_000        # default on Paid; up to 300_000
subrequests = 10_000   # default on Paid; up to 10_000_000
```

Then set **Setup → DoH queries per connection** to `0` (no guard) or a high number, because the subrequest allowance is no longer 50.

Symptoms of hitting a limit:

- **Error 1102 / `exceededCpu`** in Cloudflare → CPU limit. Lower throughput, disable Fragment/ECH on high-volume nodes, or move to Paid.
- **Clean `1001` close followed by an immediate reconnect** → the DoH subrequest budget was reached. That is the designed behaviour on Free.
- **Error 1027** → the daily request limit. Wait for the UTC reset or upgrade.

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
npm test                         # 107 unit tests, no dependencies
npm run check                    # node --check on every JS file
npx wrangler@4.70.0 dev --config apps/panel/wrangler.test.toml --local
```

### Local end-to-end check (no Cloudflare account)

The edge can be exercised against `wrangler dev --local` with a deterministic
mock DoH resolver. It verifies the TCP relay, the UDP/53 DNS relay, UDP
rejection, UUID rejection and the cover site:

```bash
# 1. Build a local edge config (prints path, UUID and token)
node scripts/local-edge-check.mjs config /tmp/cvs-edge.json

# 2. Seed local KV and start the edge
npx wrangler@4.70.0 kv key put edge:config --binding CVS_KV --local \
  --persist-to .wrangler/state --path /tmp/cvs-edge.json \
  -c apps/edge/wrangler.local.toml
npx wrangler@4.70.0 dev --local --port 8787 --persist-to .wrangler/state \
  -c apps/edge/wrangler.local.toml

# 3. In a second shell
node scripts/local-edge-check.mjs run
```

Expected output:

```
PASS  wrong path returns the cover/404 page
PASS  cover site is served at /
PASS  subscription token is served
PASS  unknown subscription token gets the 404 page
PASS  TCP relay returns the VLESS header and upstream data
PASS  UDP/53 DNS is answered through DoH
PASS  Trojan CONNECT relays TCP
PASS  Trojan UDP associate answers DNS/53 through DoH
PASS  200 queries on one connection end with a clean 1001 close
PASS  reconnect after the graceful close gets a fresh budget
PASS  early data (Sec-WebSocket-Protocol) is decoded before the first frame
PASS  Xray DoH resolvers are not Cloudflare-hosted
PASS  sing-box remote DoH resolver is not Cloudflare-hosted
PASS  Clash nameserver is not Cloudflare-hosted
PASS  UDP to a non-53 port is refused
PASS  unknown UUID is refused

16/16 checks passed
```

The TCP check dials `8.8.8.8:53` and speaks DNS-over-TCP; the DNS checks use a
local mock resolver, so the result does not depend on public DNS or your ISP.
The local config sets a 6-query DoH budget so the graceful-close path is
exercised in a few seconds; production defaults to 40.

### CPU benchmark

```bash
node scripts/bench-relay.mjs
```

Reports ops/sec, ns/op and ms/MB for VLESS header parsing, DNS framing and
16 KiB chunk pass-through. It measures JavaScript only; WebSocket framing and
TLS happen in the runtime.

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

## Cloudflare terms and account safety

CVS is a self-hosted relay that runs on **your own** Cloudflare account. You are responsible for how you use that account.

- Cloudflare publishes service-specific terms for the Developer Platform: <https://www.cloudflare.com/service-specific-terms-developer-platform/>, together with the applicable subscription agreement (<https://www.cloudflare.com/terms/>).
- Those terms let Cloudflare limit, throttle or suspend an account for undue burden on the network or for attempts to get around usage limits. Whether a given relay is acceptable is Cloudflare's call, not this project's. **We do not claim that it is allowed, and we do not claim that it is forbidden.**
- Practical precautions: use a **separate Cloudflare account** from anything you care about, keep volume low, do not resell access, do not run public or multi-tenant proxies, and keep a non-Cloudflare fallback (VPS) ready.
- The platform limits that shape this design are documented in [Honest limitations](#honest-limitations): 100k requests/day and 10 ms CPU on Free, 50 subrequests per request, six simultaneous connections, TCP only, and no outbound TCP to Cloudflare ranges.
- Nothing here hides your account from Cloudflare. If that matters to you, a Worker is the wrong tool.

## Donate

CVS is free, open source, and runs on Cloudflare's free plan. Donations pay for
servers, testing devices, and maintenance. The panel has a **Donate** page with
copy buttons for every wallet; the same list is in [`DONATIONS.md`](DONATIONS.md).

Only send the matching asset on the matching network. A wrong network can
permanently lose the funds.

## Security

- Private vulnerability reporting, scope and response targets: [`.github/SECURITY.md`](.github/SECURITY.md).
- Threat model, including what Cloudflare can see: [`docs/THREAT-MODEL.md`](docs/THREAT-MODEL.md).
- The edge uses constant-time comparisons, SSRF/private-range guards, a DoH subrequest budget, input validation and size limits; the panel ships a strict CSP, `HttpOnly`/`Secure`/`SameSite=Strict` sessions, rate-limited login, CSRF header + origin check, and no third-party requests.
- Secret scanning, push protection, Dependabot, CodeQL, dependency review and OpenSSF Scorecard are enabled or configured in `.github/`.

## License and copyright

**MIT.** Copyright © 2026 **jackh0006 and CVS contributors**.

You may use, modify, distribute and sell this software, provided the copyright
notice and permission notice are included. There is **no warranty**; you run it
on your own account at your own risk. The full text is in [`LICENSE`](LICENSE).

- Every source file carries an SPDX identifier (`SPDX-License-Identifier: MIT`).
- The only vendored third-party code is the MIT-licensed QR generator in
  `apps/panel/public/vendor/qrcode.js`; see [`THIRD_PARTY.md`](THIRD_PARTY.md).
- Documentation is released under the same MIT terms.
- The project name, this repository and its release assets are the only things
  the copyright holders ask you not to misrepresent. Fork it, rename it, ship it —
  just keep the notice and do not claim the original authors endorse your fork.

If you contribute, you agree your contribution is licensed under MIT. See
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## Legal

You are responsible for complying with Cloudflare's terms and your local law. This project is for private, low-volume use. Do not use it for spam, attacks, fraud, or resale. Cloudflare can suspend the account; keep a separate account and a rollback plan.
