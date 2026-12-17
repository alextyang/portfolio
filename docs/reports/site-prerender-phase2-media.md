# Site prerender · Phase 2: paper and case media

**Use native screenshot plates on both GL paths. Keep native case motion on software GL.** A 73,508-byte paper texture replaces the viewport-sized float cache. At the first screenshot the 12 probes went from 161 cumulative baked-riso draws to zero. All 24 warm still transitions had zero WebGL draws or video uploads, including the scroll that crossed the threshold. The page still prints text, keylines, changing controls and cold bands. Eliminating those band draws is later work.

**Video verdict:** 26 source paths, 141 distinct source/width tests, two AVC representations per test. No in-use clip needs exclusion on static-dot or streaming grounds. The 132 in-use prints total **557,727,543 bytes** across *all* layouts, not one page load. Of these 131 use grey + screen tint and one uses masked colour. Four variants of one unusually small source exceed a strict 2× ratio, detailed below. A missing print is safe: the ordinary source still plays in colour; software keeps a printed frame for ink. **Nothing has been uploaded.**

## Reproduce and stage

Use macOS with accelerated OpenGL, Node 22.13+ with type stripping, the repository dependencies and matching Playwright WebKit, plus ffmpeg/ffprobe, cc, pkg-config and x264 headers. From this worktree:

```sh
npm run bake:paper
npm run bake:case-video -- --all --retry
npm run bake:case-manifest
npm run build
npx tsc --noEmit
```

- The default case run tests the two requested viewports (including an additional placement for `eta-template-population`). `--all` adds the distinct content widths found at 430/768/1024/1280. For one trial: `npm run bake:case-video -- --clip eta-demo-dynamic-form --all --width 1290 --qp 40`. The clip filter is a filename substring. `--resume` is only for an interrupted run with identical inputs. Start with a fresh ignored `out/case-video/` after changing the shader, source, encoder or layout; the manifest reads every trial there. Re-measure keys if the layout changes.
- `out/case-video/stage.json` is the exact **local** handoff: worktree-relative MP4, byte count, SHA-256, source, key, geometry, frames, QP, format, timings and proposed URL. This run’s staging-list SHA-256 is `771f1d1dbe49afc6585f8eaac229d200f7e84c5748d5dc01490bc0b745ee1a6a`. `components/print/caseVideoSizes.json` retains every selected asset hash and the RGB exception. Its only URL template is `https://assets.alexya.ng/print/<sha256>.mp4`. The manifest generator rehashes every selected file. Stage only this list, not the 2.5 GB experiment directory. Preserve the ignored directory until the handoff. Serve MP4 with byte ranges, immutable caching and the same access policy as the home assets; check 206 responses before rollout. Neither script publishes anything.
- `NativeMedia.preprinted` in `components/print/nativeMedia.ts` is the sole motion policy: `document.documentElement.dataset.printGl === "software"`. To opt both GL paths into native playback, set that member to `true`. Keep the gate: source recordings run at roughly 58–120 fps; native ink is 30 fps, extra bytes and a second decoder. The original stays the only colour surface and clock. Hardware keeps its sharper live pass at source cadence, and caches a paused frame. Neither gate changes no-WebGL behaviour.
- The home bake imports the same atlas; existing hosted home videos have not been replaced. Tested `bake:video` on synthetic 30 fps sources at the 780 output width (2 and 8 uncompressed samples), not a full re-encode. Short sample streams are now buffered during WebKit startup. The production build, TypeScript check, ESLint on all changed JS/TS/TSX/MJS files and `git diff --check` passed.

## Shared paper

`bake:paper` runs the page shader’s `WRITE_GRAIN` branch in WebKit using the current seed. The exported position-only planes are gain (fibre, tooth and mottle) and film. Expand their narrow ranges by 8 and 3 before 8-bit capture; blend 32 extra cells in both axes with sine/cosine weights so the wrap has neighbouring samples and retains local contrast. Store two 512² planes vertically in one monochrome WebP, not an RG32F allocation per viewport. This is a deliberate 512-cell rather than 1,024-cell repeat: in the initial 1,024² Q50 trial gain alone cost 296,142 bytes. Here are the smaller atlas measurements; RMS is decoded factor error, *not* RGB error.

| WebP Q | Bytes | Gain RMS | Film RMS |
|:--|--:|--:|--:|
| 25 | 47162 | 0.00808 | 0.00343 |
| 45 | 73508 | 0.00490 | 0.00322 |
| 65 | 90014 | 0.00370 | 0.00276 |
| 85 | 132696 | 0.00190 | 0.00183 |

Q45 is `components/print/paper.webp`. Next fingerprints the static import under `/_next/static/media/`, already allowed by the `/_next/static/` prefix in the edge mitigation script (line 173 in the parent checkout). No new site public-path rule. The ordinary and sharp passes sample the same document cell with nearest lookup; native interiors multiply into a single decoded 256 CSS px paper repeat, offset against the document, not each band. The 0.5 CSS px cell, 1.5-raster-pixel grain scale, 75% gain amplitude and bare-page attenuation are unchanged. The apparent desktop blank margin remains about (236.69, 237.80, 242.42), consistent with `#edeef2`. Wrong dimensions, a failed decode or a 1.5 s timeout retain procedural paper and the GL plate reader.

## Measurements

One local production traversal per row, Next 16.2.3, Apple M4 Max. Chrome 159 Metal, Playwright WebKit 27.2 Apple GPU and Chrome/SwiftShader; D = 1440×900 @2, P = emulated touch 390×844 @3. E = `/case/emails`, C = `/case/cache`. Loopback only, external fonts blocked in both builds. Original case videos were paused in the still tests. Baseline `625351d` differs from `main` `38604c3` only by two home tint lines. Used the latter directly for WebKit desktop E and the SwiftShader desktop E pair: the initial paired crop was missing lower baseline bands. Kept that incomplete sample in `out/media/partial/`. The comparison uses the fully published repeat, not blank pixels. First print is the engine’s `firstPrintMs`, not all media decoded. These single samples vary with machine contention; no latency claim rests on them.

`out/media/{before,after}/<chrome|webkit|swift>-<1440|390>-<emails|cache>.json` contains renderer, counters, geometry, layers and per-frame opacity. Adjacent PNGs have suffixes `-paper`, `-still`, `-inspect` and, for E, `-pair`, `-dark` and `-carousel`. `after/diff.json` records the 54 unscaled, equal-sized crop comparisons. The local scripts are `out/media-check.mjs`, `out/diff.mjs`, `out/fallback.mjs`, `out/video-check.mjs`, `out/pair-center.mjs`, `out/email-motion.mjs` and `out/decode-all.mjs`.

### Paper differences

8-bit channels R/G/B; Δ = after minus before, peak is max absolute Δ and σ is population SD of signed Δ. Desktop margin x 24–188, y 80–860 CSS px; narrow phone margin x 1–13, y 90–740. Figures and text are excluded from these crops.

| Run | Mean before | Mean after | Mean Δ | Mean abs Δ | Peak | σ |
|:--|--:|--:|--:|--:|--:|--:|
| Metal D E | 236.69/237.81/242.42 | 236.69/237.80/242.42 | 0.001/-0.003/0.000 | 0.75/0.76/0.77 | 10/10/7 | 1.09/1.09/1.10 |
| Metal D C | 236.69/237.81/242.42 | 236.69/237.80/242.42 | 0.001/-0.003/0.000 | 0.75/0.76/0.77 | 10/10/7 | 1.09/1.09/1.10 |
| Metal P E | 236.76/237.87/242.45 | 236.74/237.85/242.43 | -0.013/-0.016/-0.019 | 0.64/0.65/0.66 | 5/5/5 | 0.93/0.93/0.94 |
| Metal P C | 236.76/237.87/242.45 | 236.74/237.85/242.43 | -0.013/-0.016/-0.019 | 0.64/0.65/0.66 | 5/5/5 | 0.93/0.93/0.94 |
| WK D E | 236.69/237.81/242.42 | 236.69/237.80/242.42 | 0.001/-0.003/0.000 | 0.75/0.76/0.77 | 10/10/7 | 1.09/1.09/1.10 |
| WK D C | 236.69/237.81/242.42 | 236.69/237.80/242.42 | 0.001/-0.003/0.000 | 0.75/0.76/0.77 | 10/10/7 | 1.09/1.09/1.10 |
| WK P E | 236.39/237.50/242.08 | 236.37/237.48/242.05 | -0.015/-0.020/-0.022 | 0.61/0.62/0.62 | 6/6/4 | 0.89/0.89/0.89 |
| WK P C | 236.39/237.50/242.08 | 236.37/237.48/242.05 | -0.015/-0.020/-0.022 | 0.61/0.62/0.62 | 6/6/4 | 0.89/0.89/0.89 |
| SW D E | 236.69/237.81/242.42 | 236.69/237.80/242.42 | 0.000/-0.003/0.000 | 0.75/0.76/0.77 | 10/10/7 | 1.09/1.09/1.10 |
| SW D C | 236.69/237.81/242.42 | 236.69/237.80/242.42 | 0.000/-0.003/0.000 | 0.75/0.76/0.77 | 10/10/7 | 1.09/1.09/1.10 |
| SW P E | 236.84/237.95/242.52 | 236.82/237.93/242.50 | -0.017/-0.019/-0.020 | 0.65/0.66/0.67 | 5/5/5 | 0.94/0.94/0.95 |
| SW P C | 236.84/237.95/242.52 | 236.82/237.93/242.50 | -0.017/-0.019/-0.020 | 0.65/0.66/0.67 | 5/5/5 | 0.94/0.94/0.95 |

### Still images and colour

The existing key, tone, dimension, edge and image checks select a real image at half intrinsic scale. An sRGB SVG transfer table inverts the PNG’s `1 − coverage / 1.04` using the page ink law. The printed rim stays in the band; the paper and image fill only its rounded interior. Native-size pan/inspection and unmatched or absent plates still run through the sharp pass. The compositor animates only opacity on decoded originals, with a reversible 600 ms smoothstep; the two members share a timeline. The colour surface was temporarily hidden to compare printed ink.

First print in ms (old→new); baked riso draw count through the first centred screenshot (old→new); GL draws throughout two warm 820 ms scroll/fade windows (in/out, new). Remaining columns are RGB mean absolute deltas in code values. First = email calendar or Cache metrics homepage. Pair = metrics examples, dark = schedule code, slide = second carousel state, inspect = native-size printed crop.

| Run | First print | Baked draws | Fade GL | First | Pair | Dark | Slide | Inspect |
|:--|--:|--:|--:|--:|--:|--:|--:|--:|
| Metal D E | 468→486 | 9→0 | 0/0 | 1.19 | 1.14 | 0.63 | 0.78 | 1.15 |
| Metal D C | 225→191 | 6→0 | 0/0 | 1.04 | · | · | · | 0.84 |
| Metal P E | 202→223 | 8→0 | 0/0 | 2.13 | 1.94 | 1.54 | 1.59 | 0.89 |
| Metal P C | 219→192 | 6→0 | 0/0 | 2.49 | · | · | · | 0.62 |
| WK D E | 1776→1736 | 51→0 | 0/0 | 1.65 | 2.07 | 1.16 | 1.67 | 1.15 |
| WK D C | 292→274 | 13→0 | 0/0 | 1.69 | · | · | · | 0.84 |
| WK P E | 636→389 | 15→0 | 0/0 | 1.67 | 1.66 | 1.13 | 1.15 | 0.86 |
| WK P C | 229→263 | 14→0 | 0/0 | 1.71 | · | · | · | 0.59 |
| SW D E | 3536→2175 | 11→0 | 0/0 | 1.19 | 1.14 | 0.63 | 0.78 | 1.15 |
| SW D C | 430→409 | 9→0 | 0/0 | 1.04 | · | · | · | 0.84 |
| SW P E | 513→687 | 13→0 | 0/0 | 2.14 | 1.95 | 1.53 | 1.60 | 0.90 |
| SW P C | 332→422 | 6→0 | 0/0 | 2.56 | · | · | · | 0.63 |

All warm transitions reached 1 then 0, with 31–36 intermediate opacity samples and first observed endpoints at 603–634 ms. Reduced motion was already finished at the 250 ms check. The old still fade itself was already compositor-based (one WebKit window had six other draws); the new savings are the plate reads and the video fade path. Inspect had neither a colour nor a native plate for the selected image. The rounded keyline, reversed code and pair remained visible. The largest differences are localized: at DPR 3 the 2× raster still maps to 1.5 device pixels, and CSS edge clipping and filter interpolation differ from the old baked GL read. On the SW phone Cache first image the worst channel σ was 12.72 and peak 209 at high contrast, despite 2.56 mean absolute RGB difference. This is not pixel identity. The blank margin is much closer, with no new visible repeat seam.

In both GPU browsers, blocking the exact ink PNG or changing width to 411 produced live riso calls; blocking the atlas produced GL baked reads. Disabling WebGL showed the original 2,159 px calendar image with no riso calls. A simulated history hold published a snapshot on both. See `out/media/fallback/`. Carousel movement can still use the old pass until the entering animation completes. Controls, cold bands and the native-size inspector are not claimed to be print-free.

## Case motion

### Encoding and test boundary

Inventory: 13 Cache and 13 Emails MP4 paths in `public/case/`. The 12 Cache comparison files are assembled from page, stage and page-number components. The same template-population source appears in two layouts. `backlog-home-site` is an unused byte-identical copy of `combined-schedules` and `eta-demo-ac-popup` has no active placement. Both were tested at representative keys; neither is in the stage list. Source measurements are in `out/layouts.json`; for hidden alternatives use the corresponding visible layout. A key is rounded **content width × 2**, excluding the printed frame. Width, height and source are checked before playback; the downloaded print must also match its manifest dimensions and source duration within 60 ms.

1. Decode the local source with ffmpeg, convert to CFR 30 fps for the source duration rounded to the nearest frame and bilinearly sample to the target. Even AVC dimensions round up; clip the spare edge. `case-ink.c` runs the actual `risoFragment` with `RISO_BAKE` in a macOS CGL context, replacing the WebGL precision line with GLSL 1.20. This retains the 0.42 threshold, sharpen, 5-pixel 45° screen, seed and ink film; no new halftone algorithm. Resampling before the shader, image-local phase and video compression mean this is not claimed to match live hardware pixels exactly.
2. Derive two 8-bit Rec.709 limited-range AVC 4:2:0 candidates from the *same* uncompressed ink. Grey is projected onto the compositor’s screen ramp; the blue screen layer then multiplies into shared paper. RGB here means colour transmittance converted to YUV for AVC, not RGB lossless. It skips the tint and multiplies directly. Chroma blur is the reason for preferring grey where both fit. The alternative can save bytes: across all 141 Q26 trials grey used 748,773,644 bytes versus 711,069,892 colour.
3. Before either quantization, flag a 16×16 block only when every shader byte is exactly unchanged from the prior frame. Pass these masks to x264 (fixed QP, one reference, no weighted prediction, B frames or deblocking, one slice per row for zero-motion skip prediction). Use one IDR at the start, not periodic refreshes that re-quantize stationary dots. Decode each MP4 independently. Check the mux, geometry, duration and every flagged block’s Y, U and V samples at 1:1, including partial edges. **Zero changed samples** over 409,801,261 flagged block transitions per representation, 160 trials including retries, 99,032 frames per representation. This proves static blocks, not the stationary parts of mixed-motion blocks or subpixel browser scaling.
4. Prefer the lowest tested grey QP passing a 33.33 ms/frame decode check and a 2× original byte target, or an absolute small-file allowance of ≤1.5 MB **and** <1 Mb/s. Use RGB if no tested grey fits. This is a case-specific recommendation, not a required home-video budget. Test Q26 everywhere; retry high ratios at Q34 and, as needed, Q40/44/46. Every full-file decode in the table used `ffmpeg -threads 4 -i <file> -f null -` on this Mac, wall time including process start divided by frame count. It measures throughput, not presentation, simultaneous playback or a network connection.

**Limits and exceptions.** The largest selected asset is `eta-template-population` at 1290 (32,847,151 bytes); highest average rate is `combined-schedules` at 1290 (9.752 Mb/s); slowest selected decode was 1.177 ms/frame for `eta-demo-html-editor` at 2190. `eta-demo-dynamic-form` at 1290 needed RGB Q40 (10,473,111 bytes, 1.77×; grey 12,576,476, 2.13×). `eta-demo-email-saves` is just 535,114 bytes originally. Its largest print still used 1,172,212 grey / 1,153,580 RGB bytes even at Q46. Don’t sacrifice more ink detail for the ratio: its 705, 706, 786 and 1290 selections are all ≤1.35 MB and ≤0.605 Mb/s. If a hard 2× cutoff is desired, remove the small-file allowance and regenerate the manifest: 705/706/786 have Q34 grey alternatives; 1290 would use hardware live or the software poster. No other in-use size is over 2×.

### Browser playback

- The original muted element owns the existing comparison clock, tap, seek and restart. Native ink is a second muted element near the viewport, with intrinsic `object-fit: none`, a single 0.5 scale and whole-device-pixel origin. It corrects rate gently and follows explicit seeks. It is not a frame-accurate genlock. A provisional sharp poster covers loading, 404, decode failure, denied playback and unmatched sizes. On hardware a paused video reuses one printed frame too. No-WebGL shows ordinary colour. The print path never creates a duplicate colour player.
- `out/media/{chrome,webkit}-decode.json`: all **132/132** exact selected files in both engines loaded a first frame with correct dimensions and duration through a local byte-range server. Median first-frame times were 11.75/26 ms (Chrome/WebKit). On a 17-file seek subset, midpoint seek medians were 263/243 ms; the 122 s template-population file at 1290 took **1,894/1,883 ms**. A single GOP is a real scrub cost. Keep original-colour controls live and the hardware gate; don’t mistake fast sequential throughput for fast random access.
- `out/media/videos/`: real Cache comparison controls and simulated hosted bytes via local range responses. At 1440, native 966×1168 and 1160×762 played at 483×584 and 580×381 CSS px. At 390, 706×854 and 706×464 played at 353×427 and 353×232, x = 18⅔ CSS px (56 device px). Matched software samples had **zero additional video uploads and zero riso draws** over one second of playback, though the elapsed-time controls still caused ordinary work. All four players reached 2.25 s on pause/seek, and both restarted. In the 404 test both provisionals stayed visible; at unmatched 1012 CSS px there were two posters and **no** asset request. Hardware and disabled GL requested no print MP4. The latter logged the expected fallback warning and played the originals.
- In a longer Cache probe, following the colour follower’s corrective seeks left the second ink decoder as much as 891 ms behind its colour source. The final implementation follows the **same comparison leader for both prints**. Retest (`out/synced.mjs`, `out/media/synced/`, 16 samples 250 ms apart per viewport): median / maximum print-to-print difference **2.1 / 10.0 ms desktop** and **0.4 / 0.5 ms phone**. The first print’s median gap to the original leader was 29 ms at both sizes, with transients up to 144 / 277 ms. All players again reached 2.25 s on paused seek and restarted. Riso and video uploads stayed at zero additional calls for both four-second intervals.
- `out/media/motion-emails/`: the dynamic form, HTML editor and email saves started native ink on SwiftShader at 390, 768 and 1440. This exercises RGB at 768 and the 2190-wide editor at 1440. An additional editor sample at 768 caught a re-seek, not uninterrupted presentation. Heavy concurrent testing also produced temporary source/print drift; this is not a frame-rate guarantee. The 30 fps, single-GOP native rendition trades perfect temporal parity for removing the software print loop.
- `out/media/paired-center/`: each paused comparison was scrolled out, in, out, in, out. All 30 transitions reached both intended endpoints. The pair opacity difference was <0.003. Across the 24 returns and repeat departures after the first excursion there were **zero riso draws and zero video uploads**. WebKit phone also submitted nine ordinary draws on one return. The initial larger excursion could introduce new bands or a new poster (one Metal desktop upload); that work is not an opacity animation. No code in the fade requests a GL wake.

One-second playback deltas below count calls, not presented frames. `GL` includes unrelated controls and bands. Hardware intentionally prints active video.

| Engine × width | Print requests | Posters at play | GL | Riso | Video uploads |
|:--|--:|--:|--:|--:|--:|
| Metal 1440 | 0 | 0 | 1476 | 122 | 122 |
| Metal 390 | 0 | 0 | 1415 | 122 | 122 |
| WK 1440 | 0 | 0 | 1491 | 114 | 107 |
| WK 390 | 0 | 0 | 1481 | 118 | 113 |
| SW 1440 | 2 | 0 | 19 | 0 | 0 |
| SW 390 | 2 | 0 | 12 | 0 | 0 |
| Off 1440 | 0 | 0 | 0 | 0 | 0 |
| Off 390 | 0 | 0 | 0 | 0 | 0 |

### Per-clip measurements

The representative row for each width shows **both** encodes at the selected QP; archives use the first passing QP. Source and encode sizes in decimal MB. G and RGB columns are **MB / Mb/s / ms per decoded frame**, including MP4 overhead in the rate. N = stationary macroblock transitions checked in each format at this QP; all passed with zero differences. `G*` marks the small-file exception. Exact bytes, masks, hashes and every trial including nonselected QPs live in `out/case-video/<name>-<key>-q<QP>.json` and its adjacent files. No MP4 is part of the source changes.

#### Cache

| Source (.mp4) | Orig MB | Key | Raster | Frames @30 | QP | G | RGB | N | Use |
|:--|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| cohort-stage1-page1 | 6.089 | 706 | 706×858 | 550 | 26 | 5.059 / 2.207 / 0.272 | 4.749 / 2.072 / 0.259 | 1,181,040 | G |
| cohort-stage1-page1 | 6.089 | 786 | 786×954 | 550 | 26 | 5.748 / 2.508 / 0.531 | 5.547 / 2.421 / 0.598 | 1,466,761 | G |
| cohort-stage1-page1 | 6.089 | 848 | 848×1030 | 550 | 26 | 6.360 / 2.775 / 0.403 | 6.071 / 2.649 / 0.391 | 1,689,622 | G |
| cohort-stage1-page1 | 6.089 | 965 | 966×1172 | 550 | 26 | 7.824 / 3.414 / 0.414 | 7.553 / 3.296 / 0.378 | 2,232,872 | G |
| cohort-stage1-page1 | 6.089 | 967 | 968×1174 | 550 | 26 | 7.857 / 3.429 / 0.552 | 7.621 / 3.325 / 0.431 | 2,231,623 | G |
| cohort-stage1-page1 | 6.089 | 1290 | 1290×1566 | 550 | 26 | 11.504 / 5.020 / 0.718 | 11.262 / 4.914 / 0.864 | 3,976,164 | G |
| cohort-stage1-page2 | 2.859 | 706 | 706×466 | 550 | 26 | 1.148 / 0.501 / 0.144 | 1.078 / 0.471 / 0.139 | 695,954 | G |
| cohort-stage1-page2 | 2.859 | 786 | 786×518 | 550 | 26 | 1.368 / 0.597 / 0.188 | 1.290 / 0.563 / 0.173 | 852,078 | G |
| cohort-stage1-page2 | 2.859 | 1019 | 1020×670 | 550 | 26 | 1.901 / 0.829 / 0.247 | 1.792 / 0.782 / 0.230 | 1,405,449 | G |
| cohort-stage1-page2 | 2.859 | 1159 | 1160×762 | 550 | 26 | 2.231 / 0.973 / 0.231 | 2.109 / 0.920 / 0.225 | 1,843,660 | G |
| cohort-stage1-page2 | 2.859 | 1162 | 1162×764 | 550 | 26 | 2.219 / 0.968 / 0.234 | 2.106 / 0.919 / 0.230 | 1,843,116 | G |
| cohort-stage1-page2 | 2.859 | 1462 | 1462×962 | 550 | 26 | 3.031 / 1.323 / 0.314 | 2.904 / 1.267 / 0.310 | 2,980,777 | G |
| cohort-stage2-page1 | 5.246 | 706 | 706×856 | 463 | 26 | 3.769 / 1.953 / 0.263 | 3.474 / 1.801 / 0.265 | 1,001,737 | G |
| cohort-stage2-page1 | 5.246 | 786 | 786×952 | 463 | 26 | 4.366 / 2.263 / 0.305 | 4.175 / 2.164 / 0.289 | 1,245,522 | G |
| cohort-stage2-page1 | 5.246 | 848 | 848×1028 | 463 | 26 | 4.715 / 2.444 / 0.428 | 4.491 / 2.328 / 0.404 | 1,432,625 | G |
| cohort-stage2-page1 | 5.246 | 965 | 966×1170 | 463 | 26 | 5.803 / 3.008 / 0.374 | 5.650 / 2.929 / 0.377 | 1,892,196 | G |
| cohort-stage2-page1 | 5.246 | 967 | 968×1172 | 463 | 26 | 5.766 / 2.989 / 0.410 | 5.592 / 2.899 / 0.414 | 1,892,728 | G |
| cohort-stage2-page1 | 5.246 | 1290 | 1290×1562 | 463 | 26 | 8.783 / 4.553 / 0.671 | 8.785 / 4.554 / 0.556 | 3,371,955 | G |
| cohort-stage2-page2 | 2.245 | 706 | 706×464 | 463 | 26 | 0.798 / 0.414 / 0.140 | 0.754 / 0.391 / 0.139 | 566,107 | G |
| cohort-stage2-page2 | 2.245 | 786 | 786×516 | 463 | 26 | 0.931 / 0.483 / 0.187 | 0.884 / 0.458 / 0.162 | 717,055 | G |
| cohort-stage2-page2 | 2.245 | 1019 | 1020×670 | 463 | 26 | 1.313 / 0.681 / 0.212 | 1.250 / 0.648 / 0.205 | 1,188,301 | G |
| cohort-stage2-page2 | 2.245 | 1159 | 1160×762 | 463 | 26 | 1.475 / 0.765 / 0.270 | 1.411 / 0.731 / 0.263 | 1,558,161 | G |
| cohort-stage2-page2 | 2.245 | 1162 | 1162×764 | 463 | 26 | 1.462 / 0.758 / 0.231 | 1.402 / 0.727 / 0.218 | 1,558,747 | G |
| cohort-stage2-page2 | 2.245 | 1462 | 1462×960 | 463 | 26 | 2.042 / 1.059 / 0.305 | 1.965 / 1.018 / 0.303 | 2,474,327 | G |
| cohort-stage3-page1 | 5.294 | 706 | 706×856 | 487 | 26 | 5.107 / 2.517 / 0.307 | 4.757 / 2.344 / 0.310 | 1,028,113 | G |
| cohort-stage3-page1 | 5.294 | 786 | 786×952 | 487 | 26 | 5.501 / 2.711 / 0.318 | 5.156 / 2.541 / 0.295 | 1,275,927 | G |
| cohort-stage3-page1 | 5.294 | 848 | 848×1028 | 487 | 26 | 6.496 / 3.201 / 0.346 | 6.119 / 3.016 / 0.335 | 1,472,374 | G |
| cohort-stage3-page1 | 5.294 | 965 | 966×1170 | 487 | 26 | 7.736 / 3.812 / 0.468 | 7.337 / 3.616 / 0.621 | 1,945,911 | G |
| cohort-stage3-page1 | 5.294 | 967 | 968×1172 | 487 | 26 | 7.817 / 3.852 / 0.563 | 7.408 / 3.651 / 0.745 | 1,946,885 | G |
| cohort-stage3-page1 | 5.294 | 1290 | 1290×1564 | 487 | 34 | 7.155 / 3.526 / 0.422 | 6.256 / 3.083 / 0.405 | 3,473,672 | G |
| cohort-stage3-page2 | 2.104 | 706 | 706×464 | 487 | 26 | 0.699 / 0.344 / 0.210 | 0.664 / 0.327 / 0.168 | 604,317 | G |
| cohort-stage3-page2 | 2.104 | 786 | 786×516 | 487 | 26 | 0.809 / 0.399 / 0.204 | 0.771 / 0.380 / 0.194 | 764,725 | G |
| cohort-stage3-page2 | 2.104 | 1019 | 1020×668 | 487 | 26 | 1.073 / 0.529 / 0.569 | 1.025 / 0.505 / 0.360 | 1,261,845 | G |
| cohort-stage3-page2 | 2.104 | 1159 | 1160×760 | 487 | 26 | 1.286 / 0.634 / 0.249 | 1.233 / 0.608 / 0.215 | 1,651,729 | G |
| cohort-stage3-page2 | 2.104 | 1162 | 1162×762 | 487 | 26 | 1.278 / 0.630 / 0.371 | 1.219 / 0.601 / 0.326 | 1,652,502 | G |
| cohort-stage3-page2 | 2.104 | 1462 | 1462×958 | 487 | 26 | 1.752 / 0.863 / 0.352 | 1.702 / 0.839 / 0.369 | 2,619,799 | G |
| combined-schedules | 16.325 | 706 | 706×858 | 722 | 26 | 21.698 / 7.213 / 0.617 | 20.430 / 6.791 / 0.878 | 1,181,261 | G |
| combined-schedules | 16.325 | 786 | 786×954 | 722 | 26 | 24.227 / 8.053 / 0.665 | 22.988 / 7.641 / 0.631 | 1,477,926 | G |
| combined-schedules | 16.325 | 1290 | 1290×1566 | 722 | 34 | 29.336 / 9.752 / 0.877 | 25.722 / 8.550 / 0.748 | 4,165,025 | G |
| home-stage1-page1 | 1.026 | 706 | 706×854 | 367 | 26 | 0.389 / 0.255 / 0.164 | 0.391 / 0.256 / 0.173 | 879,933 | G |
| home-stage1-page1 | 1.026 | 786 | 786×952 | 367 | 26 | 0.448 / 0.293 / 0.190 | 0.451 / 0.295 / 0.173 | 1,086,785 | G |
| home-stage1-page1 | 1.026 | 848 | 848×1026 | 367 | 26 | 0.495 / 0.324 / 0.230 | 0.498 / 0.325 / 0.215 | 1,248,691 | G |
| home-stage1-page1 | 1.026 | 965 | 966×1168 | 367 | 26 | 0.566 / 0.370 / 0.223 | 0.569 / 0.372 / 0.353 | 1,615,071 | G |
| home-stage1-page1 | 1.026 | 967 | 968×1170 | 367 | 26 | 0.568 / 0.371 / 0.308 | 0.572 / 0.374 / 0.336 | 1,637,637 | G |
| home-stage1-page1 | 1.026 | 1290 | 1290×1560 | 367 | 26 | 0.802 / 0.525 / 0.340 | 0.805 / 0.527 / 0.402 | 2,883,004 | G |
| home-stage1-page2 | 2.224 | 706 | 706×464 | 367 | 26 | 0.988 / 0.646 / 0.211 | 0.927 / 0.606 / 0.198 | 445,888 | G |
| home-stage1-page2 | 2.224 | 786 | 786×518 | 367 | 26 | 1.131 / 0.740 / 0.277 | 1.070 / 0.700 / 0.307 | 563,285 | G |
| home-stage1-page2 | 2.224 | 1019 | 1020×670 | 367 | 26 | 1.576 / 1.031 / 0.369 | 1.501 / 0.982 / 0.320 | 932,394 | G |
| home-stage1-page2 | 2.224 | 1159 | 1160×762 | 367 | 26 | 1.860 / 1.217 / 0.365 | 1.781 / 1.165 / 0.403 | 1,222,936 | G |
| home-stage1-page2 | 2.224 | 1162 | 1162×764 | 367 | 26 | 1.886 / 1.234 / 0.364 | 1.801 / 1.178 / 0.464 | 1,223,291 | G |
| home-stage1-page2 | 2.224 | 1462 | 1462×962 | 367 | 26 | 2.572 / 1.682 / 0.584 | 2.473 / 1.618 / 0.584 | 1,978,296 | G |
| home-stage2-page1 | 1.312 | 706 | 706×856 | 242 | 26 | 0.318 / 0.315 / 0.211 | 0.318 / 0.316 / 0.229 | 578,209 | G |
| home-stage2-page1 | 1.312 | 786 | 786×952 | 242 | 26 | 0.358 / 0.355 / 0.341 | 0.360 / 0.357 / 0.347 | 714,223 | G |
| home-stage2-page1 | 1.312 | 848 | 848×1028 | 242 | 26 | 0.392 / 0.389 / 0.273 | 0.394 / 0.391 / 0.264 | 821,072 | G |
| home-stage2-page1 | 1.312 | 965 | 966×1170 | 242 | 26 | 0.459 / 0.456 / 0.279 | 0.464 / 0.460 / 0.272 | 1,076,834 | G |
| home-stage2-page1 | 1.312 | 967 | 968×1172 | 242 | 26 | 0.458 / 0.454 / 0.302 | 0.462 / 0.459 / 0.296 | 1,076,730 | G |
| home-stage2-page1 | 1.312 | 1290 | 1290×1562 | 242 | 26 | 0.655 / 0.650 / 0.563 | 0.660 / 0.654 / 0.419 | 1,895,084 | G |
| home-stage2-page2 | 1.515 | 706 | 706×466 | 242 | 26 | 0.445 / 0.442 / 0.210 | 0.427 / 0.424 / 0.200 | 311,328 | G |
| home-stage2-page2 | 1.515 | 786 | 786×518 | 242 | 26 | 0.514 / 0.510 / 0.251 | 0.493 / 0.489 / 0.241 | 380,662 | G |
| home-stage2-page2 | 1.515 | 1019 | 1020×672 | 242 | 26 | 0.710 / 0.704 / 0.305 | 0.683 / 0.678 / 0.293 | 625,673 | G |
| home-stage2-page2 | 1.515 | 1159 | 1160×764 | 242 | 26 | 0.841 / 0.834 / 0.315 | 0.817 / 0.811 / 0.305 | 818,777 | G |
| home-stage2-page2 | 1.515 | 1162 | 1162×766 | 242 | 26 | 0.838 / 0.831 / 0.347 | 0.813 / 0.806 / 0.321 | 818,890 | G |
| home-stage2-page2 | 1.515 | 1462 | 1462×964 | 242 | 26 | 1.130 / 1.121 / 0.468 | 1.099 / 1.090 / 0.522 | 1,319,014 | G |
| home-stage3-page1 | 0.566 | 706 | 706×854 | 181 | 26 | 0.257 / 0.341 / 0.289 | 0.260 / 0.345 / 0.267 | 428,715 | G |
| home-stage3-page1 | 0.566 | 786 | 786×950 | 181 | 26 | 0.296 / 0.393 / 0.293 | 0.300 / 0.398 / 0.279 | 530,138 | G |
| home-stage3-page1 | 0.566 | 848 | 848×1024 | 181 | 26 | 0.323 / 0.428 / 0.393 | 0.326 / 0.432 / 0.291 | 600,359 | G |
| home-stage3-page1 | 0.566 | 965 | 966×1166 | 181 | 26 | 0.382 / 0.507 / 0.337 | 0.387 / 0.513 / 0.444 | 789,060 | G |
| home-stage3-page1 | 0.566 | 967 | 968×1168 | 181 | 26 | 0.375 / 0.497 / 0.427 | 0.381 / 0.505 / 0.323 | 789,516 | G |
| home-stage3-page1 | 0.566 | 1290 | 1290×1558 | 181 | 26 | 0.538 / 0.714 / 0.434 | 0.547 / 0.725 / 0.447 | 1,411,161 | G |
| home-stage3-page2 | 0.897 | 706 | 706×464 | 181 | 26 | 0.330 / 0.438 / 0.257 | 0.316 / 0.419 / 0.233 | 222,295 | G |
| home-stage3-page2 | 0.897 | 786 | 786×516 | 181 | 26 | 0.377 / 0.501 / 0.245 | 0.363 / 0.481 / 0.237 | 282,747 | G |
| home-stage3-page2 | 0.897 | 1019 | 1020×668 | 181 | 26 | 0.517 / 0.685 / 0.292 | 0.499 / 0.661 / 0.284 | 464,967 | G |
| home-stage3-page2 | 0.897 | 1159 | 1160×760 | 181 | 26 | 0.612 / 0.811 / 0.365 | 0.592 / 0.785 / 0.406 | 608,570 | G |
| home-stage3-page2 | 0.897 | 1162 | 1162×762 | 181 | 26 | 0.616 / 0.817 / 0.334 | 0.597 / 0.792 / 0.354 | 608,372 | G |
| home-stage3-page2 | 0.897 | 1462 | 1462×958 | 181 | 26 | 0.828 / 1.098 / 0.363 | 0.803 / 1.065 / 0.370 | 965,126 | G |

#### Emails

| Source (.mp4) | Orig MB | Key | Raster | Frames @30 | QP | G | RGB | N | Use |
|:--|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| backlog-bundle-navigation | 15.778 | 706 | 706×610 | 765 | 26 | 4.552 / 1.428 / 0.180 | 4.237 / 1.329 / 0.167 | 1,195,973 | G |
| backlog-bundle-navigation | 15.778 | 786 | 786×678 | 765 | 26 | 5.336 / 1.674 / 0.250 | 4.973 / 1.560 / 0.274 | 1,473,654 | G |
| backlog-bundle-navigation | 15.778 | 934 | 934×806 | 765 | 26 | 6.484 / 2.034 / 0.330 | 6.113 / 1.918 / 0.298 | 2,078,831 | G |
| backlog-bundle-navigation | 15.778 | 1062 | 1062×916 | 765 | 26 | 7.679 / 2.409 / 0.291 | 7.281 / 2.284 / 0.279 | 2,700,972 | G |
| backlog-bundle-navigation | 15.778 | 1064 | 1064×918 | 765 | 26 | 7.647 / 2.399 / 0.277 | 7.237 / 2.270 / 0.269 | 2,700,664 | G |
| backlog-bundle-navigation | 15.778 | 1462 | 1462×1262 | 765 | 26 | 11.713 / 3.675 / 0.494 | 11.239 / 3.526 / 0.428 | 5,118,234 | G |
| backlog-home-site | 16.325 | 706 | 706×858 | 722 | 26 | 21.698 / 7.213 / 0.567 | 20.430 / 6.791 / 0.529 | 1,181,261 | archive |
| backlog-home-site | 16.325 | 786 | 786×954 | 722 | 26 | 24.227 / 8.053 / 0.950 | 22.988 / 7.641 / 0.907 | 1,477,926 | archive |
| backlog-home-site | 16.325 | 1290 | 1290×1566 | 722 | 34 | 29.336 / 9.752 / 0.863 | 25.722 / 8.550 / 0.758 | 4,165,025 | archive |
| backlog-speaking | 1.251 | 706 | 706×460 | 170 | 26 | 0.119 / 0.167 / 0.211 | 0.118 / 0.167 / 0.249 | 217,298 | G |
| backlog-speaking | 1.251 | 786 | 786×512 | 170 | 26 | 0.132 / 0.186 / 0.425 | 0.131 / 0.186 / 0.620 | 266,665 | G |
| backlog-speaking | 1.251 | 934 | 934×610 | 170 | 26 | 0.160 / 0.226 / 0.274 | 0.160 / 0.226 / 0.290 | 384,560 | G |
| backlog-speaking | 1.251 | 1062 | 1062×692 | 170 | 26 | 0.181 / 0.255 / 0.269 | 0.181 / 0.255 / 0.295 | 492,717 | G |
| backlog-speaking | 1.251 | 1064 | 1064×694 | 170 | 26 | 0.181 / 0.256 / 0.324 | 0.181 / 0.256 / 0.373 | 492,601 | G |
| backlog-speaking | 1.251 | 1462 | 1462×952 | 170 | 26 | 0.278 / 0.392 / 0.415 | 0.278 / 0.392 / 0.411 | 924,347 | G |
| eta-automation-assistant | 0.302 | 578 | 578×424 | 338 | 26 | 0.213 / 0.151 / 0.167 | 0.208 / 0.148 / 0.122 | 331,238 | G |
| eta-automation-assistant | 0.302 | 658 | 658×484 | 338 | 26 | 0.251 / 0.178 / 0.176 | 0.245 / 0.174 / 0.195 | 432,425 | G |
| eta-automation-assistant | 0.302 | 1290 | 1290×948 | 338 | 26 | 0.594 / 0.422 / 0.231 | 0.579 / 0.411 / 0.255 | 1,624,580 | G |
| eta-demo-ac-popup | 1.187 | 706 | 706×668 | 436 | 26 | 0.420 / 0.231 / 0.146 | 0.405 / 0.223 / 0.150 | 808,715 | archive |
| eta-demo-ac-popup | 1.187 | 786 | 786×742 | 436 | 26 | 0.477 / 0.263 / 0.239 | 0.461 / 0.254 / 0.249 | 1,008,289 | archive |
| eta-demo-ac-popup | 1.187 | 1169 | 1170×1104 | 436 | 26 | 0.782 / 0.430 / 0.229 | 0.760 / 0.418 / 0.240 | 2,198,446 | archive |
| eta-demo-ac-popup | 1.187 | 1330 | 1330×1256 | 436 | 26 | 0.929 / 0.512 / 0.270 | 0.903 / 0.497 / 0.280 | 2,860,338 | archive |
| eta-demo-ac-popup | 1.187 | 1333 | 1334×1258 | 436 | 26 | 0.932 / 0.513 / 0.322 | 0.906 / 0.499 / 0.259 | 2,860,033 | archive |
| eta-demo-ac-popup | 1.187 | 1462 | 1462×1380 | 436 | 26 | 1.050 / 0.578 / 0.281 | 1.022 / 0.563 / 0.404 | 3,452,636 | archive |
| eta-demo-dynamic-form | 5.908 | 698 | 698×1536 | 868 | 34 | 9.454 / 2.614 / 0.384 | 8.382 / 2.318 / 0.350 | 3,171,082 | G |
| eta-demo-dynamic-form | 5.908 | 706 | 706×1554 | 868 | 34 | 9.561 / 2.644 / 0.304 | 8.399 / 2.322 / 0.288 | 3,312,419 | G |
| eta-demo-dynamic-form | 5.908 | 786 | 786×1730 | 868 | 34 | 10.922 / 3.020 / 0.583 | 9.655 / 2.670 / 0.381 | 4,119,560 | G |
| eta-demo-dynamic-form | 5.908 | 794 | 794×1748 | 868 | 34 | 11.008 / 3.044 / 0.412 | 9.823 / 2.716 / 0.350 | 4,143,088 | G |
| eta-demo-dynamic-form | 5.908 | 796 | 796×1752 | 868 | 34 | 10.986 / 3.038 / 0.338 | 9.770 / 2.701 / 0.317 | 4,145,297 | G |
| eta-demo-dynamic-form | 5.908 | 1290 | 1290×2838 | 868 | 40 | 12.576 / 3.477 / 0.625 | 10.473 / 2.896 / 0.804 | 11,316,955 | RGB |
| eta-demo-email-card | 0.474 | 706 | 706×414 | 310 | 26 | 0.271 / 0.210 / 0.145 | 0.255 / 0.198 / 0.153 | 355,271 | G |
| eta-demo-email-card | 0.474 | 786 | 786×462 | 310 | 26 | 0.314 / 0.243 / 0.161 | 0.296 / 0.229 / 0.152 | 440,628 | G |
| eta-demo-email-card | 0.474 | 1248 | 1248×732 | 310 | 26 | 0.610 / 0.472 / 0.264 | 0.574 / 0.444 / 0.235 | 1,094,652 | G |
| eta-demo-email-card | 0.474 | 1419 | 1420×832 | 310 | 26 | 0.731 / 0.566 / 0.241 | 0.688 / 0.533 / 0.294 | 1,413,516 | G |
| eta-demo-email-card | 0.474 | 1423 | 1424×834 | 310 | 26 | 0.748 / 0.579 / 0.251 | 0.702 / 0.544 / 0.263 | 1,440,533 | G |
| eta-demo-email-card | 0.474 | 1462 | 1462×858 | 310 | 26 | 0.776 / 0.600 / 0.242 | 0.727 / 0.563 / 0.239 | 1,518,030 | G |
| eta-demo-email-saves | 0.535 | 619 | 620×1178 | 536 | 26 | 0.916 / 0.410 / 0.148 | 0.883 / 0.395 / 0.154 | 1,528,697 | G |
| eta-demo-email-saves | 0.535 | 705 | 706×1342 | 536 | 26 | 1.075 / 0.481 / 0.411 | 1.034 / 0.463 / 0.282 | 2,004,284 | G* |
| eta-demo-email-saves | 0.535 | 706 | 706×1344 | 536 | 26 | 1.081 / 0.484 / 0.398 | 1.041 / 0.466 / 0.356 | 2,004,068 | G* |
| eta-demo-email-saves | 0.535 | 786 | 786×1496 | 536 | 26 | 1.237 / 0.554 / 0.185 | 1.187 / 0.531 / 0.193 | 2,493,091 | G* |
| eta-demo-email-saves | 0.535 | 1290 | 1290×2456 | 536 | 40 | 1.350 / 0.604 / 0.316 | 1.273 / 0.570 / 0.322 | 6,628,585 | G* |
| eta-demo-html-editor | 21.049 | 706 | 706×446 | 924 | 26 | 1.432 / 0.372 / 0.104 | 1.249 / 0.324 / 0.105 | 1,060,195 | G |
| eta-demo-html-editor | 21.049 | 786 | 786×496 | 924 | 26 | 2.149 / 0.558 / 0.136 | 1.869 / 0.485 / 0.130 | 1,289,729 | G |
| eta-demo-html-editor | 21.049 | 1462 | 1462×922 | 924 | 26 | 14.145 / 3.674 / 0.445 | 12.351 / 3.208 / 0.505 | 4,441,819 | G |
| eta-demo-html-editor | 21.049 | 1918 | 1918×1208 | 924 | 26 | 24.397 / 6.337 / 0.640 | 21.781 / 5.657 / 0.594 | 7,629,035 | G |
| eta-demo-html-editor | 21.049 | 2190 | 2190×1380 | 924 | 26 | 30.818 / 8.005 / 1.177 | 27.831 / 7.229 / 0.798 | 10,002,565 | G |
| eta-demo-publisher | 0.599 | 706 | 706×590 | 552 | 26 | 0.359 / 0.156 / 0.107 | 0.355 / 0.154 / 0.109 | 911,360 | G |
| eta-demo-publisher | 0.599 | 786 | 786×656 | 552 | 26 | 0.406 / 0.177 / 0.105 | 0.400 / 0.174 / 0.105 | 1,122,379 | G |
| eta-demo-publisher | 0.599 | 1169 | 1170×976 | 552 | 26 | 0.649 / 0.282 / 0.157 | 0.639 / 0.278 / 0.180 | 2,476,673 | G |
| eta-demo-publisher | 0.599 | 1330 | 1330×1110 | 552 | 26 | 0.744 / 0.324 / 0.249 | 0.732 / 0.318 / 0.194 | 3,227,514 | G |
| eta-demo-publisher | 0.599 | 1333 | 1334×1112 | 552 | 26 | 0.748 / 0.325 / 0.235 | 0.734 / 0.319 / 0.195 | 3,227,271 | G |
| eta-demo-publisher | 0.599 | 1462 | 1462×1220 | 552 | 26 | 0.836 / 0.364 / 0.202 | 0.823 / 0.358 / 0.204 | 3,889,527 | G |
| eta-demo-schedule-entry | 1.635 | 706 | 706×148 | 681 | 26 | 0.157 / 0.055 / 0.085 | 0.147 / 0.052 / 0.080 | 297,850 | G |
| eta-demo-schedule-entry | 1.635 | 786 | 786×166 | 681 | 26 | 0.181 / 0.064 / 0.063 | 0.169 / 0.059 / 0.065 | 362,449 | G |
| eta-demo-schedule-entry | 1.635 | 1248 | 1248×262 | 681 | 26 | 0.328 / 0.116 / 0.080 | 0.299 / 0.105 / 0.083 | 881,920 | G |
| eta-demo-schedule-entry | 1.635 | 1419 | 1420×298 | 681 | 26 | 0.387 / 0.136 / 0.119 | 0.352 / 0.124 / 0.117 | 1,128,080 | G |
| eta-demo-schedule-entry | 1.635 | 1423 | 1424×298 | 681 | 26 | 0.391 / 0.138 / 0.093 | 0.354 / 0.125 / 0.088 | 1,128,358 | G |
| eta-demo-schedule-entry | 1.635 | 1462 | 1462×306 | 681 | 26 | 0.411 / 0.145 / 0.093 | 0.371 / 0.131 / 0.091 | 1,227,660 | G |
| eta-schedule | 9.066 | 578 | 578×664 | 1224 | 26 | 8.119 / 1.592 / 0.278 | 7.393 / 1.450 / 0.363 | 1,662,310 | G |
| eta-schedule | 9.066 | 658 | 658×756 | 1224 | 26 | 10.040 / 1.969 / 0.195 | 9.157 / 1.796 / 0.182 | 2,174,172 | G |
| eta-schedule | 9.066 | 1290 | 1290×1480 | 1224 | 40 | 10.710 / 2.100 / 0.319 | 8.060 / 1.580 / 0.284 | 8,368,630 | G |
| eta-template-population | 25.132 | 578 | 578×662 | 3667 | 26 | 11.050 / 0.723 / 0.100 | 10.168 / 0.665 / 0.095 | 5,379,150 | G |
| eta-template-population | 25.132 | 658 | 658×754 | 3667 | 26 | 13.122 / 0.859 / 0.119 | 12.121 / 0.793 / 0.118 | 7,008,444 | G |
| eta-template-population | 25.132 | 706 | 706×808 | 3667 | 26 | 14.348 / 0.939 / 0.147 | 13.245 / 0.867 / 0.125 | 7,996,081 | G |
| eta-template-population | 25.132 | 786 | 786×900 | 3667 | 26 | 16.628 / 1.088 / 0.147 | 15.441 / 1.011 / 0.139 | 9,961,139 | G |
| eta-template-population | 25.132 | 1290 | 1290×1476 | 3667 | 26 | 32.847 / 2.150 / 0.345 | 31.235 / 2.044 / 0.304 | 26,612,325 | G |
