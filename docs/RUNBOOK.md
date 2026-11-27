# Runbook

## Install / reinstall

```bash
bash install.sh
```

Reuses `CVS_KV`, the edge worker name, the panel worker name, and the panel path from `.cvs-install.json`. A normal update preserves panel credentials and data. Use `--reset-password` only when you intentionally want to rotate the password. Do not delete the KV namespace unless you intentionally want a destructive fresh install.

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
| `Network connection lost` in local dev | Known Miniflare/wrangler dev socket-close issue. Not present in production. |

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
