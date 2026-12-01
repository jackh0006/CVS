# Compatibility

## Generated formats

| Format | Endpoint | Notes |
|---|---|---|
| Base64 VLESS/Trojan list | `/sub/<token>` | Default. v2rayNG, v2rayN, NekoBox, Hiddify |
| Raw VLESS/Trojan list | `/sub/<token>?format=raw` | Same links, no base64 |
| Clash Meta / Mihomo | `/sub/<token>?format=clash` | Full config with mixed listener, fake-ip DNS, sniffer, QUIC/UDP reject, optional TUN |
| sing-box | `/sub/<token>?format=singbox` | Full config with mixed listener, DoH, sniffing, UDP/QUIC reject, optional TUN |
| Xray JSON **array** | `/sub/<token>?format=xray` | Array of complete configs with `remarks`: every variant, Best Ping, chain variants and direct fragment configs. v2rayN / v2rayNG / MahsaNG / Streisand |
| Xray JSON (single) | `/sub/<token>?format=xray-single` | One complete config, the previous behaviour, for importers that reject arrays |

## Protocol matrix

| Feature | v2rayNG | v2rayN | sing-box | Clash Meta | Xray | Streisand/Shadowrocket |
|---|---|---|---|---|---|---|
| VLESS + WS + TLS | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Trojan + WS + TLS | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Early data (`?ed=<bytes>`) | ✓ | ✓ | ✓ (`max_early_data`) | ✓ (`max-early-data`) | ✓ | varies |
| uTLS `chrome` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| ECH | recent versions | recent versions | ✓ (auto DNS or config) | ✓ (`ech-opts`) | ✓ (`echConfigList`) | varies |
| Fragment | client UI | client UI | ✓ (`tls.fragment`) | not emitted | client UI | varies |
| Mux | unsupported | unsupported | disabled | disabled | disabled | disabled |
| DNS over UDP/53 | ✓ (edge → DoH) | ✓ (edge → DoH) | ✓ (core DoH) | ✓ (core DoH) | ✓ (core DoH) | ✓ (edge → DoH) |
| Other UDP (QUIC, etc.) | rejected | rejected | rejected | rejected | rejected | rejected |

**Important:** CVS does not implement Xray's smux. Do not enable mux; generated configs set `multiplex: false` / `mux` off. If a client enables mux, the server will treat the multiplexed stream as a normal TCP destination and the connection will fail.

Early data uses the `Sec-WebSocket-Protocol` header (Xray's `base64.RawURLEncoding`). The edge decodes it before the first frame. If a client sends no early data, the normal first-frame path is used.

## DNS (this is what made "Chrome fails" happen)

A Worker has **no UDP socket**. The edge therefore:

1. accepts a UDP associate (`VLESS` command `2`, `Trojan` command `3`) **only when the destination port is 53**,
2. reads `[2-byte big-endian length][DNS message]` frames (split across WebSocket messages is fine),
3. POSTs each message to the configured DoH resolver (`settings.dohUrl`, default `https://cloudflare-dns.com/dns-query`),
4. replies with `[2-byte length][answer]` after the one-time VLESS response header `00 00`.

Limits: 4 KiB per DNS message, 8 in-flight queries, 4 s timeout, 32 queued replies per connection, TTL-aware cache (256 entries). Anything that is not DNS/53 closes with `1008`.

That makes a **plain link with default client settings** resolve names. The generated Xray profile additionally answers port 53 in the core, so it does not even need the tunnel for DNS.

## Routing and DNS model

Every core gets the same rule order (tests assert it):

1. DNS inbound and port 53 → the core's DNS engine.
2. The configured local resolver for bypass domains (when enabled), dialed direct.
3. Private / loopback destinations → direct.
4. Block lists: ads, malware, phishing, adult, miners (geo assets) + custom block rules.
5. Domestic bypass: Iran / China / Russia (geo assets) + custom bypass rules → direct.
6. Sanction bypass: AI / dev domains → anti-sanction DoH, then direct.
7. QUIC (`udp/443`) and other UDP → rejected (unless UDP is deliberately allowed).
8. Final → proxy, or the Best Ping balancer.

Per core: Xray uses `geosite:`/`geoip:` entries, sing-box uses remote `.srs` `rule_set`s plus `dns.rules`, Clash uses `GEOSITE`/`GEOIP` plus `nameserver-policy`. Stale geo assets are the usual reason a client refuses a profile: update them in the app once, online.

## Fragment, ports and serverless

| Option | Values | Notes |
|---|---|---|
| Fragment profile | off / low / medium / high / severe / custom | length ≤ 500, delay ≤ 30 ms, `tlshello` or `1-3`, optional max split |
| Client ports | 443, 8443, 2053, 2083, 2087, 2096 (TLS) | one config per port |
| Direct fragment configs | on by default | freedom outbound, no Worker; **HTTPS only** |
| Camouflage | any public https site | unknown paths are reverse-proxied; static cover remains the fallback |

## Platform limits that shape the profiles

| Limit (Free) | Effect on CVS | Handling |
|---|---|---|
| 50 subrequests/request | one uncached DoH query = one subrequest | budget of 40 per connection, cache, de-duplication, clean `1001` close and reconnect |
| 1,000 subrequests to internal services | service-binding DoH calls | DNS Worker service binding (`DNS_SERVICE`), used automatically when present |
| 10 ms CPU | sustained large downloads | Paid plan or lower throughput; `1102` means CPU |
| 6 simultaneous connections | destination + fallback | `ConnectionGuard`: one tunnel socket plus at most one fallback attempt |
| TCP only | no QUIC/UDP | DNS/53 via DoH; everything else rejected so clients fall back |

### DNS resolver rule

DNS that travels **through the tunnel** must not be Cloudflare-hosted, because a
Worker cannot dial Cloudflare IP ranges. Generated profiles use:

| Profile | Tunneled resolver | Bootstrap (direct) |
|---|---|---|
| Xray | `https://8.8.8.8/dns-query`, `https://9.9.9.9/dns-query` | none needed (IP literals) |
| sing-box | `8.8.8.8:443` (`tag: remote`) | `1.1.1.1` for the proxy endpoint only |
| Clash Meta | `nameserver: https://8.8.8.8/dns-query` | `default-nameserver` / `proxy-server-nameserver` = `1.1.1.1` |
| Plain link | edge UDP/53 → edge DoH | client resolves the edge with its own DNS |

A custom **Remote DNS** is used only when it is HTTPS, is not the edge itself,
and is not Cloudflare-hosted. Otherwise it is skipped (the panel keeps it for
direct client use, such as Chrome's secure DNS).

## Ports

- TLS: `443, 8443, 2053, 2083, 2087, 2096`
- Plain HTTP: `80, 8080, 8880, 2052, 2082, 2086, 2095` (not stealthy; avoid)
- 443 is the default for a reason. Other ports are fallbacks for networks that block 443.

## ECH notes

- Cloudflare enables ECH by default on Free zones.
- The client must fetch the HTTPS RR (type 65) or have the `ech=` config embedded.
- Use DoH, otherwise the DNS query leaks the domain.
- Some networks block ECH or `cloudflare-ech.com`; keep a non-ECH node.
- ECH does nothing on `workers.dev`, because there is no zone/HTTPS RR to attach it to.

## Destination compatibility

| Destination | Works directly? | Fix |
|---|---|---|
| Ordinary public IPv4/IPv6 host | yes | — |
| Host behind Cloudflare | no (direct Worker socket) | Raw ProxyIP fallback, NAT64, or a real SOCKS5/HTTP relay |
| Private/loopback/link-local/metadata IP | no (blocked by design, close 1008) | Not supported; use a local client |
| Port 25 | no | — |
| UDP/QUIC | no | Generated profiles reject UDP/443 and other UDP so browsers fall back to TCP |
| UDP/53 DNS | yes, through DoH | Plain links work; Xray also answers port 53 in the core |

## Client notes

| Client | Note |
|---|---|
| **V2rayNG (plain link)** | Default settings work: UDP/53 is answered by the edge. Keep **Core: Xray**, **Mode: VPN**, **Block UDP 443** on. |
| **V2rayNG (Xray JSON)** | The generated profile answers DNS in the core and rejects QUIC, so it does not depend on client DNS settings. |
| **Karing / sing-box** | The sing-box profile resolves DNS with its own DoH and rejects QUIC/UDP. A TUN inbound is available but opt-in (`Setup → TUN inbound`) because it needs root on desktop. |
| **Clash Meta / Mihomo** | Needs Mihomo (the `AND` rule and `sniffer` block); Clash Premium is not supported. |
| **Xray core** | `settings.udp: true` on the SOCKS inbound is required for tun2socks DNS; do not disable it. |

## Client test checklist

1. Import the subscription; confirm the node name and address.
2. Open `https://www.google.com` and `https://github.com` in an incognito tab.
3. Resolve a new name (`https://www.wikipedia.org`) and confirm it loads — that exercises UDP/53 or the core DoH path.
4. Open `https://example.com` **only if** you configured a ProxyIP/NAT64 fallback; otherwise a direct Worker cannot reach it.
5. Open an HTTPS site with a large download; watch for 1102 on the Free plan.
6. Check QUIC fallback: sites should load within ~1 s, not hang.
7. Reconnect repeatedly to confirm request accounting.
8. Test from the real ISP, not just Wi-Fi.
9. If ECH is enabled, verify the outer SNI with a packet capture or an ECH checker.
