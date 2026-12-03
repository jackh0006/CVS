# VPN profiles in the CVS panel

The panel has a **VPN** page with one-click downloads for full-device VPN
profiles. It is the closest equivalent to WireGuard/OpenVPN while keeping the
traffic path that CVS is built around:

```text
VLESS path: Device → Cloudflare IP:443 + SNI → Worker → main exit → website
WARP path:  Device → Cloudflare WARP endpoint (UDP) → WARP exit → website
```

The panel supports **both**. They are different products:

- **WARP / WireGuard** is a direct Cloudflare WireGuard tunnel. It does not use
  the VPS, the Worker, or the panel main exit. The ISP sees a Cloudflare WARP
  IP (WireGuard UDP, no HTTPS SNI).
- **VLESS / Xray / sing-box / Clash** uses the Cloudflare Worker on 443 with
  the normal SNI and your selected main exit.

## WARP / WireGuard downloads

Open **VPN → Cloudflare WARP / WireGuard**. Press **Generate WARP accounts**
once. The panel registers two free WARP accounts with Cloudflare and stores the
key material in KV. Then download:

| Download | Client | Path |
|---|---|---|
| `cvs-warp-wireguard-conf.zip` | WireGuard app | Direct WARP. One `.conf` per endpoint. |
| `cvs-warp-pro-amnezia-conf.zip` | AmneziaVPN, WG Tunnel | WARP with AmneziaWG noise (`Jc`, `Jmin`, `Jmax`, `S1`, `S2`, `H1`–`H4`). |
| `cvs-warp-singbox.json` | sing-box, Hiddify, NekoBox | Direct WARP, TUN/VPN mode, best endpoint. |
| `cvs-warp-wow-singbox.json` | sing-box, Hiddify, NekoBox | WARP-on-WARP using the second WARP account. |
| `cvs-warp-exit-singbox.json` | sing-box, Hiddify, NekoBox | WARP transport → selected HTTP/SOCKS5 proxy exit. |
| `cvs-warp-wow-exit-singbox.json` | sing-box, Hiddify, NekoBox | WARP-on-WARP → selected proxy exit. |

The proxy-exit profiles are **TCP-only**. HTTP CONNECT cannot carry UDP, and
the generated profile blocks QUIC/UDP so applications fall back to TCP. The
standard WireGuard app cannot chain to an HTTP/SOCKS proxy; those profiles are
for sing-box/Hiddify/NekoBox only.

### Verified WARP paths

The generated profiles were tested on a real VPS that allows WARP:

- Direct WARP: exit `104.28.197.9`, Google `204`.
- WARP → HTTP proxy (`136.148.77.245`): exit `136.148.77.245`, Google `204`.
- WARP → SOCKS5 proxy (`160.202.132.156`): exit `160.202.132.156`, Google `204`.
- WARP-on-WARP and WoW + HTTP exit: Google `204`.

Some ISPs block plain WARP. Use **Warp Pro / AmneziaWG**, or WARP-on-WARP, or
a scanned WARP endpoint that your ISP allows.

## Which clients work through Cloudflare?

| Client | Through Cloudflare? | Why |
|---|---|---|
| **WireGuard app** | WARP direct only | WireGuard is UDP-only. It cannot carry VLESS through the Worker, but it can connect directly to Cloudflare WARP. |
| **OpenVPN Connect** | No | OpenVPN is not HTTPS. Cloudflare’s orange-cloud proxy only forwards HTTP/HTTPS/WebSocket. |
| **sing-box / Hiddify / NekoBox** | Yes | Uses the VLESS subscription with SNI, or the WARP profiles, in TUN/VPN mode. |
| **Xray / v2rayNG / v2rayN** | Yes | Uses the VLESS subscription or Xray JSON profile. |
| **Clash / Mihomo** | Yes | Uses the generated Clash YAML profile. |

A real `.conf` (WireGuard) or `.ovpn` (OpenVPN) file must point at a server IP.
The ISP would then see that VPS IP, not Cloudflare. That defeats the CVS design.
The only Cloudflare product that can forward raw TCP/UDP for stock
WireGuard/OpenVPN clients is **Cloudflare Spectrum**, a paid Enterprise add-on;
even then, WireGuard has no SNI and the behavior is not the same as the CDN
setup.

## Use the downloads

1. Open the panel.
2. Go to **VPN**.
3. Choose the subscription user if there is more than one.
4. Download the profile:

| Download | Client | Notes |
|---|---|---|
| `cvs-singbox.json` | sing-box, Hiddify, NekoBox | Recommended; full-device TUN/VPN mode. |
| `cvs-xray.json` | v2rayNG, v2rayN, MahsaNG, Streisand | JSON array of complete configs. |
| `cvs-xray-single.json` | older Xray importers | Single complete config. |
| `cvs-clash.yaml` | Clash Meta / Mihomo | YAML profile. |
| `cvs-vless.txt` | any VLESS client | Plain share links. |

5. Import the file into the client.
6. Turn on **TUN / VPN mode** so all apps use the tunnel.
7. Connect. The client reaches Cloudflare on 443 with the normal SNI, then the
   Worker relays to the selected **main exit**.

## Security notes

- The download endpoints require panel authentication and are served with
  `cache-control: no-store`.
- Profiles contain the same UUIDs/tokens as the subscription link. Treat them
  like passwords.
- The panel only offers profiles for active, non-expired users.
- The files are generated from the same state as the subscription; changing a
  server, user or main exit and pressing **Publish** updates the downloads.
- Do not publish the profile files or the subscription link publicly.

## Why this is the best available option

- **Encrypted:** TLS 1.3/1.2 outer transport to Cloudflare; the destination TLS
  stays end-to-end.
- **Hidden:** the ISP sees Cloudflare on 443 with the normal SNI, not the VPS.
- **Stable:** TCP/WebSocket through Cloudflare’s network; no direct VPS port to
  block.
- **Fast:** one Cloudflare hop, then the selected main exit.
- **Normal-looking:** ordinary HTTPS on 443, not a custom VPN port.

If you specifically need the official WireGuard/OpenVPN apps, the only options
are a direct VPS endpoint (ISP sees the VPS IP) or Cloudflare Spectrum (paid).
