# Site prerender · Phase 4 (T-05): state atoms

**Chrome: 140/140 interactions responded within 100 ms.** Worst response was 48.2 ms. No measured input triggered a WebGL draw. The rotating intro added no print work while hardware video and frost continued. This is a local Chrome Metal bake against base `5ce76be327d594ed68c4b88b78295062d295f962`, not a release or WebKit sign-off. No Oracle changes or deployment.

## Results

Max milliseconds from input event to the first animation frame reporting the new visual state. Desktop: 1440×900 @2. Phone: 390×844 @3, touch enabled. Production Next server, local immutable asset origin, Chrome hardware and ANGLE SwiftShader. One traversal per cell.

| Chrome | Hover / focus (16) | Of those, inline (2) | Carousel (4) | Inspector (15) | GL draws during inputs | Console / page errors |
|---|---:|---:|---:|---:|---:|---:|
| Metal desktop | 15.9 | 4.1 | 9.4 | 17.8 | 0 | 0 |
| Metal phone | 10.5 | 10.1 | 15.5 | 16.6 | 0 | 0 |
| SwiftShader desktop | 11.4 | 5.6 | 10.9 | 48.2 | 0 | 0 |
| SwiftShader phone | 11.7 | 9.9 | 15.6 | 18.3 | 0 | 0 |

- The probe starts on pointerover, focusin, click, pointermove or keydown. It waits for the matched foreground/background opacity, incoming slide transform, or native plate transform/visibility. These are **response** measurements after decode, not full animation durations, cold downloads, display scan-out, or Phase 3 scroll timings. Each cell exercised the home poster, inline Contact email, case nav, play/pause, seek, restart and both cases' segmented controls. Keyboard modality preceded programmatic focus. Phones used taps for slide changes and inspection, plus mouse/keyboard input for hover, drag and keys.
- Before the first change, all **40/40** slide elements (12, 19, 9) and **8/8** fitted stills (3, 4, 1) were baked. The sequence 1 → 2 → 3 → 2 → 1 left no unprinted keyed slide or edge labels. The test also caught a minifier rewriting a hash starting with `1e6` as a number. CSS hash tokens now have a letter prefix.
- Each cell inspected Emails' calendar, its dark schedule configuration (reverse tone), and Cache's metrics home. Open, right arrow, drag, Escape and second tap/click all passed. Repeated right/down presses stopped at the exact right and bottom interior edges (0 px residual for all 12 frames). Crops show the rounded keyline, fine screenshot text, white-on-blue reverse detail, underline/focus treatment, and both subsequent carousel headings.
- The probe counts WebGL2 `drawArrays` and the renderer-to-canvas copies that finish a print. During a phrase change, all three phrases were baked and **non-movie copies were zero** in all four runs. SwiftShader recorded 0 draws and played native video. Metal's independent movie and 16 px frost remained active: 141 / 140 live outputs (1,128 / 1,120 draws) in 4.66 / 4.65 s desktop / phone. Those are ongoing media, not phrase prints.
- A separate Chrome no-WebGL test at 320×844 @3 matched **two patches to two line boxes** for the Contact email. A wrong-size state WebP and an individual HTTP 404 left the normal print and CSS emphasis available; a stale box/hash restored blue DOM proof. Zero console/page errors. A separate phone round trip through both poster links and back kept the same document and loaded the respective states without errors. The local asset server saw 39 distinct files in 39 requests on that trip.

## CSS and stage cost

Like Phase 3, source bytes are the generated rules before substituting the asset origin. Brotli is Node's default compression, not a measured CDN response. Case rows sum **separately compressed** common and route files. Production columns use the actual default-host Next chunks, excluding the shared application stylesheet, fonts and scripts.

| Cold route | Source bytes | Source Brotli | Reduction vs Phase 3 Brotli | Production bytes | Production Brotli |
|---|---:|---:|---:|---:|---:|
| Phase 3, all routes | 750,787 | 154,291 | — | not measured | not measured |
| Home, Resume or Contact | 105,695 | 20,060 | 87.0% | 114,878 | 19,954 |
| Emails | 503,173 | 104,443 | 32.3% | 520,976 | 103,936 |
| Cache | 269,447 | 56,150 | 63.6% | 286,590 | 55,993 |

The cold stylesheet lists confirm separate home, Emails and Cache chunks. Only case pages request the small shared index (5,652 source bytes / 1,456 Brotli). The two concrete case pages reuse the dynamic renderer and metadata. No client import of the full JSON manifest.

**Stage:** 178 semantic keys, 4,242 coalesced entries, 31 widths × five route variants. **4,670 distinct lossless WebPs, 47,501,464 bytes.** The interaction set accounts for 1,288 distinct files / 20,412,856 bytes including reused ink. Against the Phase 3 manifest, **673 new hashes / 16,802,324 bytes**; net change +623 files / +15,750,974 bytes. Reuse the old files still referenced. Do not delete files used by the previous release.

| Use (groups can overlap) | Distinct files | Bytes |
|---|---:|---:|
| Control hover / focus | 223 | 5,826,712 |
| Inline fragments | 11 | 9,296 |
| Carousel element prints | 727 | 4,695,048 |
| Native inspectors | 20 | 2,517,660 |
| Fitted carousel plates | 196 | 7,136,430 |
| Intro including prefix | 112 | 240,864 |

The ignored `out/print-atoms/stage.json` SHA-256 is `228a9ae425fe3965f7572188eddcf4dd4b907e42d7443df1dfee72af4b5d34da`. Every entry matched the referenced set, byte count, digest, content-addressed filename, VP8L format and dimensions including list gutters. Checks for constant pixels in control, line, intro and slide atoms found none. Stage **only** the named `files[]` from `out/print-atoms/` to `/srv/portfolio-assets/print/` before deployment. Verify the complete set, not just the small canary. No need to upload trial output or the stage inventory itself.

## How it works

- `npm run bake:print` uses the live mirror and shader on real responsive DOM boxes. Chrome sets `CSS.forcePseudoState`; WebKit has no CDP CSS domain, so bake-only attributes select the same emphasis. Hover and focus share one file when byte-identical. Each inline link gets its own printed fragment per nonempty client rect. Its paragraph retains the normal link. After validation, CSS selects states without pointer/focus handlers. The native ring and selectable, accessible text remain. Video progress and elapsed time stay dynamic.
- Offstage slides stay laid out but clipped, hidden and inert. The carousel warms them as a group. Incoming slides move the existing ink; parked media don't enter the live renderer. Intrinsic inspectors and snapped 2× slide stills use the sharp riso renderer with the appropriate paper/reverse tone and ink tables. The native print translates inside the rounded interior; if missing, use the original screenshot. The three phrase layers share a grid cell, with a clip reveal, fade and reduced-motion handling.
- The default base is `https://assets.alexya.ng/print`. Use the same base at build and serve time. Explicitly empty `PRINT_ATOM_BASE` selects proof-only. Serve via HTTPS or loopback with anonymous CORS, immutable caching and `image/webp`. A live Phase 3 WebP returned 200, `image/webp`, and `Access-Control-Allow-Origin: *`. After the server canary, a dedicated worker warms the cache and checks SHA-256 before decoded size and DOM checks. Failed states never become visible CSS backgrounds. Without verification, keep proof. The worker does not render or run during input.
- Default WebKit bake on this host: `WebGL: context lost.` followed by `Error: No live WebGL context for the print bake; run on a GPU host`. Used `npm run bake:print -- --chrome`. No WebKit timing or visual claim. Rerun the default pipeline on a healthy GPU session if qualifying WebKit, then remeasure the newly generated stage.
- `npm run build` passed for the loopback stage and the final default visitor build. `npx tsc --noEmit`, ESLint on all 26 changed/new JS-family source files and `git diff --check` passed. Next warned about the parent lockfile and Node 26 emitted the module registration deprecation. No spec edits.

## Local evidence and reproduction

Ignored `out/phase4/` contains 109 PNGs plus the scripts and raw readings. The Phase 0 script is absent in this checkout; the local Playwright probe measures the Phase 4 interactions directly.

- `{metal,swift}-{desktop,phone}-results.json`, `summary.json`, `verify.json`, `visitor-css.json`, `fallback.json`, `journey.json`, `lint-inputs.txt`.
- With the same mode and device prefixes: `{poster,inline,nav,video,seek,restart,tab,cache-tab}-{hover,focus}.png`, `carousel-{0,1,2}.png`, `{email,dark,cache}-{open,drag}.png`, `intro.png`, `intro-turn.png`. Also `wrapped.png` for the narrow no-GL email.
- Run from this worktree, serially. The helper binds loopback only (assets 49318, Next 49319). The last command restores a normal production build.

```sh
node out/phase4/verify.mjs
node out/phase4/server.mjs build
node out/phase4/server.mjs run metal swift
node out/phase4/summarize.mjs
QA_SCRIPT=out/phase4/fallback.mjs node out/phase4/server.mjs run
QA_SCRIPT=out/phase4/journey.mjs node out/phase4/server.mjs run
npm run build
```
