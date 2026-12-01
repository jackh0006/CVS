## What changes

<!-- One paragraph. Link the issue if there is one. -->

## How it was verified

<!-- Paste the commands you ran and their result. -->

- [ ] `npm test`
- [ ] `npm run check` (syntax, bundle literals, UI tokens, i18n parity)
- [ ] local edge suite (`scripts/local-edge-check.mjs`) when the edge changed
- [ ] `scripts/ui-check.mjs` when the panel changed

## Platform limits

<!-- Anything this still cannot do on Workers? UDP? QUIC? Be explicit. -->

## Checklist

- [ ] No secrets, live links, UUIDs or account identifiers in the diff
- [ ] New behaviour has a test
- [ ] `CHANGELOG.md` and docs updated
- [ ] No new runtime dependency (the edge must stay dependency-free)
