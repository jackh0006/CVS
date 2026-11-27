# Compatibility

## Generated formats

| Format | Endpoint | Notes |
|---|---|---|
| Base64 VLESS/Trojan list | `/sub/<token>` | Default. v2rayNG, v2rayN, NekoBox, Hiddify |
| Raw VLESS/Trojan list | `/sub/<token>?format=raw` | Same links, no base64 |
| Clash Meta / Mihomo | `/sub/<token>?format=clash` | Full config with mixed listener and manual or latency-based selection |
| sing-box | `/sub/<token>?format=singbox` | Full config with mixed listener, DoH and route selection |
| Xray JSON | `/sub/<token>?format=xray` | Downloadable Android-ready full config with SOCKS listener, DoH, UDP/QUIC blocking, and optional least-ping balancing |

## Protocol matrix

| Feature | v2rayNG | v2rayN | sing-box | Clash Meta | Xray | Streisand/Shadowrocket |
|---|---|---|---|---|---|---|
| VLESS + WS + TLS | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Early data (`?ed=<bytes>`) | ✓ | ✓ | ✓ (`max_early_data`) | ✓ (`max-early-data`) | ✓ | varies |
| uTLS `chrome` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| ECH | recent versions | recent versions | ✓ (auto DNS or config) | ✓ (`ech-opts`) | ✓ (`echConfigList`) | varies |
| Fragment | client UI | client UI | ✓ (`tls.fragment`) | not emitted | client UI | varies |
| Mux | unsupported | unsupported | disabled | disabled | disabled | disabled |
| UDP | no | no | no | no | no | no |

**Important:** CVS does not implement Xray's smux. Do not enable mux; generated configs set `multiplex: false` / `mux` off. If a client enables mux, the server will treat the multiplexed stream as a normal TCP destination and the connection will fail.

Early data uses the `Sec-WebSocket-Protocol` header (Xray's `base64.RawURLEncoding`). The edge decodes it before the first frame. If a client sends no early data, the normal first-frame path is used.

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
| Private/loopback/metadata IP | no (blocked by design) | — |
| Port 25 | no | — |
| UDP/QUIC | no | Use the Xray JSON profile, which blocks UDP so browsers fall back to TCP |

## Client test checklist

1. Import the subscription; confirm the node name and address.
2. Open `https://example.com` and a plain HTTP site.
3. Open an HTTPS site with a large download; watch for 1102 on the Free plan.
4. Reconnect repeatedly to confirm request accounting.
5. Test from the real ISP, not just Wi-Fi.
6. If ECH is enabled, verify the outer SNI with a packet capture or an ECH checker.
