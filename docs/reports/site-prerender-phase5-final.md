# Site prerender · Phase 5: capability tiers, worker print and measured budgets

**Not a release sign-off.** Production builds of the same worktree before (61f1bfead02be5cdf18a600e54b4b3da92e39a1e) and after T-06. The change separates native printing from the availability of WebGL. No assets were uploaded and nothing was deployed.

## Acceptance scorecard

| §1 check | Result |
|:--|:--|
| Real content, exact ink ≤150 ms from FCP | 24/24 had visible text and no paper cover. Exact visible ink: 3/18 CPU; 0/6 Metal. **Miss** on cold network. |
| Safari peek, overscroll, toolbars | **Unverified.** Playwright WebKit 27.2 reported a lost context (37442) on an empty canvas. Desktop and phone edge captures are not physical Safari toolbar/rubber-band tests. |
| Scroll p95 ≤16.7 ms both ways | 14/36 CPU directions; 9/12 Metal. **Miss**; no rounding of 16.8 to a pass. |
| No print frame >50 ms; zero missing strips | 124 rAF intervals over 50 ms from all causes; 1 timed main slice exceeding 50 ms and 3 timed worker draws exceeding 50 ms, **miss**. 0 DOM gap detections; 0 samples with readable proof rather than exact ink. See attribution limits below. |
| Main print tasks ≤16 ms | 102 CPU and 0 Metal timed slices above threshold. Worst 59.7 ms. This covers measured synchronous work, not the entire browser task. |
| Warm interaction response ≤100 ms, compositor properties, no requested GL | 80/80 measured responses, max 85.5 ms. 0 main GL draws, 0 isolated print deltas. Ongoing motion counted separately below. |
| Home native 30 fps, no frame JS/GL | CPU range 29.9–30.0 fps; 0 video frame callback registrations during sampling, 0 live GL submissions/outputs across CPU journeys. |
| First visible ink ≤120,000 phone / ≤300,000 desktop | Phone peak 38,880 B; desktop peak 64,284 B. Unique active visible WebPs, not total route traffic. |

## Matched production trials

D = 1440×900 @2; P = 390×844 @3 emulated touch. Home = `/`; Emails = `/case/emails`; Cache = `/case/cache`. Metal = ANGLE Metal on Apple M4 Max, SW = ANGLE SwiftShader, SW4 = SW + 4× CDP CPU throttling, Off = GPU and WebGL disabled. Chrome 159.0.8154.59, Mac, Playwright Core. Cold isolated contexts; origin on loopback, staged assets from HTTPS, one completed traversal per cell in these tables; retries documented below. Before and after differ from Phase 3's loopback asset setup. Do not compare directly to those absolute numbers.

Times in ms. Exact = FCP → first observed all visible atom boxes ready. Scroll = nearest-rank p95 down / return. Peak and >50 count all rAF intervals, **not** just renderer stalls. G/P = gap / readable-proof samples, including either direction. Main = largest timed main print slice. Strict 16.7 criterion is applied even at the 60 Hz timestamp quantization boundary.

| Trial | FCP | Exact before → after | p95 before → after | Peak | >50 | G/P | Main | Ink B |
|:--|--:|--:|--:|--:|--:|--:|--:|--:|
| Metal D home | 68.0 | 199.1 → 195.7 | 16.8/16.7 → 16.7/16.7 | 16.7 | 0 | 0/0 | 1.1 | 64,284 |
| Metal D emails | 120.0 | 314.3 → 251.2 | 16.7/16.7 → 16.7/16.7 | 266.7 | 1 | 0/0 | 8.9 | 48,982 |
| Metal D cache | 72.0 | 315.2 → 228.3 | 16.7/16.7 → 16.7/16.8 | 16.8 | 0 | 0/0 | 1.9 | 61,732 |
| Metal P home | 88.0 | 313.6 → 192.3 | 16.7/16.7 → 16.7/16.7 | 16.8 | 0 | 0/0 | 2.5 | 27,318 |
| Metal P emails | 104.0 | 313.7 → 195.3 | 16.7/16.8 → 16.7/16.7 | 33.3 | 0 | 0/0 | 15.5 | 35,090 |
| Metal P cache | 80.0 | 313.9 → 248.1 | 16.7/16.7 → 16.8/16.8 | 66.6 | 1 | 0/0 | 8.8 | 38,880 |
| SW D home | 320.0 | 406.6 → 127.8 | 16.8/16.7 → 16.7/16.7 | 16.7 | 0 | 0/0 | 0.4 | 64,284 |
| SW D emails | 160.0 | 467.1 → 561.6 | 50.0/66.7 → 116.7/100.1 | 450.1 | 44 | 0/0 | 22.4 | 48,982 |
| SW D cache | 80.0 | 292.2 → 199.8 | 33.5/33.4 → 33.4/33.4 | 66.7 | 4 | 0/0 | 3.4 | 61,732 |
| SW P home | 72.0 | 184.8 → 144.7 | 16.8/16.7 → 16.7/16.7 | 16.8 | 0 | 0/0 | 0.6 | 27,318 |
| SW P emails | 384.0 | 186.8 → 173.3 | 16.8/33.3 → 16.8/33.4 | 533.4 | 12 | 0/0 | 8.7 | 35,090 |
| SW P cache | 84.0 | 191.5 → 192.6 | 16.7/16.8 → 33.3/16.8 | 300.0 | 5 | 0/0 | 5.4 | 38,880 |
| SW4 D home | 1024.0 | 446.6 → 0.7 | 16.7/16.7 → 16.7/16.7 | 16.7 | 0 | 0/0 | 2.1 | 64,284 |
| SW4 D emails | 464.0 | 1096.6 → 572.3 | 133.3/1266.6 → 66.7/50.0 | 516.7 | 33 | 0/0 | 59.7 | 48,982 |
| SW4 D cache | 196.0 | 575.7 → 663.6 | 99.9/33.4 → 33.4/33.4 | 166.7 | 8 | 0/0 | 17.4 | 61,732 |
| SW4 P home | 100.0 | 533.0 → 399.6 | 16.7/16.7 → 16.8/16.7 | 16.8 | 0 | 0/0 | 2.3 | 27,318 |
| SW4 P emails | 552.0 | 1001.6 → 1085.1 | 66.6/216.7 → 33.4/33.4 | 550.1 | 16 | 0/0 | 49.1 | 35,090 |
| SW4 P cache | 220.0 | 693.8 → 670.8 | 50.0/100.1 → 16.8/16.7 | 33.4 | 0 | 0/0 | 12.0 | 38,880 |
| Off D home | 60.0 | 345.9 → 164.1 | 16.7/16.7 → 16.7/16.7 | 16.7 | 0 | 0/0 | 0.8 | 64,284 |
| Off D emails | 88.0 | 229.0 → 196.4 | 16.8/16.8 → 33.3/33.4 | 33.5 | 0 | 0/0 | 15.1 | 48,982 |
| Off D cache | 128.0 | 329.0 → 279.5 | 16.7/16.7 → 33.4/33.4 | 33.5 | 0 | 0/0 | 5.1 | 61,732 |
| Off P home | 40.0 | 148.1 → 164.4 | 16.8/16.8 → 16.8/16.7 | 16.8 | 0 | 0/0 | 0.4 | 27,318 |
| Off P emails | 88.0 | 212.4 → 226.9 | 16.7/16.7 → 16.8/16.7 | 16.8 | 0 | 0/0 | 9.2 | 35,090 |
| Off P cache | 76.0 | 363.5 → 195.1 | 16.7/16.8 → 16.7/16.7 | 33.3 | 0 | 0/0 | 4.9 | 38,880 |

## Inputs and media

Interactions measure first visible response after warm-up, not transition completion or latency of a cold media download. Hover is the homepage poster or case nav, slide is the first Emails next-edge click, inspect and right-arrow pan use the first non-carousel figure, colour is a return to centre after exiting. “·” means not part of this route. Visibility/opacity/transform and inactive→active state are DOM proxies for compositor eligibility; this is not a claim that the browser never rasterized a surface. The response delta columns count actual main drawArrays calls, worker output bitmaps (including independent movies), and the runtime’s isolated non-movie prints. Case sample = count of visible decoded printed AVCs / live canvases at first recording; separate still count is cumulative mounted native screenshot plates. Home fps uses the decoded-minus-dropped delta over ~2.2 s; before Off played the **ordinary colour** movie.

| Trial | Hover | Slide | Inspect / pan | Colour | Δ GL / output / isolated | Engine | Stills | AVC / live | Home fps before → after |
|:--|--:|--:|--:|--:|--:|:--|--:|--:|--:|
| Metal D home | 24.1 | · | · / · | · | 0/0/0 | worker | · | · | 30.0 → 30.0 |
| Metal D emails | 28.0 | 17.9 | 1.2 / 13.8 | 46.7 | 0/0/0 | worker | 11 | 0/1 | · |
| Metal D cache | 20.4 | · | 1.1 / 11.1 | 52.8 | 0/0/0 | worker | 1 | 0/2 | · |
| Metal P home | 67.9 | · | · / · | · | 0/0/0 | worker | · | · | 30.4 → 30.0 |
| Metal P emails | 85.5 | 20.5 | 15.3 / 14.6 | 26.5 | 0/0/0 | worker | 9 | 0/1 | · |
| Metal P cache | 44.5 | · | 12.6 / 15.3 | 27.9 | 0/0/0 | worker | 1 | 0/2 | · |
| SW D home | 24.4 | · | · / · | · | 0/0/0 | native | · | · | 29.9 → 30.0 |
| SW D emails | 20.9 | 16.6 | 1.1 / 11.0 | 27.3 | 0/0/0 | native | 11 | 1/0 | · |
| SW D cache | 28.5 | · | 0.9 / 8.6 | 28.6 | 0/0/0 | native | 1 | 2/0 | · |
| SW P home | 17.5 | · | · / · | · | 0/0/0 | native | · | · | 30.0 → 30.0 |
| SW P emails | 24.2 | 17.8 | 0.8 / 11.7 | 30.3 | 0/0/0 | native | 9 | 1/0 | · |
| SW P cache | 28.2 | · | 1.9 / 13.6 | 32.2 | 0/0/0 | native | 1 | 2/0 | · |
| SW4 D home | 30.0 | · | · / · | · | 0/0/0 | native | · | · | 30.0 → 30.0 |
| SW4 D emails | 41.0 | 29.5 | 3.7 / 28.5 | 78.5 | 0/0/0 | native | 11 | 1/0 | · |
| SW4 D cache | 23.5 | · | 3.9 / 15.0 | 46.5 | 0/0/0 | native | 1 | 2/0 | · |
| SW4 P home | 33.8 | · | · / · | · | 0/0/0 | native | · | · | 30.0 → 30.0 |
| SW4 P emails | 49.7 | 25.3 | 11.2 / 21.7 | 49.3 | 0/0/0 | native | 9 | 1/0 | · |
| SW4 P cache | 32.8 | · | 15.8 / 34.5 | 38.6 | 0/0/0 | native | 1 | 2/0 | · |
| Off D home | 21.9 | · | · / · | · | 0/0/0 | native | · | · | 29.9 → 30.0 |
| Off D emails | 35.4 | 13.3 | 1.5 / 11.5 | 53.9 | 0/0/0 | native | 11 | 1/0 | · |
| Off D cache | 22.4 | · | 1.6 / 7.8 | 45.5 | 0/0/0 | native | 1 | 2/0 | · |
| Off P home | 20.4 | · | · / · | · | 0/0/0 | native | · | · | 29.9 → 29.9 |
| Off P emails | 34.6 | 18.0 | 1.2 / 9.1 | 32.4 | 0/0/0 | native | 9 | 1/0 | · |
| Off P cache | 28.5 | · | 14.5 / 17.0 | 56.3 | 0/0/0 | native | 1 | 2/0 | · |

## Engine evidence

Worker output count = captured postMessage transfers, not individual shaders. Worker times include issuing uploads and drawing through transferToImageBitmap; not forced GPU completion. Scroll samples are rAF intervals, not a GPU timer. The home movie sample excludes re-entry and deliberate scrolling. Full paths and individual before/after counts are in the JSON.

| Trial | Before main GL calls → after | Worker outputs | Worker max ms | Slices >16 | Slowest stage | Main long tasks* | Console/page issues |
|:--|--:|--:|--:|--:|:--|--:|--:|
| Metal D home | 816 → 0 | 112 | 15.9 | 0 | print:frame | 0 | 0 |
| Metal D emails | 7850 → 0 | 695 | 53.1 | 0 | print:frame | 0 | 0 |
| Metal D cache | 7030 → 0 | 649 | 7.0 | 0 | print:scroll | 0 | 0 |
| Metal P home | 1136 → 0 | 158 | 3.8 | 0 | print:frame | 1 | 0 |
| Metal P emails | 6760 → 0 | 652 | 55.6 | 0 | print:frame | 1 | 0 |
| Metal P cache | 5580 → 0 | 519 | 181.7 | 0 | print:atom-entry | 0 | 0 |
| SW D home | 0 → 0 | 0 | — | 0 | print:atom-entry | 0 | 0 |
| SW D emails | 40 → 0 | 0 | — | 1 | print:frame | 0 | 0 |
| SW D cache | 0 → 0 | 0 | — | 0 | print:frame | 0 | 0 |
| SW P home | 0 → 0 | 0 | — | 0 | print:atom-entry | 0 | 0 |
| SW P emails | 80 → 0 | 0 | — | 0 | print:frame | 0 | 0 |
| SW P cache | 110 → 0 | 0 | — | 0 | print:frame | 0 | 0 |
| SW4 D home | 0 → 0 | 0 | — | 0 | print:atom-entry | 1 | 0 |
| SW4 D emails | 50 → 0 | 0 | — | 70 | print:frame | 7 | 0 |
| SW4 D cache | 0 → 0 | 0 | — | 4 | print:frame | 2 | 0 |
| SW4 P home | 0 → 0 | 0 | — | 0 | print:atom-entry | 1 | 0 |
| SW4 P emails | 120 → 0 | 0 | — | 27 | print:frame | 7 | 0 |
| SW4 P cache | 120 → 0 | 0 | — | 0 | print:frame | 3 | 0 |
| Off D home | 0 → 0 | 0 | — | 0 | print:atom-entry | 0 | 0 |
| Off D emails | 0 → 0 | 0 | — | 0 | print:frame | 0 | 0 |
| Off D cache | 0 → 0 | 0 | — | 0 | print:frame | 0 | 0 |
| Off P home | 0 → 0 | 0 | — | 0 | print:frame | 0 | 0 |
| Off P emails | 0 → 0 | 0 | — | 0 | print:frame | 0 | 0 |
| Off P cache | 0 → 0 | 0 | — | 0 | print:frame | 0 | 0 |

\* All Long Task API entries for the route, not necessarily attributable to print. Main print User Timing entries cover synchronous engine frames, worker handoff, scroll selection and atom resize/entry/mutation work. Browser scheduling, decoding, CSS raster, the rest of hydration and other scripts are not included. A worker draw longer than 50 ms is a real slow draw, even if the main thread stays responsive. There is no valid inference that every long rAF interval is a GL stall or that zero GL draws guarantee a fast compositor.

All-cause long intervals were observed in 7/18 CPU trials. The strict scroll budget was not met even though the CPU path did not submit GL. SwiftShader with ANGLE forced also runs compositor work in software. CDN and worker start, verification, geometry and decode are included in exact ink timing; there is no delayed cover or artificial FCP offset to force a pass.

For Metal, p95 was higher than the matched before sample in 3/12 directions. 0/6 Metal exact-ink delays increased. Single traversals do not establish statistical equivalence or zero regression.

Of 8 homepage journeys, 8 retained the same document and print marker on poster navigation. On CPU the home player used the grid-locked V2 H.264 bucket, 2880×1800 or 780×1688, and opaque paper. On hardware the grey 900p source, computed 16px frosted blur and 80% tint remain in the shared GL passes. Case media preserve the native paper-white colour crossfade and their original clock and controls.

## Targeted production checks

- Across 9,544 rAF deltas, no missing static backgrounds were detected. All 2,785 live outputs were from Metal workers; 3 worker timings exceeded 50 ms. Neither the CPU nor the worker path created a main-thread GL print context. The two Off main probes (WebGL2/1) returned null. There were 0 console warnings/errors or page errors in the completed Chrome trials.
- Both Metal home samples returned 66 worker outputs in about 2.2 s. Native home engine frame counters stayed flat during playback. A separate strict no-WebGL phone layout audit found that the original portrait cap and narrower slide column missed nine current recording positions. At 384–423 and 424–447 CSS px the CPU route now uses the existing full figure tracks for the relevant stacked movies and the existing media measure in slides; no resampling, no prose change, no Metal layout change. At other unmatched sizes the original stays as a tinted proof. After the fix, all 57 placements checked across Emails and Cache at 390, 430 and 1440 CSS px matched staged dimensions (12 + 7 per width; see `out/phase5/checked-tracks/`). This covers the initial DOM including parked slides, not playback of all 132 files, every segmented alternative or every possible browser size.
- The first SW4 desktop Emails run stopped producing frames. I closed only that private browser after more than 100 s; its session and next-page attempt reported closed-target errors. The harness now has a 90 s per-cell watchdog. A second SW4 desktop Emails run hit that deadline. A diagnostic run completed at 83.4/66.7 ms p95, then the isolated unmodified harness completed at 66.7/50.0 ms (the latter in the table). Do not treat this as stable throughput. The first SW4 desktop home result had a late 1,024 ms FCP, not a sub-millisecond navigation: the repeat was 371.8 ms from FCP to exact ink. Failed samples are retained under `out/phase5/{partial,retry}`, the isolated trial under `isolated`, and the six case-phone CPU trials affected by the final track correction were rerun under `phones` and copied into `results`. Other entries use the same engine before that narrow CSS change.

- metal-worker: worker engine, blur(16px), paused at 12.1 s. OffscreenCanvas enabled.
- metal-main: main engine, blur(16px), paused at 12.1 s. The main trial alone withholds OffscreenCanvas.
- metal-governor: isolated startup spike stayed hardware. Injected 22 ms worker reply timings after twelve outputs; switched after 30 outputs, 1 worker termination, 0 remaining live canvases, print=1, tier=software. This tests policy, not actual GPU speed.
- metal-caseGovernor: isolated startup spike stayed hardware. Injected 22 ms worker reply timings after twelve outputs; switched after 30 outputs, 1 worker termination, 0 remaining live canvases, print=1, tier=software. This tests policy, not actual GPU speed.
- metal-mismatch: Cache title at 61% width → live; original geometry restored baked ink.
- swift-mismatch: Cache title at 61% width → proof; original geometry restored baked ink.
- off-mismatch: Cache title at 61% width → proof; original geometry restored baked ink.
- Worker vs main Metal home live output at that seek: mean absolute RGB channel difference 0.0000/255; peak 0. Same shader, not a general cross-browser pixel-identity claim.

## Reproduce and interpret

```sh
npm ci
npm run build
node out/phase5/perf-print.mjs --help
node out/phase5/perf-print.mjs
```

After promotion use `node scripts/perf-print.mjs`. Run in the project root with installed Chrome and the matching Playwright WebKit. No profile or sign-in. Without `--url` the harness starts a production Next server bound to loopback and closes it on exit. Optional `--modes`, `--devices`, `--pages`, `--distance` (smoke only) and `--out`. Keep the same build and runtime asset base. For a matched before run use the same harness with an unmodified base build and `--out out/phase5/before`. The initial before probe started observing at DOMContentLoaded; the final probe starts at the first animation frame. Before hover readings included Playwright round-trip time and are not used for response comparison.

- Ignored `out/phase5/{before,results}/<mode>-<device>-<page>.json`: proof, FCP, decoded ink URL set, rAF samples at 1,500 CSS px/s to end and 5,000 px/s back (fling proxy), state checks, video and navigation data. PNGs `-top`, `-end`, `-case` capture the entry, bottom and first case recording. Recordings are not time-locked during traversal. Phone home begins at the site's normal panel entry. Raw `<mode>.json` records a separate strict probe on a blank page. A capability probe is not a print context. Main GL calls are instrumented via drawArrays; worker messages are counted without reading back output pixels in performance trials.
- Gaps count an unexpected html cover, transparent proof text or a ready box missing its CSS background in sampled visible document-space boxes. This is a DOM readiness proxy, not pixel readback on every frame or a guarantee against compositor checkerboarding. Exact ink is for resting visible atoms, not invisible hover alternatives, offstage slides or video startup. Ink bytes are per unique active WebP URL from response lengths (or HTTPS HEAD when the verification worker owns the fetch). CSS, paper, fonts, video, originals, scripts, off-screen lookahead and alternative states are excluded, consistent with the ink-only budget.
- A strict probe precedes PrintGL construction. Rejected software adapters and unavailable WebGL use the same native route. A worker-unavailable browser retries hardware only with the same strict attributes. The governor ignores three warm-up submissions, then requires at least 18 durations above 12 ms out of 24. It terminates the worker or releases the main GL context, removes live layers and re-indexes native media without leaving print mode. Independent paired outputs have separate lazily allocated drawing buffers to avoid a synchronous flush from alternating differently sized targets.
- Further work before release: profile cold atom discovery and verification under throttling and reduce the first-request critical path without hiding the DOM proof; isolate software compositing costs for filters, blending, large plates and simultaneous decoders. Requalify on a healthy GPU WebKit host, then check Safari toolbar collapse and rubber-band on a real device. Do not infer budget compliance from the absence of a software shader loop.

## Post-review targeted fix pass

Following the single read-only local Sol review wave (0 P0/P1, 3 P2 findings), a targeted fix pass landed before promotion:

1. **Pending plate proof continuity** (`components/print/pageMirror.ts`, `components/print/printLayers.ts`): `PageMirror.resting()` now distinguishes `"pending"` from `"ready"` so cold/delayed plate decodes retain the tinted proof on CPU instead of clearing it to a blank spacer, and `setProof()` guards `--figure-proof` writes so unchanged proofs never re-trigger `MutationObserver`.
2. **Worker target-generation fencing & context-loss exit** (`components/print/livePrinter.ts`, `components/print/livePrint.worker.ts`): `workerPrinter()` fences every target canvas with a monotonic generation counter so superseded same-size captures/bitmaps are discarded before presentation, and `open()` exits cleanly if `gl.isContextLost()` triggers mid-link.
3. **Batched native plate positioning** (`components/print/nativeMedia.ts`): `NativeMedia.index()` batches all `getComputedStyle()` reads ahead of DOM writes, `position()` caches the last applied transform/box key, and `movie()` reuses cached radii instead of querying computed style on every wake.
4. **Harness signal cleanup** (`scripts/perf-print.mjs`): `SIGINT`/`SIGTERM` handlers close the active browser and terminate/reap the owned Next server.
5. **Post-fix smoke check** (merged with `main` commit `97a133b` 0.5× homepage video): `metal` and `off` desktop Home & Emails (`--distance 1200`) passed with 0 console/page errors — `metal-desktop-home` (`worker`, 15.0 fps, `maxMainMs: 1.0`, p95 16.8/16.7 ms), `metal-desktop-emails` (`worker`, `maxMainMs: 11.1`, p95 16.7/16.7 ms), `off-desktop-home` (`native`, 15.0 fps, `maxMainMs: 0.3`, p95 16.7/16.7 ms), `off-desktop-emails` (`native`, `maxMainMs: 13.9`, p95 16.8/16.8 ms).
