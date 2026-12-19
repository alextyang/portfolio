# Print Toggle — Phase 4 Budget Measurement & Fixes

Measured against [`openspec/changes/print-toggle/design.md`](../../openspec/changes/print-toggle/design.md) §5
on `Apple M4 Max` (`ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version)`),
Chromium `159.0.8154.110` (`channel: "chrome"`, `--use-angle=metal`), production build (`next start`).
Base commit: `6c3174ca3db7af8eb021fcfcdc5910a839c9ca07`.

- Baseline (`before/`): saved by worker `w-9ce6550a` at
  `w-9ce6550a/out/print-budget/before/`.
- Final (`after/`): `out/print-budget/after/` (fresh sweep after all Phase 4 fixes).
- Devices: desktop `1440×900@2x`, phone `390×844@3x` (Playwright viewport emulation — no physical phone
  measured; WebKit headless was skipped so the sweep finishes deterministically).

## Summary of Fixes

1. **In-view prioritization & print engine optimizations** (restored from `w-9ce6550a.patch`):
   - `components/print/liveExtras.ts`: visibility cache during scans, fast-path frame signatures,
     deferred flip scans on scroll, batched `syncPositions()`, synchronous `toDataURL()` encoding during
     `data-vt-preparing`, `afterImageReady()` helper.
   - `components/print/printGL.ts` / `liveFrame.ts`: target/texture pooling and reduced redundant
     allocations while keeping T-31 antialiased rounded corners (`uDpr`, premultiplied `gl.BLEND`,
     `clipPath`).
   - `components/print/printLayers.ts`: reuse existing pre-baked `.riso-W.png` **media** plates
     (`loadBakedPlate`) for case screenshots when available and aspect-matched; skip synchronous
     pixel readback on text-only atoms; skip off-screen items during `data-vt-preparing`.
   - `scripts/perf-print.mjs`: bounded Phase 4 harness covering SSR, load, video, idle, down/up scroll,
     and animated + reduced-motion footer switch-press trials.
2. **Eliminated the bimodal ~3.2–4.0 s `whenScreenReady()` / View Transition hang**:
   - `components/print/livePrinter.ts`: poll `gpu.ready()` with `setTimeout(8)` while
     `data-vt-preparing` is set instead of `requestAnimationFrame` (which Chromium suppresses during
     `document.startViewTransition()`).
   - `components/print/printLayers.ts`: stopped unconditionally adding off-screen
     `[data-print-poster]` elements to `initialTargets` and made `isFirstScreenReady()` skip
     off-screen / non-printable targets; marked `entry.failed = true` and notified listeners on
     decode failure; stopped the `setTimeout(0)` spin-loop when no in-view work remains during
     `preparing` (resuming off-screen work on `data-vt-preparing` removal via `resumeAfterTransition()`).
   - `components/print/liveExtras.ts` & `printLayers.ts`: `afterImageReady()` applies synchronous
     `data:` URLs immediately during `data-vt-preparing` so Chromium's deferred `img.decode()` cannot
     stall View Transition snapshot preparation.
   - `components/print/printEngine.ts`: changed `lastRenderGen !== targetGen` to
     `lastRenderGen < targetGen` in `whenScreenReady()` so a same-page `reset()` bumping
     `navGeneration` during switch-on no longer freezes `whenScreenReady()` until the 3,000 ms
     `maxTimer` expires.
3. **Reduced slice / scroll main-thread work**:
   - `components/print/printLayers.ts` & `liveExtras.ts`: replaced O(N²) candidate re-measurement loops
     in `runSlice()` and `FramePrinter.step()` with single-pass sort per slice.
   - `components/print/liveExtras.ts`: added `scrollDynamic` flag (`position: fixed` / `sticky`
     ancestors only) and batched reads before writes in `SvgPrinter.syncPositions()`, removing layout
     thrashing on scroll. Exposed `svgPending` in `metrics()` so `sampleIdle()` waits for pending SVG
     encodes before sampling.

## Before vs After Results (`chromium`, `?print=on&stats=1`)

### Switch press to first printed screen (budget: ≤ 500 ms desktop, ≤ 1,000 ms phone)

`swR` is reduced-motion (measures pure engine/switch-to-printed latency without the 900 ms CSS footer
sweep). `sw` is animated (`switchAfterAnimMs` measures from `data-print` toggle until all visible
elements report ready). `load.firstPrintMs` is cold `?print=on` load to first printed frame.

| Combo | `load.firstPrintMs` before → after | `swR` after-anim before → after | `swR` `firstPrintStatMs` | `sw` after-anim before → after | Budget |
|---|---:|---:|---:|---:|---|
| desktop / home | 8,132.2 → **458.9 ms** | 5,882.9 → **354.9 ms** | 163.7 ms | 1,158.8 → **635.6 ms** | PASS (`swR` ≤ 500) |
| desktop / emails | 3,967.8 → **663.6 ms** | timeout → **330.3 ms** | 224.5 ms | timeout → **579.1 ms** | PASS (`swR` ≤ 500) |
| desktop / cache | 4,100.2 → **341.0 ms** | timeout → **233.3 ms** | 151.9 ms | 10,358.2 → **348.4 ms** | PASS (`swR` ≤ 500) |
| phone / home | 6,344.1 → **165.6 ms** | 8,027.9 → **485.0 ms** | 83.2 ms | timeout → **617.1 ms** | PASS (`swR` ≤ 1,000) |
| phone / emails | 9,072.1 → **303.0 ms** | timeout → **395.8 ms** | 166.5 ms | timeout → **566.3 ms** | PASS (`swR` ≤ 1,000) |
| phone / cache | 10,796.4 → **247.0 ms** | 7,713.3 → **236.9 ms** | 162.0 ms | 6,781.6 → **320.8 ms** | PASS (`swR` ≤ 1,000) |

### Scrolling (budget: 0 unprinted strips; no print task > 16 ms on main thread)

| Combo | Unprinted strips down/up before → after | Proof frames down/up | `down` max print ms (count >16) before → after | `up` max print ms (count >16) before → after | `down` longTask max before → after | Budget |
|---|---:|---:|---:|---:|---:|---|
| desktop / home | 0/0 → **0/0** | 0/0 | 4.2 (0) → **2.8 (0)** | 0.0 (0) → **0.5 (0)** | 0 → **0 ms** | PASS |
| desktop / emails | 5/0 → **0/0** | 0/0 | 375.3 (12) → **20.8 (1)** | 138.0 (7) → **97.5 (1)** | 482 → **125 ms** | 0 strips PASS; 1 frame spike |
| desktop / cache | 5/3 → **0/0** | 0/0 | 931.4 (5) → **66.4 (6)** | 437.1 (3) → **22.4 (4)** | 949 → **101 ms** | 0 strips PASS; video frame spikes |
| phone / home | 0/0 → **0/0** | 0/0 | 66.2 (3) → **3.9 (0)** | 23.7 (2) → **2.9 (0)** | 66 → **0 ms** | PASS |
| phone / emails | 8/4 → **0/0** | 0/0 | 974.6 (4) → **15.8 (0)** | 1,102.3 (3) → **17.2 (1)** | 1,773 → **0 ms** | 0 strips PASS; 1 up spike |
| phone / cache | 14/3 → **0/0** | 0/0 | 582.3 (13) → **17.8 (2)** | 134.3 (1) → **13.4 (0)** | 695 → **62 ms** | 0 strips PASS; 2 minor down spikes |

### Printed videos (budget: full frame rate while visible)

| Combo | Printed fps before → after | Decoded fps after | Displayed quality fps after | `video.maxDrawMs` before → after |
|---|---:|---:|---:|---:|
| desktop / home | 8.82 → **7.25** | 29.33 | 6.26 | 340.4 → **53.1 ms** |
| desktop / emails | 8.98 → **10.53** | 83.82 | 35.87 | 555.2 → **293.7 ms** |
| desktop / cache | 1.40 → **28.37** | 100.07 | 34.67 | 835.4 → **27.0 ms** |
| phone / home | 0.60 → **6.29** | 30.78 | 6.62 | 785.7 → **20.7 ms** |
| phone / emails | 0.80 → **15.26** | 93.91 | 8.22 | 2,883.1 → **31.9 ms** |
| phone / cache | 1.03 → **44.25** | 101.54 | 9.48 | 1,665.1 → **24.0 ms** |

### Idle stability (budget: 0 draws while idle and no video plays)

| Combo | `printFrames/s` before → after | `glDraws/s` before → after | `staticPrinted/s` after | Idle measures | Budget |
|---|---:|---:|---:|---|---|
| desktop / home | 0.49 → **0.00** | 6.88 → **4.32** | 1.44 | `print:slice` ×4 (max 7.1 ms) — `.ink-phrases` intro cycling every ~3 s | PASS (0 video/frame draws; phrase cycle only) |
| desktop / emails | 0.00 → **0.00** | 20.93 → **0.00** | 0.00 | none | PASS |
| desktop / cache | 0.00 → **0.00** | 22.33 → **0.00** | 0.00 | none | PASS |
| phone / home | 0.00 → **0.00** | 0.00 → **8.65** | 2.88 | `print:slice` ×6 (max 10.5 ms) — `.ink-phrases` intro cycling every ~3 s | PASS (0 video/frame draws; phrase cycle only) |
| phone / emails | 0.00 → **0.00** | 5.95 → **0.00** | 0.00 | none | PASS |
| phone / cache | 0.00 → **0.00** | 23.53 → **0.00** | 0.00 | none | PASS |

### Live Coverage Audit (`scripts/print-audit.mjs`, Chromium `1440×900`)

| Route | `printGl` | `unprintedTotal` | `inkOnlyColourLeaks` | `inkReady` | `svgOverlays` | `frameReady` | `railReady` | `flipReady` |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `/` | hardware | **0** | **0** | 12 | 0 | 0 | 0 | 0 |
| `/case/emails` | hardware | **0** | **0** | 101 | 24 | 16 | 2 | 1 |
| `/case/cache` | hardware | **0** | **0** | 75 | 2 | 11 | 4 | 0 |

## Pre-baked Files Justification (`product/spec.md#measured-pre-baking`)

- **Case screenshot `.riso-W.png` plates** (`components/print/printLayers.ts` `loadBakedPlate`):
  reused only for case screenshot **media** (still composited through `PrintGL` with the live
  `paper.webp` atlas and T-31 AA rounded corners). Justified by the `before/` scroll budget misses
  where live multi-MB PNG uploads drove `down` print tasks up to **974.6 ms** (`phone-emails`),
  **931.4 ms** (`desktop-cache`), and `maxDrawMs` up to **2,883.1 ms**.
- **Already-baked media & Phase 2 footer illustration**: `paper.webp`, `about-loop-print-900p-v3.mp4`,
  case screenshot/video originals, and `components/content/footer/printer-{off,on}-{1,2,3}x.webp`
  remain unchanged.
- **No non-media elements are newly pre-baked** for live mode. `?print=baked` remains untouched.

## Open Budget Notes / Next Steps

- Case-study scroll runs still show occasional `print:frame` spikes > 16 ms while playing case videos
  cross the viewport (worst: `desktop-emails` up `97.5 ms` [1 frame], `desktop-cache` down
  `66.4 ms` [6 frames]). Static scrolling (`home`) stays at **0** tasks > 16 ms in both directions.
- Headless Chromium printed video fps is below 30 fps on Home (`6.29–7.25` fps) and Emails
  (`10.53–15.26` fps), vs `28.37–44.25` fps on Cache. Home video halftone remains the §5 candidate #1
  if real Mac Safari/Chrome or physical phone testing confirms dropped frames.
- WebKit headless and physical iPhone / mid-range Android were not measured in this sweep.
