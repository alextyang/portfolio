# Site prerender · Phase 3: native ink atoms

**Candidate, not a release sign-off.** At base `399188050bd59ec07e107b31d7bae9297226e074` the site hid its DOM under paper and printed viewport bands. This change removes the cover, bleed, snapshot and band renderer. There were **zero band prints and zero missing static blocks** in all completed Chrome traversals. The asset budget passes. The strict frame-time budget does not, particularly on desktop SwiftShader. WebKit could not keep a WebGL context alive on this worker. The measured bake is **Chrome Metal**; re-bake and qualify in a working WebKit GPU session before rollout. Nothing has been staged or deployed.

## What to ship

| Item | Measured |
|---|---:|
| Semantic atom keys | 157 |
| Width probes per route (5 routes) | 31 |
| Responsive entries after coalescing | 4,068 |
| Distinct lossless 2× WebPs | **4,047** |
| Total distinct ink | **31,750,490 bytes** (31.750490 MB, 30.28 MiB) |
| Maximum RGBA colours / alpha levels | 16 / 16 |
| Files missing, invalid, or with constant alpha | 0 |

`out/print-atoms/stage.json` SHA-256: `b1d8959afb431a758e7179392e5126b79ab6a0b8b51c73c73660fb38779a49b6`. Stage **only** its `files[]` entries from `out/print-atoms/<sha256>.webp`. The ignored directory also contains old trial outputs. Every selected file was decoded and checked against its size, digest, palette, alpha range and membership in the committed manifest. The stage file includes route × width summaries; the same hashes can occur on multiple routes.

| Entry route | Phone visible | Phone requested | Desktop visible | Desktop requested |
|---|---:|---:|---:|---:|
| / | 22,558 | 56,510 | 59,452 | 68,332 |
| /case/emails | 35,090 | 62,484 | 48,982 | 78,934 |
| /case/cache | 38,880 | 62,294 | 62,124 | 76,074 |

Bytes of unique ink WebPs, not transfer estimates. Phone = 390×844 @3 touch; desktop = 1440×900 @2. Visible counts intersecting boxes after entry; requested also counts one viewport of decode lookahead. Both measures fit 120,000 / 300,000 bytes. Full route totals at these layouts are 523,408 / 571,472 for Emails and 494,208 / 492,010 for Cache. The home Resume and Contact variants cost 98,998 / 111,272 and 75,816 / 88,108 respectively **in full**.

This is an **ink-only** budget. It excludes the case media, videos, fonts, paper, script and CSS. The generated all-width CSS source is 750,787 bytes (203,823 gzip / 154,291 Brotli in Node, not measured wire bytes). That cold metadata cost alone exceeds the phone ink allowance if counted as ink; it is worth splitting by layout before treating this as an overall network budget. Proof-only builds omit the index entirely. The 652,646-byte JSON is not a client dependency. The native paper tile is 71,196 bytes; GL still uses the original two-plane 73,508-byte atlas.

## Build and hosting

1. Use the installed Node toolchain, `npm ci`, and the matching Playwright WebKit (`npx playwright-core install webkit`) on a GPU-capable Mac. `npm run bake:print` builds with the bake entry enabled, starts production on loopback, visits `/`, `/?p=resume`, `/?p=contact`, `/case/emails` and `/case/cache` at every width, and generates `components/print/{widths.css,atoms.css,atoms.json}` plus the ignored stage. It does not publish anything. External network sources are blocked during the bake. The explicit diagnostic alternative is `npm run bake:print -- --chrome`; `--built` reuses only a matching `NEXT_PUBLIC_BAKE_PRINT=1` build. Always run the ordinary production build again after baking.
2. The intended Oracle base is `https://assets.alexya.ng/print`. The existing flat `/about/*.mp4` rule is insufficient. Before enabling, allow the exact `/print/<64 hex>.webp` paths, MIME `image/webp`, immutable one-year caching, and stage the entire list atomically. Verify the files by hash. Do not assume a directory listing or MP4 response proves WebP support. No new portfolio-origin public path is required.
3. Leave `PRINT_ATOM_BASE` unset for today's unstaged host. Set it identically at **build and start**, e.g. `PRINT_ATOM_BASE=http://127.0.0.1:46788/print npm run build` then start with the same variable and serve the files there. The test scripts below provide the loopback asset and Next servers. The server checks a small name WebP before enabling the CSS index, with an 800 ms timeout and a 300 s Next revalidation interval. A completely unstaged 404 host yielded **0 browser atom requests, 0 console errors and 0 broken atom images** on both devices, with blue proof. A per-file failure after a successful canary leaves proof and no uncaught exception; a browser can still log its own network 404 if a supposedly complete stage loses individual files. The canary is not a whole-set audit.
4. Production builds (configured and unset), `npx tsc --noEmit`, ESLint on all 35 changed/new JS/TS/TSX/MJS files and `git diff --check` passed. Next warned about the parent checkout's second lockfile and Node 26 emitted its module registration deprecation. The final visitor build is proof-only.

## Rendering and geometry

- Eight local normal/italic faces via `next/font/local`: Baskervville, Atkinson Hyperlegible Next and Roboto Mono Latin variables (Fontsource Variable packages 5.3.1, OFLs in `app/fonts/`), plus the existing two lining-digit subsets. The manifest records SHA-256 for each. The canvas selects the same Next-managed family, with the lining face first for digits.
- From 320 through 440, floor to 8 px then subtract 96 px. At 390 the case measure is 288 px with 51 px margins. Both studies were swept at every integer phone width and 17 other widths through 1920: **16 distinct phone measures, 3.5 px maximum added margin per side, 650 px from 746, no horizontal overflow or measured box mismatches**. Figure/media tracks snap independently. Later desktop figure keys do not require separate 650 px typography.
- The production mirror paints one actual element with a 4 px gutter (28 px on the left of lists), including SVG and outlying markers. The same plate and print passes keep the reconstructed screen, film and pinholes but separate the paper. The shader quantizes optical alpha and emits premultiplied blue; the WebP encoder is lossless. Static block positioning is native; background ink is 100% × 100% over its padded box. The paper tile is the decoded gain from `paper.webp`, document-locked on html and shared with media. `npm run bake:paper` regenerates both.
- SSR starts with selectable ink-coloured text. With scripting disabled CSS layers responsive ink on proof rather than risk invisible text if an image is missing. With JS the original text only goes transparent after decode, natural size, text hash and current box agree. Tolerances are 0.75 CSS px horizontally and 1–3 px vertically to allow fractional line accumulation. Observer invalidation covers font loads, route changes, resizing and stale copy. Hardware prints an isolated mismatch; software and no-GL keep proof. Changing the first Cache paragraph to 60% width gave live ink on Metal and readable proof on SwiftShader/no-GL. Restoring it returned to baked in all six trials.
- A 216-character DOM selection, intercepted native copy event (no OS clipboard write), matching selected text, printed selection tint and browser `window.find` passed on both sizes in all three Chrome modes. Before hydration the name appeared at y=125 desktop and y=92 phone. The phone spacer grew from 28 to 788 px and scroll moved to 760 px in the same layout turn: the name stayed at y=92. Both JS-disabled and delayed-hydration captures show real content; html::after is absent.
- Static ink is independent of GL. Hardware still prints the live home movie with the 16 px GL blur and white tint behind the foreground; software plays the native AVC below an opaque paper panel. Both ran, and no-GL kept normal playback. Original case recordings reached readyState 4; the software print mounted the matched video plates. The centred Cache original reached opacity 1 on both GL paths with a multiply layer of rgb(237,238,242). Live media outputs are separate from static band counters. Dynamic typing, the clock and controls remain DOM, not new state bakes.

## Scroll

One production traversal per row and viewport, Apple M4 Max, real Chrome, enabled local stage, unthrottled CPU. Each cell below is **p95 milliseconds down / back**: steady 1,500 CSS px/s to the end, then a fast 5,000 px/s return (fling proxy, not a physical trackpad gesture). Nearest-rank requestAnimationFrame deltas, including media, layout and the observer probe; not a GPU timer. Each tick checks visible keyed boxes for proof versus decoded backgrounds, band nodes and engine counters. Across **7,637 samples and 31,786 visible atom observations**, no static band draws, band nodes, blank ink checks, proof substitutions or live mismatches. This is a DOM/compositor readiness test, not a pixel readback of every frame or physical Safari overscroll.

| Browser | Desktop Emails | Desktop Cache | Phone Emails | Phone Cache |
|---|---:|---:|---:|---:|
| Chrome Metal | 16.7 / 16.8 | 16.7 / 16.7 | 16.8 / 16.8 | 16.8 / 16.7 |
| Chrome SwiftShader (ANGLE Vulkan) | 99.9 / 83.4 | 100.0 / 66.7 | 16.8 / 16.8 | 16.8 / 16.7 |
| Chrome GPU disabled + SwiftShader WebGL | 16.8 / 16.8 | 33.3 / 16.8 | 16.8 / 16.8 | 16.7 / 16.8 |
| WebKit GPU | blocked | blocked | blocked | blocked |

Both SwiftShader configurations identified the SwiftShader Vulkan renderer. Forcing ANGLE onto software across the compositor is much slower on desktop than disabling the GPU and permitting just software WebGL. The strict 16.7 ms p95 threshold is not met everywhere. There were long frames (worst observed 783.4 ms in desktop SwiftShader Emails and 116.7 ms in phone Metal Emails). Some software runs reported a ReadPixels stall. These observations do not blame every stall on printing; the videos and compositor remain active. No Safari peek or GPU WebKit timing is claimed.

`npm run bake:print` in this background session returned `WebGL: context lost.` and `Error: No live WebGL context for the print bake; run on a GPU host`. Both Playwright WebKit 2388 and 2336 returned GL error 37442 on empty test canvases. The macOS GPU subprocess exited as unresponsive. `node out/phase3/check.mjs webkit` returned `page.goto: Timeout 30000ms exceeded.` on Emails; blocking media did not repair it. A static-only diagnostic loaded but could not complete the animation-frame test. Do not label the Chrome bake WebKit.

## Visual evidence and raw paths

All paths below are relative to this worktree under ignored `out/phase3/`. Braces give the exact alternatives. Baseline Chrome captures used the original production build from the base commit. The movies and active clock were not time-locked. The new home panel keeps the movie visible around the edges and diffuses it beneath the text. The phone column's planned 6 px reduction changes line wraps. The active-work bar, ledger, tally marks, Cache arrows, rounded frames, and paper-white reveal remain legible. The native keyline is lighter than the old screened rim. Across the whole aligned desktop Cache reveal crop, RGB mean absolute differences were 2.29 / 2.18 / 1.42 byte levels; the wide Cache diagram gave 5.14 / 4.90 / 3.18. Phone reflow and different movie frames make the raw differences unsuitable as a pixel-identity test.

- `{before,after}-{desktop,phone}-{home,emails,cache}.{png,json}`: initial viewport and counters. `{before,after}-{desktop,phone}-home-0.png`: posters and panel. `{before,after}-{desktop,phone}-emails-{0,1,2,3,4}.png`: centred colour, active work, tallies, ledger, repeated chart selector. `after-{desktop,phone}-emails-{5,6}.png`: turnaround and issue-rate detail. `{before,after}-{desktop,phone}-cache-{0,1,2,3}.png`: centred colour, initial flow, wide flow and table. `summary.json` lists every one of the 26 matched pairs, dimensions and channel comparisons, plus byte counts and timings.
- `nojs-{desktop,phone}-{home,emails,cache}.{png,json}`, `ssr-{desktop,phone}-home.png`, `entry.json` (authoritative final home spacer), `proof-{desktop,phone}.png`, `unavailable.json`. `qa-{metal,swift,none}-{desktop,phone}.json` and `qa-{swift,none}-{desktop,phone}-home.png` cover selection, mismatch, playback and colour.
- `scroll-{metal,swift,swiftcpu}-{desktop,phone}-{emails,cache}.json`: adapter, frame deltas, samples and block states. `webkit-errors.txt`: failures instead of timings. `widths.json`, `verify.json`, `lint-inputs.txt`: geometry, stage integrity and lint coverage.
- Reproduction helpers: `before.mjs` (base checkout), `after.mjs`, `check.mjs` (argument `metal`, `swift`, `swiftcpu` or `webkit`), `entry.mjs`, `qa.mjs`, `snap.mjs`, `unavailable.mjs`, `verify.mjs`, `summarize.mjs`, `lint.sh`. Run browser scripts serially from the worktree after the configured build. They serve the local assets on 46788 and Next on 46789; run the unstaged test first with a cold server cache.

