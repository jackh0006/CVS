# UI device matrix

The panel is a zero-build SPA: one HTML shell, one stylesheet, one ES module,
one small i18n loader and a bundled QR library. Total gzip ≈ **49 KB**, no
external requests.

Automated evidence lives in `docs/screens/` (27 captures) and in
`scripts/ui-check.mjs`, which drives real Chrome over CDP: it logs in, visits
every view, toggles theme and language, opens the command palette, captures
screenshots, and fails on console errors, CSP violations, horizontal overflow,
unlabelled controls, small touch targets or low-contrast text.

## What was verified automatically

| Check | Result |
|---|---|
| Every view renders (title + content) | 9/9 views at 360×740 and 1366×768 |
| Console errors / unhandled rejections | 0 |
| CSP violations | 0 |
| Horizontal overflow | none |
| Text contrast (WCAG AA 4.5:1, 3:1 large) | pass (gradient-filled elements excluded: not measurable) |
| Touch targets ≥ 44 px on mobile | pass |
| Buttons/links without an accessible name | 0 |
| Language switch (en ⇄ fa) and `dir=rtl` | pass |
| Theme switch (dark ⇄ light) | pass |
| Command palette (Ctrl/Cmd+K, arrows, Enter, Esc) | pass |
| Panel API responses ≥ 400 during the run | 0 |

## What only a human can confirm

Open the panel on each device and check:

### 1. Low-end Android (Huawei Y9 2019 class, 3 GB RAM)

1. Settings → **Effects → Light**. Reload. Scrolling the Servers list and the
   Settings page must stay smooth (no jank, no blur).
2. First paint: the shell and the login card should appear within ~1.5 s on
   3G-like throttling (Chrome DevTools → Network → Slow 3G).
3. Rotate to landscape and back: the bottom tab bar stays reachable, no clipped
   text in the top bar.
4. Type in the login password field and use the eye button; the keyboard must
   not cover the submit button.
5. Open the command palette (long-press is not needed; use the search icon) and
   navigate to every page.

### 2. Modern phone (Android 13+/iOS 16+)

1. Dark and light themes: check the sidebar/drawer, badges and the QR page.
2. Switch to Persian: the whole layout must mirror (sidebar on the right, tab bar
   order reversed, arrows flipped). Numbers should render as Persian digits in
   counts and dates.
3. Add a server, open its link page, rotate the QR and copy both links.
4. Pull the network down mid-save: a red "connection lost" banner appears and
   the form keeps its values.

### 3. Desktop Chrome / Firefox / Safari

1. Resize from 1366 px to 360 px: the sidebar becomes a drawer, tables scroll
   horizontally instead of breaking.
2. Keyboard only: Tab through the login, the nav, a node form and the palette.
   Focus rings must be visible on every control.
3. Safari: check `backdrop-filter` on the top bar (falls back to a solid colour
   if unsupported) and the QR page.
4. Print preview (Ctrl+P) of the dashboard: navigation chrome is hidden.

## Known limits

- **No bundled web fonts.** The system stack is used (Noto on Android, SF on
  iOS/macOS). This keeps the panel at zero external requests and ~0 KB of font
  payload. Persian renders with the system Arabic font; if a device ships none,
  text falls back to the default sans.
- **Lighthouse and axe-core were not run**: neither is installed on the build
  machine and no package could be fetched. The CDP audit covers the same
  accessibility risks that matter here (contrast, names, target size, overflow);
  run Lighthouse yourself if you want the score.
- Screenshots were captured from headless Chrome 157 on Linux. Persian shaping
  depends on installed fonts, so glyph rendering can differ slightly from a
  phone.
