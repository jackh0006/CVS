# VPN profiles in the CVS panel

The panel has a **VPN** page with one-click downloads for full-device VPN
profiles. It is the closest equivalent to WireGuard/OpenVPN while keeping the
traffic path that CVS is built around:

```text
Device → Cloudflare IP:443 + SNI → Worker → main exit → website
```

## Which clients work through Cloudflare?

| Client | Through Cloudflare? | Why |
|---|---|---|
| **WireGuard app** | No | WireGuard is UDP-only. Cloudflare Workers/CDN do not accept inbound WireGuard UDP. |
| **OpenVPN Connect** | No | OpenVPN is not HTTPS. Cloudflare’s orange-cloud proxy only forwards HTTP/HTTPS/WebSocket. |
| **sing-box / Hiddify / NekoBox** | Yes | Uses the VLESS subscription over Cloudflare 443 with SNI and can run in TUN/VPN mode. |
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
