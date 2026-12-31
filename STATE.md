# Portfolio state

- Production is https://alexya.ng, deployed by Vercel from `main` and fronted by Cloudflare.
- **Address defaults:** `alex.garden` and `www.alex.garden` default to live print on every path;
  all other hosts default to plain. Explicit `?print=` modes win over saved `print-mode` choices
  (`on` or `off`), then the host default. `/portfolio` reuses the homepage at its own address,
  including Resume/Contact query panels; `/portfolio/` permanently redirects to `/portfolio`.
  `/Portfolio` and `/portfolio/X` or `/Portfolio/X` (one or two alphanumeric characters,
  optional trailing slash) serve the same page while keeping the opened address.
  Canonical remains `https://alexya.ng/`. Unknown query parameters remain in the landing URL.
- **Visits (T-01):** allowed public hosts send cookie-free page views (including `?p=` panels),
  labelled clicks, print switches and active reading/scroll depth to `https://visits.alexya.ng`.
  `?ref=COMPANY` tags all requests and remembers the latest normalized company on that site's
  device storage for 90 days; exact, case-sensitive short codes from the host/path take precedence
  and are remembered for the same period. Short-code page views and heatmaps use `/portfolio`.
  The private `portfolio.referral` table maps codes to names through insert/update triggers
  in the visits database (install `services/visits/referrals.sql` before registering codes).
  The landing URL is preserved. `?track=off` opts the device out,
  `?track=on` restores collection, and `?dev=on` also opts out before collection starts.
  Every human visit gets masked-input rrweb replay and click/scroll heatmaps after trusted input
  or 10 visible seconds; browser do-not-track signals are ignored. Transient network/429/5xx failures
  retry in order after 12 seconds, twice at most; buffers stay bounded. Replay pauses
  after 60 seconds without input and stops at 30 minutes per load. The footer carries no visit
  notice; opting out via query parameter or storage discards held data immediately.
- **Daily visits email:** `services/visits/digest.py` runs on Oracle from `/etc/portfolio/visits/` (schedule entry
  `portfolio-visits-digest`, checked every 15 minutes). After 21:00 Pacific it sends one letter with the stories of the
  human visits through the assistant hub (`ops personal self-email`); days without human visits send nothing.
- **Resume ref tagger:** the MacBook service `com.alexyang.portfolio.resume-ref` (source
  `scripts/resume-ref/`) watches Downloads and writes short referral paths to landing-page
  links in newly exported resume PDFs; other site pages keep `?ref=COMPANY`. The newest
  resume docx in Downloads or `~/Write/Resumes` supplies the name. Codes are reserved in
  private state before writing, then registered on Oracle; offline registrations retry on every
  invocation. Missing referral state requires a successful server list before any PDF edits.
  After changing it, copy the folder with `vendor/` and register it again; preserve state.
- **Private text editor:** https://portfolio.lan runs from its own checkout kept by ops
  and updates itself from main within about 10 minutes. Edits are stored outside the
  repository and published only through `scripts/edit/apply.mjs`. All homepage aliases
  share the page name `/`, saved edits and undo history.
- **Plain server HTML:** Every page — including `/` and `/portfolio` (along with the `/Portfolio`,
  `/portfolio/X`, and `/Portfolio/X` rewrites) as well as `/case/emails` and `/case/cache` — is
  prerendered as static, host-independent plain server HTML (`s-maxage=300, stale-while-revalidate=31535700`,
  5 m revalidate / 1 y expire, cacheable at the CDN; `/case/[caseStudySlug]` remains dynamic only to
  redirect unknown and WIP slugs to `/`):
  server HTML emits no `data-print` and no `data-atoms` on `<html>` (pages stay static), with no
  preconnect to the print asset host, no `printEngine` import, no atom image requests, and no print
  WebGL context. The only WebGL context in plain mode is the homepage poster glyph shader
  (`PosterGlyphCanvasHost` / `GlyphImageHoverNoiseMesh`), which falls back to plain poster images if
  WebGL is unavailable. Plain mode uses the pre-print type weights, opacities, dashed homepage
  divider, borderless case headers/media/columns, and card hover tone (`--hover-bg-color:
  rgb(245, 245, 245)` on carousel edges; `1px` `30%` hover outline and transparent keyed posters on
  homepage cards; `525`-weight homepage poster titles; `225`-weight `60%` captions and video controls); the heavier/darker values and
  print-added rules/outlines apply only under `html[data-print]` (see
  [docs/reports/2026-12-19-plain-type-tone.md](docs/reports/2026-12-19-plain-type-tone.md)). Print
  mode is selected via host default, saved choice, or `?print=` URL parameters (`components/print/printMode.ts`):
  - `?print=off`, saved `off`, or no choice on other hosts → plain.
  - Switch ON, saved `localStorage["print-mode"] === "on"` (no `?print=` override), `?print=on`,
    `?print=gpu`, or `?print=gpu-main` → **live hardware WebGL shader** (`data-print="1"`,
    `data-print-gl="hardware"`, no `data-atoms`). No worker, no bands, no tiers, no governor.
  - `?print=baked` / `?print=cpu` / `?print=no-gpu` / `?print=software` → zero-WebGL prebaked print
    (`data-print="1"`, `data-print-gl="software"`, `data-atoms` when `data-atoms-available` is set).
  - `?print=proof` → DOM proof without atoms (`data-print="1"`, `data-print-gl="software"`).
  - A tiny inline `<head>` script applies the matching `data-print` attributes before first paint
    when a `?print=` opt-in param is present or when `localStorage["print-mode"] === "on"` with no
    explicit `?print=` URL override, or on the exact garden hosts with no saved choice; on the
    homepage it also sets `data-subpage-pending="resume"|"contact"` before first paint so CSS shows
    the matching `?p=resume` / `?p=contact` header panel immediately (and skips the pre-hydration
    mobile print video spacer) without flashing the wrong header or shifting layout while scripts
    load, before `HomePageClient` takes over via `useSyncExternalStore` and clears the attribute in
    `useLayoutEffect` (without JavaScript the normal home page renders); `print` and `stats` params
    carry across internal links.
- **Universal footer & printer switch:** Every page renders `components/content/siteFooter.tsx`
  from `app/layout.tsx` after page content: centred in the page column with generous vertical
  padding (`py-20 sm:py-28`), no divider rule above, and no copyright line. The switch wraps the
  flat side-view Variant A risograph printer (`PrinterArtA` in `components/content/printerArt.tsx`,
  matching `docs/reports/print-toggle/printer-a.svg`) served as pre-baked transparent lossless WebP
  images (`components/content/footer/printer-{off,on}-{1,2,3}x.webp`, statically imported so Next
  serves them from the fingerprinted `/_next/static/media/` path at 220×88 CSS px via `srcset`, baked
  by `node scripts/bake-footer-printer.mjs` through the real `plate.ts` + `printFragment.ts` shaders
  with `paper.webp` and `paper-specks.webp`; thin strokes and solid fills bypass the halftone screen
  for continuous grainy lines, keeping halftone only on the recessed base stand and tray brackets)
  and a centred `"Print mode: off"` / `"Print mode: on"` label underneath. Plain mode shows the
  `--text-copy` outline with visible print grain (density variation, paper-tooth dropouts, rough
  edges, subtle hugging specks) and makes no request to the print host or WebGL; print mode shows the
  filled `--proof` blue drawing with paper-coloured knockout details (transparent alpha). Pressing
  the `<button type="button" aria-pressed>` sweeps the filled drawing across the outline (or back)
  over 220 ms with `clip-path` only (concurrent with the mode View Transition via a dedicated
  `printer-switch` VT name on the visible icon, with a 220 ms CSS fallback without VT; skipped
  immediately under `prefers-reduced-motion`), writes `localStorage["print-mode"]`, clears any
  `?print=` URL override, starts preloading `printEngine` / `livePrinter` on confirmed ON intent, and
  toggles the live hardware WebGL shader (`data-print="1"`, `data-print-gl="hardware"`, no
  `data-atoms`) on/off without reloading. Hardware WebGL availability
  (`failIfMajorPerformanceCaveat: true` + unmasked renderer check via `printGL.ts` `probe`) is probed
  only when the footer is near the viewport or on first interaction; without hardware graphics, on
  context loss, or on sustained slow video draws (>50 ms for 10 consecutive frames after warm-up,
  ignoring resizes), print turns itself off and the switch is disabled with the reason from
  `usePrintDisableReason()` in `printMode.ts` (default `"Print mode needs hardware graphics"`). The
  printer images carry no `data-ink` key and are never re-printed; the switch has no visible caption
  (`aria-label="Print mode"` plus `aria-pressed`), so the `footer-print-on` atoms still in
  `components/print/atoms.css` and `atoms-home.css` are unused until the next re-bake.
  `footer-print-note` only renders if print is unavailable. On mobile (`<640px`) in prebaked print video
  mode, `.site-footer::before` continues the `64%` white frosted tint beneath the `z-index: 2`
  halftone/paper overlays because `HomePageClient` clips `[data-print-glass]` to
  `#page-content-container`.
- **Plain homepage layout (no video):** Plain mode renders no homepage background `<video>`,
  no poster stills, no frosted/tinted panel, and no phone video spacer (`MobileVideoEntry`). Content
  sits directly on the plain white page background from `--page-top` using regular `poster.png`
  covers (same layout as the non-video Resume/Contact subpages). Print mode (`?print=on|baked|cpu|gpu|…`)
  keeps the background video, frosted/tinted panel, keyed posters, and phone spacer unchanged.
- **Simple live shader (`printLayers.ts`, `liveExtras.ts`, `printEngine.ts`, `livePrinter.ts`, `liveFrame.ts`, `flowPrinter.ts`, `pageTransitions.ts`):**
  Cache flowcharts share the animator clock and print dirty raster patches at up to 60 fps (30 for whole-chart fades or slower patches);
  current/next scenario mirrors are captured at idle, with only track-edge patches during holds, no draws while paused.
  One hardware-only main-thread WebGL context opens when print turns on (and is disposed/lost
  immediately on switch off). Static `[data-ink]` elements and auto-tagged `[data-live-ink]` text
  nodes (added by `autoTagLiveInk` in `components/print/liveExtras.ts` so live coverage no longer
  relies on hand-placed `[data-ink]` tags — covering split-flap labels, live video clock digits,
  and any other visible text outside `SKIP_ROOT`, `.rf-flip-card`, and `.case-video-time-ink`;
  repeated carousel marquee labels and keyed homepage posters `poster-keyed.png` included) are
  printed once via `mirrorAtom` + `PrintGL.draw(..., { atom: true })` into `--live-ink` blob URLs
  in document-space coordinates (matching `paper.webp` and the document-locked `paper-tile.webp`),
  in-view first then by distance in ≤ 8 ms idle slices; the initial above-the-fold batch swaps
  together with a 150 ms crossfade. When `[data-live-ink]` text changes (e.g. video clock ticking),
  it re-queues and keeps the previous image visible until the replacement decodes.
  `components/print/liveExtras.ts` routes every remaining non-media visual through the live shader
  in hardware mode (`data-print-gl="hardware"`): `SvgPrinter` prints inline `<svg>` icons/arrows
  (Return arrows, carousel arrows; identical SVGs share one GPU draw and track ancestor opacity and
  transforms); `FramePrinter` prints shell-only borders and backgrounds (`.case-image img[data-print-figure]`,
  `.case-video`, `.case-column-cell`, `.case-carousel-edge button`, `.mantine-SegmentedControl-indicator`,
  `.mantine-Tooltip-tooltip`) with cached hover/focus states; `RailPrinter` prints `.case-video-rail`
  tracks, fill bars, and playheads; and `FlipPrinter` prints the Emails `.rf-flip` split-flap board
  live onto `<canvas data-print-flip>` at ~30 fps while folding (stopping when settled). Only
  screenshots, videos, colour layers, and the pre-baked footer risograph printer art stay pre-made.
  The shared homepage glyph shader
  (`components/media/glyphImageHoverNoise.tsx` + `components/content/posterGlyphCanvasHost.tsx` +
  `components/media/glyphHoverConfig.ts`, `cellSize: 16`, `dpr: 3`, `0.72 s`
  reversible curve, `frameloop="demand"`, `gl={{ alpha: true }}`, `uTime = 0`) runs in **plain mode
  only** (`renderer === "off"`). The two Center Centre posters (`emails`, `cache`) step
  `16 → 11 → 8 → 6` and dissolve into the full image on the unchanged cubic curve. The four other
  homepage posters enable `showGlyphOnHover`, ease smoothly into phase-3 completion over `0.72 s`,
  and stop at fine glyphs on white: `genre-project` and `emotion` step `16 → 11 → 8 → 6`
  (`GLYPH_HOVER_FINE_CELL_SIZE = 6`), while the two Reddit posters (`campfire`, `party-game`) step
  `16 → 13 → 11 → 9` (`GLYPH_HOVER_REDDIT_STEPS`, stopping at 3 CSS px). The fine pass disables
  per-cell jitter, draws idle dots as a grid-invariant 3-canvas-pixel box scaled by cell area
  (`cellSz² / 36`) so resting tone holds at any final size (including Campfire's glow and Party
  Game's purple dots), uses 2-tap diagonal font sampling for non-dot glyphs, averages four `±1/256`
  samples on Emotion to fade stable `G`/`0`/`8` glyphs in the light's own hue over the idle dot,
  and keeps resting frames of all six posters and every state of `emails`/`cache` unchanged. In plain mode
  only `campfire` passes a dark reveal texture (for `uRevealInk`);
  `party-game` and `emotion` pass no reveal texture, `party-game-dark-poster.png`,
  `emotion-poster.png`, the Genre dark-palette shader remap, and the pre-GL dark hover crossfade in
  `app/globals.css` were removed. In live
  and prebaked print modes no glyph canvas mounts or runs, and both posters print directly from
  `poster-keyed.png` with the `1e3f830` hover card (`hover-tile.webp`). `glyphBridge.ts`,
  `renderGlyphPosters`, `<canvas data-print-glyph>`, and `preserveDrawingBuffer: true` were removed.
  The Genre globe and three experiment posters move in print mode through `MovingPrintPosters`.
  Hardware print uses the live controllers; software print uses Canvas2D for the globe and the
  game's asterisk, and lazy-loaded prebaked 3-second, 8 fps proof loops for campfire and emotion.
  The Genre poster draws outlined nodes with vector genre names (`genreGlobeNodes.json`): plain
  mode uses the `"color"` tone and `genre-poster.png`, while both print renderers use the
  monochrome `"ink"` tone and `genre-print-poster.png`. In plain mode, `PosterGlyphCanvasHost` sets
  `uInkStroke` (`4.5 / 1200`) on `GlyphImageHoverNoiseMesh` so the Genre poster's glyph pass keeps
  its exact node colours and `#151514` linework without edge-filter blackening or outline gaps, sets
  `uRevealInk` (`1`) and a low-resolution (`48×48`) GPU-blurred, temporally smoothed glow map
  (`components/media/campfireGlow.ts`) on the Campfire poster so non-flame cells around the fire
  body and base render warm amber/orange ramp glyphs (`.,:;i1t`) that fade to ordinary dots inside
  the outer three rows/columns (both live and static, without altering `frameCanvas`, keeping the
  same margin and overall glow tone at fine cell size), tints the Reddit Party Game poster's
  background dots slightly heavier, soft purple in plain glyph mode while keeping the same overall
  dot tone at rest and on fine hover, and
  `main()` skips zero-weight glyph passes.
  The Campfire poster plays the 16:9, 16 s bonfire loop (`campfire-loop.mp4`, black point `0.010`,
  `1.2×` width, centre `0.508` from top) with 510×510 stills at `0.5 s` and a prebaked print loop.
  The game poster is a 2D pixel asterisk in plain and print modes. Regenerate the experiment
  loops with `node scripts/bake-experiment-loops.mjs` on a machine with hardware WebGL.
  Interactive hover/focus/active states print on first use using the element's locked resting
  document origin (so grain never shifts) and are cached. Case screenshots (including carousel slides)
  print once from their originals via `riso.ts` (skipping `.riso-W.png` in hardware mode) into
  `<canvas data-print-still>` (or `--fitted` with `data-fitted="live"` in carousels). Visible playing
  videos print every frame via `VideoPlane`, with the home frosted panel blurred underneath
  (`PrintGL.backdrop`); paused case videos print one reusable frame refreshed on seek. The
  zero-WebGL prebaked mode (`?print=baked`) runs via `bakedLayers.ts` without mounting the glyph
  canvas or WebGL. Print toggles and internal page navigations (`/` <-> `/case/*`, Return link,
  and browser back/forward via Navigation API `traverse` with a capture-phase `popstate` fallback)
  crossfade smoothly via the View Transitions API (`pageTransitions.ts`: 180 ms for route changes,
  220 ms for mode changes, `cubic-bezier(0.22, 1, 0.36, 1)`; bypassed directly under
  `prefers-reduced-motion` and when VT is unsupported), holding the outgoing snapshot opaque
  (`mix-blend-mode: normal`) until incoming visible ink/glyph readiness completes within tight
  bounds (no unconditional video or frame-chain hold; `data-vt-preparing`, `data-ink-instant`,
  synchronous `toDataURL` encoding during snapshot preparation, `ImmediateResizeObserver` + R3F
  `advance()` pump for plain glyph readiness, and `loading="eager"` on `CasePoster`). Managed
  internal pushes pass `{ scroll: false }`, guard against skipped/superseded callbacks and
  wrong-route commits, keep scroll ownership until the matching route commit (aligning top, hash,
  or fresh mobile print video entry before snapshot capture), and apply a brief plain-mode opacity
  settle on non-VT/late swaps. Mobile print direct loads reserve the full pre-hydration spacer
  height with a static offset on `#page-content-container` (`print.css`) and suppress animated
  `top`/`height` transitions on `[data-print-glass]`; automatic `disablePrintMode` fallback
  re-anchors scroll to `#landing-header-container` (clamped at 0). Plain homepage posters show a
  dotted CSS mask preview (`data-glyph-preview`) until glyph readiness (unsupported/failed GL stays
  full-strength). On mobile (`<640px`), toggling print preserves the footer switch's viewport Y
  across `MobileVideoEntry` mount/unmount (including non-VT and reduced-motion paths).
  `livePrint.worker.ts`, `printedIntro.ts`, `posterScene.tsx`, `printImage.tsx`,
  and `printPlate.ts` were removed.
  See [docs/reports/2026-12-19-live-shader.md](docs/reports/2026-12-19-live-shader.md) for
  measurements and visual diffs against `2fb9a20`, and
  [docs/reports/print-toggle-phase4-budget.md](docs/reports/print-toggle-phase4-budget.md) for Phase 4
  budget measurements (`scripts/perf-print.mjs`).
- **Phase 4 live print budget optimizations (`printLayers.ts`, `liveExtras.ts`, `printGL.ts`,
  `liveFrame.ts`, `livePrinter.ts`, `printEngine.ts`):** Reuses pre-baked `.riso-W.png` media plates
  for case screenshots in hardware mode (`loadBakedPlate`, still drawn through `PrintGL` with the
  live paper atlas and T-31 AA rounded corners), pools GL targets/textures, batches visibility scans
  and `SvgPrinter` scroll sync (`scrollDynamic` for fixed/sticky ancestors only), sorts queued items
  once per slice, uses synchronous `toDataURL` + `afterImageReady()` during `data-vt-preparing`,
  polls `gpu.ready()` via timer during View Transitions, skips off-screen targets in
  `isFirstScreenReady()`, stops the `preparing` spin-loop (resuming on `data-vt-preparing` removal),
  and fixes `lastRenderGen < targetGen` in `whenScreenReady()`. Measured on M4 Max Chromium `159`
  (desktop `1440×900@2x`, phone `390×844@3x`): `load.firstPrintMs` dropped 6×–44× (`165.6–663.6 ms`),
  reduced-motion switch-to-printed hits **233–355 ms desktop / 237–485 ms phone** with zero 3 s hangs,
  all 12 scroll runs have **0 unprinted strips**, case-study idle is **0 pf / 0 gl** (home idle is
  `0 pf` with only `.ink-phrases` cycles), and `print-audit.mjs` reports `unprintedTotal: 0` and
  `inkOnlyColourLeaks: 0` on `/`, `/case/emails`, and `/case/cache`. Occasional >16 ms `print:frame`
  spikes remain when case videos cross the viewport, and headless Chromium home video printed fps is
  `6.29–7.25` (real Mac/WebKit and physical phone measurements remain open).
- **Prebaked print homepage video + halftone + frosted glass (`?print=baked|cpu`):** The homepage plays the grayscale master
  `https://assets.alexya.ng/about/about-loop-print-900p-v3.mp4` (v2 frames with a luma-only 3×3
  unsharp mask so dark areas keep shading; x264 slow/film CRF 16, 18.3 Mbps, 303.8 MB, 1600×900,
  30 fps, 3,984 frames, 132.8 s, v2's 69 keyframes forced). It sits under a filter-free Safari-safe
  blend stack: `color-dodge` `halftone-dodge.webp`, `color-burn` `halftone-burn.webp`, black and
  white clamp layers (so Safari never prints black or white splotches), `screen` riso blue
  modulated by `ink-film.webp` (the paper atlas's film mottle applied to the ink), then `multiply`
  `paper-tile.webp`. All tiles come from `scripts/bake-halftone-tiles.mjs`; the screen is 17.9° at
  1.875 CSS px pitch. The panel (`z-index: 1`, `rgb(255 255 255 / 64%)`, no backdrop blur) sits
  under the fixed overlays (`z-index: 2`), so video and panel print on one continuous screen while
  text and posters sit at `z-index: 3`.
  Poster hover shows `hover-tile.webp` as a fixed (viewport-locked) background so its dots and
  grain never move or rescale; the card fades in and its clip-path inset opens from 1% to 0.
- **Homepage intro:** the rotating intro is word-by-word: each word fades in on the original 2 s
  spring and rises 10px, 250 ms apart; a phrase fades out over 450 ms after a 3 s hold
  (`components/media/textFadeIn.tsx`, `.ink-phrases` in `print.css`).
- **Homepage header links:** `LandingHeader` renders a visible `<nav aria-label="Contact links">` row
  (`Email`, `GitHub`, `LinkedIn`) directly below the intro using the resting header-link styles
  (`whitespace-nowrap` on the `<p>`); it remains visible when the Resume or Contact panel is open,
  and `<main>` uses `mt-16 sm:mt-20`. Hovering (under `@media (hover: hover)`) or focusing
  (`:focus-visible`) each `.header-link` opens `16px` of `margin-right` on non-last links first
  (140 ms) and 70 ms later reveals a masked `::after` symbol on the right (copy icon on `Email` from
  `translateX(-3px)`, shared `:root` `data:` SVG `--ne-arrow` up-right arrow at stroke 1.4 on
  `GitHub`, `LinkedIn`, and the revealed email address from `translate(-3px, 3px)`, rendered via
  `background-image: linear-gradient(...)` so `PageMirror.pseudo()` skips it and styled with
  `var(--proof)` once inked in hardware print mode). On leave, the symbol fades out in place (90 ms)
  before the gap closes (75 ms delay, 180 ms) and restores its start offset out of sight
  (`prefers-reduced-motion: reduce` disables transitions and the check pop). On hover-capable devices
  without modifier keys or prevented clicks, clicking `Email` copies the address derived from
  `EMAIL_URL`, shows a 200 ms check pop (`data-copied` + `data-copied-icon`) for 1600 ms (holding
  `data-copied-icon` 110 ms past clear if pointer and focus already left so the check mark fades out
  without flipping back to the copy icon, falling back to `mailto:` if clipboard write fails), and
  announces `"Email address copied"` via a `<span role="status" className="sr-only">` inside `<nav>`
  outside the `<p>` (excluded from live ink via `.sr-only` and from editor fields); click propagation
  stays intact for visit tracking, and editor builds continue swallowing link clicks in capture
  phase. External homepage poster titles (`GenreProjectPoster` and the three `ExperimentsSection`
  posters, class `.external-poster-title`, not `CasePoster`) share the same `:root` `data:` SVG arrow
  masks (`--ne-arrow` at stroke 1.4 in plain, `--ne-arrow-bold` at stroke 1.7 and `var(--proof)` in
  print) via an unpositioned `::after` (`14×14`, `margin: 5px 0 0 5px`) with matching enter/leave
  timing so layout, wrapping, and editable field text/IDs stay unchanged.
  Hovering `Email` with a mouse or pen (90 ms dwell) or focusing it via keyboard (`:focus-visible`)
  expands a client-hydrated `.email-reveal-panel` row directly beneath the links (`grid-template-rows:
  0fr → 1fr`, 320 ms open / 260 ms close, zero space and `inert`/`aria-hidden` when closed) showing
  the `mailto:` address in `.header-link` style with its sliding arrow. Pure timing helpers live in
  `components/content/emailRevealTiming.ts` (30 s after first leave, 15 s on later leaves without
  shortening existing grants, deferred while above the viewport until back in view plus 15 s). In
  hardware print mode, `autoTagLiveInk` pre-prints the `[data-live-ink-preprint]` link at rest with
  `transform: none` before reveal so it never flashes unprinted text or bakes mid-motion; edit builds
  mark the row `data-edit-ignore` to skip field discovery while swallowing link clicks in capture phase.
- **Universal case media plates & dynamic UI:** `NativeMedia`, `PageMirror.resting()`, and
  `NativePlates` resolve pre-rendered `.riso-W.png` / `case-print-*.mp4` plates across all DPRs and
  arbitrary viewport widths via nearest-covering width lookup with aspect-ratio validation.
  Dynamic video timestamps use pre-rendered risograph glyph sprites (`components/print/clock-glyphs.webp`,
  baked via `scripts/bake-clock-glyphs.mjs`) in prebaked mode only (`html[data-print-gl="software"]:not([data-bake-ink])`);
  in live hardware mode, the real DOM clock text and `.case-video-rail` print through the shader
  (`liveExtras.ts`), alongside printed styling for Mantine `SegmentedControl` indicators, tooltips,
  and `CasePoster` hover cards.
  `html` and `body` set `overscroll-behavior: none; overscroll-behavior-y: none;` (`app/globals.css`)
  in both plain and print modes so scrolling stops at the top and bottom edges without shifting
  fixed layers. Use `node scripts/print-audit.mjs` to verify live coverage across `/`,
  `/case/emails`, and `/case/cache`.
  Case stills, carousel slides and videos show their colour originals at 80% (`--media-colour`)
  over the riso plate, so the print grain shows through; there is no colour fade. `MediaColour`
  places each still colour plane only once that still's print has mounted and finished fading in, `.ink-colour` covers fitted carousel slides, and the colour video
  sits over its plate video. Chart-like media opt out via `inkOnly` on `CaseImage`/`CaseVideo`
  (rendered as `data-ink-only` on the figure / colour wrapper, set on all six Cache Web Inspector
  network-timeline comparison recordings in `content/cache/figures.tsx`): both live and prebaked
  print modes skip the colour layer (`[data-print-colour]`, `.ink-colour`, and the elevated
  `.case-video-colour` rules) so only the riso print shows (with a monochrome ink-on-paper proof
  while a plate loads, and pros/cons table `QualityTag` badges held in `--proof` ink until their
  atom prints); plain mode still plays them in normal colour. Zooming a screenshot shows the colour
  original (or monochrome ink for `inkOnly` figures in print mode). Every plate and colour
  layer is rounded with `clip-path` (WebKit ignores an ancestor's border-radius on composited video).
- **Prior Phase 1–5 history (for reference):**
  Phase 5 (T-06) + T-01 harness (`scripts/perf-print.mjs`, report in
  [docs/reports/site-prerender-phase5-final.md](docs/reports/site-prerender-phase5-final.md)):
  strict capability probe, WebGL-free CPU tier (`data-print="1"`, `data-print-gl="software"`),
  and batched native plate positioning. Run `npm run build`, then `node scripts/perf-print.mjs --help`.
- Phase 4 (T-05). Home, Emails and Cache import their own
  atom rules; only the two cases share `atoms.css`. Interaction states are decoded before use.
  Hover/focus swaps use CSS, wrapped links use one patch per fragment, and carousel slides stay
  mounted and inert offstage. Neither their
  transitions nor the native-size inspector pan requests a new print. Hardware movie/frost
  rendering continues independently. See the [Phase 4 proof and staging notes](docs/reports/site-prerender-phase4-states.md).
- Phase 3 (T-04): real blue DOM proof on document-locked paper from SSR; no paper cover,
  bleed, navigation snapshot, static band renderer or band cache. Ordinary poster clicks still use
  client navigation. WebGL is for moving media, uncovered media sizes and isolated geometry misses.
  No WebGL, rejected software renderers, context loss and sustained slow draws keep
  `data-print="1"`, set `data-print-gl="software"`, and use native playback and blue proof on paper.
  The capability probe requires `failIfMajorPerformanceCaveat` and checks the unmasked renderer.
  A rejected probe never instantiates PrintGL. CSS ink and interaction states remain independent.
- On hardware, `livePrint.worker.ts` owns OffscreenCanvas WebGL. The main thread measures DOM boxes,
  mirrors only isolated missing/mismatched inputs and exchanges ImageBitmaps with the worker.
  One moving composite is in flight at a time. A second drawing buffer is created only for a second
  simultaneous output so comparisons don't alternate target sizes on every draw. Without worker GL,
  a strict hardware-only main-thread fallback uses the same LiveFrame passes. The offline atom baker
  still uses synchronous GPU rendering. After three warm-up draws, 18 draws above 12 ms in a rolling
  24 tear down live printing for this document. `?stats=1` exposes engine, adapter, timing and counts
  on the overlay plus `print:*` User Timing entries. Durations include submission and bitmap export,
  not display scan-out or a forced GPU finish.
- `npm run bake:print` builds production in bake mode. Run `npm run build` afterwards for the visitor
  build. Generated `components/print/{widths.css,atoms*.css,atoms.json}` and the local faces in
  `app/fonts/` belong together. Re-bake after type, copy, layout, chart or shader changes.
  Phone prose floors the viewport to 8px steps from 320 to 440, minus 96px. From 746 up it is 650px.
  Extra layout keys handle intermediate widths and the stepped figure/plate tracks.
- The staged atom host is the default `https://assets.alexya.ng/print`. Set `PRINT_ATOM_BASE`
  explicitly empty for proof-only or to the same staged base for both build and start. Use HTTPS
  or loopback, immutable WebPs and anonymous CORS. A server canary gates activation; a background
  worker checks each requested content address before CSS uses it. The print-toggle Phase 5 Chrome
  stage has **4,081 WebPs (71,240,636 bytes, 176 keys, 982 interactive / 23,203,834 bytes)**; 839
  missing delta WebPs (21,084,786 bytes) were staged additively to Oracle `/srv/portfolio-assets/print/`
  (19,470 files / 419M total, 0 missing from `stage.json`, HTTP 200 + `access-control-allow-origin: *`
  verified). All plain, `?print=baked`, and `?print=on` Chromium checks passed on desktop (`1440×900`)
  and phone (`390×844`) with 0 404s, 0 mismatches, 0 unprinted items, and 0 ink-only leaks (headless
  WebKit timed out on `page.evaluate` during `/case/emails?print=baked`). See
  [docs/reports/print-toggle-phase5-baked.md](docs/reports/print-toggle-phase5-baked.md). Stage only
  files listed in `out/print-atoms/stage.json` and verify before deploying. WebKit GPU qualification
  and Phase 3's separate scroll budget remain open.
- Video mode is the homepage default (`/`, `/?p=video`, and legacy `?p=about`); Resume and Contact
  retain their own panels without video. Below 640px, a `100svh - 56px` spacer precedes the clipped
  frosted panel. New visits and client navigation home enter with 28px of video above the panel;
  scrolling to zero reveals video with 56px of panel at the bottom. Previously visited history
  entries retain browser scroll restoration. The Center Centre heading uses a full-ink 1px solid
  rule in print mode (`html[data-print]`) so halftone printing keeps it continuous, and a dashed
  `30%`-opacity rule (`html:not([data-print]) [data-ink="centre"] .border-black`) in plain mode.
  The glass wrapper clips only on mobile; desktop overflow stays visible for the print mirror.
  The home player waits for the tier decision (including successful shader link on hardware).
  The same check chooses the player and sets `data-print-gl` on the root:
  - Hardware GL (including Chrome Metal and WebKit on the reference Mac) prints the grey
    `https://assets.alexya.ng/about/about-loop-print-900p-v2.mp4` live, with the animated intro,
    moving image behind frosted glass and the same small paper atlas as the case pages.
  - The home panel's frost differs by path. Hardware GL prints the video blurred under the panel
    (`PrintLayers.frost`, `PrintGL.backdrop`): the stylesheet's `backdrop-filter` radius (16px) read from the
    computed style, the panel's rounded corners, mobile clipping and current opacity, inserted between the video and the
    native foreground. The video crop is composed into a target at 4 CSS px per texel and blurred by two 25-tap passes, so cost
    follows panel area, not viewport pixels. A one-pixel white layer prints the 80% panel tint. Native playback uses an
    opaque paper tile (no movie shows through, no blur). The unprinted fallback has no `backdrop-filter` and is 90% white.
  - CPU tier (including SwiftShader, llvmpipe, WARP, Basic Render and no WebGL) plays native AVC
    from `https://assets.alexya.ng/about/home-print-v2-<width>x<height>-h264.mp4` beneath native
    ink. The frost is a fixed tint. The rotating words use preprinted DOM layers; the movie never drives a live print. At mount, choose the first covering 2× raster: 780x1688, 860x1880,
    2880x1800 or 3840x2400. Centre on whole device pixels and only re-crop on resize. Larger views use
    the last print at an integer multiple: the full 5120x3200 bake exceeded twice the source bytes and
    WebKit rejected the 5K AVC decode test. Phone playback starts on the street or at the stream;
    desktop playback starts on the street. Only those entries have a clean nearby AVC seek point.
    Both play the full loop.
  - In plain mode (the default): no background video, poster stills, panel, or phone spacer; content renders directly on white.
    Live and colour players choose among all eight chapter starts. The street dissolves directly
    into the lake sunrise. There is no fireplace or aspen sequence (3,984 frames, 30 fps, 132.8 s).

  Stage all six versioned assets before deploying this revision; leave the old names in place.
  See the [V2 manifest and playback checks](docs/reports/site-prerender-home-video.md).
  After a shader or grey master change, remeasure clean chapter entries and run `npm run bake:video`
  with Node 22.13+, Playwright WebKit (or `--chrome` for installed Chrome), ffmpeg, ffprobe, cc,
  pkg-config and x264 headers/library. Use `-- --input PATH` for an unstaged master. Check ignored
  outputs under `out/home-video/candidate/` for byte budget and decoder support before staging.
  The bake refuses a seek point over stationary ink or a decoded change in a stationary macroblock.
  The 13 original clips remain on that asset host unused. A frosted panel extends 64px (md and up)
  past the content. Posters are printed like the rest of the page (blue halftone) but in video mode from
  `poster-keyed.png` (white keyed to transparent with the poster shader's white rule, un-premultiplied
  colour), so the printed panel shows through. The proof uses the same source images
  (`poster.png`, or `poster-keyed.png` in video mode) in both live and prebaked print modes
  (`?print=on|baked`) and when WebGL is unavailable; in plain mode only, the homepage renders
  through `GlyphImageHoverNoiseMesh` (reading `poster.png`).
  The unused `posterScene.tsx`, `printImage.tsx`, and `printPlate.ts` modules were removed. Regenerate a case's keyed PNG if its `poster.png` changes.
  Only the two homepage cases (`emails`, `cache`) have one.
- Printed paper colour: the shader's base paper is rgb(238, 239, 243), but the halftone speckle makes blank paper average
  rgb(236.6, 237.7, 242.3) (production build, 1440×900, Chrome and WebKit at DPR 1 and 2, equal weight per
  capture; sampled the blank left margin at x=24..188, y=80..860 CSS px on /case/emails). The html
  background, `--print-paper` and Next's `themeColor` use #edeef2 so Safari chrome matches. Native
  document painting means there is no finite GL reach at viewport edges. Rubber-band scrolling and
  toolbar collapse still need a real iPhone check.
- At 2× each cell is 0.5 CSS px independent of DPR. Text's 17.6° tint screen repeats every
  1.875 CSS px (3.75 cells; a 3-cell pitch quantises into strong diagonal beat stripes); its phase is local to each atom and the paper remains document-locked.
  Atom opacity is quantised to 64 levels (16 made hard-edged blotches in large dark areas; 64 is
  indistinguishable from continuous ink at about half its size). White pinholes in the ink keep
  5% of cells.
  The raster budget in `printBands.ts` now bounds only large live composites.
- `npm run bake:paper` exports the page shader’s position-only gain and film to
  `components/print/paper.webp` (73,508 bytes, two periodic 512² planes, 256 CSS px per repeat).
  The live page and sharp media sample this atlas in document space; the native compositor
  uses its decoded gain (the companion `paper-tile.webp`), not a second noise source. If the atlas
  fails to decode, live hardware prints keep procedural paper; native plates still use the CSS tile.
  The fingerprinted `/_next/static/media/` path is already allowed
  by the Cloudflare rule. Existing hosted home-video encodes have not been replaced.
- As of 2026-11-20 the Cloudflare cache rule "Portfolio: cache static site at Cloudflare before
  Vercel" was disabled. Restore it by enabling that rule under Cache Rules; the edge mitigation
  script describes the enabled configuration and re-enables the rule if reapplied.
- Cloudflare's custom rule "Portfolio: block paths that cannot resolve before Vercel 404s" answers
  every path it does not list with a 403 page, so a new public folder or file type needs a rule
  entry. Its `/case/emails/charts/` entry (2026-12-16) is unused: the Emails charts are now drawn
  in content/emails/resultsFigures.tsx, with no embeds or chart files.
- **Plain-mode chart styling & Emails Results headings:** In plain mode (`html:not([data-print])`),
  the Emails results graphics (`content/emails/resultsFigures.tsx`, `rf-` classes) and Cache request
  flowcharts (`content/cache/flowFigures.tsx`, `cf-` classes) use a contemporary sans-serif,
  colour-coded style defined by shared CSS variables at the end of `app/globals.css` (warm amber
  `#c67514` / `#a34700` for manual/before/QA-caught/miss paths, teal-blue `#187594` for app-era/
  after/browser role, red `#b42318` for production errors, green `#23743b` for cache/savings,
  indigo `#2d388a` for Our Droplet / added middleware, neutral slate `#8490a0` / `#525d6d` for
  nits/external systems/axes). Cache flowcharts break out to `--case-width` in both modes, placing
  one box per system side by side with two-way arrows between them and caches under their apps
  (solid every visit, double preloaded, heavy hit, dashed miss); narrow containers turn the same
  diagram into full-width stacked boxes with straight vertical arrows. Step pills sit in
  the arrows, with real gaps in the resting shafts for print; the snapshot return runs
  up the right side. Balanced labels stay within gutters, and vertical arrows share fixed
  columns. In plain mode with motion enabled, a pure-CSS
  timeline (`content/cache/flowSchedule.ts`, `flowAnimator.tsx`, one `data-run` flip per run)
  names the playing scenario with a progress track and colors only its arrows; Phase 2 runs
  browser hit, droplet hit, then miss. Both layouts also animate in hardware print through
  `components/print/flowPrinter.ts`: blue ink, paper-locked grain, halftone tints, reached solid
  pills, packets, rings and waiting bars. Software/baked print and reduced motion keep the
  resting chart. Motion pauses off-screen or in hidden tabs and returns to the still chart
  during editor focus/comment blocks and transition snapshots; layout and text changes
  re-capture the sources. Their baked atoms are stale until the next `npm run bake:print`, so
  `?print=baked` shows them in DOM ink. All print chart styling remains ink-only.
  All six Emails Results chart sections now carry
  stat-led `##` subheaders in `content/emails/content.tsx` (printed live via auto-generated
  `data-ink` keys and baked in `?print=baked`). In plain mode (`html:not([data-print])`), the Emails
  carousel side controls (`.case-carousel-edge`) render as compact sticky floating pill buttons
  beside the slide (`Stage N →` / `← Stage N` on desktop, `44×44px` circular arrow buttons below
  `960px`) instead of full-height bordered edge strips, while print mode keeps the original
  marquee edge strips unchanged. In both modes, `CaseCarousel` also renders an accessible
  `role="tablist"` row at the top (`Stage 1` / `Stage 2` / `Stage 3`, with muted stage subtitles
  beneath on `>= 640px` and `Stage N` only on phones) styled after `SegmentedContent` with
  `.ink-tab` / `data-ink` tags (printed live in `?print=on` including active tab rules/wash via
  `FramePrinter`, and baked in `?print=baked`). See
  [docs/reports/2026-12-19-plain-mode-charts.md](docs/reports/2026-12-19-plain-mode-charts.md).
- Case-study figures use the original local PNGs. Click or tap a screenshot to inspect it at native
  size within its printed frame; drag or use arrow keys to pan, tap again or press Escape to reset.
  Only the rounded interiors of these screenshots and case videos use the sharp riso plate
  (`components/print/riso.ts`): a 0.42 ink threshold and a 5-raster-pixel 45° screen, with no halo.
  Paper/reverse tone comes from the mirror's canvas filter, or from the riso shader where the browser
  ignores canvas filters (WebKit). Extended gutters and document-locked sampling keep the screen and
  grain continuous across live frames; the screenshot outline is a native keyline.
  Run `npm run bake:riso` after changing a screenshot, its tone, widths or the ink shader
  (Node 22.13+; install the matching headless WebKit with `npx playwright-core install webkit`).
  Both bake passes apply the live shader's paper/reverse tone to the unfiltered source.
  Commit the lossless ink plates and compact source perimeters next to the originals along with
  `components/print/risoSizes.json`. Each matching rounded 2× width uses its plate at 1:1 instead of
  loading the original for ink. A native image multiplies its ink into the shared paper inside
  the rounded clip. The edge file is still checked; native frames skip rim reconstruction. Width, tone, dimensions
  and both files must match. Unmatched resting non-carousel frames use live hardware or a tinted native proof on CPU.
  Re-run `npm run bake:print` for the fitted carousel WebPs. Inspection pans the colour original
  inside the keyline; no inspection plates are baked. No-GL still supports decoded state ink and native-image proof.
- Case motion: hardware GL retains the live sharp pass. CPU uses matched 30 fps AVC
  plates only at matched widths. The original drives controls, sync and colour. Until the print is
  playable (including a 404 or wrong size), the colour recording shows alone.
  At phone tracks 384–423 and 424–447, stacked recordings use the staged full figure width
  and slide recordings use the centred media measure. The CPU path never generates a GL poster.
  Hardware reuses the paused print until a seek.
  Rebuild with `npm run bake:case-video -- --all --retry`, then `npm run bake:case-manifest`.
  Stage **only** the files named in ignored `out/case-video/stage.json` at
  `https://assets.alexya.ng/about/case-print-<sha256>.mp4` with byte ranges. The browser manifest is
  `components/print/caseVideoSizes.json`; see [results and limits](docs/reports/site-prerender-phase2-media.md).
- Case videos play inline. Beneath each frame, one typeset line set like the caption (no boxes) gives play/pause, elapsed time, a hairline timeline to tap or drag, and the length; paused reads in full ink. Tap either recording in a cache comparison to toggle the pair; its single line spans both and adds Restart.   The Emails tool collage (`Gallery of email tool` in `content/emails/figures.tsx`, six recordings)
  sits behind a collapsed-by-default `CaseDisclosure` (`components/content/caseDisclosure.tsx`,
  `"See the email app"` / `"6 clips"`, 300 ms height/opacity reveal, `aria-expanded` /
  `aria-controls`, videos unmounted and unfetched while collapsed, paused and unmounted on close),
  hides per-video controls (`controls={false}` on `CaseVideo`), and shares one `VideoGroupControls`
  line beneath the collage (`components/media/videoGroupControls.tsx`) that plays/pauses all six
  together (`Pause all` / `Play all`), follows the longest recording (`eta-demo-html-editor.mp4`,
  ~0:30) for elapsed/total/seek while wrapping shorter loops modulo duration, pauses off-screen,
  and lists all six video IDs in `aria-controls` (both live `?print=on` and prebaked `?print=baked`
  cover the disclosure toggle, revealed collage captions, and `video-Play-all`/`video-Pause-all`;
  `scripts/bake-print.mjs` opens collapsed disclosures before collecting atoms).
- `tsconfig.json` excludes the nested `iot-demo/` repository so its work never breaks the type check.
- **Editor intro rotation:** Intro phrases rotate in order with live fade/word timing using the current edited text; pointer, caret, selection, comments, panels and publishing hold new turns. Button picks animate and reveals stay instant, both holding automatic rotation for 15 seconds.
- **Editable mirror (`NEXT_PUBLIC_EDIT=1`):** `components/edit/` (loaded only in edit builds, zero bytes in the public build) adds direct in-place DOM editing, margin rotate/popup controls for hidden copy, and a bottom-right undo/redo/autosave corner bar, served by `scripts/edit/server.mjs` (`/__edit/*` + `next start` proxy) and written back to source via `scripts/edit/apply.mjs`. The server also stores persistent selection comments, wakes an agent through a durable executable queue, and exposes `scripts/edit/comments.mjs` for agent replies and pending text edits. Optional draft-branch publishing checks exact selected revisions, applies and type-checks text, invokes an owner-configured publishing executable, and tracks deployment with restart recovery. Publishing validates the reviewed draft head, creates only the selected tree with a private index and a conditional branch update, waits for any surviving publish command after restart, and records confirmed pushes separately from deployment. Source checks share a parse cache; interrupted server merges and successful dependency installs have durable records. Return splits paragraphs and Shift+Return inserts line breaks; published splits and emptied paragraphs retain safe edit and undo behavior. Once the served build contains a published commit, the server clears matching published edits as `applied-upstream` before pages read them (while keeping newer edits rebased on the published text); dismissing an unplaced edit uses `reason: "dismissed"` so it never creates a reverse edit, while owner undo from an older build stays pending against the newly published text and reconciliation reasons are cleared on fresh owner edits (see `scripts/edit/README.md`).
