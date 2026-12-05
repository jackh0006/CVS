# Runbook

## Install / reinstall

```bash
bash install.sh
```

Reuses `CVS_KV`, the edge worker name, the panel worker name, and the panel path from `.cvs-install.json`. A normal update preserves panel credentials and data. Use `--reset-password` only when you intentionally want to rotate the password. Do not delete the KV namespace unless you intentionally want a destructive fresh install.

## Local verification (no Cloudflare account)

```bash
node scripts/local-edge-check.mjs config /tmp/cvs-edge.json
npx wrangler@4.70.0 kv key put edge:config --binding CVS_KV --local \
  --persist-to .wrangler/state --path /tmp/cvs-edge.json -c apps/edge/wrangler.local.toml
npx wrangler@4.70.0 dev --local --port 8787 --persist-to .wrangler/state \
  -c apps/edge/wrangler.local.toml
# second shell
node scripts/local-edge-check.mjs run
```

The check starts a mock DoH resolver on `127.0.0.1:9797`, so it is deterministic
offline. It covers TCP relay, UDP/53 → DoH, Trojan CONNECT and UDP associate,
UDP rejection (`1008`), unknown UUID (`1008`), subscription serving and the
cover/404 pages. `wrangler dev` prints "code had hung" lines when a test socket
is closed abruptly; they are a local Miniflare quirk and do not appear in
production.

## Deploy a change

```bash
npx wrangler@4.70.0 deploy --config apps/sessions/wrangler.generated.toml
npx wrangler@4.70.0 deploy --config apps/dns/wrangler.generated.toml
npx wrangler@4.70.0 deploy --config apps/edge/wrangler.generated.toml
npx wrangler@4.70.0 deploy --config apps/panel/wrangler.generated.toml
```

Node-only change to nodes/users/addresses/cover: save + **Publish** in the panel; no redeploy needed. The edge reloads KV config within ~30 seconds.

## Rotate a leaked node

1. Nodes → Edit → add a new UUID, or replace the old one.
2. Save + Publish.
3. Update clients (subscription refresh).
4. Remove the old UUID and publish again.

Rotating the path is stronger: change the path, save, publish, update clients. Old clients get 404.

## Revoke a user

1. Users → Edit → disable, or delete.
2. Save + Publish.
3. This stops subscription updates. A client that already saved the links keeps working until the node UUID/path is rotated.

## Rotate a subscription token

1. Users → Edit → **Regenerate token**.
2. It generates a 24-character (144-bit) token, saves, and publishes immediately; the old `/sub/<token>` URL returns the 404 page from that moment.
3. Every device must re-import the new subscription URL. Existing UUIDs and paths are untouched.

Expired users (`Expires` in the past) are dropped from the published config automatically. The panel shows them as **Expired**; extend the date and save to restore.

## Rotate the panel password

```bash
npx wrangler@4.70.0 secret put PANEL_PASSWORD --config apps/panel/wrangler.generated.toml
```

Existing sessions remain valid until they expire (12 h) or `SESSION_SECRET` is rotated. Rotating the session secret logs everyone out:

```bash
npx wrangler@4.70.0 secret put SESSION_SECRET --config apps/panel/wrangler.generated.toml
```

## Backups

Panel → Settings → **Download backup**. The JSON contains nodes, users, domains, pools, upstreams, cover HTML, and audit log. Restore with **Restore backup**.

Secrets (`PANEL_PASSWORD`, `SESSION_SECRET`) are not in the backup; re-set them with Wrangler if needed.

## Platform limits and Paid configuration

| Symptom | Cause | Fix |
|---|---|---|
| Clean `1001` close, instant reconnect | DoH subrequest budget (default 40) | Setup → DoH queries per connection; `0` disables the guard |
| `1102` / `exceededCpu` | CPU limit (10 ms Free, 30 s default Paid) | Reduce throughput or upgrade; then set `[limits] cpu_ms` |
| `1027` | 100k requests/day (Free) | Wait for UTC reset or upgrade |
| DNS stops after many new names | external subrequests | Confirm the `DNS_SERVICE` binding is deployed, or raise the budget |

Workers Paid: after upgrading, edit `apps/edge/wrangler.generated.toml` (or the
example before deploying) and redeploy:

```toml
[limits]
cpu_ms = 30_000
subrequests = 10_000
```

Then set **Setup → DoH queries per connection = 0**. On Paid, internal
subrequests match the configured limit, so the 1,000 internal cap no longer
applies.

### Service binding check

```bash
npx wrangler@4.70.0 deployments list --config apps/edge/wrangler.generated.toml
```

The edge config must contain:

```toml
[[services]]
binding = "DNS_SERVICE"
service = "<your dns worker name>"
```

If it is missing, the relay silently falls back to external `fetch()` for DoH
(which still works, but uses the 50-subrequest budget). The status endpoint
`/dns-query?name=example.com&type=A` on the DNS Worker is a quick liveness check.

Latency and request counting: a service-binding call is an in-network hop inside
Cloudflare, with no public TLS handshake, so it should not be slower than a
direct DoH fetch. This repository cannot measure production latency from a local
checkout; the direct fetch stays as an automatic fallback. Cloudflare documents
the 1,000/request **internal subrequest** allowance but not a request-counting
carve-out, so assume each service-binding DoH call also counts as a request to
the DNS Worker toward the 100k/day Free limit. The answer cache keeps that far
below one request per page view.

## Failure modes

| Symptom | Action |
|---|---|
| `1102` | CPU limit. Reduce throughput, disable Fragment/ECH on high-volume nodes, or upgrade to Workers Paid. |
| `1016` / `1003` / `525` | SNI/Host mismatch. Set SNI to the hostname Cloudflare serves. |
| `proxy request failed` | Destination is on Cloudflare ranges. Configure a tested Raw ProxyIP fallback, NAT64 prefix, or a real SOCKS5/HTTP relay. |
| Subscription 404 | Wrong token, user disabled/expired, or not published. |
| Panel 404 | Wrong secret path. Read `PANEL_PATH` from `wrangler.generated.toml` or `.cvs-install.json`. |
| Panel login 500 | Secrets missing. Re-run the installer or `wrangler secret put`. |
| `non-interactive environment` | Wrangler cannot prompt for OAuth. Create a token at <https://dash.cloudflare.com/profile/api-tokens> with Workers Scripts:Edit, Workers KV Storage:Edit, and Account Settings:Read, then `export CLOUDFLARE_API_TOKEN=...` and rerun. v1.0.2 also accepts a hidden token prompt. |
| `More than one account available` | Set `CLOUDFLARE_ACCOUNT_ID` and rerun. |
| Edge serves old config | KV cache is 30 s; publish again and wait. |
| ECH not working | No custom domain, client lacks ECH, no DoH, or the network blocks ECH. Keep a fallback. |
| `curl <edge>` shows `config-unavailable: …` | The edge cannot read `edge:config` (KV binding or value) | Re-run `bash install.sh --mode update --yes`; if it persists, publish again from the panel. |
| `Network connection lost` in local dev | Known Miniflare/wrangler dev socket-close issue. Not present in production. |
| Long-lived WebSocket drops every ~20 min | Cloudflare runtime update grace period | Normal. Clients reconnect; keep auto-reconnect enabled. |
| Every edge request returns `500 error code: 1101` | The script fails to **instantiate**, so the request never reaches your code: no `wrangler tail` event and no invocation in analytics, while the deployment still reports success. Causes found in the wild: (a) `compatibility_flags = ["nodejs_compat"]` on the edge (fixed in 1.13.0), (b) Trojan/SHA-224 code in the edge graph (removed in 1.13.1), (c) `TypedArray.from` anywhere in the edge graph (removed in 1.13.1), (d) a stuck version record on a long-lived Worker name | Upgrade to 1.13.1 (`git pull --ff-only && bash install.sh --mode update --yes`) and confirm with `bash install.sh --doctor`. If a 1.13.1 Worker still answers `1101`, delete that Worker in the dashboard (Workers → the edge → Delete) and redeploy with the same name: `wrangler deploy -c apps/edge/wrangler.generated.toml`. Deleting clears the version record; the name and links stay the same. |
| Edge answers `1042` right after a deploy | A new/updated `workers.dev` hostname can take up to ~3 minutes to propagate | Wait and retry; the installer probe and `--doctor` retry, and a `1042`/`1011` right after upload is not a failure. |
| Trojan node does not connect | 1.13.1 removed the Trojan parser from the edge because it made the script fail to instantiate (`1101`); the panel warns when saving a Trojan node | Use a VLESS node. VLESS covers TCP and UDP/53 (DoH). |
| A node was deleted but the tunnel still works | Existing WebSockets stay open and the edge cached the config for 30 s | From 1.13.0 the panel closes live sessions for removed paths and the cache is 10 s. Disconnect/reconnect the client to see the update immediately. |
| Installer says `Edge … is unhealthy (404)` | A new `workers.dev` hostname can answer with Cloudflare's own 404 for ~30 s | The installer now retries for ~20 s and continues when Wrangler deployed successfully. If it persists, enable the workers.dev subdomain or attach a custom domain. `--strict-health` restores the old abort. |
| `You need a workers.dev subdomain in order to proceed. [code: 10063]` | A brand-new Cloudflare account has no `workers.dev` subdomain until the Workers page is opened once. From 1.18.2 the installer registers one automatically before the first deploy. Seeing this means registration could not run: no API token/OAuth session, or the token lacks Workers Scripts:Edit | Re-run `bash install.sh --quick` while logged in (`npx wrangler@4.70.0 login`). If it persists, open `https://dash.cloudflare.com/<account-id>/workers` once and re-run. `bash install.sh --doctor` prints the account's subdomain. |
| Closing code `1001` under heavy DNS | DoH subrequest budget | Raise the budget or move to Paid (`0`). |

## Monitoring

- Cloudflare dashboard → Workers → edge → Metrics: requests, errors, CPU p95.
- A simple external uptime check on `https://<edge-host>/` (cover) confirms DNS/TLS.
- The panel shows publish state, route count, and subscription count.
- There is no destination logging by design. If you need per-node traffic, add Workers Analytics Engine deliberately; do not log destinations.

## Uninstall

1. Delete both Workers in the Cloudflare dashboard.
2. Delete the `CVS_KV` namespace.
3. Remove the custom domain / DNS records.
4. Delete `.cvs-install.json` and `wrangler.generated.toml` files locally.

## Incident checklist

- Rotate node UUIDs and paths.
- Rotate subscription tokens.
- Rotate the panel password and `SESSION_SECRET`.
- Check the audit log for unexpected changes.
- If the account is suspended, do not reuse the same account; restore the backup on a new one.
