# Live shader print mode report (T-04)

Date: 2026-12-19  
Branch: `ops-worker/w-9b2127b8` (base `7ab7616`)  
Reference build: `ref-2fb9a20` (`http://127.0.0.1:4320`) vs live build (`http://127.0.0.1:4321`)

## Hardware WebGL check (`ops browser` light engine)

Both light engines received real Apple M4 Max hardware WebGL 2.0 with `failIfMajorPerformanceCaveat: true`:
- **Chromium:** `Google Inc. (Apple)` / `ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version)` (`WebGL 2.0 (OpenGL ES 3.0 Chromium)`)
- **WebKit:** `Apple Inc.` / `Apple GPU` (`WebGL 2.0`)

## Engine shape

- **One main-thread hardware WebGL context** (`livePrinter.ts` + `liveFrame.ts` + `printGL.ts`), opened only when print mode activates (`data-print="1"`, `data-print-gl="hardware"`, no `data-atoms`). No worker, no bands, no tiers, no rolling governor. `livePrint.worker.ts` and `printedIntro.ts` removed; `printBands.ts` reduced to `Stats`, `intersect`, `pad`, `place`.
- **Static `[data-ink]` blocks:** `mirrorAtom(..., origin)` paints with `PageMirror` (`liveRiso = true`), draws with `PrintGL.draw(..., { atom: true })` at a locked document-space origin, encodes asynchronously via `canvas.toBlob`, decodes, and binds `--live-ink`. In-view blocks print first (batched swap, 150 ms crossfade); remaining blocks print by distance in ≤ 8 ms idle slices (`requestIdleCallback` where supported, `requestAnimationFrame` on WebKit). Hover/focus/active states sample synchronously via `[data-ink-sampling]` (disabling transitions and unmasking `data-ink-ready` for one turn) with the same locked origin so grain never moves, then cache per state. Repeated `.edge-label` marquee prints share one cached blob URL. Poster atoms defer drawing whenever `PageMirror.loading` is true for a block containing `img, iframe`.
- **Still media (case screenshots):** Printed once from original PNGs via `riso.ts` (never fetching `.riso-W.png`) into `<canvas data-print-still>` (resting) or `--fitted` with `data-fitted="live"` (active carousel slides).
- **Moving media:** Visible playing `<video>` elements print every frame via `VideoPlane` (`requestVideoFrameCallback`); paused case videos reuse one frame refreshed only on seek/resize. Home video composites the blurred frosted panel (`PrintGL.backdrop`) in the same pass. Case videos toggle `data-video-ink` so `.case-video-colour` sits over the printed canvas at `0.8` (`--media-colour`), while `VideoPlane` ignores `.case-video-colour` opacity so the print stays opaque.
- **Safety teardown:** No hardware GL, context loss, shader error, or 10 consecutive non-single draws > 50 ms (after 5 warm-up draws, ignoring 750 ms resize windows) calls `disablePrintMode(reason)`, which removes print layers, releases GL, returns to plain, and surfaces the reason via `usePrintDisableReason()` in `siteFooter.tsx`.
- **Prebaked mode preserved:** `?print=baked`, `cpu`, `no-gpu`, `software`, and `proof` run through `bakedLayers.ts` with zero WebGL (`data-print-gl="software"`, `data-atoms` when `data-atoms-available`).

## Budget measurements (1440×900 @ DPR 2, unless noted)

| Check | Budget | Chromium | WebKit |
|---|---|---|---|
| Switch press → first printed screen (desktop) | ≤ 500 ms | **239 ms** after 900 ms footer anim (1,139 ms total) | — |
| Switch press → first printed screen (phone 390×844) | ≤ 1,000 ms | **116 ms** after 900 ms footer anim (1,016 ms total) | — |
| Load `firstPrintMs` (`/`, `/case/emails`, `/case/cache`) | — | 144–315 ms | 186–417 ms (cold first `/` hit 2,172–2,792 ms) |
| Scrolling `print:scroll` max (`/`, `/case/emails`, `/case/cache`) | ≤ 16 ms | 0.3 / 11.3 / 0.1 ms | 0 / 1 / 1 ms |
| Scrolling `longtask` count | 0 | **0** on all 3 routes | **0** on all 3 routes |
| Unprinted blanks while scrolling | 0 | **0** on all 3 routes | **0** on all 3 routes |
| `print:frame` max (on first video frame entry) | — | 1.1 / 30.3 / 17.4 ms | 2 / 62 / 4 ms |
| Video frames in 1.5 s idle (`home` `idleDeltaVideo`) | full fps | 26 (~17.3 fps, headless ANGLE; `getVideoPlaybackQuality` sample 12.6 fps) | 45 (30.0 fps native; `getVideoPlaybackQuality` sample 8 fps mid-seek) |
| Case video `getVideoPlaybackQuality` fps (`/case/emails`, `/case/cache`) | full fps | 81.9 / 81.8 (multi-element/high-rate) | 306.5 / 165.9 (multi-element/high-rate) |
| Idle work with no video (`/?p=resume`, 2 s) | 0 | `glDraws: 0`, deltas all `0` | `glDraws: 0`, deltas all `0` |

Note on pre-bake candidates (design §5, deferred to phase 4):
- Chromium's live full-screen 2880×1800 home video composite runs around ~14–20 ms steady-state on ANGLE Metal (`maxDrawMs` up to 50–60 ms cold), putting headless Chromium below 30 fps on the homepage video. This matches design §5 candidate #1 (pre-baking the home video halftone if it misses full frame rate).
- Entering a new `CaseVideo` during scrolling triggers one synchronous sharp `riso` pass inside `print:frame` (30.3 ms Chromium / 62 ms WebKit on `/case/emails`, 17.4 ms Chromium / 4 ms WebKit on `/case/cache`), though `longtask` stayed 0 and `print:scroll` stayed ≤ 11.3 ms.

## Plain default, software-GL, toggle, and prebaked checks

- **Plain HTML (`curl`):** `/`, `/case/emails`, `/case/cache` emit no `data-print` and no `data-atoms`.
- **Plain runtime (`/` Chromium):** 0 canvases, no overlay, 0 requests to `assets.alexya.ng/print` / `paper.webp` / `.riso-`, footer button `aria-pressed="false"`, `"Print mode: off"`.
- **Software GL (`--software-gl`, `?print=on`):** Print turned itself off cleanly (`data-print: null`, `data-print-gl: null`), footer button `disabled` with `data-print-unavailable` and note `"Print mode needs hardware graphics"`.
- **Switch toggle & persistence:** Pressing ON sets `data-print="1"`, `data-print-gl="hardware"`, `data-atoms: false`, `localStorage["print-mode"]="on"`, `aria-pressed="true"`, 1 WebGL context, 0 print-host / `.riso-` requests. Reload restores live hardware mode. `?print=off` overrides saved `"on"` back to plain without erasing storage. Pressing OFF removes `[data-page-print-overlay]`, clears all `--live-ink` / `data-ink-ready` / `data-print-still` / `data-video-ink`, and releases the GL context.
- **Hover caching (`/case/emails` author/return link):** First hover printed state `"hover"` and cached the blob URL (`b5-2b606f0a3253`); subsequent hover reused the exact same cached URL with the same document-space origin.
- **Prebaked mode (`?print=baked`, full scroll sweep):**
  - Chromium: `/` **11/11** non-footer atoms baked (0 fallbacks, 0 live), `/case/emails` **112/112** (13 plates, 0 live), `/case/cache` **73/73** (2 plates, 0 live).
  - WebKit: `/` **11/11** non-footer atoms baked (0 fallbacks), `/case/emails` **112/112** (15 plates, 0 fallbacks), `/case/cache` **73/73** (2 plates, 0 fallbacks).
  - Footer keys (`footer-print-on`, `footer-copyright`) remain unbaked per `STATE.md` until the footer re-bake.

## Visual comparison against `ref-2fb9a20`

Side-by-side PNGs and 1:1 crops were captured at 1440×900 and 390×844 (DPR 2) in both Chromium and WebKit for `/`, `/?p=resume`, `/case/emails`, and `/case/cache`.

**Matches:**
- Serif/sans typography, halftone pitch (1.875 CSS px @ 17.6°), dot reconstruction, pinholes, ink blue hue, film mottle, and paper tooth match `ref-2fb9a20` across Chromium and WebKit.
- Keyed homepage posters render cleanly over the blurred frosted video panel (after fixing the `PageMirror.loading` deferral race so posters are never committed blank).
- `/?p=resume` matches closely in layout, bullets, rules, links, and paper tone.

**Intentional / repo-level differences vs `ref-2fb9a20` (files outside this task's edit scope):**
- Home frosted panel uses `bg-white/80` in `homePageClient.tsx` (`ref-2fb9a20` used `bg-white/60`).
- Case screenshots and videos show colour originals at `80%` (`--media-colour: .8`) over the sharp riso plate (`ref-2fb9a20` faded centered images to 100% colour), and single-column case figures use the narrower text measure from current `app/globals.css`.
- Sub-opaque `[data-ink]` headings/metadata (`opacity-40`, `opacity-60`, e.g., case-study author and metadata line) render lighter than `ref-2fb9a20` because `atom` mode divides out root opacity before `plate.ts` applies `textInkExponent = 3`, letting CSS apply the exact intended opacity.
- Current branch includes `<SiteFooter />` (drum switch + label + copyright line); `ref-2fb9a20` had no footer.

**Bugs found and fixed during verification:**
1. `entry.printing` cleared before `img.decode()` finished, combined with `style` attribute mutations triggering `layout()` → fixed by holding `entry.printing` until decode settles and ignoring `style` on `[data-ink]`.
2. `animationstart` listener re-queued `[data-ink]` elements when their own `ink-fade` animation started → fixed by ignoring `event.animationName === "ink-fade"` and guarding `invalidate()`.
3. Keyed posters printed empty when DOM `<img>` was complete before `PageMirror`'s internal `Image` cache decoded → fixed by deferring when `this.mirror.loading && el.querySelector("img, iframe")`.
4. WebKit blank `emails-keyed` poster after rebase: `imagesReady().finally()` and `PageMirror`'s `image.onload` both queued a second resting print; the second print revoked the first blob URL while the first print's `apply()` was still queued inside `initialApply` (same `entry.generation`), overwriting `--live-ink` with the revoked URL (`fetch` failed, `naturalWidth === 0`). Fixed by guarding duplicate resting prints (`entry.states.has("rest") || entry.printing`), checking `entry.states.get(state)?.url !== url` inside `apply()`, deferring replaced-URL revocation by one `requestAnimationFrame`, and rejecting/retrying blank prints (up to 5×, 250 ms backoff) via `hasInkPixels()` before marking `data-ink-ready`.

## Homepage poster glyph shader restoration (T-09)

Date: 2026-12-18 (local) / 2026-12-19 (UTC)
Branch: `ops-worker/w-02e032a9` (base `c405782`)
Server: `http://127.0.0.1:4361` (light `ops browser` engines, Apple M4 Max GPU, DPR 2)

### Implementation summary
- Restored `components/media/glyphImageHoverNoise.tsx` from `9930dc2^` (exact shaders, font atlas, `cellSize: 16`, `mediumCellSize: 11`, `mediumFineCellSize: 8`, `hoveredCellSize: 6`, `0.72 s` cubic curve `2.4 * (0.4 * p + 0.6 * p^3)`, `stagger: 0.6`, `uTime = 0`). Switched `<Canvas>` to `frameloop="demand"` with `preserveDrawingBuffer: true` and wall-clock `performance.now()` delta (`dt <= 0.1`, first wakeup frame `dt = 0`) so idle renders 0 frames and wakeups never jump.
- Restored `components/content/posterGlyphCanvasHost.tsx` with a priority-1 `useFrame` calling `gl.render(scene, camera)` then notifying `components/print/glyphBridge.ts` (zero-dependency bridge so `printEngine`/`bakedLayers` never import Three.js or R3F). Split `PosterGlyphReadyContext` out of `PosterGlyphRegistryContext` after catching a registration/unregistration loop when `readyIds` changed.
- Wired `components/content/casePoster.tsx` (preserving `Link`, `prefetch`, `?print=`/`?stats=` query carry, `data-ink`, `data-print-poster`, `data-print-src`, keyed fallback `<Image>`, and disabled variant) to register `poster.png` with `dpr: 3` and `keyWhiteToAlpha: isVideoMode`, plus the phone `<640px` centred-in-viewport reveal.
- Updated `components/print/printLayers.ts`, `components/print/printEngine.ts`, and `components/print/print.css` so live print skips static bare-image atoms on `[data-glyph-poster]` and prints each poster sub-rect from the glyph canvas via `PrintGL.draw(..., { atom: true })` at a snapped document-space origin (`4 px` dot gutter) into `<canvas data-print-glyph>`. Both posters print once initially so `[data-glyph-host][data-glyph-printed]` hides the raw glyph canvas without mobile bleed-through; afterwards only visible changing posters reprint.
- Removed unused `posterScene.tsx`, `printImage.tsx`, and `printPlate.ts`. Updated `AGENTS.md` to name `GlyphImageHoverNoiseMesh`.

### Verification measurements (`1440×900` and `390×844` @ DPR 2)

| Check | Chromium | WebKit |
|---|---|---|
| Plain HTML `<html ...>` | No `data-print`, no `data-atoms` | No `data-print`, no `data-atoms` |
| Plain `/` glyph canvas | 1 canvas (`1950×2322`), `imgOpacity: 0`, 0 print-host requests | 1 canvas (`1950×2322`), `imgOpacity: 0`, 0 print-host requests |
| Plain hover reveal (`emails`) | 40 changed frames, `650.1 ms` span (`~667 ms` incl. frame 0; theoretical `phase4` finish `~661 ms`) | 38 changed frames, `649 ms` span (`~666 ms` incl. frame 0) |
| Live print `?print=on&stats=1` | `hostPrinted: 1`, `rawCanvasOpacity: 0`, `glyphFrames: 4` idle, `glyphMaxMs: 15.6 ms` (load) / `22.8 ms` (hover) | `hostPrinted: 1`, `rawCanvasOpacity: 0`, `glyphFrames: 4` idle, `glyphMaxMs: 57 ms` (cold/combined first frame) |
| Live print hover reveal (`emails`) | `20` sampled changes, `616.4 ms` span unblocked (`glyphFrames: 4 -> 27`, 23 frames) | `12` sampled changes, `721 ms` span with screenshots (`glyphFrames: 4 -> 19`, 15 frames) |
| Idle poster reprints (video playing/paused) | `0` (`glyphFrames` stayed `4` across 597 video frames and 1 s paused idle) | `0` (`glyphFrames` stayed `4` at rest) |
| Grain invariance (video paused, hover `f1` vs `f2`) | `0/120,000` videoEdge, `0/54,000` panel, `0/330,000` cachePoster, `0/30,000` gap (`maxDelta: 0`)* | `0/160,000` videoEdge, `0/72,000` panel, `0/440,000` cachePoster, `0/40,000` gap (`maxDelta: 0`) while `emailsPoster` changed `49,481/416,000` (`11.8945%`, `maxDelta: 209`) |
| Phone `390×844` centred poster | Plain & `?print=on`: centred poster resolved, uncentred stayed glyphs | Plain & `?print=on`: centred poster resolved, uncentred stayed glyphs |
| Prebaked `?print=baked` | `printGl: software`, `atoms: true`, `hasGlyphHost: false`, 1 hidden canvas | `printGl: software`, `atoms: true`, `hasGlyphHost: false`, 1 hidden canvas |
| Footer switch ON → OFF (plain `/` → print → plain) | ON: `glyphCanvases: 2`, `rawOpacity: 0`; OFF: `glyphCanvases: 0`, `rawOpacity: 1`, `imgOpacities: [0, 0]` | — |

\*In Chromium paused-video capture, `ops browser hover` finished its built-in wait before `f1`, so `f1` and `f2` both showed the resolved poster (while `emailsPoster` changed `118,021/312,000` (`37.83%`) between live-video `f1` and `f3` with `0/312,000` once settled over the opaque `hover-tile.webp`). WebKit `f1` vs `f2` captured a true mid-reveal vs resolved pair with video paused, confirming exact `0.0000%` grain change outside the poster.

Screenshots saved under `/Users/alexyang/Runtime/portfolio/tmp/thread-d40a62284488/verify/` (`chr-plain-idle.png`, `chr-plain-hover-{1,2,3}.png`, `chr-print-idle.png`, `chr-print-hover-{1,2,3}.png`, `chr-plain-phone.png`, `chr-print-phone.png`, `chr-baked.png`, `wk-plain-idle.png`, `wk-plain-hover-{1,2}.png`, `wk-print-idle.png`, `wk-print-hover-{1,2,3}.png`, `wk-plain-phone.png`, `wk-print-phone.png`, `wk-baked.png`, `crop-{chr,wk}-idle.png`, `chr-toggle-off.png`).

Note: `uTime` stays `0` as in `9930dc2^`, so glyph cells are still at rest and animate only during the `0.72 s` hover/phone-centre transition (no idle GPU work). Not verified: real iPhone hardware, WebGL-disabled browser fallback end-to-end (probe + `GlyphErrorBoundary` + fallback `<img>` are wired in code), and Chromium footer toggle with WebKit.

## Glyph shader plain-only and smooth transitions (T-10)

Date: 2026-12-19  
Branch: `ops-worker/w-17aad705` (base `38c9582`)  
Server: `http://127.0.0.1:4360` (light `ops browser` engines, Apple M4 Max GPU, DPR 2)

### Implementation summary
- **Glyph plain-only:** Deleted `components/print/glyphBridge.ts`; reverted glyph print code in `components/print/printLayers.ts`, `components/print/printEngine.ts`, and `components/print/print.css`; removed `preserveDrawingBuffer: true` from `posterGlyphCanvasHost.tsx` and the unused default export in `glyphImageHoverNoise.tsx`; gated `PosterGlyphCanvasHost` to `renderer === "off"`; skipped viewport-centre listeners when `!glyphActive` in `casePoster.tsx` and switched `initialPosterStateRef` to a live ref so print-to-plain toggles register fresh state. Added `loading="eager"` on `CasePoster`'s `<Image>` so `poster-keyed.png` loads immediately inside View Transitions.
- **Smooth print and page transitions (`components/print/pageTransitions.ts`, `printMode.ts`, `PagePrintOverlay.tsx`, `print.css`, `printEngine.ts`, `printLayers.ts`, `posterGlyphCanvasHost.tsx`, `mobileVideoEntry.tsx`):**
  - Crossfade via `document.startViewTransition` (380 ms `cubic-bezier(0.22, 1, 0.36, 1)`, `::view-transition-old(root)` held at `opacity: 1` with `mix-blend-mode: normal` underneath fading `::view-transition-new(root)` so mid-frames never dip toward blank or brighten white paper; shortened to 80 ms under `prefers-reduced-motion`). Falls back to direct swap if `startViewTransition` is unavailable.
  - Because View Transitions suppress `rAF`, `requestIdleCallback`, `ResizeObserver`, and defer `canvas.toBlob()` while `updateCallback` is pending: timer scheduling activates only under `html[data-vt-preparing]`; `printLayers.ts` prints static ink first via synchronous `toDataURL("image/png")` only while preparing (async `toBlob` unchanged elsewhere) and stamps `data-ink-instant` so `ink-fade` never replays; `posterGlyphCanvasHost.tsx` uses `ImmediateResizeObserver` + R3F `advance()` pump to render plain glyph posters before snapshot capture (`data-glyph-ready="1"`).
  - `PagePrintOverlay.tsx` intercepts internal `/` <-> `/case/*` clicks in capture phase (before React `<Link>` calls `preventDefault()`), preserves `?print`/`?stats` query carry and `next/link` prefetch, handles back/forward via Navigation API `traverse` deduplicated with a capture-phase `popstate` fallback, and uses a `commitEpoch` counter so fast `popstate` commits never stall.
  - `togglePrintMode` anchors `.site-footer` viewport Y across `MobileVideoEntry` mount/unmount on `<640px` (`suppressMobileVideoEntry`).

### Verification measurements (`1440×900` and `390×844` @ DPR 2)

- **Plain HTML (`curl`):** `/` and `/case/emails` emit no `data-print` and no `data-atoms`.
- **Plain vs Print vs Baked:** Plain `/` shows `1` `[data-glyph-canvas]` (`1950×2322`, `imgOp: 0`, `0` print-host requests) and animates hover reveal; `?print=on` (1440×900 & 390×844, Chromium & WebKit) has `0` `[data-glyph-canvas]`, `0` `[data-glyph-host]`, `0` `data-glyph-poster`, and both posters printed from `poster-keyed.png` (mid-hover keeps `hover-tile.webp`, `op: 1`, `imgOp: 0`); `?print=baked` stays `gl: "software"`, `atoms: true`, `glyphCanvas: 0`, posters `baked`.
- **Crossfades (every recorded transition had `minOld: 1`, `monotone: true`, 18–26 sampled rAF frames):**
  - Chromium 1440×900: toggle ON `742 ms` (`posters: ["live","live"]`, `inkUnprintedVisible: []`, `videoReady: true`, `fadeMs: 397`); toggle OFF `134 ms` (`endGlyph: 1`, `glyphReady: "1"`, `fadeMs: 396`); print `home -> emails` `inkUnprintedVisible: []`, `fadeMs: 391`; print `Return -> home` `379 ms` (`posters: ["live","live"]`, `videoReady: true`, `fadeMs: 399`); print `home -> cache` `829 ms`, `fadeMs: 413`; print `back` `/case/emails -> /` `632 ms`, `endScrollY: 220` restored from `220`, `posters: ["live","live"]`, `fadeMs: 395`; print `forward` `fadeMs: 441`; plain `home -> emails` `88 ms`, `Return -> home` `186 ms` (`glyphReady: "1"`), `back` `233 ms` (`glyphReady: "1"`), `forward` `80 ms`.
  - WebKit 1440×900: toggle OFF `107 ms` (`glyphReady: "1"`, `fadeMs: 358`); print `home -> emails` `inkUnprintedVisible: []`, `fadeMs: 434`; print `Return -> home` `1041 ms` (`posters: ["live","live"]`, `videoReady: true`, `fadeMs: 408`); print `home -> cache` `inkUnprintedVisible: []`, `fadeMs: 426`; print `back` `875 ms` (`posters: ["live","live"]`, `videoReady: true`, `fadeMs: 404`); print `forward` `fadeMs: 414`; plain `home -> emails` `143 ms`, `Return -> home` `154 ms` (`glyphReady: "1"`), `back` `104 ms`.
  - Mobile 390×844 Chromium footer toggle ON: `beforeTop: 565`, `afterTop: 565` (`scrollY: 1132 -> 1908`, `0 px` layout jump), `glyph: 0`, `posters: ["live","live"]`.
- **Cold-start note:** On WebKit's very first cold toggle ON (`plain -> print` before shader/video warmup), `openPrinter` + remote Oracle video can approach the `3000 ms` `whenScreenReady` safety cap (`cbEndMs: 3107`), keeping the plain page opaque underneath until the fade starts; warm toggles and `Return`/`back` run in `322–1041 ms`.
- **Screenshots:** `/Users/alexyang/Runtime/portfolio/tmp/thread-102ee0933b02/verify/` (`chr-plain-home.png`, `chr-print-home.png`, `chr-baked-home.png`, `chr-1440-plain-hover-{1,2}.png`, `chr-1440-print-idle.png`, `chr-1440-print-hover.png`, `chr-390-plain-home.png`, `chr-390-toggle-on-footer.png`, `chr-390-print-home.png`, `wk-390-plain-home.png`, `wk-390-print-home.png`, `wk-1440-baked-home.png`, `seq-chr-toggle-off-{1..6}.png`, `seq-chr-toggle-on-{1..6}.png`, `seq-chr-print-nav-{1..6}.png`).
- **Not verified:** `prefers-reduced-motion: reduce` live browser emulation (`ops browser` has no reduced-motion flag; 80 ms rule verified in CSS), real iPhone Safari hardware, WebKit `toggle ON` mid-transition screenshot sequence, and WebGL-disabled fallback end-to-end. Pre-existing note: on mobile `<640px` live hardware mode, `.site-footer::before` frosted backing only targets `[data-print-foreground]` (prebaked mode), so the printer switch sits over the printed video (left untouched per footer-design constraint).

## Everything through the shader and no overscroll (T-12)

Date: 2026-12-19  
Branch: `ops-worker/w-17aad705` (on top of T-10 commit `af74682`)  
Server: `http://127.0.0.1:4360` (light `ops browser` engines, Apple M4 Max GPU, DPR 2)

### Implementation summary
- **`components/print/liveExtras.ts` (new):** Prints all remaining non-media DOM visuals in live hardware mode (`data-print-gl="hardware"`):
  - `autoTagLiveInk`: walks visible text nodes outside `[data-ink]`, `[data-live-ink]`, `.rf-flip-card`, `.case-video-time-ink`, and `SKIP_ROOT`, stamping `data-live-ink="1"` so live coverage no longer relies on hand-placed `[data-ink]` tags. `printLayers.ts` re-queues `[data-live-ink]` when text changes (keeping the previous image visible until decode finishes so ticking video clocks do not blink).
  - `SvgPrinter`: prints visible inline `<svg>` icons/arrows (`Return` arrows, `svg.case-carousel-arrow`), inlining computed `stroke`/`fill`/`opacity` for WebKit `data:image/svg+xml`, caching identical SVGs (22 carousel arrows = 2 GPU draws), and syncing position and ancestor opacity on scroll/hover.
  - `FramePrinter`: prints shell-only borders and backgrounds on `.case-image img[data-print-figure]`, `.case-video`, `.case-column-cell`, `.case-carousel-edge button`, `.mantine-SegmentedControl-indicator`, and `.mantine-Tooltip-tooltip`, with cached hover/focus states (overlay cache + `sigPre` fast path reduced 740 redundant draws to 26).
  - `RailPrinter`: prints `.case-video-rail` (1px track, 2px filled bar, 2×11px playhead) into `<canvas data-print-rail>` at locked document origin, redrawing only when `--progress` or rect changes.
  - `FlipPrinter`: prints the Emails `.rf-flip` split-flap board live onto `<canvas data-print-flip>` using `liningFamily()` Baskervville digits (`content/emails/resultsFigures.tsx` records `startedAt` and `data-flip-*` attributes with zero visual change in plain/baked mode). Animates `rotateX` folds throttled to `>= 33 ms` (~30 fps), defers scroll scans via `rAF`, and stops looping when settled (0 idle draws).
- **Pre-made exceptions unchanged:** Screenshots, videos, colour layers, and the footer risograph printer art stay pre-made. `components/print/print.css` scopes `.case-video-time-plain`/`.case-video-time-ink` (`clock-glyphs.webp`) and `.case-video-rail` CSS fill rules to `html[data-print-gl="software"]:not([data-bake-ink])` so `?print=baked` and ink-only timeline recordings remain unchanged.
- **No overscroll bounce (`app/globals.css`):** Added `overscroll-behavior: none; overscroll-behavior-y: none;` on `html` and `body` (no other `overflow: auto/scroll` document scrollers exist).
- **Repeatable audit (`scripts/print-audit.mjs`):** Upgraded from `tmp/print-audit.js` with `--js`, `--url`, `--engine`, `--viewport`, `--tabs`; checks ancestor visibility (`display`, `visibility`, `opacity`, `inert`), unprinted text, SVGs, borders, non-white fills, prebaked `clock-glyphs` visibility, `allowedMedia`, `colourLayers`, and `inkOnlyColourLeaks`.

### Before / after audit

| Route (1440×900, Chromium) | Before (`af74682`, visible) | After (`scripts/print-audit.mjs`) |
|---|---|---|
| `/` | 0 text / 0 SVG / 0 borders* | **0** (`inkReady: 12`, `inkOnlyColourLeaks: 0`) |
| `/case/emails` | 21 text (`.rf-flip` digits/colons/labels), 22 SVGs (Return + 21 carousel arrows), 26 borders, 38 fills, plus `clock-glyphs.webp` | **0** (`inkReady: 128`, `svgOverlays: 22`, `frameReady: 26`, `railReady: 10`, `flipReady: 1`, `inkOnlyColourLeaks: 0`) |
| `/case/cache` | 0 text, 2 SVGs (Return arrows), 11 borders, 7 fills, plus `clock-glyphs.webp` | **0** (`inkReady: 78`, `svgOverlays: 2`, `frameReady: 11`, `railReady: 4`, `inkOnlyColourLeaks: 0`) |

\*The rough pre-T-12 script flagged 25 hidden Resume/Contact text nodes (ancestor `opacity: 0`); real-visibility audit found 0 on `/`.

Across all 12 engine/viewport/route combinations (`Chromium` & `WebKit` × `1440×900` & `390×844` × `/`, `/case/emails`, `/case/cache`), `scripts/print-audit.mjs` reported `unprintedTotal: 0` and `inkOnlyColourLeaks: 0` (`task-456` Chromium, `task-478` WebKit). On the post-throttle build (`task-492`/`task-499`), WebKit `/case/emails` reported `0`; Chromium `/case/emails` briefly caught 4 mid-swap items (`2× SPAN | Pause` + `2× svg`) right after scrolling, which settled to `unprintedTotal: 0` (`inkReady: 128`, `svgOverlays: 22`, `frameReady: 26`, `railReady: 10`, `flipReady: 1`) on re-check.

`?print=baked` regression check (`/case/emails?print=baked`, Chromium): `gl: "software"`, `atoms: true`, `liveInk: 0`, `svgOv: 0`, `clockInkVisible: true`.

### Budgets & overscroll (1440×900 `/case/emails`, build `task-492` / `task-499`)

| Metric | Chromium | WebKit |
|---|---|---|
| `maxScrollMs` (`print:scroll`) | **3.6 ms** (down from 17.2 ms) | **1 ms** |
| `svgCount` / `svgDraws` | 22 / **2** | 22 / **2** |
| `frameCount` / `frameDraws` | 26 / **26** (down from 740) | 26 / **26** |
| `railCount` / `railDraws` | 10 / **26** | 10 / **34** |
| `flip` (`boards` / `draws` / `maxMs`) | 1 / **37** (down from 964) / **23.3 ms** | 1 / **28** / **76 ms** |
| `maxDrawMs` / `maxMainMs` (incl. cold/video entry) | 99.8 ms / 623 ms | 77 ms / 392 ms |
| Overscroll clamp (`wheel` ±800 px) | `yTop: 0`, `yBot: 13623 <= 13623` (`overscrollBehavior: "none"`) | `yTop: 0`, `yBot: 13622 <= 13622` (`overscrollBehavior: "none"`) |

Note on > 16 ms spikes: steady-state scrolling (`print:scroll`) stays well under 16 ms (`3.6 ms` Chromium, `1 ms` WebKit), and `FlipPrinter` settles to 0 idle draws after folding. However, `flip.maxMs` spikes above 16 ms on the first/cold draw (`23.3 ms` Chromium, `76 ms` WebKit) when rasterizing and uploading the 500×80 @ 2× board canvas through the shader, and `maxDrawMs`/`maxMainMs` reflect cold/video-entry frames.

- **Screenshots:** `/Users/alexyang/Runtime/portfolio/tmp/thread-102ee0933b02/verify/` (`t12-chr-emails-top-arrow.png`, `t12-chr-emails-flip-mid.png`, `t12-chr-emails-flip-settled.png`, `t12-chr-emails-video-controls.png`, `t12-chr-emails-carousel-arrows.png`, `t12-chr-emails-bottom-return.png`, `t12-chr-overscroll-top-before.png`, `t12-chr-overscroll-top-after.png`, `t12-chr-overscroll-bottom.png`, `t12-wk-emails-top-arrow.png`, `t12-wk-emails-flip.png`, `t12-wk-emails-video-controls.png`, `t12-wk-emails-carousel-arrows.png`).
- **Not verified:** Real iPhone Safari rubber-band scrolling was NOT tested; macOS Safari trackpad gesture overscroll bounce was not tested (only `WheelEvent` dispatch in headless Chromium/WebKit); WebKit `toggle ON` was not re-tested after T-12; `flip.maxMs` cold first-draw spike (> 16 ms) remains unoptimized; `t12-chr-emails-video-controls.png` was captured mid `0:00→0:01` swap (elapsed clock confirmed visible in `t12-chr-emails-bottom-return.png` and `t12-wk-emails-video-controls.png`).
