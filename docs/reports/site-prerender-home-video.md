# Pre-printed home video

## V2: street to lake sunrise

**Stage all six files before deploying the new page.** The player requests the exact basenames below under `https://assets.alexya.ng/about/`. They are local handoff files, not uploads. Keep the old URLs alive for cached pages. All six are video-only MP4s with the index before the media, H.264 High, 8-bit 4:2:0, 3,984 frames at 30 fps (132.8 s).

|Local path|Bytes|Mb/s|SHA-256|
|---|---:|---:|---|
|`out/home-video/v2/about-loop-print-900p-v2.mp4`|261,585,484|15.755|`9e65031cd32e218bdbcd327a998a11fd8176c9dcf54561ef627f31163c28f7cf`|
|`out/home-video/v2/about-loop-v2.mp4`|56,759,370|3.416|`e39164eb52ebd25115e155eeb8f588312d0cb25e95cfc3f50e348015cd25920b`|
|`out/home-video/v2/home-print-v2-2880x1800-h264.mp4`|265,798,750|16.011|`1fc83e65136065cf0c5646b36c442814bc48ea34e568cb547c343109d90c862d`|
|`out/home-video/v2/home-print-v2-3840x2400-h264.mp4`|254,740,187|15.345|`2e39012765d1e2169303693987bc6e9c7476aadcfc520f53fcde16469969c368`|
|`out/home-video/v2/home-print-v2-780x1688-h264.mp4`|337,141,733|20.309|`85fb9cb626055909194c94972b174ad9f389c900a80040e054f0e44fc38ab032`|
|`out/home-video/v2/home-print-v2-860x1880-h264.mp4`|387,789,095|23.360|`94af068952711c89518ee49126e34e618cc35fb1580831173d8c2355b1352c3c`|

### Edit and provenance

- `c99a5ed` replaced the playlist with the colour loop. `4b2cdae` added the matching grey source. Neither commit contains its encoder pipeline. The home bake **consumes** grey, not colour. The formula in `components/print/plate.ts` explains the tone: for normalized RGB, let `Y = .299R + .587G + .114B` and `C = max(R,G,B) − min(R,G,B)`. Matching its pre-contrast density with a neutral pixel gives approximately `Y × (1 − .5C)^1.15` before spatial sharpening. Across the ten V1 chapter starts this model gave 3.14 levels mean absolute error against grey, versus 12.86 for plain BT.709 luma (decoded colour scaled to 1600×900, 0–255). Applying it to the corresponding archived clips gave 1.75. That suggests a separate high-quality source render, **not** a demonstrated transcode of the delivery colour file. V2 edits the actual grey master, so it does not depend on reproducing the conversion.
- Compared the first three transitions against `IMG_0481`, `IMG_0485`, `IMG_1786` and `IMG_1871` in `3c716ff^:public/about/`. With zero-based frames, the outgoing-only and incoming-only endpoints are 540→555, 934→949 and 1474→1489. Mixed frames are 541–554, 935–948 and 1475–1488. The fitted weights on 96×54 colour luma follow a linear ramp in 15 intervals (0.5 s), within 0.01 of each expected weight. Fire was still blended at frame 551 despite appearing dominant.
- Exclude the entire old transition region **[540,1489)**, including the street-only boundary. Keep frames 0–539 and 1489–4947; overlap 15 frames. At V2 frame `525 + k` the two source frames are `525 + k` and `1489 + k`, with lake weight `k / 15` for `0 ≤ k < 15`. Frame 540 is 100% lake (old 1504). This removes 949 + 15 = 964 frames. All later chapter entries shift by 964 frames. There is no edit at the wrap.
- Copy the closed GOPs before old frame 480 and from old frame 1549. Only V2 frames 480–584 were encoded, once, at each master's native resolution. The 105-frame bridge forces the lake keyframe and matches the original x264 slow settings (High 4.1, limited-range BT.709, GOP 60, minimum 30; colour 1920×1080 CRF 26, four refs, VBV 4/8 M; grey 1600×900 CRF 16, film tune, five refs, VBV 24/48 M). AVC configuration hashes match each source. Remux with `+faststart`. All 3,879 other packets **per master** matched by SHA-256 with identical decoded thumbnails. Maximum frame mean absolute luma difference from the intended bridge at 96×54 was 0.87 (colour) and 0.49 (grey).

### Playback and bake checks

|Scene|V2 frame|Seek seconds|
|---|---:|---:|
|Street|0|0|
|Lake sunrise|540|18|
|Rocky lakeshore|923|30.767|
|Clear stream|1340|44.667|
|Steam over water|1676|55.867|
|Tower and palms|2576|85.867|
|Sunset through windows|3042|101.4|
|Cactus garden|3596|119.867|

The eight starts are keyframes in both masters. For the native prints, test 32-frame windows ending at each nonzero entry, then check the full masks. Phones share safe IDR candidates at 0, 1329–1331 and 1333. Use 1333 to pre-roll seven frames to the stream; the player nudges the seek to 44.668 s. The desktop masks each have only one fully changing entry, frame 0. The native files still contain all eight scenes.

WebKit lost its WebGL context during the keyframe probes. The optional `--chrome` flag runs the same renderer and all bake checks in a fresh headless Chrome; WebKit remains the default. For this revision, run the following from the repository root. This selects the four playback sizes, not the historical 5K experiment.

```sh
for w in 780 860 2880 3840; do
  npm run bake:video -- --input out/home-video/v2/about-loop-print-900p-v2.mp4 --width "$w" --chrome || exit 1
done
```

Copy each verified `out/home-video/candidate/<width>x<height>-h264.mp4` to the versioned path in the manifest. Recheck clean frames before changing the master, renderer or shader. The helper rejects an IDR with any stationary block and checks every flagged decoded YUV sample. Every file passed the frame, duration, size, mask and decode checks and stayed under 523,170,968 bytes (2× grey).

|Raster|QP|Stationary blocks|Changed / tested YUV samples|
|---|---:|---:|---:|
|780×1688|36|4,944,865|0 / 1,876,671,840|
|860×1880|36|6,428,299|0 / 2,442,340,704|
|2880×1800|44|20,981,658|0 / 8,008,242,432|
|3840×2400|46|41,799,572|0 / 16,051,035,648|

Local Chrome checked every offered start by video-frame callback. The production homepage loaded and played only the expected MP4 for hardware GL, WebGL disabled and each of four emulated SwiftShader viewports. These were local byte-range responses for the requested URLs, **not** CDN or physical device tests. Production build, TypeScript, changed-file ESLint and `git diff --check` passed. No changes to the panel or blur.

Local proofs in ignored `out/home-video/proof/`: `seam-{colour,grey}.jpg` (frames 495–571 by twos), `contact-{colour,grey}.jpg` (0–132 s every second), `chapters.jpg` (colour/grey pairs), `source-fades.txt`, `grey-analysis.json`, `archive-grey.json`, `timeline.json`, `seeks.json`, `homepage.json`, `files.json`, `SHA256SUMS`. The seam shows the street dissolving straight into the sunrise; the contact sheets contain neither removed clip.

---

**Historical V1 record.** The following measurements, paths, seek maps and staging notes describe the previous loop, not the V2 delivery.

## Renderer gate on main `2fb9a20`

**Keep the live print on hardware GL.** It holds 30 fps on the reference Mac, keeps the frosted movie and animated intro, and avoids the softer dots and block artefacts of the native files. The grey live master is 324 MB (15.7 Mb/s). The 402–563 MB AVC prints are 1.24–1.74× that master, or 5.50–7.71× the separate 73 MB colour fallback (about 3.5 Mb/s).

The engine publishes `data-print-gl` after shader link using the same renderer test as scroll-fill. The home page waits for that decision. The one policy switch in `components/content/homePageClient.tsx` is `const preprinted = renderer === "software";`. To target both GL paths, use `renderer === "software" || renderer === "hardware"` there. The gate controls the native player, static intro words, fixed tint and transparent bands together. No WebGL or failed startup always selects colour.

- Hardware: live `https://assets.alexya.ng/about/about-loop-print-900p.mp4`, full viewport, skip redundant prints and white backing, cache at most 40 MiB of grain. Navigation holds the old print through the first composite containing the movie.
- Software: the staged print selected once from the four About URLs below, with compositor movement and no live movie printing. Navigation can uncover on playback even if no band changes that frame.
- Fallback: `https://assets.alexya.ng/about/about-loop.mp4`. In WebKit probes with no GL and with forced shader link failure, the only request was the colour source (intercepted at request time). Direct Resume and Contact visits requested no movie.

### Gated production verification

|Engine / viewport|Presented fps, main → gate|Movie GL uploads/s, main → gate|Live draws, gate|rAF ms/tick, gate|Changed panel pixels|Only movie requested|
|---|---:|---:|---:|---:|---:|---|
|Chrome Metal 1440×900 @2|29.94 → 30.16|29.94 → 30.16|279|0.715|0 / 369,600|`about-loop-print-900p.mp4`|
|Chrome Metal 390×844 @3|30.28 → 29.95|30.11 → 29.79|278|0.733|0 / 197,472|`about-loop-print-900p.mp4`|
|WebKit GPU 1440×900 @2|30.15 → 30.09|29.99 → 29.92|256|2.177|0 / 369,600|`about-loop-print-900p.mp4`|
|WebKit GPU 390×844 @3|30.09 → 30.11|29.93 → 29.94|256|2.330|0 / 197,472|`about-loop-print-900p.mp4`|
|Chrome SwiftShader 1440×900 @2|— → 29.99|— → 0.00|0|0.301|n/a|`home-print-2880x1800-h264.mp4`|
|Chrome SwiftShader 390×844 @3|— → 29.94|— → 0.00|0|0.076|n/a|`home-print-780x1688-h264.mp4`|

Paired builds of main `2fb9a20` and the merged gate, `/?stats=1` on the MacBook, 2.5 s settle, seek to 2 s, wait 800 ms. Six seconds per hardware run (Chrome via `ops browser`, Playwright WebKit); eight seconds per disposable Chrome SwiftShader profile with `--use-angle=swiftshader --enable-unsafe-swiftshader`. Device sizes and DPRs are emulated. No new SwiftShader baseline was needed; see the original paired run below. These are single local samples, not network or real-device benchmarks.

The proxy logged each byte-range request separately. It mapped the asset origin to loopback and served the local selected bytes. Every run assigned just one source after renderer resolution, and there were zero video elements at the renderer event on the gated build. Frame rates count video-frame callback presentation deltas; a boundary tick can exceed 30. Upload rates count actual `texImage2D` calls taking an HTML video, not large uploads inferred from bytes. Live draws include the intro. rAF times sum measured JS callback wall time per display tick.

At 0.5 s, the matched 2× panel region around the Center Centre heading and copy (1400×264 desktop, 748×264 phone) matched main exactly in all four hardware pairs. The standalone dots, heading, static edge (desktop excludes the animated intro) and both glass samples matched too. A blank patch inside the glass changed between 0.5 s and 5.5 s in 2,414/14,080, 2,690/8,800, 2,421/14,080, 2,714/8,800 pixels, respectively. All hardware runs retained the 16px backdrop blur, animated words and a live viewport canvas. Only SwiftShader used the fixed tint and cached word surfaces.

In an additional Resume → Video test, WebKit removed the snapshot at 1.65 s with a playing movie and a 2880×1800 live canvas. On the cold SwiftShader transition, the existing 2.5 s safety timeout ran at 2.686 s, 1 ms before the playback event; a slow first print can still hit that timeout. Resizing from 1440 to 1300 kept the native file and 1440×900 CSS box, moving x from 0 to −70. See `navigation.json`.

**Heading spacing.** The cramped “Developer @ Center Centre” in the earlier WebKit screenshot also occurs on untouched main. The loopback capture excludes the Google Fonts stylesheet. WebKit reported no Atkinson web face and measured the heading at the same 179.004 CSS px as generic sans-serif. On both main and the gate, the DOM gave “Developer” 60 px starting at x=395; the mirror’s canvas measured it at 64.568 px while “@” starts at 458. “Center” measured 42.014 px in a 40 px DOM box. This consumes the spaces despite the DOM’s 3/2/3 px gaps. The WebKit heading crops are byte-identical in RGB. No spacing override was applied to the live site.

The ignored local proof set is `out/turn4/proof/`: `summary.json`, `network.jsonl`, `requested-files.json`, `fallback.json`, `heading-stack.png` (old WebKit / main WebKit / gated WebKit / gated Chrome), and `{chrome,webkit}-{main,gate}-{1440x900,390x844}-{panel,heading,dots,edge-static,frost-a,frost-b}.png`. SwiftShader uses `chrome-swift-gate-<size>` with the full edge crop. Per-run `-diagnostic.json` contains source timing, renderer flags and typography measurements.

## Original all-renderer experiment

The following bake, codec, geometry and before/after measurements qualify the files and explain the trade-off. They compared **forced native playback** against live on `ed7c7d7` before the renderer gate; they do not describe hardware playback today. All five rasters use the 0.5-CSS-pixel cell and gentler grain from `d8edac8`.

## Delivery files

The grey 1600×900 master is 323,963,942 bytes. The 2× limit per loop is 647,927,884 bytes or about 31.43 Mb/s at this duration. Each full loop is 4,948 frames, 30 fps, 164.933333 s. Rates below are stream bitrates from ffprobe. The selected files are RGB prints encoded as 8-bit 4:2:0 AVC High in MP4. The two decode columns are measured on the first 60 frames remuxed without re-encoding. The row-slice verification is over the **entire** selected loop.

|Raster|QP|Bytes|Mb/s|Chrome ms/f|WebKit ms/f|Unchanged blocks|Changed / tested YUV samples|Disposition|
|---|---:|---:|---:|---:|---:|---:|---:|---|
|780×1688|36|479,217,771|23.24|2.465|2.467|5,644,247|0 / 2,144,101,872|390×844 CSS|
|860×1880|36|563,343,865|27.32|1.213|1.350|7,309,006|0 / 2,779,169,424|430×940 CSS|
|2880×1800|44|411,061,773|19.94|1.543|2.250|23,557,654|0 / 8,995,353,984|1440×900 CSS|
|3840×2400|46|402,025,898|19.50|2.520|3.867|46,712,650|0 / 17,937,657,600|1920×1200 CSS|
|5120×3200|46|1,013,450,707|49.16|4.435|n/s|n/a|n/a|reject|

The 5K AV1 capture alone was 3,208,664,585 bytes (155.63 Mb/s). At 5K the smaller fixed-QP AVC trial already exceeded the byte cap before row isolation; WebKit WebCodecs also rejected AVC level 6 in both matrix settings. This is a failed tested configuration, not a universal 5K hardware limit. At 2560×1600 CSS use the 3840 file at a 2× integer multiple of its ordinary 1920×1200 CSS presentation. The trade-off is visibly coarser dots. No software-GL size falls back to live video printing.

## What keeps the dots still

1. Render the greyscale master with the repository's own TypeScript PrintGL, plate, riso and paper sources in headless WebKit WebGL 2. Use the centred cover crop and viewport-locked RG32F grain cache. At the usual 2× page raster each halftone cell is now one raster pixel. A comparison shader checks the final RGB result **before** WebCodecs, including partial edge blocks. Emit a top-down byte per 16×16 macroblock: 1 only if every pixel agrees with the preceding frame.
2. Capture with WebCodecs and apply the mask to a constant-quantizer x264 delivery pass. No B frames, weighted prediction, scene cuts, adaptive quantization or deblocking. A flag alone was insufficient: in the 860 file 62 of 35,170,176 guarded luma samples still changed over four frames. Start a slice on each macroblock row, making the upper neighbour unavailable for AVC P-skip prediction. Moving neighbours can no longer pull unchanged blocks off position.
3. Intra frames also reset stationary ink. Keying every chapter changed 20,356 stationary probe pixels in seven frames on the 780 test. Use pre-roll points only where **every** block changed: frames 0/944/1480/2297 on phone, 0/1476 on desktop. This narrows random starting choices to four phone chapters and two desktop chapters; every frame still plays in the same order. No-print colour playback keeps all ten choices. Long GOPs favour uninterrupted playback over arbitrary scrubbing. This background has no scrub bar.
4. Decode every selected file and compare all Y, U and V samples in every flagged macroblock against the preceding decoded frame. No synthetic patch or guard band in this check. The bake now checks the mask length and entry points, verifies decoded samples, dimensions, frame count and duration, then renames the result. This tests exact temporal stability of fully stationary macroblocks; it does not promise lossless colour, or bit identity inside mixed moving/still blocks.

## Forced-native comparison, production builds

Measured on the same MacBook using `/?stats=1` and loopback-only byte-range proxies, main `ed7c7d7` before versus the merged implementation after. Chrome GPU used `ops browser`; WebKit used Playwright. Software GL used installed Chrome via Playwright with a fresh disposable profile, both SwiftShader flags and a loopback-only request allowlist. Renderer was verified inside each page. SW4 also used CDP 4× CPU throttling. Phone dimensions and DPR are emulated, not a physical iPhone.

|Engine / CSS viewport|Presented fps before → after|Live video uploads/s before → after|rAF ticks/s before → after|Callback ms/tick before → after|Live prints before → after|After: print updates / band + word draws|
|---|---:|---:|---:|---:|---:|---:|
|Chrome Metal 1440x900 @2|29.94 → 30.18|29.74 → 0.00|60.09 → 60.15|0.731 → 0.156|241 → 0|2 / 8|
|Chrome Metal 390x844 @3|29.99 → 30.18|31.79 → 0.00|59.99 → 60.16|1.371 → 0.333|240 → 0|22 / 70|
|WebKit 1440x900 @2|30.19 → 29.74|29.59 → 0.00|58.98 → 58.68|1.695 → 0.180|220 → 0|2 / 5|
|WebKit 390x844 @3|30.16 → 30.16|29.96 → 0.00|60.12 → 60.13|1.937 → 0.090|232 → 0|2 / 5|
|SW 1440x900 @2|3.43 → 29.96|1.42 → 0.00|1.65 → 59.05|0.921 → 0.327|14 → 0|2 / 8|
|SW 390x844 @3|7.86 → 29.72|3.93 → 0.00|4.42 → 57.20|44.281 → 0.990|36 → 0|3 / 9|
|SW4 1440x900 @2|6.94 → 29.59|3.41 → 0.00|3.65 → 56.57|3.560 → 1.081|28 → 0|3 / 9|
|SW4 390x844 @3|7.44 → 29.94|5.13 → 0.00|5.86 → 59.63|15.350 → 0.232|42 → 0|3 / 6|

Each run settled for 2.5 s after playback and print readiness, sought to 2 s, waited another 800 ms and observed at least 5 s (8 s for SwiftShader). Presented fps uses video-frame callback presentation counts. It can exceed the old **visible** printed frame rate: the browser can decode a frame the live shader never uploads. The upload estimate counts stats updates marked live with at least 1600×900×4 bytes uploaded. Afterward the native video itself is visible. Live prints count all live regions, including the old animated intro. Callback ms is wall time inside instrumented page requestAnimationFrame callbacks per display tick, not media decode or GPU time. The static bands and intro words still print on layout and phrase changes. Single paired runs on a busy shared host, not isolated performance guarantees.

- chrome-swift 1440x900, Chrome CDP total main-thread TaskDuration per observed display tick: 4.11 → 0.56 ms.
- chrome-swift 390x844, Chrome CDP total main-thread TaskDuration per observed display tick: 46.01 → 1.31 ms.
- chrome-swift4 1440x900, Chrome CDP total main-thread TaskDuration per observed display tick: 8.28 → 2.00 ms.
- chrome-swift4 390x844, Chrome CDP total main-thread TaskDuration per observed display tick: 23.46 → 0.97 ms.

## Format experiment

Same 60 frames per bucket (2 s), current shader, 4:2:0. In these controls only, repeat a central 192×192 patch of frame zero within moving content. Score the interior 128×128 at 1:1 across all 59 decoded transitions. Mean/peak ΔY use 8-bit luma code values. A non-zero peak means some motion survived in the static control. HEVC (hvc1) and AVC through 3840 use VideoToolbox q38/q60. AV1 uses SVT-AV1 preset 11 CRF 44/32; 5K AVC uses libx264 veryfast CRF 36/26 because hardware AVC creation failed at 5K. Rates include container bytes. Decode time is in-memory WebCodecs queue-through-flush wall ms/frame, queue limit 8, excluding transfer, demux and display. n/s means this WebCodecs configuration was rejected in this session, not necessarily that an HTML player could never play it.

Grey maps inverse ink coverage onto the ink-to-paper ramp, with screen ink and multiply paper in WebKit. Against matched q60 HEVC RGB crops, mean absolute differences were 16.43, 13.80, 6.03, 5.79 and 5.91 levels per channel in ascending width order. Grey usually cost more and needed two extra blends. The tested variable-rate files moved stationary dots. Final-colour masked AVC kept native playback in both engines through 3840.


## Format matrix, 60 matched frames per encoding

|Raster|Print|Codec, quality|Bytes|Mb/s|Chrome ms/f|WebKit ms/f|Mean ΔY|Peak ΔY|≥8 (%)|
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
|780x1688|grey|AV1 CRF32|13128718|52.51|2.787|n/s|0.04602|14|0.02907|
|780x1688|grey|AV1 CRF44|6533528|26.13|1.585|n/s|0.04191|35|0.10728|
|780x1688|grey|AVC q38|4039225|16.16|0.582|2.567|0.02708|41|0.12414|
|780x1688|grey|AVC q60|7042759|28.17|0.712|0.967|0.01830|64|0.02938|
|780x1688|grey|hvc1 q38|3979572|15.92|0.468|1.067|0.14199|81|0.23659|
|780x1688|grey|hvc1 q60|7206083|28.82|0.507|1.267|0.02786|5|0.00000|
|780x1688|rgb|AV1 CRF32|10772583|43.09|2.320|1.600|0.05372|14|0.03703|
|780x1688|rgb|AV1 CRF44|4678900|18.72|0.775|1.333|0.02931|14|0.02824|
|780x1688|rgb|AVC q38|3241195|12.96|0.505|0.850|0.03733|32|0.18114|
|780x1688|rgb|AVC q60|6456053|25.82|1.228|3.850|0.01715|31|0.01986|
|780x1688|rgb|hvc1 q38|3073759|12.30|0.533|4.200|0.12375|111|0.11524|
|780x1688|rgb|hvc1 q60|6634739|26.54|0.535|1.700|0.02766|5|0.00000|
|860x1880|grey|AV1 CRF32|15769508|63.08|1.500|1.800|0.17300|19|0.10924|
|860x1880|grey|AV1 CRF44|7852022|31.41|1.077|3.133|0.20248|27|0.51849|
|860x1880|grey|AVC q38|4792239|19.17|0.573|4.033|0.03141|36|0.14421|
|860x1880|grey|AVC q60|8368283|33.47|0.797|1.767|0.02408|52|0.04221|
|860x1880|grey|hvc1 q38|4713024|18.85|0.428|1.167|0.14695|81|0.19666|
|860x1880|grey|hvc1 q60|8554477|34.22|0.535|1.083|0.03177|7|0.00000|
|860x1880|rgb|AV1 CRF32|12942892|51.77|1.277|1.250|0.21285|14|0.10221|
|860x1880|rgb|AV1 CRF44|5643723|22.57|0.833|1.083|0.16034|23|0.26969|
|860x1880|rgb|AVC q38|3836190|15.34|0.657|1.033|0.04097|32|0.19542|
|860x1880|rgb|AVC q60|7660412|30.64|0.898|1.267|0.01987|29|0.02990|
|860x1880|rgb|hvc1 q38|3631193|14.52|0.395|1.017|0.14261|74|0.18186|
|860x1880|rgb|hvc1 q60|7862184|31.45|0.627|1.850|0.03261|7|0.00000|
|2880x1800|grey|AV1 CRF32|43911089|175.64|4.117|3.950|0.00361|13|0.00228|
|2880x1800|grey|AV1 CRF44|21486288|85.95|3.123|3.550|0.00368|24|0.00807|
|2880x1800|grey|AVC q38|13425291|53.70|1.382|2.383|0.02835|29|0.13521|
|2880x1800|grey|AVC q60|23778438|95.11|4.803|3.300|0.02439|55|0.04107|
|2880x1800|grey|hvc1 q38|13121047|52.48|3.600|2.367|0.16553|85|0.26504|
|2880x1800|grey|hvc1 q60|24310471|97.24|1.533|4.500|0.03708|6|0.00000|
|2880x1800|rgb|AV1 CRF32|35574858|142.30|3.477|3.817|0.00464|13|0.00279|
|2880x1800|rgb|AV1 CRF44|15216943|60.87|2.072|2.783|0.00536|19|0.01459|
|2880x1800|rgb|AVC q38|10685409|42.74|1.222|3.767|0.04353|29|0.19831|
|2880x1800|rgb|AVC q60|21717525|86.87|2.080|2.533|0.02056|32|0.02917|
|2880x1800|rgb|hvc1 q38|9997311|39.99|1.012|2.433|0.15593|54|0.16169|
|2880x1800|rgb|hvc1 q60|22265557|89.06|1.427|2.467|0.03125|5|0.00000|
|3840x2400|grey|AV1 CRF32|57906973|231.63|6.378|6.533|0.00055|10|0.00031|
|3840x2400|grey|AV1 CRF44|28461686|113.85|3.592|6.850|0.00079|6|0.00000|
|3840x2400|grey|AVC q38|19626133|78.50|2.078|5.650|0.02424|25|0.10583|
|3840x2400|grey|AVC q60|36723941|146.90|2.848|5.867|0.03532|59|0.05679|
|3840x2400|grey|hvc1 q38|18965667|75.86|1.837|5.233|0.13187|102|0.24104|
|3840x2400|grey|hvc1 q60|35822967|143.29|2.165|6.067|0.02741|6|0.00000|
|3840x2400|rgb|AV1 CRF32|47896196|191.58|4.612|5.167|0.00088|11|0.00010|
|3840x2400|rgb|AV1 CRF44|21026315|84.11|3.062|4.317|0.00046|4|0.00000|
|3840x2400|rgb|AVC q38|15516838|62.07|2.053|4.067|0.03407|25|0.15166|
|3840x2400|rgb|AVC q60|31826557|127.31|2.657|5.367|0.01677|32|0.02493|
|3840x2400|rgb|hvc1 q38|14276901|57.11|1.778|3.933|0.11607|87|0.17524|
|3840x2400|rgb|hvc1 q60|32497508|129.99|2.105|4.733|0.02943|6|0.00000|
|5120x3200|grey|AV1 CRF32|92247229|368.99|8.098|12.067|0.00059|3|0.00000|
|5120x3200|grey|AV1 CRF44|45584170|182.34|5.798|11.583|0.00087|6|0.00000|
|5120x3200|grey|AVC CRF26|34408460|137.63|52.887|n/s|0.00391|9|0.00041|
|5120x3200|grey|AVC CRF36|7638012|30.55|13.690|n/s|0.00043|17|0.00207|
|5120x3200|grey|hvc1 q38|27517014|110.07|2.995|6.800|0.15555|93|0.25138|
|5120x3200|grey|hvc1 q60|67949710|271.80|3.530|7.933|0.12156|44|0.09228|
|5120x3200|rgb|AV1 CRF32|76222339|304.89|8.012|9.617|0.00052|4|0.00000|
|5120x3200|rgb|AV1 CRF44|33724579|134.90|4.850|9.283|0.00068|4|0.00000|
|5120x3200|rgb|AVC CRF26|29124997|116.50|42.812|n/s|0.00053|6|0.00000|
|5120x3200|rgb|AVC CRF36|5315205|21.26|25.570|n/s|0.00076|5|0.00000|
|5120x3200|rgb|hvc1 q38|22774068|91.10|3.215|6.800|0.12272|83|0.19480|
|5120x3200|rgb|hvc1 q60|52736661|210.95|5.397|8.867|0.02879|6|0.00000|

## Forced-native geometry, compositing and visual differences

- The print-only player chooses the first covering 2× size at mount. Its intrinsic box uses `object-fit: none` and a single half-scale transform; the CSS offset is rounded in device pixels. The native layer sits between the backing paper and the transparent canvas bands. The DOM mirror's alpha includes the keyed posters, text and edges. The frost is a fixed printed tint with 5% transmission, not a per-frame blur. Rotating words are individually printed at rest and moved/faded by the compositor. The unprinted path still loads `https://assets.alexya.ng/about/about-loop.mp4` with the same 550 ms fade and 180 ms delay.
- At 1440×900 @2, both engines selected 2880×1800. After resizing to 1300, the source and displayed 1440×900 box were unchanged and x shifted 0 → −70 CSS px. Chrome retained the exact video element. A bare band pixel was RGBA 0/0/0/0; inside the panel it was 237/238/241/242, before and after resizing.
- At 390×844 @3 both selected 780×1688. WebKit's simulated toolbar change to 390×763 kept a 390×844 box and changed y to −40⅓ CSS px (−121 device px). WebKit also played 860×1880 at 430×940 @3 and 3840×2400 at 1920×1200 @2, with print frame counters unchanged while playback advanced. At 2560×1600 it showed 3840×2400 CSS at (−640, −400), the expected 2× fallback.
- A 2× print maps to 1.5 physical pixels per raster pixel on DPR 3, just like the page bands. The lock prevents an additional fit-to-window resample. It does not make 2× and 3× physically identical. If a window grows beyond the selected box, backing paper can show beyond it until remount. There is no adaptive scale or file change on resize.
- Across both sizes and all four configurations the new player had zero live prints and zero video uploads from the print engine. Displayed frame estimates around 30 can exceed nominal 30 by one callback at the sample boundary. The old upload estimate can include other large uploads, especially on mobile. The largest remaining foreground burst was Chrome phone: 22 updates in five seconds, versus 151 presented frames. Layout/word changes can redraw bands independently. There was no continuous movie-driven drawing.

The 480×280 crops use the 2× **page raster**, not a resized screenshot. At a 0.5 s seek, composite the captured native frame and actual printed canvases at their page positions. The first patch shows unoccluded dots. The second crosses the left edge of the panel on desktop or the top edge after scrolling the phone to zero. Numbers below are average 8-bit RGB, with red-channel standard deviation for dot contrast.

|Engine / CSS|Dots before → after|σ red before → after|Inside glass before → after|
|---|---|---|---|
|Chrome 1440|92.8/100.8/162.1 → 94.6/98.8/161.2|87.5 → 75.5|195.9/199.3/220.8 → 201.3/204.3/223.5|
|Chrome 390|43.7/53.9/133.9 → 44.0/54.6/134.7|35.0 → 31.0|209.1/211.8/227.9 → 202.9/205.9/224.4|
|WebKit 1440|92.8/100.8/162.1 → 100.5/105.3/169.0|87.5 → 74.9|195.9/199.3/220.8 → 201.8/204.7/224.0|
|WebKit 390|43.7/53.9/133.9 → 48.6/61.5/144.7|35.0 → 31.4|209.1/211.8/227.9 → 203.1/206.2/224.8|

The new dots are lower contrast. Chrome's mean dot colour stayed within 2 levels per channel; WebKit's phone crop was up to 10.8 levels lighter in blue. This is a lossy delivery choice. These differences and the coarser large-screen fallback are why native playback is limited to software GL. Tests were on loopback; they say nothing about CDN startup or phone network buffering. Even the chosen files need roughly 19.5–27.3 Mb/s for uninterrupted real-time transfer.

## Reproduction and handoff

1. Use Node 22.13+, Playwright WebKit with WebGL 2, ffmpeg/ffprobe, a C compiler, pkg-config and x264 headers/library. `npm run bake:video` reuses or fetches `out/home-video/about-loop-print-900p.mp4`; pass `-- --input PATH` to specify the master. `-- --samples 60` writes the raw experiment references, `-- --limit 8` is a separate small end-to-end smoke, and `-- --width 780` limits a run to one size. Allow space for temporary captures and block masks.
2. The bake writes validated candidates in `out/home-video/candidate/`. The four local selections in `out/home-video/selected/` are staged under `https://assets.alexya.ng/about/` with the prefix `home-print-`. The staging operator verified the hashes. Two-byte range probes of all four hosted prints and both original files returned HTTP 206, `video/mp4`, `Access-Control-Allow-Origin: *` and matching total lengths.

|Local selection|Hosted file|SHA-256|
|---|---|---|
|`780x1688-h264.mp4`|[`home-print-780x1688-h264.mp4`](https://assets.alexya.ng/about/home-print-780x1688-h264.mp4)|`6a064789cb31de7d0650b23fa83e71983d07fb82776eea700b38b9018a691d69`|
|`860x1880-h264.mp4`|[`home-print-860x1880-h264.mp4`](https://assets.alexya.ng/about/home-print-860x1880-h264.mp4)|`b6f01bd3d08d35adf3bd7d3b419b991bcfbb210891ddd368782ed4b0d49565f7`|
|`2880x1800-h264.mp4`|[`home-print-2880x1800-h264.mp4`](https://assets.alexya.ng/about/home-print-2880x1800-h264.mp4)|`d16e132a77024180ebe7ac2f932cfc3a162cb2d789fa4431f552534c9f78bc84`|
|`3840x2400-h264.mp4`|[`home-print-3840x2400-h264.mp4`](https://assets.alexya.ng/about/home-print-3840x2400-h264.mp4)|`3e158636f396a04751f7c6ef14530e45d3179c021b520db8daa49c92c44fe54f`|

3. Rejected full trials: `out/home-video/candidate/5120x3200-h264.mp4` and `out/home-video/5120x3200-av1.mp4`. The four selected final passes used the same row-slice settings as the script on the fresh captures. The 5K full AVC was rejected before the row-slice refinement. A new run applies the stricter pass and verification there too. Files named `*-test.mp4` are short smoke tests.
4. Inspection: `out/turn2/reports/{chrome-gpu,webkit-gpu,chrome-swift}-{before,after}-{1440x900,390x844}-{dots,edge}.png` (24 files). Full WebKit views: `out/turn2/reports/webkit-whole-{1440,390}.png`. Paired metrics share the prefix and viewport with a `.json` suffix; `chrome-swift4` is metrics only. Full stability counts: `out/turn2/reports/*-rows-all.json`; probe data: `*-final.json`; matrix clips: `out/turn2/experiment/`; selected sample remuxes: `out/turn2/fixed/`. The video files and test outputs are local and excluded from git.
5. Checks passed: production `npm run build`, `npx tsc --noEmit`, ESLint on changed JS/TS/TSX, the C helper with warnings as errors, the eight-frame smoke at all five sizes, the complete decoded audit of all four delivery files, and `git diff --check`. The measurement tabs and local servers were closed. STATE.md documents the player and the bake. No change to the main checkout or OpenSpec.
