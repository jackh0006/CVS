# Real-device matrix

Everything below uses the panel's own output. Run it from the phone, on the
real carrier, with Wi-Fi off. Replace `EDGE` with your edge host and
`DOH` with the DoH URL the panel shows (`https://EDGE/dns-query`).

Pre-flight (one minute):

1. Panel → **Publish**; wait ~30 seconds for KV to propagate.
2. Panel → **Your V2rayNG link** → **Copy subscription**.
3. On the phone, set **Android → Network & Internet → Private DNS = Off**.
4. Uninstall/clear data for the client you are testing so nothing is cached.

---

## 0. Choose the file

| Client | Import this |
|---|---|
| v2rayNG, v2rayN, MahsaNG, Streisand | `/sub/<token>?format=xray` (JSON **array**; pick one entry by `remarks`) |
| sing-box, Karing, Hiddify, NekoBox, husi | `/sub/<token>?format=singbox` |
| Mihomo, Clash Verge Rev, FlClash, Stash | `/sub/<token>?format=clash` |
| Anything else | base64 subscription or a single `vless://` link |

The array includes Best Ping (least latency across all entries) and, when a chain proxy is configured, an extra `· chain` variant for each entry.

## 1. V2rayNG + Xray JSON (VPN mode) — the recommended path

1. Panel → **Download Android VPN-ready Xray JSON**.
2. V2rayNG → **+** → **Import config from file** → pick the JSON.
3. Long-press the profile → **Set as active**.
4. V2rayNG settings: **Core = Xray**, **Mode = VPN** (not Proxy only), **Routing = Global/Proxy**, **Block UDP 443 = On**.
5. Connect and accept Android's VPN prompt.

Expected, in order:

| Step | Command / action | Expected |
|---|---|---|
| 1 | Chrome incognito → `https://www.google.com` | Loads in a few seconds, no certificate warning |
| 2 | Chrome incognito → `https://github.com` | Loads, avatar/images render |
| 3 | Chrome incognito → `https://www.wikipedia.org` (a fresh name) | Loads — proves DNS works for a name that was not cached |
| 4 | Chrome incognito → `https://example.com` | **Fails** unless a ProxyIP/NAT64 is configured. Expected, not a bug |
| 5 | Chrome → `chrome://net-internals/#dns` → clear host cache, reload a site | Site loads; no long stall |
| 6 | Chrome → `chrome://net-internals/#events`, filter `QUIC` | QUIC attempts are rejected, the request continues on TCP/TLS within ~1 s |
| 7 | DNS leak test: `https://www.dnsleaktest.com` (extended test) | Resolver is your VPS/DoH provider or Cloudflare — **not** your ISP. With the Xray profile DNS is resolved by the core through DoH |
| 8 | Telegram: send a text message | Delivered |
| 9 | Telegram: send a 10 MB photo/video | Uploads; check the panel's **Daily relay usage** grows |
| 10 | 5-minute download: `https://speed.cloudflare.com/__down?bytes=2000000000` in Chrome | Stays connected; no `ERR_CONNECTION_RESET`. On the Free plan watch for `1102` (CPU) in the panel/Cloudflare dashboard |
| 11 | V2rayNG → **Test real delay** on the profile | A number in ms, not "timeout" |

If 1–3 fail but Telegram works, DNS is still broken: confirm V2rayNG **Block UDP 443 = On**, Remote DNS set to `DOH`, and that the profile you imported is the **new** one.

---

## 2. V2rayNG + plain link, default settings

This is the path that used to fail. It must now work **without touching any
V2rayNG DNS setting**, because the edge answers UDP/53 through DoH.

1. V2rayNG → **Subscription settings → +** → paste the subscription URL → **Update**.
2. Import the single link instead if you prefer: **+ → Import config from clipboard**.
3. Leave everything at defaults. Set only **Core = Xray**, **Mode = VPN**.
4. Connect.

Expected: the same table as section 1, steps 1–3, 8–10. Differences to expect:

- **Remote DNS** in V2rayNG may still say `1.1.1.1`. That is fine: UDP/53 now reaches the edge and is answered via DoH.
- If you open `chrome://net-internals/#events`, QUIC attempts will be closed by the client after the edge refuses UDP/443. Chrome retries on TCP; the page still loads within about a second.
- The panel's **Sessions** page (if enabled) shows the connection as a single live session.

If it fails: capture V2rayNG's log (**three-dot menu → View log**). A healthy
startup shows the profile imported and `tunnel started`; DNS failures appear as
`failed to exchange` / `timeout` on `1.1.1.1:53`.

---

## 3. Karing (sing-box core)

1. Karing → **Profiles → + → Import from clipboard** (subscription URL) → **Update**.
2. Select the profile, tap **Connect**, accept the VPN prompt.
3. Karing resolves DNS itself with DoH and rejects QUIC. No extra setting is required.

Expected: section 1, steps 1–3, 8–10. Karing's **Connections** tab should show
`tcp` connections only; `udp` entries are rejected by the profile's rules.

Optional: Panel → **Setup → TUN inbound in sing-box / Clash profiles** if you
generate a sing-box profile for a client that does not create its own TUN
device. It is off by default because TUN needs root on desktop.

---

## 4. Desktop (proxy mode)

1. Import `/sub/<token>?format=xray` (or `?format=singbox`, `?format=clash`) into the matching core.
2. Point the browser/system proxy at `127.0.0.1:10808` (SOCKS) or `127.0.0.1:10809` (HTTP); Clash uses `7890`.

Expected: the same sites load; `udp`/QUIC is rejected, so Chrome falls back to TCP. Local DNS listens on `127.0.0.1:1053` when enabled.

---

## Heavy-DNS behaviour (Free plan)

Under a burst of new names, the edge may close the tunnel with code **1001**
after its subrequest budget is spent (default 40). This is by design: cached
answers keep working, the client reconnects immediately, and the next
connection has a fresh budget. What you should see:

| Observation | Meaning |
|---|---|
| Client reconnects within a second, browsing continues | budget guard worked |
| Answers for names already resolved keep working | cache |
| Repeated 1001 every few seconds | raise **Setup → DoH queries per connection** or use Workers Paid (`0` = no guard) |
| No reconnect at all | the client's reconnect setting is off; enable "reconnect" / auto-connect |

## Failure triage

| Symptom | Most likely cause | Fix |
|---|---|---|
| Nothing loads, client says connected | Wrong SNI/Host or path | Panel → Servers → Link; re-import |
| Telegram works, Chrome does not | UDP DNS was blocked client-side or an old profile | Re-import the 1.8.0 profile; unblock UDP/53 if you block UDP |
| Loads hang ~10 s then work | QUIC not blocked | Enable **Block UDP 443**; re-import the Xray JSON |
| `example.com` fails, everything else works | It is Cloudflare-hosted | Add a Raw ProxyIP/NAT64, or ignore |
| Cloudflare `1102` | Free-plan CPU | Reduce throughput, disable Fragment/ECH on high-volume nodes, or upgrade |
| Subscription 404 | Token rotated/expired, user disabled, or not published | Panel → Users (check **Expired**), then Publish |
| Edge serves an old config | KV propagation | Wait 30 s and publish again |
| “Geo asset missing” in the client | stale geo database | Update geo files in the app (v2rayNG → Settings → Geo asset files) |
| Only AI/dev sites fail | sanction list needs a resolver | Enable sanction bypass + anti-sanction DoH, add a clean ProxyIP |
| Sites hang on the first load only | fragment too aggressive | Lower the fragment profile (Medium → Low) |
| Client disconnects and reconnects every few minutes | Cloudflare runtime update (up to 20 min grace) or the DoH budget | Normal; verify auto-reconnect. Raise the DoH budget on Paid |
| `1102` in a long download | CPU limit (10 ms Free) | Lower throughput, or Workers Paid with `[limits] cpu_ms` |
