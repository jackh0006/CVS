# Contributing

## Local checks

```bash
npm test
npm run check
bash install.sh --dry-run
```

Changes to client formats must include or update tests. Changes to panel settings must update the schema, compiler, panel copy, and documentation together.

## Security and compatibility

Never commit generated Wrangler files, `.cvs-install.json`, panel URLs, passwords, UUIDs, tokens, or live subscription links. Keep claims in documentation aligned with the threat model and Cloudflare platform limits.
