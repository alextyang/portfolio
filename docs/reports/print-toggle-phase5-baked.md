# Print Toggle — Phase 5 Re-bake (`?print=baked`), Oracle Staging & Three-Mode Sweep

Re-baked the zero-WebGL prebaked print mode (`?print=baked`) to match all `print-toggle` additions
(universal footer printer switch, updated homepage/case copy, Stage 1–3 carousel tabs and edge
labels, Emails Results stat-led subheaders, collapsed disclosure toggle + opened collage captions
and group controls, and hidden side-projects gallery), staged only the missing WebP delta to Oracle,
and swept plain, `?print=on`, and `?print=baked` across desktop and phone.

- Base commit: `702e5ac1110d34674aa42a04b5de46a82dcf40a8`
- Bake command: `npm run bake:print -- --chrome` (followed by `npm run build` for the visitor build)
- Asset host: `https://assets.alexya.ng/print/` (Oracle `/srv/portfolio-assets/print/`, additive only)
- Sweep engine: `ops browser` headless Chromium (`1440×900@2x`, `390×844@3x`) against local `next start`

## Bake Audit & Minimal Fixes (`scripts/bake-print.mjs`)

1. **Opened collapsed disclosures during bake:** `CaseDisclosure` unmounts its children while closed,
   so `scripts/bake-print.mjs` now clicks any `.case-disclosure-toggle[aria-expanded="false"]` (then
   blurs) and waits for `.case-disclosure:not(.is-settled)` to reach `0` before forcing pseudo-states
   and collecting `[data-ink]` atoms / media sources. This bakes `disclosure-1n3dv6g` (`"See the email
   app"`), `disclosure-meta-17mkz5m` (`"6 clips"`), `video-Play-all`, `video-Pause-all`, all 7
   collage captions, and the `/case/emails/eta-demo-edit-popup.png` media entry (with rest, hover, and
   focus-visible states).
2. **Mirrored home-shared keys into `atoms-home.css`:** Because `app/page.tsx` imports only
   `atoms-home.css` (not `atoms.css`), and `footer-print-on` is now shared across `home`, `emails`,
   and `cache`, `scripts/bake-print.mjs` emits any `common` rule whose membership includes `"home"`
   into both `atoms.css` and `atoms-home.css` without modifying `app/page.tsx`.
3. **Note on `footer-print-off` and `footer-print-note`:** In `?print=baked`, `data-print="1"` is
   always set so `SiteFooter` displays `footer-print-on` (`"Print mode: on"`), which is baked across
   all routes. `footer-print-off` renders only in plain mode (no atoms used). `footer-print-note`
   renders only when hardware WebGL is unavailable (`hardwareSupported === false`); it was not present
   on the GPU bake host or in any of the 12 Chromium sweep runs.

## Bake Counts & `atoms.json` Diff

| Metric | Previous (`702e5ac`) | New (Phase 5) | Delta |
|---|---:|---:|---:|
| Keys | 178 | **176** | -2 |
| Files (`stage.json`) | 4,320 | **4,081** | -239 |
| Total bytes | 75,202,116 | **71,240,636** | -3,961,480 |
| Interactive files | 953 | **982** | +29 |
| Interactive bytes | 23,390,284 | **23,203,834** | -186,450 |

- **Added (20 keys):** `footer-print-on`, `disclosure-1n3dv6g`, `disclosure-meta-17mkz5m`,
  `video-Play-all`, `video-Pause-all`, `tab-1fe5f1l`, `tab-1nenp1m`, `tab-o2q944` (Stage 1–3 tabs),
  `edge-1g1nuek`, `edge-1gbng3j`, `edge-1gln1si` (updated Stage 1–3 edge labels), and 9 new/updated
  Emails headings/copy keys (`emails-1241o7n`, `emails-1dcbyn`, `emails-1eyzjik`, `emails-1pbx8dg`,
  `emails-1wicn8z`, `emails-b2ycfv`, `emails-jvo07r`, `emails-rduy37`, `emails-un6a64`).
- **Removed (22 keys):** 4 hidden side-projects captions (`caption-bundledcourse`, `caption-new`,
  `caption-redesigned`, `caption-to`), 3 superseded edge labels, and 15 replaced Emails/Cache copy
  keys.
- **Changed (18 keys):** updated geometry/copy/hover prints for titles, subtitles, captions, posters,
  pros/cons charts, and Results figures.
- All key checks passed: `footer-print-on` is present in both `atoms.css` and `atoms-home.css` with
  `hover=true`; all 3 Emails tabs (`6` width entries each, handling `< 640px` hidden subtitle vs
  `>= 640px` subtitle), disclosure toggle/meta, and `video-Play-all` / `video-Pause-all` have
  `hover=true`.

## Oracle Delta Staging & HTTP/CORS Verification

- Existing files on Oracle `/srv/portfolio-assets/print/` before staging: **18,631** (`397M`)
- Missing files from `out/print-atoms/stage.json`: **839 WebPs** (**21,084,786 bytes**)
- Method: packed missing files into `out/print-atoms/delta.tar` (no AppleDouble entries), delivered
  via `ops deliver` to `alex@oracle:/tmp/print-delta-phase5.tar`, extracted additively with
  `tar --no-same-owner -xf ... -C /srv/portfolio-assets/print/`, and deleted both temp tarballs.
  No existing WebPs on Oracle were deleted.
- After staging: **19,470** files (`419M`); **0 missing** out of 4,081 files in `stage.json`.

`curl -sI` checks against 6 newly staged WebPs on `https://assets.alexya.ng/print/`:

| File | Status | Content-Type | Cache-Control | CORS | Length |
|---|---|---|---|---|---:|
| `00316b99...50ad6e.webp` | `HTTP/2 200` | `image/webp` | `public, max-age=31536000, immutable` | `access-control-allow-origin: *` | 24,100 |
| `00beb910...d4a33.webp` | `HTTP/2 200` | `image/webp` | `public, max-age=31536000, immutable` | `access-control-allow-origin: *` | 17,386 |
| `00eb9c65...e00ece.webp` | `HTTP/2 200` | `image/webp` | `public, max-age=31536000, immutable` | `access-control-allow-origin: *` | 9,538 |
| `013ea5f8...207b16.webp` | `HTTP/2 200` | `image/webp` | `public, max-age=31536000, immutable` | `access-control-allow-origin: *` | 8,324 |
| `01a1bad6...68f1d.webp` | `HTTP/2 200` | `image/webp` | `public, max-age=31536000, immutable` | `access-control-allow-origin: *` | 4,988 |
| `01d8b6a7...43042.webp` | `HTTP/2 200` | `image/webp` | `public, max-age=31536000, immutable` | `access-control-allow-origin: *` | 4,932 |

## Three-Mode Sweep (Chromium, local `next start`)

### SSR HTML (plain default)

`curl -s` confirmed all three routes (`/`, `/case/emails`, `/case/cache`) emit `data-print=0`,
`data-atoms=0`, and `data-atoms-available=1`.

### Plain default & `?print=baked`

| Mode | Viewport | Route | Root attrs | Ready / visible `[data-ink]` | Footer ink / state | Special checks | Atom reqs / 404s | Media | Result |
|---|---|---|---|---:|---|---|---:|---|---|
| Plain | `1440×900@2x` | `/` | no `data-print`/`data-atoms` | n/a | `"Print mode: off"`, printer img ok | `printerNote: null` | 0 / 0 | n/a | PASS |
| Plain | `1440×900@2x` | `/case/emails` | no `data-print`/`data-atoms` | n/a | `"Print mode: off"`, printer img ok | `printerNote: null` | 0 / 0 | n/a | PASS |
| Plain | `1440×900@2x` | `/case/cache` | no `data-print`/`data-atoms` | n/a | `"Print mode: off"`, printer img ok | `printerNote: null` | 0 / 0 | n/a | PASS |
| Plain | `390×844@3x` | `/` | no `data-print`/`data-atoms` | n/a | `"Print mode: off"`, printer img ok | `printerNote: null` | 0 / 0 | n/a | PASS |
| Plain | `390×844@3x` | `/case/emails` | no `data-print`/`data-atoms` | n/a | `"Print mode: off"`, printer img ok | `printerNote: null` | 0 / 0 | n/a | PASS |
| Plain | `390×844@3x` | `/case/cache` | no `data-print`/`data-atoms` | n/a | `"Print mode: off"`, printer img ok | `printerNote: null` | 0 / 0 | n/a | PASS |
| `?print=baked` | `1440×900@2x` | `/` | `data-print="1"`, `software`, `data-atoms=""` | **12 / 12** (0 mismatch) | `footer-print-on` baked | `footerNote: null` | 26 / **0** | 0 imgs | PASS |
| `?print=baked` | `1440×900@2x` | `/case/emails` | `data-print="1"`, `software`, `data-atoms=""` | **164 / 164** (0 mismatch) | `footer-print-on` baked | 3/3 tabs baked; disclosure closed label+meta baked; opened **10 / 10** baked | 121 / **0** | 11 total, 5 fitted, 0 proof, 0 broken | PASS |
| `?print=baked` | `1440×900@2x` | `/case/cache` | `data-print="1"`, `software`, `data-atoms=""` | **67 / 67** (0 mismatch) | `footer-print-on` baked | `footerNote: null` | 71 / **0** | 1 total, 0 proof, 0 broken | PASS |
| `?print=baked` | `390×844@3x` | `/` | `data-print="1"`, `software`, `data-atoms=""` | **12 / 12** (0 mismatch) | `footer-print-on` baked | `footerNote: null` | 26 / **0** | 0 imgs | PASS |
| `?print=baked` | `390×844@3x` | `/case/emails` | `data-print="1"`, `software`, `data-atoms=""` | **152 / 152** (0 mismatch) | `footer-print-on` baked | 3/3 tabs baked; disclosure closed label+meta baked; opened **10 / 10** baked | 121 / **0** | 11 total, 5 fitted, 0 proof, 0 broken | PASS |
| `?print=baked` | `390×844@3x` | `/case/cache` | `data-print="1"`, `software`, `data-atoms=""` | **67 / 67** (0 mismatch) | `footer-print-on` baked | `footerNote: null` | 71 / **0** | 1 total, 0 proof, 0 broken | PASS |

### Live print (`?print=on`, `scripts/print-audit.mjs`)

| Viewport | Route | `printGl` | `unprintedTotal` | `inkOnlyColourLeaks` | `inkReady` | `svgOverlays` | `frameReady` | `railReady` | `flipReady` | Result |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| `1440×900@2x` | `/` | `hardware` | **0** | **0** | 12 | 0 | 0 | 0 | 0 | PASS |
| `1440×900@2x` | `/case/emails` | `hardware` | **0** | **0** | 101 | 24 | 16 | 2 | 1 | PASS |
| `1440×900@2x` | `/case/cache` | `hardware` | **0** | **0** | 75 | 2 | 11 | 4 | 0 | PASS |
| `390×844@2x` | `/` | `hardware` | **0** | **0** | 12 | 0 | 0 | 0 | 0 | PASS |
| `390×844@2x` | `/case/emails` | `hardware` | **0** | **0** | 98 | 20 | 16 | 2 | 1 | PASS |
| `390×844@2x` | `/case/cache` | `hardware` | **0** | **0** | 75 | 2 | 11 | 4 | 0 | PASS |

### Headless WebKit probe

A single probe on `/case/emails?print=baked` (`1440×900@2x`, `--engine webkit`, 30 s timeout) hung
inside `ops browser script` (`page.evaluate(script) timed out after 30000ms`), so WebKit verification
remains a manual/real-browser follow-up item.
