# Quick start

## 1. Requirements

- A Cloudflare account (the Free plan works).
- Node.js 20 or newer.
- One of: a browser login (`npx wrangler@4.70.0 login`) or an API token with
  **Workers Scripts:Edit**, **Workers KV Storage:Edit**, **Account Settings:Read**.

A brand-new account has no `workers.dev` subdomain yet: Cloudflare creates it
the first time the Workers page is opened. The installer registers one for you
through the API before the first deploy (this needs the browser login above, or
an API token with Workers Scripts:Edit). If it cannot, it stops with the exact
dashboard link to open and you can simply re-run it.

## 2. Install

```bash
git clone --depth 1 https://github.com/jackh0006/CVS.git 2>/dev/null || git -C CVS pull --ff-only
cd CVS
npx wrangler@4.70.0 login
bash install.sh --quick
```

`--quick` is fully non-interactive: it updates an existing installation, or
installs when there is none. It never writes your password to disk; copy it from
the output.

Prefer one command? `quick-install.sh` clones into `./CVS` and runs the same
thing:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/jackh0006/CVS/main/quick-install.sh)
```

> Piping a script into bash runs remote code. If that bothers you — and it
> should for anything you will trust with your traffic — use the `git clone`
> path above, which is identical and lets you read the code first.

## 3. What the installer does

1. checks Node and the pinned Wrangler version,
2. logs you in (or uses your token),
3. creates one KV namespace and reuses it on every later run,
4. deploys the **edge**, **panel**, **DNS Worker** and **session hub**,
5. sets `PANEL_PASSWORD` and `SESSION_SECRET` as Worker secrets,
6. prints the panel URL, the generated password and the edge host.

Nothing is written to disk except `.cvs-install.json` (mode `0600`) and the
generated Wrangler files (also `0600`). The password is only saved if you pass
`--save-secrets`.

## 4. First five minutes

1. Open the printed panel URL and sign in.
2. **Home → Create my server.** It picks a path, UUID, TLS and port 443, then
   publishes.
3. On the link page, choose a format:
   - **Xray JSON** (array) for v2rayNG / v2rayN / MahsaNG / Streisand,
   - **sing-box** for Karing / Hiddify / NekoBox / husi,
   - **Clash** for Mihomo / Clash Verge Rev / FlClash / Stash,
   - **base64 / single link** for anything else.
4. Import, connect, open `https://www.google.com` in an incognito tab.
5. Optional: **Setup → Appearance** for theme and an effects level for slower phones.

## 5. Update

```bash
git pull --ff-only
bash install.sh --mode update --yes   # or: bash install.sh --quick
```

Data, UUIDs, subscription tokens and the panel password are preserved.

## 6. If something fails

| Symptom | What to do |
|---|---|
| `Wrangler … does not match the pinned` | `npx wrangler@4.70.0 --version`, or set `CVS_WRANGLER_VERSION` |
| `non-interactive environment` | export `CLOUDFLARE_API_TOKEN` with the three permissions above |
| `More than one account available` | export `CLOUDFLARE_ACCOUNT_ID` |
| Panel 404 | wrong secret path — read `PANEL_PATH` from `.cvs-install.json` |
| Chrome fails, Telegram works | re-import the current Xray JSON; see `docs/DEVICE-MATRIX.md` |
| Subscription 404 | user disabled/expired, token rotated, or state not published |

The full troubleshooting list is in [`docs/RUNBOOK.md`](RUNBOOK.md).
