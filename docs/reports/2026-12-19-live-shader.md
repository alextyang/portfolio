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
