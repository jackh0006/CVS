# Threat model

## Assets

- Node UUIDs and WebSocket paths (authorize traffic).
- Subscription tokens (authorize config downloads).
- Upstream relay credentials.
- Panel password and session secret.
- Metadata: which destinations are used, when, and how much.

## Adversaries

| Adversary | Capabilities | What it sees |
|---|---|---|
| Passive ISP / DPI | NetFlow, SNI, DNS, packet sizes/timing | TLS to a Cloudflare IP; SNI unless ECH; DNS unless DoH |
| Active prober | Connects to the edge host, sends malformed requests | Cover site at `/`; 404 elsewhere; a 101 only for a valid path + WebSocket upgrade |
| Cloudflare | Terminates TLS, runs the Worker, sees KV | VLESS header (destination, UUID, path), SNI, timing, volume; HTTPS payload is inner-TLS ciphertext |
| Raw ProxyIP fallback | Relays the TCP stream | TLS SNI, timing, volume, and destination behavior; HTTPS payload remains encrypted end-to-end |
| SOCKS5 / HTTP relay | Receives proxy requests | Requested destination and traffic metadata; plaintext is exposed only for non-TLS destinations |
| Destination | Receives the connection | A Cloudflare datacenter IP |
| Panel attacker | Guesses the secret path, steals a session | Configuration and secrets, if authentication is bypassed |

## Defenses

- TLS 1.3 at the edge; the client's own TLS to the destination passes through untouched.
- UUID + secret path; constant-time UUID comparison; constant-time subscription-token comparison; generic 404 for unknown paths and unknown tokens.
- Subscription tokens carry at least 128 bits of entropy and can be rotated with one click (rotation publishes immediately).
- The edge refuses loopback, RFC1918, link-local, multicast and cloud-metadata destinations, including IPv4-mapped (`::ffff:127.0.0.1`) and NAT64 (`64:ff9b::a00:1`) encodings; a NAT64-resolved address is re-checked before dialing.
- UDP is accepted only for destination port 53 and is relayed through DoH; every other UDP command closes with `1008`.
- The DoH answer cache stores only the (already public) DNS answer, keyed by the query with the transaction id removed; it is per-connection and in-memory, never persisted.
- Tunneled DNS resolvers must be non-Cloudflare, so a profile cannot accidentally loop a query back through the relay or into a blocked Cloudflare address.
- No destination/UUID/path logging in the edge. DNS relay queries are never logged; the answer cache is keyed by the query with the transaction id removed.
- Port 25 is blocked and the panel can enforce a destination-port allowlist.
- Cloudflare-hosted targets use a Raw ProxyIP/NAT64/relay fallback because direct Worker sockets to Cloudflare ranges are blocked.
- Panel: secret host/path, password (secret), HMAC session, `HttpOnly; Secure; SameSite=Strict`, CSRF header, origin check, login rate limit.
- ECH and DoH for ISP-side metadata reduction. ECH is not a defense against Cloudflare.

## Non-goals

- Hiding the fact of proxying from Cloudflare.
- UDP, QUIC, WireGuard, or game traffic.
- Beating a state-level adversary that blocks all Cloudflare ranges or performs robust traffic analysis.
- Multi-tenant SaaS isolation, billing, or abuse handling.
- "Unlimited" bandwidth or users.

## Residual risk

1. A long-lived, high-volume TLS flow to a CDN is statistically unusual. ECH hides the name, not the shape.
2. Cloudflare sees the destination and the VLESS header. If that is unacceptable, Cloudflare cannot be the exit.
3. A leaked `vless://` link works until the node UUID is rotated. Token revocation only stops subscription updates.
4. Workers are not intended for arbitrary proxying. Account suspension is a real operational risk.
