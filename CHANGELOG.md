# Changelog

All notable changes are documented here.

## 1.19.0 — 2026-12-06

### Added: per-server request budgets and a delete date

Every server now has:

* a **request budget** with a period — day, week or month — defaulting to the
  free-plan reference (100,000 / 700,000 / 3,000,000) and editable per server;
* an optional **delete date** (UTC). After it the server disappears from every
  subscription and the edge stops serving its path.

Budgets are counted by the edge when a client connects and stored per server in
the session hub, so they need **no** Cloudflare token. The Servers table shows
“N / limit today | this week | this month” and the delete date.

**Note:** the account-wide “Cloudflare requests today” card can only be live
with a Cloudflare analytics token (*Account Analytics: Read*). Per-server
budgets work without it, because Cloudflare does not expose the account-wide
count to the Worker itself.

### How many requests is 1 GB?

Cloudflare bills **requests**, not bytes, so this depends on page size:

| Average page size | Requests per 1 GB |
|---|---|
| 50 KB | ≈ 20,000 |
| 100 KB | ≈ 10,000 |
| 250 KB | ≈ 4,000 |
| 500 KB | ≈ 2,000 |
| 1 MB | ≈ 1,000 |

Streaming and large downloads use many GB but few requests; chatty apps use many
requests but little traffic.

## 1.18.9 — 2026-12-06

### Fixed: a password changed in the panel could not be reset by the installer

Changing the password from the panel stores a hash in KV (`panel:auth`) that
takes precedence over the `PANEL_PASSWORD` secret. `--reset-password` only
updated the secret, so it had no effect, and the summary kept pointing at
`cvs-secrets.txt` even though that value was stale.

A reset now deletes `panel:auth` as well. The summary also verifies the saved
password against that hash (PBKDF2), so it says “unchanged — saved in …” only
when it is actually still valid, and otherwise:

```
Password
  changed from inside the panel — cvs-secrets.txt may be out of date.
  Reset it with:
    bash install.sh --mode update --yes --reset-password --save-secrets
```

## 1.18.8 — 2026-12-06

### Fixed: the quota card stayed on “Checking Cloudflare…”

`refreshQuota()` was only wired to the browser `online` event, so the dashboard
never asked for the quota when it first loaded. `boot()` now loads it with the
rest of the dashboard data, and the card renders the real numbers immediately
(or “not connected” with the Connect button).

## 1.18.7 — 2026-12-06

### Fixed: panel assets were not cache-busted between releases

`index.html` pinned `app.js?v=1.18.1`, so a browser that had opened the panel
before kept using that cached bundle and would not see new dashboard cards
(including the quota card) after an update. The `?v=` value now follows the
release, and a test fails if it does not match `package.json`.

A transient Cloudflare `Authentication error (10000)` / `Max auth failures
(9109)` during a deploy is now retried like a network error instead of aborting
the install.

## 1.18.6 — 2026-12-06

### Added: live Cloudflare request quota in the panel

The dashboard now shows the **account-wide** Workers request count for the
current UTC day against the free-plan limit of 100,000, plus the requests left
and a progress bar. The number comes from Cloudflare's analytics GraphQL API,
so it is the real quota, not an estimate.

Connect it once from the card: **My Profile → API Tokens → Create Token →
Custom → Account · Account Analytics · Read**, then paste the token. It is kept
in the panel's KV and used only for this query; `Disconnect` removes it. Without
a token the card says “not connected” and never invents a number.

The installer now passes `CF_ACCOUNT_ID` to the panel automatically, so only the
token is needed.

## 1.18.5 — 2026-12-06

### Fixed: a foreign registry could hand its subdomain to the new account

1.18.3 adopted a registry from another account, but ran the `workers.dev`
subdomain step *before* the adoption. The new account then trusted the old
account's subdomain, skipped registration, and every deploy failed with `10063`
until the message told the user to open the dashboard.

The adoption now runs first, drops the remembered subdomain, and the subdomain
is resolved against the current account. A deploy that still answers `10063`
forces a real re-check instead of trusting a cached value.

### Fixed: the first install now seeds its config even without the REST API

Seeding `panel:state` + `edge:config` relied on a REST probe, so a busy or
rate-limited API left a brand-new edge answering `404 Not found`. The installer
now also treats Wrangler's own `404: Not Found` for the key as proof that the
namespace is empty, and seeds in that case.

### Docs: the quick start is repeat-safe

`git clone` is allowed to fail when `CVS/` already exists and the checkout is
updated with `git -C CVS pull --ff-only`, so pasting the block a second time can
never run an old installer.

## 1.18.4 — 2026-12-06

### Fixed: a failed subdomain lookup could try to re-create (rename) it

`ensureWorkersDevSubdomain()` treated any failed `GET /workers/subdomain` as
"this account has none" and moved on to `PUT`. A `PUT` replaces the account's
subdomain, so a transient API failure (network, `9109`) could rename it and
break every existing Worker URL. It now creates one only when Cloudflare
positively answers that none exists (`10007`/404), and it trusts the value
already recorded in the registry without calling the API at all.

`--doctor` shows the recorded subdomain instead of warning "none" when the API
probe fails.

## 1.18.3 — 2026-12-06

### Fixed: reusing a checkout on a different Cloudflare account aborted the install

Workers and KV namespaces are account-scoped, but the registry
(`.cvs-install.json`) is per checkout. Running `bash install.sh --quick` from a
checkout that had been installed on another account tried to reuse that
account's KV id and Worker names, so the first deploy failed with `10063`
(or a missing namespace) and nothing was installed.

The installer now records the account id in the registry, and before step 3:

* a registry that names the same account is updated as usual;
* a registry from another account (or a legacy registry whose KV namespace does
  not exist on this account) is reported, kept as
  `.cvs-install.json.<account>` and replaced with a **fresh install** on the
  current account — new KV, new Worker names, new `workers.dev` subdomain if
  needed. Nothing on the other account is touched.
* `--doctor` explains the same situation instead of showing the old Workers as
  "unhealthy".

Interactive runs ask first; `--quick`/`--yes` proceed automatically.

## 1.18.2 — 2026-12-05

### Fixed: `install.sh --quick` aborted on a brand-new Cloudflare account

A new account has no `workers.dev` subdomain until the Workers dashboard is
opened once, so the first deploy was rejected with

```
You need a workers.dev subdomain in order to proceed. [code: 10063]
```

and the installer stopped at step 4/7, after it had already created the KV
namespace. The installer now registers the subdomain through the API before the
first deploy:

* `GET /accounts/:id/workers/subdomain` — read the existing name (Cloudflare
  answers `10007` when there is none).
* `GET /accounts/:id/workers/subdomains/:name` — availability check (`10031`
  when taken).
* `PUT /accounts/:id/workers/subdomain` — create `cvs-<account-id prefix>`,
  falling back to a random suffix when the name is taken.

It is idempotent (an existing subdomain is never renamed), retries a deploy that
still answers `10063` (a race, or a preflight that could not reach the API),
records the name in `.cvs-install.json`, and `--doctor` prints it. When
registration is impossible (no API token or OAuth session) the installer stops
with the dashboard link instead of a raw Wrangler dump.

### Also hardened while installing on a real fresh account

* A brand-new edge now gets a seeded `panel:state` and `edge:config`, so it
  answers with its cover page immediately instead of `404 Not found` until the
  first publish from the panel. Seeding only happens when the KV API confirms
  `panel:state` is absent (404); a failed read can never overwrite a real state.
* A transient network error during `wrangler deploy` is retried before the
  installer concludes the Worker is broken. Previously an update could abandon a
  healthy edge name and create a second Worker, orphaning the first.
* `whoami` is retried, and a network failure is no longer reported as
  "Not logged in". A Cloudflare `9109` lockout gets its own explanation.
* The OAuth access token is no longer exported as `CLOUDFLARE_API_TOKEN`.
  Wrangler authenticates its own commands with that variable, and the OAuth
  token is not accepted there ("Invalid access token" / "Max auth failures
  reached"); it is now used only in-memory for direct REST calls. The account id
  is resolved from the OAuth session before any token is read.

### Tests

Six installer flow tests run against a fake Cloudflare API (`CVS_API_BASE`):
the subdomain is registered exactly once on a fresh account, a deploy that
still answers `10063` is retried, a network failure is retried without creating
a second edge, a flaky `whoami` is not reported as logged out, and a fresh
install seeds `panel:state` + `edge:config`.

## 1.18.1 — 2026-12-03

- WARP account generation now keeps the first account when the second
  registration call fails, so direct WARP and proxy-exit profiles still work;
  WARP-on-WARP can be retried after the cooldown.
- The WARP account creation timestamp is formatted in the panel.

## 1.18.0 — 2026-12-03

### New: WARP / WireGuard profiles

The VPN page now has a Cloudflare WARP section. It registers free WARP
accounts through Cloudflare’s public API, stores the key material in panel KV,
and generates:

- standard WireGuard `.conf` ZIPs (direct WARP, for the WireGuard app);
- AmneziaWG / WARP Pro `.conf` ZIPs with noise fields (AmneziaVPN, WG Tunnel);
- sing-box WARP profiles with TUN/VPN mode;
- WARP-on-WARP (WoW) sing-box profiles using a second WARP account;
- WARP + HTTP/SOCKS5 exit sing-box profiles, where WARP is the transport and
  the selected panel upstream is the final exit;
- WoW + HTTP/SOCKS5 exit profiles.

All downloads require panel authentication and are served as attachments. The
metadata API never exposes private keys. WARP endpoints and DNS/MTU/keepalive/
Amnezia defaults are validated and stored in KV.

### Verified

- Standard WireGuard `.conf` brought up a real WARP tunnel on a VPS.
- Direct sing-box WARP exit: `104.28.197.9`, Google `204`.
- WARP → HTTP exit (`136.148.77.245`): exit `136.148.77.245`, Google `204`.
- WARP → SOCKS5 exit (`160.202.132.156`): exit `160.202.132.156`, Google `204`.
- WARP-on-WARP and WoW + HTTP exit also returned `204`.
- The WARP API registration works from the panel Worker; `sing-box check`
  passes for direct, WoW, HTTP-exit and SOCKS-exit profiles.

### Limits

- WARP is a direct Cloudflare WireGuard tunnel; it does not use the VPS or the
  panel main exit and has no HTTPS SNI.
- HTTP/SOCKS proxy exits are TCP-only. The generated sing-box profile blocks
  UDP/QUIC for stability.
- The standard WireGuard app cannot chain to an HTTP/SOCKS proxy; use the
  sing-box/Hiddify/NekoBox profiles for that.

## 1.17.0 — 2026-12-03

### New: VPN downloads page

The panel now has a **VPN** page with one-click downloads for sing-box, Xray,
Clash/Mihomo and VLESS profiles. The files are generated from the same state as
the subscription link, require panel authentication, and are served as
attachments. The page also explains why the official WireGuard and OpenVPN
Connect apps cannot carry VLESS through Cloudflare: WireGuard is UDP-only and
OpenVPN is not HTTPS, so Cloudflare Workers cannot relay them. The sing-box /
Xray TUN profiles give the same full-device VPN behavior while keeping
Cloudflare on 443 with the normal SNI.

### New: native Windows installer

`scripts/windows-http-proxy.ps1` installs Gost as the `CVSHTTP` Windows service
on TCP 7443 with HTTP CONNECT and Basic auth, opens Windows Firewall, adds a
Defender exclusion for `C:\cvs-proxy`, restarts on crash, and tests locally.
A generated `config.yaml` accepts both `MHH06` and `mhh06`, matching Squid’s
case handling; the password is kept out of the service command line.
It is the Windows counterpart of the Squid setup and needs only RDP (no SSH).
It generates a strong password when `-Pass` is omitted, writes it to
`C:\cvs-proxy\credentials.txt`, and never stores a password in the repository.

### Verified on the real Windows VPS

- External Google `204`, GitHub `200`, exit IP `136.148.77.245`.
- Both `MHH06` and `mhh06` return `204`; wrong or missing credentials `407`.
- Plain HTTP through the proxy returns `200`.
- Service is Automatic and running; the listener is `0.0.0.0:7443`.
- The panel has a **Windows HTTP** upstream. It was verified as the main exit
  end-to-end through the Cloudflare edge (client exit IP `136.148.77.245`), then
  the node was returned to the Linux VPS because Cloudflare’s TCP connect was
  faster (9 ms vs 87 ms). Switching is one click in **Servers → Edit**.

## 1.16.4 — 2026-12-03

### Fixed: installers no longer stop the other proxy

`setup-exit-proxy.sh` stopped both Squid and Dante before checking the port.
Installing SOCKS5 therefore stopped the working HTTP proxy (and vice versa).
It now stops only the service being replaced.

### Verified on a real VPS

- HTTP CONNECT (Squid, port 7443): external `204` for Google, `200` for GitHub,
  exit IP is the VPS.
- SOCKS5 (Dante, port 20000): external `204` for Google, `200` for GitHub.
- Installing SOCKS5 left Squid and HAProxy running; HAProxy on 10443 untouched.
- The panel now has a **VPS SOCKS5** entry next to the HTTP entry.

The repair script now uses a SHA-512 NCSA file with
`auth_param basic casesensitive on` and both the exact and lowercase username,
because PAM could not verify the shadow hash as the `proxy` user.

## 1.16.3 — 2026-12-03

### Fixed: Squid lowercased the proxy username

Squid’s `auth_param basic casesensitive` defaults to **off**, so `MHH06` reached
the auth helper as `mhh06`. With a system user or password-file entry named
`MHH06`, every request returned `407 Proxy Authentication Required`, even though
the helper said `OK` when tested directly.

The installer and repair script now:

- set `auth_param basic casesensitive on`;
- create both the exact username and its lowercase alias;
- write both entries into the NCSA password file when that fallback is used.

If upgrading an existing VPS, either add `auth_param basic casesensitive on`,
or create the lowercase user/entry with the same password.

## 1.16.2 — 2026-12-03

### New: Squid auth repair script

`scripts/repair-squid-auth.sh` fixes the case where Squid returns `407` even
though `/etc/squid/passwd` and the helper look correct:

- stops only Squid and its auth helpers, then kills whatever owns the port
- creates the proxy system user
- uses PAM (`basic_pam_auth`) first and an NCSA SHA-512 file as fallback
- starts Squid, tests locally with `--noproxy '*' --proxy-user` (avoids the
  shell's `no_proxy` and passwords with commas)
- saves credentials to `/root/cvs-exit-proxy.txt`
- prints the external test command and the panel values

The installer also writes an SHA-512 NCSA hash and performs a full Squid
stop/kill/start before testing. Docs and Guides include the repair command.

## 1.16.1 — 2026-12-03

### Fixed: exit-proxy installer diagnostics and port conflicts

- The password prompt now loops and generates a strong password when Enter is
  pressed; a short password no longer aborts the whole run.
- Before installing, the script stops its **own** previous Squid/Dante service,
  checks whether the chosen port is already in use, and prints the process that
  owns it. `10443` is commonly used by Xray/3x-ui, so the message suggests a free
  port such as `20443` or `20000`.
- A failed `systemctl restart` no longer exits before diagnostics. The script
  prints `systemctl status`, the journal and the config parse output, then stops
  with a clear error.
- Docs and the Guides page now include the same “port in use / service failed”
  first-aid steps.

## 1.16.0 — 2026-12-03

### New: complete VPS exit-proxy guide and installer

A new Guides section (**12 · Build your own exit proxy**) and
`docs/VPS-EXIT-PROXY.md` explain how to build a SOCKS5 or HTTP CONNECT proxy on
a VPS for the main-exit feature:

- custom port, username, password and optional DNS name
- one-command installer: `scripts/setup-exit-proxy.sh`
- manual Dante SOCKS5 config and manual Squid HTTP CONNECT config
- DNS-only A record requirement (never orange-cloud the proxy VPS)
- panel connection, main-exit enablement and `api.ipify.org` verification
- BBR, TCP keepalive, file-descriptor limits, UFW and provider firewall
- SSH-key hardening, updates and monitoring
- exact visibility table for ISP, Cloudflare, VPS and website
- honest limits: SOCKS5/HTTP between Cloudflare and the VPS is not TLS-encrypted;
  destination HTTPS is end-to-end; Raw ProxyIP is the 443-only stealth option
- troubleshooting for auth, firewall, DNS, Squid/Dante and TLS handshake errors

The installer is non-interactive or prompts for type/port/user/password/domain,
saves credentials to `/root/cvs-exit-proxy.txt` (0600), and supports
`DRY_RUN=1` for a preview.

## 1.15.1 — 2026-12-03

### New: Guides page for every part of the panel

A new **Guides** page collects the full field manual in one place:

- fastest safe baseline (port 443, TLS, ALPN, early data, mux off, QUIC block)
- apps/devices matrix and import formats
- Cloudflare IP lists, Select all, matrix, clean-IP testing
- main-exit proxies: Raw vs SOCKS5/HTTP, fail-closed, why a CF-only ProxyIP
  causes TLS handshake failures
- ECH: custom domain, Cloudflare toggle, Fetch ECH, client support, verification,
  rotation and limits
- DPI/ISP/website visibility, camouflage and fragment trade-offs
- security checklist
- Free/Paid limits, 1001/1027/1102 handling
- troubleshooting table
- exact verification commands
- what CVS cannot do

The page also shows the current edge host, domain/ECH counts, server count,
main-exit count, fragment profile, QUIC blocking, IP version, Best Ping, DoH
budget and subscription refresh, so the instructions match the live settings.

The small mobile top bar now hides the secondary icons and the unpublished
badge, keeping the title, Publish and Sign out visible without clipping.

## 1.15.0 — 2026-12-03

### New: use a proxy as the main exit, not only a fallback

Each server now has **Use this proxy as the main exit (not just fallback)**.
When checked, every connection goes through the selected Raw ProxyIP, SOCKS5 or
HTTP CONNECT proxy and the destination sees that proxy's IP instead of
Cloudflare. The route fails **closed**: if the proxy is down, the connection
fails instead of silently leaking through Cloudflare.

- Raw ProxyIP carries TLS/443 traffic; SOCKS5 or HTTP CONNECT is the better
  choice for all TCP ports.
- The checkbox is in the server editor next to the ProxyIP selector; the server
  list shows **via proxy**.
- The panel warns when a Raw ProxyIP is forced as the main exit.

This changes the exit IP, not the front door: V2RayNG still connects to the
Cloudflare Worker, and Cloudflare can still see the connection metadata. Google
and other sites will see the proxy's IP, but cookies/accounts/fingerprints can
still identify you.

## 1.14.1 — 2026-12-03

### Added: choose many Cloudflare IPs inside the server editor

The **Where should V2rayNG connect?** area now has a **Cloudflare IPs in this
config** picker with **Select all** and **Clear**. Checked IPs are stored on the
server (`address.values`) and emitted as separate outbounds in that server's
Best Ping profile, all sharing the same path and UUID. Empty means Automatic /
domain nodes keep racing every saved clean IP; IP-mode servers use their own
address unless you select more.

The per-config variant limit is 128 selected IPs; the total generated variants
are capped at 256.

## 1.14.0 — 2026-12-03

### New: Donate page

The panel now has a Donate page with all of the builder's crypto wallets,
copy buttons, a copy-all action, the builder credit, and the contact email.
The same list is in `DONATIONS.md`. Only the matching asset on the matching
network should be sent.

### Changed: English only

The Persian translation, the language switch, RTL bootstrapping and the
`i18n/fa.json` asset were removed. The panel is English only; the UI gate and
tests now fail if a Persian/RTL translation is added back. Documentation and the
visual check script were updated to match.

### Fixed: an IP list was created behind your back

Saving a server with a custom Cloudflare IP used to create or append to a list
named “My Cloudflare IPs”. That automatic write is gone. The IP list form now
has an explicit “Add to” selector: choose an existing list to append, or choose
“Create a new list” and name it. No list is created when you save a server.

### Improved: many Cloudflare IPs in one setup

- The server matrix de-duplicates IPs across lists, has a **Select all IPs**
  action, and raises the per-run limit from 32 to 128 servers.
- The matrix text now explains that the generated **Best Ping** profile carries
  every generated server, so one import can race all of the IPs.
- The IP form accepts up to 256 addresses per list.

## 1.13.3 — 2026-12-03

### Fixed: deleting a server left live tunnels running

Deleting or disabling a server removed the route from `edge:config`, so new
connections failed, but established WebSockets kept relaying. The panel tried
to close them by listing the session hub and calling `/hub/kill` once per
session. That was fragile: one failed call aborted the loop, a long session list
could hit a subrequest limit, hidden sessions were never listed, and a
concurrent `/hub/touch` could overwrite the kill flag.

The revocation path is now deterministic:

- The hub has a single `POST /hub/kill-paths` call that marks every session on
  the revoked paths (including hidden ones) and returns the count. The panel uses
  it, with the old per-session loop only as a compatibility fallback.
- A `kill:<id>` marker is written next to the session record, so a concurrent
  traffic update can no longer erase the kill signal. `list`, `status` and
  `touch` all honour it.
- Every edge relay checks its own route against `edge:config` every 5 seconds
  and closes with `1000` when the route is gone. This works even if the session
  hub is unavailable or live-session visibility is off.
- Saving state now revokes removed routes immediately, even if the separate
  Publish request never arrives (closed tab, network failure, API client).
  Other unpublished edits still stay drafts.
- The delete dialog only reports success after the save; a failed publish shows
  a warning instead of silently leaving the old subscription.

Verified on the live deployment: a TLS 1.3 tunnel through a temporary node was
open, the node was deleted with only the state save (no Publish call), the route
disappeared from `edge:config`, and the tunnel closed with code `1000` within
seconds; `revokedSessions` reported the matching sessions.

## 1.13.2 — 2026-12-03

### Fixed: UDP/53 (DNS through the tunnel) closed with 1011

`apps/edge/src/relay.js` gained a local `createFrameReader()` in 1.13.1 but its
import line still only pulled `DEFAULT_DOH_URL`, `DnsRelay` and
`frameDnsPacket` from `dns-relay.js`. Every UDP/53 frame therefore threw
`ReferenceError: DNS_MIN_PACKET is not defined`, the relay closed the socket
with `1011`, and clients that send DNS through the proxy could not resolve any
hostname. The import now includes `DNS_MIN_PACKET` and `DNS_MAX_FRAME`. The
local end-to-end suite is back to 16/16 (including the 200-query budget and
reconnect checks).

### Fixed: generated client profiles referenced geo categories that do not exist

Every default profile enabled “block malware / phishing / miners”, which emitted
`geosite:malware`, `geosite:phishing` and `geosite:cryptominers`. Neither the
v2fly/Loyalsoldier `geosite.dat` nor the sing-box/Clash rule-set repositories
publish those names, so Xray refused to start and sing-box/Mihomo could not
download the rule sets — **no server in the profile worked**. The China bypass
also used `category-cn` (the real name is `cn`) and adult filtering used `porn`
(the real name is `category-porn`).

- Malware/phishing/miner toggles now use the published community ad/abuse list
  (`category-ads-all`) instead of names that do not exist; the panel says so.
- China uses `cn`; adult content uses `category-porn`; duplicates are removed.
- The sing-box profile now targets 1.11+ (verified with 1.13.x): the legacy
  `sniff`/`inet4_address` inbound fields are gone, `action: sniff` is a route
  rule, and HTTPS DNS servers have a local bootstrap resolver.
- sing-box early data no longer appends `?ed=` to the WebSocket path (sing-box
  escapes it and the edge answered 404). It uses `max_early_data` and the
  `Sec-WebSocket-Protocol` header.
- Clash profiles enable `geodata-mode` and use `cn` for China.

Verified with the real clients: Xray 26.3.27 starts the generated profile and
returns `200` for `example.com`, `204` for `google.com/generate_204`; sing-box
1.13.11 starts the generated profile, downloads its rule sets and returns the
same results.

## 1.13.1 — 2026-12-02

### Fixed: the edge could not be started at all (`error code: 1101`)

1.13.0 removed `nodejs_compat`, which was one cause of the startup failure but
not the only one. Two further causes were found by bisecting the bundle against
the live runtime, because the runtime reports nothing: no `wrangler tail`
events, no invocation in analytics, and the deployment still reports success.

1. **Edge-side Trojan support broke instantiation.** Any build that retained
   `packages/shared/src/trojan.js` (the SHA-224 tables plus the Trojan parser)
   answered `1101` on every request, while the identical build without it
   served normally. The edge now handles VLESS only; the panel warns when a
   Trojan node is saved. `packages/shared/src/trojan.js` is unchanged for the
   panel and its tests.
2. **`TypedArray.from` in the edge graph also broke instantiation.** Replacing
   `Uint32Array.from(H224)` and `Uint8Array.from(...)` with plain constructors
   was the difference between a dead and a working Worker. The edge graph is
   now free of `TypedArray.from`.

### Fixed: a long-lived Worker name could stay broken

`atlas-…` answered `1101` even after the fixed bundle was deployed, while the
same bundle served `200` under a new name. The script's version record was
stuck. Deleting the Worker (same name, re-deployed immediately) cleared it.

### Notes

- A freshly deployed `workers.dev` hostname can answer `1042`/`1101` for up to
  ~3 minutes while the new version propagates. `bash install.sh --doctor` and
  the installer's probe now tolerate that window.
- Verified end to end: the live Worker completes a TLS 1.3 handshake to
  `example.com` through the tunnel (`HTTP/1.1 200 OK`), and answers
  `101 Switching Protocols` through the clean IP from the generated link.

## 1.13.0 — 2026-12-02

### Fixed: every request to the edge returned `1101`

The edge was the **only** Worker with `compatibility_flags = ["nodejs_compat"]`.
Wrangler then injects the `@cloudflare/unenv-preset` polyfill, which runs this
at module scope:

```js
globalThis.performance = performance;
```

On the current production runtime that assignment throws in strict mode, so the
bundle failed at startup and **every** request answered `500 error code: 1101`.
The edge uses no Node built-ins, so the flag is gone. The bundle drops from
69.8 KiB to 64.5 KiB and contains no `unenv` code. Local e2e still passes 16/16.

> Existing installs must redeploy the edge:
> `git pull --ff-only && bash install.sh --mode update --yes`.

### Fixed: a deleted or disabled server kept working

Two reasons: an established WebSocket is never closed by a config change, and the
edge cached the config for 30 s.

- Publishing now compares the previous and next config, and **closes live
  sessions whose path disappeared** through the session hub.
- The config cache is **10 s**, so a new connection sees the removal quickly.
- The delete dialog says that live connections will be closed.

### New: `bash install.sh --doctor`

Read-only diagnosis: resolves the edge/panel/DNS hostnames, checks whether they
really point at Cloudflare or at a filtered/poisoned resolver, probes each
Worker, reads the panel state and lists any **clean IP that is not a Cloudflare
address** (a client connecting to one can never reach the Worker), and prints the
exact `wrangler tail` command when a Worker throws.

### Hardened

- The edge never returns an opaque 1101 again: a config read/parse failure
  answers `config-unavailable: <reason>` (503), an unexpected exception answers
  `worker-error` (500) with a log line.
- Non-Cloudflare clean IPs are now a validation warning, shown as a panel banner
  and a toast (`159.246.55.127` was one of them).
- The installer never deploys a second Worker for a runtime error; only a failed
  `wrangler deploy` retries a name.
- 113 unit tests.

## 1.12.3 — 2026-12-01

- **Restricted networks no longer abort the installer.** `cfApi` now catches
  fetch errors and timeouts (8 s) and returns null, so listing Workers is
  optional instead of fatal. Previously a blocked `api.cloudflare.com` stopped
  the run with `✗ fetch failed` right after the version check.
- A **404 from the panel** immediately after deploy is treated like the edge's
  propagation window: it retries and reports "deployed; its URL did not answer
  yet" instead of "unhealthy".
- Verified with a clean clone plus a stubbed Wrangler: full `--quick` install
  exits 0, a rerun keeps the same edge and panel, and the flow test covers both.

## 1.12.2 — 2026-12-01

- **Fixed a crash introduced in 1.12.1**: the new edge helper called
  `newEdgeName`, which only existed inside `main`, so `--quick` stopped with
  `newEdgeName is not defined` after deploying the hub and DNS Worker. The
  helper now receives the name generator explicitly.
- Added `tests/installer-flow.test.js`: a stubbed Wrangler runs the full
  `--quick` install and a rerun, and asserts that exactly **one** edge is
  deployed, that an unanswered hostname does not abort, and that the rerun
  keeps the same edge and panel. This would have caught both the crash and the
  orphaned-Worker behaviour.
- The panel probe now retries and reports "deployed, URL did not answer yet"
  instead of "unhealthy".
- `CVS_STATE_DIR` keeps the install registry outside the checkout for tests.

## 1.12.1 — 2026-12-01

### The installer no longer rejects a healthy deployment

A fresh `workers.dev` hostname can answer with Cloudflare's own 404 for up to a
minute before its route exists. The installer probed once after 2.5 s, called
that "unhealthy", deployed a second Worker under a new name, and then aborted —
leaving an orphaned KV, DNS Worker and two edges behind.

- The probe now retries for ~20 s (`CVS_HEALTH_ATTEMPTS`, `CVS_HEALTH_DELAY_MS`)
  and classifies the response: cover page, the Worker's own 404 marker,
  Cloudflare's propagating 404, a Worker error, or an unreachable host.
- A propagation/unreachable result **no longer aborts** and no longer triggers a
  second Worker name; only a Worker-level failure does. `--strict-health` keeps
  the old "stop when it does not answer" behaviour.
- The registry is written as soon as the KV exists and after every successful
  edge/panel deploy, so a later failure cannot orphan resources.
- When the hostname still does not answer, the installer prints an actionable
  diagnosis (enable the workers.dev subdomain, attach a custom domain, check
  logs) and continues, because Wrangler already deployed the Worker.
- At the end it lists Workers that look like leftovers from earlier attempts so
  they can be deleted in the dashboard.
- New `packages/shared/src/health.js` with tests; 108 unit tests.

### If you hit the old failure

```bash
git pull --ff-only
bash install.sh --quick
```

It reuses the existing `CVS_KV` namespace and finishes the install. Delete the
extra Workers the old run created (the installer lists them at the end).

## 1.12.0 — 2026-12-01

### One-command install

- `bash install.sh --quick` is fully non-interactive: it updates an existing
  installation or creates one, never writes the password to disk, and prints the
  panel URL once. `quick-install.sh` clones into `./CVS` and runs it.
- New [`docs/QUICKSTART.md`](docs/QUICKSTART.md) with requirements, output and
  troubleshooting.

### Repository standards and supply chain

- New `SECURITY.md` (private reporting, scope, SLA, safe harbour, operator
  hardening), `CODE_OF_CONDUCT.md`, expanded `CONTRIBUTING.md`, issue forms,
  pull-request template, and `CITATION.cff`.
- SPDX `MIT` headers on all 51 source files; `LICENSE` names the copyright
  holder explicitly.
- OpenSSF **Scorecard** workflow plus the existing CodeQL, dependency review and
  Dependabot (grouped, with Wrangler pinned deliberately).
- CI now runs `node scripts/verify.mjs` and uploads the evidence artifact.
- Every GitHub Action is pinned by commit SHA; CodeQL write scope moved to its
  job; repository settings enabled secret scanning, push protection, Dependabot,
  private vulnerability reporting and branch protection with required checks.
- OpenSSF Scorecard: **5.9/10** on a new solo repository, with 8 checks at
  10/10 (pinned dependencies, SAST, token permissions, vulnerabilities, licence,
  dangerous workflow, binary artifacts, dependency updates). The remaining low
  scores are structural (no second reviewer, no signed release binaries, repo
  younger than 90 days) and are documented rather than gamed.

### Proof

- New `scripts/verify.mjs` (`--full` for bundles and the edge e2e) writes
  `docs/verification/latest.json` and prints a pass/fail table.
- New [`docs/VERIFICATION.md`](docs/VERIFICATION.md) with real output: 106 unit
  tests, 6/6 verification steps, 16/16 edge checks, 27 browser screenshots,
  bundle sizes and the asset budget.

### Documentation

- [`docs/WHY-CVS.md`](docs/WHY-CVS.md): what the project does, who needs it, and
  an honest comparison against Worker-panel projects, a VPS with Reality and
  commercial VPNs.
- README gains badges, a "why", the comparison table and the verification path.

### Upgrade

```bash
git pull --ff-only
bash install.sh --quick
```

No data migration.

## 1.11.0 — 2026-12-01

### Panel redesign (zero build, zero runtime dependency)

- **Design system**: `styles.css` rebuilt on tokens (colour, type, 4 px spacing, radius, elevation, motion, z-index) with logical properties throughout. Dark and light themes, `prefers-color-scheme` support, and a new **Effects** level (Full / Balanced / Light) that is auto-selected from device memory and Save-Data and removes blur, shadows and motion on weak phones.
- **Shell**: sticky top bar, collapsible sidebar, bottom tab bar and slide-over drawer on phones, skip link, focus management on navigation, connection-lost banner.
- **Command palette** (Ctrl/Cmd+K) with keyboard navigation, and copy-ready shortcuts.
- **i18n**: English + Persian, RTL layout, language switch in the top bar and in Setup, locale-aware dates and numbers (Persian digits), `dir`/`lang` applied before first paint.
- **Accessibility**: labelled icon buttons, ARIA landmarks, `aria-current`, live-region toasts, 44 px touch targets on mobile, visible focus rings, reduced-motion support.
- **Screens**: login (neutral title, password reveal), dashboard (health card, quick actions), link page (QR + per-format actions), users/nodes/settings/addresses/sessions/audit/FAQ restyled without changing behaviour.
- **Security**: CSP kept and extended (`object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'none'`, `form-action 'self'`, no inline scripts), `Permissions-Policy` and COOP headers, versioned assets cached `immutable`, everything else `no-store`, neutral browser title.
- **Developer checks**: `scripts/check-ui.mjs` fails the build on colour literals outside tokens, unknown classes, remote assets, inline handlers or missing translations; `scripts/ui-check.mjs` drives real Chrome, captures 27 screenshots into `docs/screens/` and fails on console errors, CSP violations, overflow, contrast or touch-target regressions.
- The panel now returns an empty session/usage payload instead of `503` when the session hub is not deployed, so local previews have no console noise.

### Upgrade

`git pull --ff-only` then `bash install.sh --mode update --yes`. The redesign ships as static files; no data migration is needed. Open the panel once and pick **Setup → Appearance** if you want a specific theme, language or effects level.

## 1.10.1 — 2026-12-01

- Added the **Smart Fragment** config: one Xray profile that races ~20 fragment
  length/interval values against the same server through the observatory and
  keeps the fastest with leastPing. Included whenever a fragment profile is on.
- 100 unit tests.

## 1.10.0 — 2026-12-01

### Many configs from one setup (clean-room, from public specs)

- `/sub/<token>?format=xray` now returns a **JSON array of complete Xray configs**, each with `remarks`, so v2rayN / v2rayNG / MahsaNG / Streisand import many ready profiles from one URL. `format=xray-single` keeps the previous single-config shape.
- Every config carries `version.min`, `policy` (connIdle 300, handshake 4, stats), `stats`, a `direct` freedom outbound with `domainStrategy: UseIP`, a `block` blackhole that answers HTTP, a `dns-out` hijack outbound, `routing.domainStrategy: IPIfNonMatch`, and `sockopt.happyEyeballs` (250 ms, interleave 2, max 4).
- Configs are generated for the Worker address, every saved clean IP, each configured client port, IPv4/IPv6, plus a **Best Ping** config (observatory + leastPing, 10–90 s probe) and **chain variants** next to the originals.
- sing-box and Clash profiles now include every variant and the same routing/DNS model.

### Routing and DNS parity

- Domestic bypass (Iran / China / Russia), LAN/private direct, ad/malware/phishing/adult/miner/QUIC blocking, configurable anti-sanction DoH with a direct rule, custom bypass/block/sanction rules (domain, `full:`, `keyword:`, `regexp:`, CIDR), optional local resolver for bypass domains, Fake DNS (Clash, off by default) and IPv6 on/off.
- Emitted in a fixed, documented order per core: Xray (`geosite:`/`geoip:`), sing-box (`rule_set` + `dns.rules`), Clash (`GEOSITE`/`GEOIP` + `nameserver-policy`).

### DPI resistance

- TLS fragment profiles Low / Medium / High / Severe / Custom with validation (length ≤ 500, delay ≤ 30 ms, optional max split), plus a smart-fragment value set for latency racing.
- Direct (“worker-less”) configs: freedom outbound + TLS fragment with Google and Quad9 DoH hosts entries. They survive an exhausted quota or a blocked workers.dev (HTTPS only).
- Extra TLS/HTTP ports per client, ECH server-name override, and existing fingerprint/ALPN controls.
- Camouflage reverse proxy for unknown paths with a reachability test button; the static cover remains the fallback.
- `scripts/check-bundle.mjs` fails the build if a public Worker source contains identifying literals. This is a mitigation, not a guarantee — the protocol itself is visible to Cloudflare.

### Edge and panel

- ProxyIP **pool**: pick a random raw ProxyIP per connection, skip recently failed ones (60 s cooldown), one retry with another member, and a panel “Test all ProxyIPs” page that measures TCP latency from the Worker.
- Panel: routing/DNS and profile-generation sections, client compatibility table, FAQ/troubleshooting page, clean-IP scanner helper download (Linux/macOS/Windows), exit-IP check, settings reset, and settings export.
- New `CLEAN-ROOM.md`: what was read (public docs/specs only), what was written here, and what is deliberately different from the GPL project that inspired the feature list.

### Fixed during this work

- The relay helpers (`concat`, UUID parsing, IPv6 helpers) were restored after a bad refactor; the local e2e suite caught every WebSocket closing with `1011`.

### Tests

- 99 unit tests, including golden checks for the config array, rule order per core, DNS mapping, variants, fragment, serverless configs, custom rules and public-surface literals.
- Local e2e remains 16/16.

## 1.9.0 — 2026-12-01

### Subrequest budget (Free-plan safety)

- The DoH relay now counts subrequests per connection. Default budget is **40** of the Free plan's 50. At the limit it keeps serving cached answers, lets in-flight answers finish, then closes with **1001** so the client reconnects with a fresh allowance.
- DoH queries are forwarded through a **service binding to the DNS Worker** (`DNS_SERVICE`). Service-binding subrequests count against the 1,000/request internal allowance instead of the 50/request external one. If the binding is missing or fails, the relay falls back to one direct fetch.
- The answer cache honours the record TTL inside a 30 s – 1 h band, caches negative answers (NXDOMAIN/NODATA) for 10 s, and de-duplicates identical in-flight queries into one upstream call.
- `Setup → DoH queries per connection` configures the budget (`0` = no guard, for Workers Paid).

### Tunneled DNS never targets Cloudflare

- Xray, sing-box and Clash profiles now use **8.8.8.8 / 9.9.9.9** for DNS that travels through the tunnel. `1.1.1.1`, `1.0.0.1` and `cloudflare-dns.com` are rejected by a new resolver guard (`packages/shared/src/resolvers.js`), because a Worker cannot dial Cloudflare IP ranges. A Cloudflare resolver is still used only for direct bootstrap (resolving the proxy endpoint itself).

### CPU and throughput

- The per-chunk traffic callback is synchronous: one `await` and one promise per relayed chunk removed from the hot path.
- The VLESS/Trojan request bytes are read as a view, the header buffer is bounded, and nothing is logged or JSON-serialised per chunk.
- New `scripts/bench-relay.mjs` micro-benchmark; measured on this machine: VLESS header parse ≈ 3.9 µs for a 4 KiB request, DNS query handling ≈ 2.8 µs, 16 KiB chunk pass-through ≈ 18 ns. The relay's JS cost per MB is dominated by the runtime, not by our code.
- README and panel document Workers Paid limits (`[limits] cpu_ms`, `subrequests`) and Error 1102 symptoms.

### Stability

- New `ConnectionGuard` enforces the rule that a tunnel never needs more than one destination socket plus one fallback attempt, out of the platform's six simultaneous connections.
- Early-data decoding moved to `packages/shared/src/early-data.js` with padding, list and size tests, and verified end to end with a raw WebSocket client (the browser API cannot send `Sec-WebSocket-Protocol` early data).
- Xray profiles set `tcpNoDelay` and a 60 s TCP keepalive for long-lived tunnels.
- Documented that Cloudflare runtime updates can drop long-lived WebSockets (up to 20 minutes grace) and that clients must reconnect.

### Terms and account safety

- README and panel now state that Cloudflare may limit or suspend accounts for undue burden or for getting around usage limits, recommend a separate account and low volume, and link the Developer Platform service-specific terms and subscription agreement without claiming the use is permitted.

### Tests

- 85 unit tests (subrequest budget, cache policy, de-duplication, service-binding fallback, resolver guard, connection guard, early data).
- Local end-to-end suite extended to 15 checks: 200 DNS queries on one connection end with a clean `1001`, reconnect gets a fresh budget, and generated Xray/sing-box/Clash resolvers are never Cloudflare-hosted.

## 1.8.0 — 2026-12-01

### Fixed: Chrome and V2rayNG had no working DNS

- **Edge accepts VLESS/Trojan UDP for destination port 53 only.** DNS messages are reframed as `[2-byte length][packet]`, forwarded to a DoH resolver over HTTPS, and answered in the same framing. Partial frames, 8 KiB bursts, a bounded 8-query in-flight window, a 4 s timeout and a TTL-aware answer cache (256 entries, transaction id rewritten per client) are handled. Nothing is logged.
- **Every other UDP destination closes with 1008** so clients retry over TCP instead of hanging. This is what broke V2rayNG's default UDP DNS in VPN mode.
- **Trojan is now implemented in the edge** (`CONNECT` and `UDP associate` for DNS/53) with a Workers-safe SHA-224. Previously the panel offered Trojan but the edge only spoke VLESS.
- **Xray profile**: `socks` inbound now has `udp: true`; routing answers port 53 from the core's DoH resolver before blocking QUIC (UDP/443) and all other UDP; sniffing uses `routeOnly: false` so the edge resolves the real hostname; the resolver no longer leaks DNS direct, and the edge's own DoH URL is skipped to avoid a loop.
- **sing-box profile**: `sniff` enabled, QUIC/UDP reject rules, optional TUN inbound (opt-in, needs root on desktop).
- **Clash Meta profile**: `sniffer` with pure-IP parsing and destination override, `fake-ip` DNS, `proxy-server-nameserver`, `AND,((NETWORK,UDP),(DST-PORT,443)),REJECT` plus a UDP catch-all.

### Security

- Subscription tokens are compared in constant time against every stored key; tokens must carry at least 128 bits of entropy; `/api/users/rotate` rotates and publishes atomically.
- Expired and disabled users are hidden from the published config and shown as **Expired** in the panel.
- Private, loopback, link-local, metadata and NAT64/IPv4-mapped private destinations are refused by the edge (also re-checked after NAT64 resolution).
- `schema.js` now validates every panel field (titles, ALPN, fingerprint, early data, update interval, cover/404 size, node/user/pool/upstream names and notes, credentials, ECH config, Trojan password, token) and clamps oversized stored values.
- SPA escaping moved to `apps/panel/public/escape.js` with regression tests that fail if a dynamic attribute is not escaped.
- Installer writes the registry, generated TOML files and the optional secrets file with mode `0600`; no password is written to disk unless `--save-secrets`; the Wrangler version is pinned and the binary that runs is verified.
- New Worker names are neutral (`word-<hex>`), and the public cover/404 pages no longer carry the project name.

### Reliability

- Direct dial to a Cloudflare IP is skipped when a ProxyIP/NAT64 fallback exists instead of burning the full timeout; the direct connect timeout is 2.5 s.
- Deleting or unpublishing the edge config takes effect immediately instead of being masked by the 30 s cache.
- Relay traffic is batched in memory (256 KiB or 15 s) before one hub call, not one call per frame.

### Verification

- 68 unit tests, `node --check` on every JS file, and a dependency-free local end-to-end check (`scripts/local-edge-check.mjs`) covering TCP relay, UDP/53, UDP rejection, bad UUID, Trojan and the cover site.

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
