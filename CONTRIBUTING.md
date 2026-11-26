# Contributing

Thanks for looking at CV. It is deliberately small: a zero-dependency Workers edge, a static panel, and a shared compiler.

## Before you open a PR

```bash
npm test
npm run check
```

Both must pass. There are no runtime dependencies, so there is nothing to install for tests.

## Guidelines

- Keep the edge Worker dependency-free.
- Add a test for every parser/compiler change.
- Do not add a feature that cannot work on Workers (UDP, Reality, arbitrary ports) without clearly marking it unsupported.
- Do not log UUIDs, paths, destinations, or payloads.
- Keep generated client configs valid for their target: Xray, sing-box, Clash Meta, V2rayNG.
- Never commit `.dev.vars`, `wrangler.generated.toml`, `.cv-install.json`, or `cv-secrets.txt`.

## Protocol changes

VLESS is a binary protocol. If you touch `packages/shared/src/vless.js`, include:

- A complete-header test.
- A split-header test.
- A wrong-UUID/version/command test.
- An early-data test.

## Security

See `SECURITY.md`. Report vulnerabilities privately, not in an issue.

## Style

- 2-space indentation, LF, UTF-8.
- Prefer small functions and explicit validation over clever tricks.
- Comments explain *why*, not *what*.
