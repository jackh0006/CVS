# Contributing

Thanks for taking the time. This project favours small, well-tested changes over
large rewrites.

## Setup

```bash
git clone https://github.com/jackh0006/CVS.git
cd CVS
npm test          # 100+ unit tests, no dependencies
npm run check     # syntax, bundle literals, UI tokens, translation parity
bash install.sh --dry-run
```

Node.js 20 or newer. Nothing else is required to run the tests.

## What to change together

A change is only complete when every layer agrees:

| If you touch | Also update |
|---|---|
| `packages/shared/src/schema.js` (settings) | `compile.js`, the panel form, validation tests, docs |
| `packages/shared/src/compile.js` (profiles) | golden tests in `tests/profiles.test.js`, `docs/COMPATIBILITY.md` |
| `apps/edge/src/*` | the local e2e suite, `docs/RUNBOOK.md` failure modes |
| `apps/panel/public/*` | `scripts/check-ui.mjs` stays green, screenshots via `scripts/ui-check.mjs` |
| anything user-visible | `CHANGELOG.md` and the relevant doc |

## Tests

Every behavioural change needs a test that fails without it. The suites:

```bash
npm test                         # unit + golden
npm run check                    # node --check + bundle literals + UI gate
node scripts/local-edge-check.mjs run   # needs a local edge (see README)
node scripts/ui-check.mjs        # needs a local panel + Chrome
node scripts/verify.mjs          # everything, writes docs/verification/
```

## Style

- Plain ES modules, no new runtime dependencies. If you think one is needed,
  open an issue first — the edge must stay dependency-free.
- `escape.js` for every dynamic string that reaches the DOM.
- Design tokens only in CSS (`scripts/check-ui.mjs` enforces this).
- Comments explain *why*, not *what*.
- Keep the panel under its size budget and its CSP intact.

## Commits and pull requests

- One logical change per commit. Present tense, imperative subject
  (`fix: reject UDP before the connect attempt`).
- Reference the issue in the body when there is one.
- Pull requests: describe what changed, how you tested it, and any platform
  limit that remains. Screenshots for UI changes.
- By contributing you agree your work is released under the MIT licence
  (see `LICENSE`), and that you wrote it or have the right to submit it.
- Do not include generated files, secrets, live links, or account identifiers.

## Security

Never open a public issue for a vulnerability. Use GitHub private vulnerability
reporting — see `.github/SECURITY.md`.
