<!-- Measured by a Dot Astra worker on 2026-12-16 for openspec change site-prerender (phase 0). Raw records, screenshots and rerun scripts: /Users/alexyang/Runtime/portfolio/tmp/thread-6ab379ce7508/perf-baseline/ (raw/ links below are relative to that folder). -->

# Production print measurements · b637b8a · 16 Dec 2026 PT

Each cell is H / E / C / N: video home, emails, cache, then cache via poster click. D = 1440×900 @2; P = touch emulation 390×844 @3. GPU, SW, SW4 and Off are Chrome Metal, SwiftShader, SwiftShader + 4× CDP CPU throttling, and disabled GPU without unsafe software GL. WK = WebKit.

One serial primary traversal per cell. **Visible** = new canvases published, or plain fallback revealed for Off. **Missing** = % of descending frames with some uncovered static band height and no full-screen live overlay. A video or control may still cover part of that area. **Fresh fps** = composites containing a fresh video upload, not refresh rate.

| Mode | Visible (ms) | Down p95 (ms) | Missing % | Fresh fps |
|:--|--:|--:|--:|--:|
| GPU D | 4011/2585/3249/1849 | 17/50/17/1650 | 0/71/83/10 | 23.9/0.0/35.2/0.0 |
| GPU P | 1604/3635/2002/1950 | 17/17/17/133 | 0/84/81/81 | 29.3/31.6/42.1/19.3 |
| SW D | 4437/1146/892/4645 | 400/167/267/333 | 0/83/69/67 | 2.7/2.2/2.6/2.3 |
| SW P | 2340/1052/1217/1311 | 983/133/67/83 | 0/82/80/80 | 5.2/9.7/7.9/8.2 |
| SW4 D | 3703/6673/4551/21338 | 1267/117/400/633 | 0/77/46/62 | 0.5/0.7/1.1/1.2 |
| SW4 P | 4834/11285/8771/11121 | 483/500/67/883 | 0/51/71/93 | 2.2/5.2/5.4/4.6 |
| Off D | 742/2834/1327/1096 | 2116/533/617/917 | n/a | plain |
| Off P | 3009/2109/5416/4366 | 33/300/183/167 | n/a | plain |
| WK D | 3531/7283/3176/1329 | 75/74/41/38 | 0/84/70/87 | 27.9/43.8/13.7/47.1 |
| WK P | 3498/6493/1548/5311 | 33/61/30/20 | 0/86/82/87 | 24.9/57.9/51.1/53.0 |

## What dominated

- **Interpretation limit:** these are single passes under heavy, changing contention, not isolated hardware benchmarks. Aggregate load on this 16-core Mac was 104/136/106 (1/5/15-minute averages) during Chrome Metal; it rose above 300 for one sample in the synchronized controls. See load.csv for spot checks. The primary no-print fallback itself had a 5.13 s rAF gap. The absolute latencies, outliers and between-mode ratios cannot be attributed entirely to the engine or CDP throttle.
- **Publication vs scrolling:** in all 32 printing cells, all initial viewport band canvases were published in the first visible batch. They could still be missing their media. Once scrolling, **all 24 long case traversals sampled at least one viewport with no static bands present, both down and up**, even on hardware. Video planes or controls may still cover part of a frame. A separate repeat shows 384 fully solid rows in [SwiftShader desktop](raw/swift-desk-normal-emails-gap.png), 300 in [SwiftShader phone](raw/swift-phone-normal-emails-gap.png) and an [entire 844-row viewport on Chrome Metal](raw/gpu-phone-normal-emails-gap.png). The source cancels idle prefetch on each scroll and re-arms it after 150 ms; new band filling normally happens on entry or at idle, not on every scroll. The SwiftShader phone H run clamped at y=1,611 vs a calculated 1,637; the repeated stationary tail was excluded.
- **SwiftShader:** band GL was the largest measured first-render stage on 7/8 cells. Desktop H instead spent 640 of 874 ms in live layers. E/C/N first-render band GL consumed 412/179/3,582 ms; their canvas copy calls took 0.2/0.4/0.2 ms. The desktop movie produced 9 fresh composites in 3.30 s (2.7 fps), despite renderer calls at or below 1.2 ms at p95 in that sample. In separate desktop replays, finish alone took ≤0.2 ms across the first bands, but the following one-pixel read blocked for 1.75–2.86 s across those bands, versus 32–95 ms on desktop Chrome Metal. Submission time and completion time are different.
- **SwiftShader + 4× CPU:** band GL led five first renders, live layers led both H runs, and mirror led mobile C. Desktop N took 21.34 s from click to publication, of which 9.72 s was the prior snapshot hold. Its first render took 8.92 s (6.43 s band GL). The desktop H fresh sample had just two frames. This is a stressed run, not a prediction for a particular laptop.
- **Chrome Metal:** first-render cost split among live layers (H), uploads (desktop E/N), mirror (desktop C, phone E/C) and band GL (phone N). **WebKit:** desktop H/E led with band GL, C/N with uploads; mobile H with uploads, E/C/N with mirror. Live layers were the largest measured descending-scroll stage in all 24 printing case cells. On Chrome Metal desktop E and N, no fresh frame arrived during the primary 3 s window. In separate active-playback checks they reached 30.6 and 35.5 fps; those figures do not replace the primary zeros.
- **Where CPU went:** in separate unthrottled desktop H playback brackets of ~3.1 s, SwiftShader used 8.16 CPU-seconds in Chrome’s GPU process vs 0.030 CPU-seconds on the page main thread; the Metal run used 0.43 and 0.084 respectively. The software process consumed several cores while the main thread had little CPU service. Process CPU includes other graphics work, not just the print shader.
- **GPU disabled:** the initial HTML had the print flag, then both WebGL2 and WebGL returned null, the flag was cleared and the normal page appeared in all eight cells. No print canvas, no print-stage overhead after fallback, no router-held snapshot; the poster click loaded a new document. Before that fallback the paper cover lasted 0.38–3.74 s across these runs.
- **Memory:** observed Chrome JS heap was roughly 4–8 MiB across modes. On desktop H, each printing mode had ~53.5 MiB of published canvases and ~109.4 MiB of nominal texture payload; on phone H ~20.3 and ~39.2 MiB. These are different storage categories, not a process-residency estimate.

## Environment and controls

MacBook Pro, Apple M4 Max, 16 cores, 48 GiB, macOS 27.3 (26C5047e). Production Next 16.2.3 via Node 26.11, loopback port 3931. Headless installed Chrome 159.0.8154.59 and Playwright WebKit 27.2 (2388), playwright-core 1.65.0. Each direct route used a fresh browser context; a browser process was shared within a mode. Shader/OS caches, load and external media fetches were not controlled. SW4 throttles the renderer via CDP, not the whole machine or its software GPU service. The phone is not phone hardware. Both use the production 2× print raster.

| Mode | Printing | WebGL renderer (H) | N transition | Long Tasks available |
|:--|--:|--:|--:|--:|
| GPU D | 4/4 | ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version) | router | 4/4 |
| GPU P | 4/4 | ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version) | router | 4/4 |
| SW D | 4/4 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver) | router | 4/4 |
| SW P | 4/4 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver) | router | 4/4 |
| SW4 D | 4/4 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver) | router | 4/4 |
| SW4 P | 4/4 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver) | router | 4/4 |
| Off D | 0/4 | no context | document | 4/4 |
| Off P | 0/4 | no context | document | 4/4 |
| WK D | 4/4 | Apple GPU | router | 0/4 |
| WK P | 4/4 | Apple GPU | router | 0/4 |

The probe records the engine’s own WebGL contexts, Stats counters, page/scroll state and real engine calls. Only the served chunk in these test contexts received a class-binding hook. No file in the build or source was patched. Routing disables the HTTP cache. Instrumentation, collection, headless scheduling, network response and hydration are included where they occur.

## First print and cover

Milliseconds from navigation start, except N from poster click event timestamp (time origin carried across full navigation). **First / all** = visibility of first complete band and complete first-viewport *band coverage*. The observer sees the host reveal or snapshot removal; a publication check records which 512 CSS px strips were present. This is canvas publication, not monitor scanout. Mobile H can start at y=760. **Cover** = observed interval from html[data-print] to reveal or fallback. On client routing it is the old print snapshot hold, not blank paper. The old page can show before that hold. Ctx = WebGL context creation call(s), zero on an existing context.

Initial canvases can precede image readiness. **Ready\*** is a supplementary proxy: first publication plus the first render with no pending mirror images, and the full-screen movie on H. This can wait for offscreen resources or precede a later image invalidation. **Media** = first full-screen video on H; on cases the first render in the startup/idle window containing a figure, including the 240 px margin. A dash can mean no such figure before scrolling. It is not the time every image decodes. LT = count / longest duration in the window. Costs are renderer call wall time including blocking. **M/U/G/C/L** = PageMirror.paint / static texture patch and plate upload / band GL draw less uploads and canvas copy / band 2D drawImage / entire live-layer pass (own mirror, uploads, draws and copies). Engine = PrintLayers.render including unlisted layout, allocation and bookkeeping. Native mirrorMs overlaps patch and scan so is kept raw, not added. Values under 0.05 ms may round to 0.0.

| ID | First/all | Cover | Ready* | Media | Ctx | Bands | Engine | M/U/G/C/L | Largest | LT |
|:--|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| GPU D H | 4011/4011 | 2868 | 4172 | 4011 | 38 | 3 | 461.9 | 154.3/10.9/32.9/7.1/202.8 | live | 3/505 |
| GPU D E | 2585/2585 | 1507 | 2775 | 2775 | 71 | 3 | 37.2 | 10.5/10.6/8.2/0.1/0.2 | upload | 3/480 |
| GPU D C | 3249/3249 | 1937 | 3323 | 3323 | 74 | 3 | 159.1 | 110.0/8.0/35.7/0.3/0.2 | mirror | 6/734 |
| GPU D N | 1849/1849 | 72 | 3152 | 3152 | 0 | 3 | 57.3 | 12.0/23.9/17.3/0.2/0.1 | upload | 5/271 |
| GPU P H | 1604/1604 | 1038 | 6048 | 6048 | 30 | 3 | 105.3 | 37.6/6.5/4.4/0.4/51.9 | live | 2/129 |
| GPU P E | 3635/3635 | 2877 | 4544 | – | 148 | 3 | 94.9 | 48.9/17.4/10.8/0.2/0.3 | mirror | 9/525 |
| GPU P C | 2002/2002 | 1348 | 2111 | – | 93 | 3 | 141.6 | 90.8/12.0/16.7/11.6/0.5 | mirror | 3/263 |
| GPU P N | 1950/1950 | 116 | 2072 | – | 0 | 3 | 98.9 | 13.8/19.7/51.0/5.8/0.4 | band GL | 8/130 |
| SW D H | 4437/4437 | 2602 | 5486 | 5486 | 656 | 3 | 874.3 | 70.0/6.8/140.3/6.0/639.7 | live | 4/880 |
| SW D E | 1146/1146 | 1039 | 2446 | 2446 | 182 | 3 | 435.7 | 7.3/11.3/412.3/0.2/0.3 | band GL | 3/438 |
| SW D C | 892/892 | 720 | 2273 | 2273 | 151 | 3 | 212.3 | 18.9/10.0/179.2/0.4/0.3 | band GL | 3/214 |
| SW D N | 4645/4645 | 4348 | 7219 | 7219 | 0 | 3 | 3612.0 | 16.5/9.7/3581.9/0.2/0.1 | band GL | 2/3622 |
| SW P H | 2340/2340 | 2242 | 4693 | 4693 | 476 | 3 | 1145.4 | 26.3/7.5/593.5/2.1/511.5 | band GL | 4/1150 |
| SW P E | 1052/1052 | 998 | 1627 | – | 90 | 3 | 330.2 | 6.5/10.8/307.8/0.2/0.3 | band GL | 3/332 |
| SW P C | 1217/1217 | 1120 | 1712 | – | 30 | 3 | 299.9 | 42.4/15.9/232.2/2.4/0.3 | band GL | 4/324 |
| SW P N | 1311/1311 | 410 | 1640 | – | 0 | 3 | 406.4 | 5.1/6.8/391.9/0.7/0.1 | band GL | 2/754 |
| SW4 D H | 3703/3703 | 3236 | 4927 | 4927 | 383 | 3 | 1214.1 | 145.1/33.8/155.7/10.2/842.6 | live | 9/1262 |
| SW4 D E | 6673/6673 | 5777 | 8586 | 8586 | 346 | 3 | 1635.4 | 378.2/79.6/843.2/32.7/3.2 | band GL | 7/1865 |
| SW4 D C | 4551/4551 | 3612 | 8174 | 8174 | 143 | 3 | 970.3 | 145.8/75.1/702.8/12.4/2.8 | band GL | 10/1112 |
| SW4 D N | 21338/21338 | 9716 | 26493 | 26493 | 0 | 3 | 8919.7 | 913.9/356.7/6429.6/151.1/6.4 | band GL | 14/9999 |
| SW4 P H | 4834/4834 | 3620 | 7142 | 7142 | 461 | 3 | 1101.2 | 192.8/55.6/195.5/8.3/610.8 | live | 8/1317 |
| SW4 P E | 11285/11285 | 8848 | 11936 | – | 130 | 3 | 983.1 | 256.6/54.3/570.9/8.5/1.5 | band GL | 13/1384 |
| SW4 P C | 8771/8771 | 7530 | 11426 | – | 829 | 3 | 3673.7 | 1995.9/209.2/1235.5/33.6/3.3 | mirror | 8/4277 |
| SW4 P N | 11121/11121 | 1256 | 13937 | – | 0 | 3 | 1059.6 | 287.0/105.6/579.7/14.6/1.4 | band GL | 33/1471 |
| Off D H | plain 742 | 379 | – | – | 1 | – | – | – | – | 1/82 |
| Off D E | plain 2834 | 1637 | – | – | 11 | – | – | – | – | 3/502 |
| Off D C | plain 1327 | 786 | – | – | 3 | – | – | – | – | 1/189 |
| Off D N | plain 1096 | 474 | – | – | 1 | – | – | – | – | 0/0 |
| Off P H | plain 3009 | 2503 | – | – | 3 | – | – | – | – | 3/637 |
| Off P E | plain 2109 | 1019 | – | – | 3 | – | – | – | – | 2/140 |
| Off P C | plain 5416 | 3742 | – | – | 14 | – | – | – | – | 12/341 |
| Off P N | plain 4366 | 1977 | – | – | 2 | – | – | – | – | 2/83 |
| WK D H | 3531/3531 | 2220 | 4179 | 3531 | 8 | 3 | 294.0 | 32.0/94.0/107.0/1.0/57.0 | band GL | –/– |
| WK D E | 7283/7283 | 4871 | 7646 | 7646 | 41 | 3 | 348.0 | 61.0/72.0/185.0/3.0/8.0 | band GL | –/– |
| WK D C | 3176/3176 | 2348 | 3347 | 3347 | 59 | 3 | 185.0 | 53.0/57.0/46.0/2.0/0.0 | upload | –/– |
| WK D N | 1329/1329 | 131 | 2098 | 2098 | 0 | 3 | 127.0 | 32.0/71.0/10.0/0.0/0.0 | upload | –/– |
| WK P H | 3498/3498 | 3018 | 4518 | 4518 | 11 | 3 | 297.0 | 92.0/132.0/56.0/3.0/7.0 | upload | –/– |
| WK P E | 6493/6493 | 6294 | 8554 | – | 34 | 3 | 812.0 | 474.0/109.0/155.0/1.0/4.0 | mirror | –/– |
| WK P C | 1548/1548 | 1162 | 1780 | – | 10 | 3 | 107.0 | 52.0/20.0/29.0/0.0/1.0 | mirror | –/– |
| WK P N | 5311/5311 | 48 | 5401 | – | 0 | 3 | 46.0 | 23.0/15.0/1.0/0.0/0.0 | mirror | –/– |

## Scroll and fling

An rAF script updates scroll position by elapsed time from top to bottom at 1,500 CSS px/s; 450 ms pause, then reverse at 15,000 CSS px/s. A terminal clamped position short of the requested endpoint is reported at its actual distance, without repeated stationary timeout samples. Minimum two intervals include startup/end scheduling. H desktop has just 197 CSS px to traverse; tiny samples are descriptive, not stable tail estimates. Quantiles use nearest rank on rAF timestamps, thresholds strictly greater than 16.7 and 33 ms. A Long Task counts if any of its span overlaps the window; full duration shown. No Long Tasks API = –/–. Missing = any % / full static viewport % / maximum missing CSS px, excluding a covering full-screen plane. Coverage uses published geometry at rAF, not pixel content. Partial videos can cover some rows; a visible canvas need not contain every image.

### Down

| ID | Distance/n | p50/p95/p99/max ms | % >16.7/>33 | LT n/max | Missing |
|:--|--:|--:|--:|--:|--:|
| GPU D H | 197/9 | 16.7/16.8/16.8/16.8 | 11.1/0.0 | 0/0 | 0/0/0 |
| GPU D E | 14788/341 | 16.7/50.0/250.0/2083.2 | 15.5/10.6 | 16/1000 | 71/60/900 |
| GPU D C | 9569/301 | 16.7/16.8/66.7/1033.4 | 9.0/4.7 | 6/909 | 83/74/900 |
| GPU D N | 9569/29 | 16.7/1649.9/2466.5/2466.5 | 27.6/27.6 | 9/2471 | 10/10/900 |
| GPU P H | 1637/62 | 16.7/16.8/50.1/50.1 | 11.3/4.8 | 0/0 | 0/0/0 |
| GPU P E | 16468/595 | 16.7/16.8/83.4/250.0 | 7.9/3.4 | 7/206 | 84/79/844 |
| GPU P C | 12719/478 | 16.7/16.8/16.8/283.3 | 5.4/0.8 | 4/246 | 81/74/844 |
| GPU P N | 12719/220 | 16.7/133.4/683.3/783.3 | 18.6/13.2 | 17/782 | 81/72/844 |
| SW D H | 197/2 | 300.1/399.9/399.9/399.9 | 100.0/100.0 | 0/0 | 0/0/0 |
| SW D E | 14788/263 | 16.7/166.6/450.1/533.3 | 21.3/16.7 | 16/591 | 83/73/900 |
| SW D C | 9569/107 | 16.7/266.7/483.4/500.1 | 27.1/26.2 | 13/489 | 69/62/900 |
| SW D N | 9569/82 | 16.7/333.3/1016.7/1016.7 | 32.9/30.5 | 14/1019 | 67/66/900 |
| SW P H | 1611/12 | 116.6/983.2/983.2/983.2 | 100.0/100.0 | 3/980 | 0/0/0 |
| SW P E | 16468/328 | 16.7/133.4/316.6/583.3 | 20.1/14.9 | 15/586 | 82/80/844 |
| SW P C | 12719/310 | 16.7/66.6/216.7/833.3 | 17.7/12.9 | 8/838 | 80/79/844 |
| SW P N | 12719/312 | 16.7/83.3/200.0/483.3 | 20.2/13.8 | 10/482 | 80/73/844 |
| SW4 D H | 197/2 | 1183.2/1266.7/1266.7/1266.7 | 100.0/100.0 | 2/113 | 0/0/0 |
| SW4 D E | 14788/214 | 16.7/116.7/1183.3/1383.2 | 15.0/9.8 | 18/1381 | 77/66/900 |
| SW4 D C | 9569/83 | 16.7/400.0/1583.2/1583.2 | 25.3/24.1 | 16/1472 | 46/46/900 |
| SW4 D N | 9569/57 | 16.7/633.3/1766.6/1766.6 | 36.8/36.8 | 7/1758 | 62/62/900 |
| SW4 P H | 1637/9 | 216.7/483.3/483.3/483.3 | 77.8/77.8 | 3/82 | 0/0/0 |
| SW4 P E | 16468/96 | 16.7/499.9/3516.4/3516.4 | 22.9/20.8 | 21/3411 | 51/47/844 |
| SW4 P C | 12719/200 | 16.7/66.7/316.7/3333.2 | 21.5/18.5 | 15/3274 | 71/71/844 |
| SW4 P N | 12719/57 | 16.7/883.3/2299.9/2299.9 | 42.1/40.4 | 19/1762 | 93/91/844 |
| Off D H | 197/8 | 16.7/2116.5/2116.5/2116.5 | 25.0/25.0 | 1/550 | n/a |
| Off D E | 14788/82 | 16.7/533.2/3233.2/3233.2 | 28.0/25.6 | 8/3249 | n/a |
| Off D C | 9569/45 | 16.7/616.6/4083.2/4083.2 | 20.0/17.8 | 0/0 | n/a |
| Off D N | 9569/25 | 16.7/916.6/5133.2/5133.2 | 40.0/40.0 | 8/305 | n/a |
| Off P H | 1637/59 | 16.7/33.3/133.3/133.3 | 15.3/8.5 | 0/0 | n/a |
| Off P E | 16468/164 | 16.7/300.0/1533.2/1649.9 | 36.0/29.9 | 19/349 | n/a |
| Off P C | 12719/176 | 16.7/183.4/516.6/2733.2 | 19.3/16.5 | 19/309 | n/a |
| Off P N | 12719/160 | 16.7/166.7/516.6/2716.5 | 22.5/20.0 | 13/295 | n/a |
| WK D H | 197/4 | 22.0/75.0/75.0/75.0 | 75.0/50.0 | –/– | 0/0/0 |
| WK D E | 14786/304 | 17.0/74.0/418.0/1064.0 | 63.2/9.2 | –/– | 84/72/900 |
| WK D C | 9568/281 | 17.0/41.0/193.0/462.0 | 56.6/6.8 | –/– | 70/62/900 |
| WK D N | 9568/301 | 17.0/38.0/159.0/242.0 | 56.5/6.0 | –/– | 87/82/900 |
| WK P H | 1636/55 | 17.0/33.0/185.0/185.0 | 52.7/3.6 | –/– | 0/0/0 |
| WK P E | 16466/424 | 17.0/61.0/226.0/806.0 | 58.3/9.2 | –/– | 86/78/844 |
| WK P C | 12718/444 | 17.0/30.0/55.0/507.0 | 57.7/4.3 | –/– | 82/74/844 |
| WK P N | 12718/460 | 17.0/20.0/78.0/318.0 | 54.1/2.4 | –/– | 87/85/844 |

### Fling up

| ID | Distance/n | p50/p95/p99/max ms | % >16.7/>33 | LT n/max | Missing |
|:--|--:|--:|--:|--:|--:|
| GPU D H | 197/2 | 16.6/16.8/16.8/16.8 | 50.0/0.0 | 0/0 | 0/0/0 |
| GPU D E | 14788/27 | 16.7/116.7/316.6/316.6 | 25.9/22.2 | 4/304 | 100/93/900 |
| GPU D C | 9569/40 | 16.7/16.7/16.7/16.7 | 0.0/0.0 | 0/0 | 73/63/900 |
| GPU D N | 9569/6 | 83.4/1399.9/1399.9/1399.9 | 83.3/83.3 | 4/1411 | 100/100/900 |
| GPU P H | 1611/6 | 16.7/50.0/50.0/50.0 | 16.7/16.7 | 0/0 | 0/0/0 |
| GPU P E | 16468/35 | 16.7/133.3/183.3/183.3 | 25.7/25.7 | 4/166 | 94/94/844 |
| GPU P C | 12719/53 | 16.7/16.7/16.8/16.8 | 1.9/0.0 | 0/0 | 78/70/844 |
| GPU P N | 12719/44 | 16.7/33.3/100.0/100.0 | 13.6/9.1 | 1/108 | 82/78/844 |
| SW D H | 197/2 | 416.7/466.5/466.5/466.5 | 100.0/100.0 | 0/0 | 0/0/0 |
| SW D E | 14788/27 | 16.7/166.6/166.8/166.8 | 44.4/37.0 | 4/165 | 100/100/900 |
| SW D C | 9569/6 | 133.3/283.3/283.3/283.3 | 66.7/66.7 | 4/282 | 71/71/900 |
| SW D N | 9569/4 | 16.7/400.0/400.0/400.0 | 50.0/50.0 | 0/0 | 40/40/900 |
| SW P H | 1611/2 | 133.4/216.6/216.6/216.6 | 100.0/100.0 | 0/0 | 0/0/0 |
| SW P E | 16468/26 | 16.7/116.7/133.3/133.3 | 38.5/38.5 | 7/131 | 100/100/844 |
| SW P C | 12719/29 | 16.7/50.1/333.3/333.3 | 20.7/13.8 | 2/341 | 67/67/844 |
| SW P N | 12719/15 | 16.7/316.6/316.6/316.6 | 33.3/33.3 | 2/314 | 94/62/844 |
| SW4 D H | 197/2 | 616.7/1116.5/1116.5/1116.5 | 100.0/100.0 | 4/240 | 0/0/0 |
| SW4 D E | 14788/11 | 50.0/483.3/483.3/483.3 | 72.7/72.7 | 7/424 | 100/100/900 |
| SW4 D C | 9569/8 | 16.7/533.2/533.2/533.2 | 50.0/50.0 | 2/546 | 100/44/900 |
| SW4 D N | 9569/5 | 350.0/549.9/549.9/549.9 | 60.0/60.0 | 4/745 | 50/33/900 |
| SW4 P H | 1637/2 | 200.0/383.3/383.3/383.3 | 100.0/100.0 | 0/0 | 0/0/0 |
| SW4 P E | 16468/10 | 33.3/1150.0/1150.0/1150.0 | 70.0/70.0 | 8/1151 | 64/45/844 |
| SW4 P C | 12719/3 | 250.0/1333.2/1333.2/1333.2 | 66.7/66.7 | 3/1278 | 100/50/844 |
| SW4 P N | 12719/3 | 1049.9/1533.3/1533.3/1533.3 | 100.0/100.0 | 8/1013 | 75/75/844 |
| Off D H | 197/3 | 16.7/16.8/16.8/16.8 | 33.3/0.0 | 0/0 | n/a |
| Off D E | 14788/38 | 16.7/66.7/266.6/266.6 | 21.1/13.2 | 0/0 | n/a |
| Off D C | 9569/12 | 16.8/183.3/183.3/183.3 | 58.3/41.7 | 2/105 | n/a |
| Off D N | 9569/4 | 16.7/749.9/749.9/749.9 | 50.0/50.0 | 1/139 | n/a |
| Off P H | 1637/7 | 16.7/33.3/33.3/33.3 | 42.9/28.6 | 0/0 | n/a |
| Off P E | 16468/47 | 16.7/50.1/116.7/116.7 | 21.3/19.1 | 2/96 | n/a |
| Off P C | 12719/21 | 16.7/133.3/183.3/183.3 | 28.6/28.6 | 5/133 | n/a |
| Off P N | 12719/38 | 16.7/83.3/83.4/83.4 | 21.1/21.1 | 1/64 | n/a |
| WK D H | 197/2 | 15.0/19.0/19.0/19.0 | 50.0/0.0 | –/– | 0/0/0 |
| WK D E | 14786/27 | 18.0/91.0/295.0/295.0 | 59.3/29.6 | –/– | 100/89/900 |
| WK D C | 9568/14 | 17.0/193.0/193.0/193.0 | 64.3/35.7 | –/– | 100/100/900 |
| WK D N | 9568/26 | 17.0/64.0/119.0/119.0 | 61.5/26.9 | –/– | 100/100/900 |
| WK P H | 1636/8 | 16.0/29.0/29.0/29.0 | 50.0/0.0 | –/– | 0/0/0 |
| WK P E | 16466/8 | 44.0/718.0/718.0/718.0 | 100.0/87.5 | –/– | 100/100/844 |
| WK P C | 12718/44 | 16.0/36.0/124.0/124.0 | 47.7/6.8 | –/– | 100/82/844 |
| WK P N | 12718/26 | 17.0/81.0/222.0/222.0 | 57.7/23.1 | –/– | 100/74/844 |

### Aggregate renderer work

B/V = number of band/live output draws. Total and M/U/G/C/L are summed **ms over each traversal**, including idle warm calls within it. Not normalized by distance or frames. Low engine work while rows are missing does not imply the print kept up. Off has no print work.

| ID | B/V down | Total | Down M/U/G/C/L | Largest | B/V up | Total | Up M/U/G/C/L |
|:--|--:|--:|--:|--:|--:|--:|--:|
| GPU D H | 0/9 | 8.6 | 0.0/0.0/0.0/0.0/8.6 | live | 0/0 | 0.0 | 0.0/0.0/0.0/0.0/0.0 |
| GPU D E | 6/121 | 3309.6 | 327.4/66.9/1006.6/10.0/1741.3 | live | 0/4 | 400.5 | 38.7/2.8/0.0/0.0/336.5 |
| GPU D C | 2/155 | 1661.4 | 113.8/48.6/117.2/1.1/1346.8 | live | 1/24 | 131.2 | 1.3/0.2/3.7/0.1/117.8 |
| GPU D N | 7/5 | 5004.6 | 126.1/129.0/949.0/9.5/3604.6 | live | 0/3 | 1285.9 | 0.0/0.0/0.0/0.0/1285.8 |
| GPU P H | 0/61 | 35.4 | 0.0/0.0/0.0/0.0/25.9 | live | 0/6 | 15.2 | 0.0/0.0/0.0/0.0/14.9 |
| GPU P E | 7/221 | 1093.5 | 22.4/0.5/13.9/0.1/901.8 | live | 0/8 | 238.4 | 0.0/0.0/0.0/0.0/63.5 |
| GPU P C | 4/199 | 727.3 | 35.8/2.2/10.5/0.4/657.5 | live | 1/27 | 80.9 | 1.0/0.0/2.4/0.0/71.8 |
| GPU P N | 4/34 | 2869.1 | 366.2/77.6/198.8/3.9/2029.5 | live | 2/16 | 151.8 | 5.0/0.2/0.1/0.0/142.4 |
| SW D H | 0/2 | 0.6 | 0.0/0.0/0.0/0.0/0.6 | live | 0/2 | 1.2 | 0.0/0.0/0.0/0.0/0.8 |
| SW D E | 3/58 | 3768.3 | 4.4/0.5/807.1/0.1/2883.2 | live | 0/12 | 527.3 | 0.0/0.0/0.0/0.0/515.6 |
| SW D C | 3/35 | 3309.5 | 4.1/0.7/641.8/0.3/2656.2 | live | 1/4 | 815.0 | 1.8/0.0/172.9/0.1/638.6 |
| SW D N | 7/25 | 3817.9 | 23.4/17.4/1301.5/0.8/2459.2 | live | 2/0 | 7.3 | 5.5/1.2/0.0/0.2/0.0 |
| SW P H | 3/11 | 1025.3 | 6.6/1.5/875.9/0.1/138.0 | band GL | 0/1 | 0.2 | 0.0/0.0/0.0/0.0/0.1 |
| SW P E | 5/54 | 3737.3 | 7.9/0.8/996.9/0.2/2620.9 | live | 1/8 | 700.1 | 0.7/0.3/85.4/0.1/602.0 |
| SW P C | 1/54 | 2383.3 | 16.0/2.3/277.4/11.7/2025.4 | live | 1/7 | 450.8 | 12.7/0.2/266.5/0.7/165.9 |
| SW P N | 8/54 | 1932.6 | 11.4/11.3/710.2/0.3/1191.7 | live | 1/3 | 586.8 | 0.9/0.8/40.7/0.0/541.7 |
| SW4 D H | 0/1 | 14.9 | 0.0/0.0/0.0/0.0/14.8 | live | 0/2 | 131.8 | 0.0/0.0/0.0/0.0/122.3 |
| SW4 D E | 2/16 | 4062.3 | 62.1/7.4/308.7/2.5/3342.1 | live | 0/4 | 859.0 | 110.3/21.4/0.0/0.0/599.3 |
| SW4 D C | 0/16 | 3156.0 | 54.8/2.4/0.0/0.0/2959.3 | live | 0/1 | 523.3 | 0.0/0.0/0.0/0.0/483.5 |
| SW4 D N | 3/16 | 3922.6 | 81.1/196.4/787.8/3.5/2733.6 | live | 1/2 | 525.9 | 15.9/5.3/0.1/0.8/502.6 |
| SW4 P H | 0/8 | 47.5 | 0.0/0.0/0.0/0.0/37.0 | live | 0/2 | 2.9 | 0.0/0.0/0.0/0.0/2.8 |
| SW4 P E | 0/14 | 4496.1 | 0.0/0.0/0.0/0.0/4143.3 | live | 2/1 | 1119.2 | 42.7/11.5/916.7/1.6/110.5 |
| SW4 P C | 0/30 | 3735.3 | 0.0/0.0/0.0/0.0/3625.3 | live | 0/1 | 580.7 | 0.0/0.0/0.0/0.0/580.1 |
| SW4 P N | 0/7 | 2406.8 | 0.0/0.0/0.0/0.0/1970.1 | live | 0/1 | 453.8 | 0.0/0.0/0.0/0.0/453.0 |
| WK D H | 0/3 | 20.0 | 0.0/0.0/0.0/0.0/20.0 | live | 0/0 | 0.0 | 0.0/0.0/0.0/0.0/0.0 |
| WK D E | 4/174 | 1962.0 | 90.0/85.0/6.0/0.0/1553.0 | live | 0/12 | 336.0 | 1.0/1.0/0.0/0.0/316.0 |
| WK D C | 6/242 | 1351.0 | 84.0/23.0/22.0/1.0/1136.0 | live | 1/8 | 210.0 | 0.0/0.0/0.0/0.0/205.0 |
| WK D N | 7/244 | 1147.0 | 78.0/92.0/29.0/0.0/891.0 | live | 1/13 | 87.0 | 0.0/0.0/0.0/0.0/76.0 |
| WK P H | 0/55 | 204.0 | 0.0/0.0/0.0/0.0/198.0 | live | 0/7 | 32.0 | 0.0/0.0/0.0/0.0/31.0 |
| WK P E | 5/168 | 1300.0 | 46.0/21.0/6.0/0.0/830.0 | live | 1/5 | 314.0 | 0.0/0.0/1.0/0.0/235.0 |
| WK P C | 5/217 | 1197.0 | 14.0/12.0/4.0/0.0/1133.0 | live | 1/16 | 160.0 | 20.0/1.0/0.0/0.0/128.0 |
| WK P N | 1/217 | 686.0 | 1.0/5.0/0.0/0.0/628.0 | live | 1/10 | 252.0 | 0.0/0.0/0.0/0.0/235.0 |

### Screenshot cross-check

Separate emails pass at 5,000 CSS px/s, paused at gap >25% of viewport. A screenshot can race idle recovery. Every pixel in each counted row is solid paper RGB (236,237,242), unlike the speckled printed paper. Only captures with exact solid rows indexed.

| Screenshot | Scroll y | Expected missing | Solid rows | Start y |
|:--|--:|--:|--:|--:|
| [gpu-desk-normal-emails](raw/gpu-desk-normal-emails-gap.png) | 3424 | 740 | 740 | 160 |
| [gpu-phone-normal-emails](raw/gpu-phone-normal-emails-gap.png) | 6149 | 844 | 844 | 0 |
| [slow-desk-normal-emails](raw/slow-desk-normal-emails-gap.png) | 5370 | 900 | 638 | 262 |
| [swift-desk-normal-emails](raw/swift-desk-normal-emails-gap.png) | 3068 | 384 | 384 | 516 |
| [swift-phone-normal-emails](raw/swift-phone-normal-emails-gap.png) | 3040 | 300 | 300 | 544 |
| [wk-desk-normal-emails](raw/wk-desk-normal-emails-gap.png) | 2985 | 301 | 301 | 599 |
| [wk-phone-normal-emails](raw/wk-phone-normal-emails-gap.png) | 3345 | 605 | 605 | 239 |

## Live media

H at initial position; E, C and N centered on the first visible case video after scrolling. The full scroll samples other clips; upload counts are in metrics.json. A 3 s target window starts after a fresh frame or a 4 s readiness ceiling and ends on rAF. Idle band work may overlap it. **Fresh** counts render ticks with an actual video upload and matching composite, once even if two clips advanced. All includes repeated layers without new frames. Last column gives upload fps per source, not additive output fps. No fresh frames means no measured frame cost. Off has no printed video. Sampled clips, playback time and readiness are retained raw.

All timings in ms. Main = whole render call, live = nested live pass for fresh ticks only. U/G/C = video upload / live GL / live canvas copy medians. Total/fresh includes idle prefetch and duplicate renders during the stationary window. Main is not CPU self-time and excludes asynchronous GPU work.

| ID | Sec | Fresh n | Fresh/all fps | Main 50/95 | Live 50/95 | U/G/C | Total/fresh | Source fps |
|:--|--:|--:|--:|--:|--:|--:|--:|--:|
| GPU D H | 3.0 | 72 | 23.9/32.2 | 0.4/6.5 | 0.3/3.6 | 0.1/0.0/0.0 | 4.5 | about-loop-print-900p:23.9 |
| GPU D E | 3.0 | 0 | 0.0/3.7 | –/– | –/– | –/–/– | – | none |
| GPU D C | 3.0 | 106 | 35.2/37.2 | 9.1/22.7 | 9.0/22.7 | 0.2/8.4/0.1 | 12.5 | home-stage1-page1:31.6, home-stage1-page2:30.9 |
| GPU D N | 3.0 | 0 | 0.0/3.3 | –/– | –/– | –/–/– | – | none |
| GPU P H | 3.0 | 88 | 29.3/47.6 | 0.7/4.2 | 0.7/4.1 | 0.2/0.1/0.0 | 1.8 | about-loop-print-900p:29.3 |
| GPU P E | 3.0 | 95 | 31.6/34.9 | 0.4/11.0 | 0.4/3.7 | 0.1/0.1/0.0 | 2.4 | eta-template-population:31.6 |
| GPU P C | 3.0 | 127 | 42.1/42.1 | 6.0/16.1 | 6.0/15.4 | 0.2/5.4/0.2 | 7.4 | home-stage1-page1:33.8, home-stage1-page2:31.5 |
| GPU P N | 3.0 | 58 | 19.3/20.9 | 0.5/11.8 | 0.4/11.7 | 0.1/0.1/0.0 | 4.8 | home-stage1-page1:19.3, home-stage1-page2:2.0 |
| SW D H | 3.3 | 9 | 2.7/2.7 | 0.8/1.2 | 0.7/0.9 | 0.1/0.1/0.0 | 0.8 | about-loop-print-900p:2.7 |
| SW D E | 3.2 | 7 | 2.2/3.7 | 0.4/306.3 | 0.3/48.1 | 0.1/0.0/0.0 | 452.1 | eta-template-population:2.2 |
| SW D C | 3.0 | 8 | 2.6/4.3 | 0.4/391.6 | 0.4/194.9 | 0.0/0.1/0.0 | 374.3 | home-stage1-page1:2.6, home-stage1-page2:0.3 |
| SW D N | 3.0 | 7 | 2.3/4.0 | 183.0/446.4 | 46.6/446.4 | 0.1/46.3/0.1 | 428.3 | home-stage1-page1:2.3, home-stage1-page2:0.3 |
| SW P H | 3.1 | 16 | 5.2/7.2 | 0.7/1.1 | 0.5/1.1 | 0.1/0.0/0.0 | 0.8 | about-loop-print-900p:5.2 |
| SW P E | 3.1 | 30 | 9.7/11.0 | 0.4/187.2 | 0.4/31.6 | 0.1/0.1/0.0 | 76.0 | eta-template-population:9.7 |
| SW P C | 3.0 | 24 | 7.9/7.9 | 84.3/135.1 | 82.8/135.1 | 0.2/82.1/0.1 | 100.2 | home-stage1-page1:7.9, home-stage1-page2:6.9 |
| SW P N | 3.1 | 25 | 8.2/9.2 | 0.4/163.2 | 0.4/163.2 | 0.1/0.1/0.1 | 84.8 | home-stage1-page1:7.9, home-stage1-page2:1.3 |
| SW4 D H | 3.9 | 2 | 0.5/0.8 | 11.3/13.1 | 11.2/13.0 | 1.1/0.9/0.4 | 31.7 | about-loop-print-900p:0.5 |
| SW4 D E | 3.0 | 2 | 0.7/1.3 | 1.6/1.7 | 1.6/1.7 | 0.2/0.0/0.1 | 1329.8 | eta-template-population:0.7 |
| SW4 D C | 3.6 | 4 | 1.1/1.1 | 174.5/340.3 | 174.5/299.8 | 0.3/158.7/0.1 | 399.2 | home-stage1-page2:0.8, home-stage1-page1:0.6 |
| SW4 D N | 3.3 | 4 | 1.2/1.5 | 3.9/475.8 | 2.1/475.8 | 1.0/0.4/0.1 | 709.4 | home-stage1-page1:1.2, home-stage1-page2:0.3 |
| SW4 P H | 3.1 | 7 | 2.2/3.2 | 1.9/650.2 | 1.9/260.1 | 0.6/0.5/0.1 | 239.9 | about-loop-print-900p:2.2 |
| SW4 P E | 3.1 | 16 | 5.2/7.4 | 1.9/591.8 | 1.6/126.8 | 0.3/0.1/0.1 | 172.3 | eta-template-population:5.2 |
| SW4 P C | 3.1 | 17 | 5.4/7.0 | 88.1/214.7 | 74.1/214.6 | 0.8/71.1/0.2 | 145.7 | home-stage1-page1:5.1, home-stage1-page2:2.9 |
| SW4 P N | 3.3 | 15 | 4.6/5.8 | 8.3/146.2 | 8.3/145.4 | 0.7/0.4/0.1 | 164.2 | home-stage1-page1:4.6, home-stage1-page2:0.3 |
| WK D H | 3.0 | 84 | 27.9/42.1 | 3.0/11.0 | 3.0/11.0 | 2.0/0.0/0.0 | 7.3 | about-loop-print-900p:27.9 |
| WK D E | 3.1 | 134 | 43.8/44.4 | 6.0/11.0 | 5.0/11.0 | 2.0/3.0/0.0 | 9.5 | eta-template-population:43.8 |
| WK D C | 3.0 | 41 | 13.7/21.3 | 9.0/49.0 | 9.0/41.0 | 3.0/6.0/0.0 | 45.5 | home-stage1-page1:3.3, home-stage1-page2:10.7 |
| WK D N | 3.0 | 142 | 47.1/47.8 | 6.0/16.0 | 6.0/16.0 | 2.0/4.0/0.0 | 11.5 | home-stage1-page1:41.8, home-stage1-page2:31.5 |
| WK P H | 3.0 | 75 | 24.9/27.2 | 2.0/12.0 | 2.0/12.0 | 1.0/0.0/0.0 | 3.6 | about-loop-print-900p:24.9 |
| WK P E | 3.0 | 174 | 57.9/58.6 | 3.0/8.0 | 3.0/8.0 | 1.0/1.0/0.0 | 5.9 | eta-template-population:57.9 |
| WK P C | 3.0 | 154 | 51.1/51.4 | 3.0/7.0 | 3.0/7.0 | 1.0/2.0/0.0 | 8.5 | home-stage1-page1:36.8, home-stage1-page2:43.8 |
| WK P N | 3.0 | 159 | 53.0/53.0 | 6.0/14.0 | 6.0/14.0 | 2.0/4.0/0.0 | 10.2 | home-stage1-page1:50.3, home-stage1-page2:43.0 |

### Separate active playback and CPU samples

Selected desktop Chrome scenarios, including both empty primary windows. Matched site, mode, viewport and entry path in fresh contexts, centered on the same clip without preceding traversal. After setup a paused visible case clip gets a real click/tap; an already playing clip is left alone. Zero-fps primary windows are retained above. These separate runs describe active playback, not the likelihood of autoplay.

| ID | Play gesture | Sec | Fresh n | Fresh fps | Main 50/95 | Live 50/95 |
|:--|--:|--:|--:|--:|--:|--:|
| GPU D H | no | 3.0 | 89 | 29.5 | 0.3/0.8 | 0.3/0.8 |
| GPU D E | no | 3.0 | 92 | 30.6 | 0.3/7.2 | 0.3/3.1 |
| GPU D C | no | 3.0 | 102 | 33.9 | 7.7/16.0 | 7.7/12.4 |
| GPU D N | no | 3.0 | 107 | 35.5 | 6.7/13.6 | 6.6/12.0 |
| SW D H | no | 3.1 | 3 | 1.0 | 0.9/1.4 | 0.9/1.3 |
| SW D E | no | 3.7 | 3 | 0.8 | 2.2/109.8 | 1.9/109.7 |
| SW D C | no | 3.5 | 6 | 1.7 | 289.5/475.3 | 80.3/475.3 |
| SW4 D H | no | 5.1 | 4 | 0.8 | 12.8/450.8 | 9.7/407.1 |
| SW4 D E | no | 3.3 | 8 | 2.4 | 2.1/586.6 | 1.8/62.8 |
| SW4 D C | no | 3.1 | 16 | 5.1 | 111.8/310.0 | 39.7/225.3 |

### Browser-process CPU attribution during those follow-up windows

Separate unsynchronized samples, not added to the primary table. T/R/G = target renderer main-thread ThreadTime, all renderer-process CPU, and GPU-process CPU, in milliseconds. CDP Performance with threadTicks and browser-only SystemInfo.getProcessInfo bracket the media sample. R includes T. G is **CPU used by that process**, not hardware GPU execution time. Multiple threads can exceed elapsed wall time; these figures include other browser work such as video and compositor tasks. Per-fresh figures distribute all bracket CPU over fresh ticks rather than isolating the shader. Probe A/B = duration of bracketing queries, revealing uncertainty under contention. If process membership changed, only matched IDs contribute. SW4 includes any overhead from the CDP throttle itself.

| ID | Bracket s | Fresh n | Total T/R/G | T/R/G per fresh | Probe A/B ms | Roster changed |
|:--|--:|--:|--:|--:|--:|--:|
| GPU D H | 3.1 | 89 | 83.9/184.6/425.9 | 0.9/2.1/4.8 | 1/33 | False |
| GPU D E | 3.2 | 92 | 160.3/323.4/520.3 | 1.7/3.5/5.7 | 1/31 | False |
| GPU D C | 3.0 | 102 | 236.3/502.0/1527.0 | 2.3/4.9/15.0 | 2/20 | False |
| GPU D N | 3.2 | 107 | 262.0/508.7/1503.7 | 2.4/4.8/14.1 | 33/108 | False |
| SW D H | 3.1 | 3 | 29.8/62.1/8157.9 | 9.9/20.7/2719.3 | 5/7 | False |
| SW D E | 4.1 | 3 | 221.5/287.8/5569.3 | 73.8/95.9/1856.4 | 54/74 | False |
| SW D C | 4.0 | 6 | 65.8/184.4/5064.1 | 11.0/30.7/844.0 | 493/108 | False |
| SW4 D H | 5.3 | 4 | 3883.9/4117.8/9447.5 | 971.0/1029.5/2361.9 | 12/19 | False |
| SW4 D E | 3.7 | 8 | 2828.2/3068.0/13215.6 | 353.5/383.5/1651.9 | 20/38 | False |
| SW4 D C | 3.3 | 16 | 2514.1/2557.1/11346.0 | 157.1/159.8/709.1 | 11/285 | False |

## Separate synchronous diagnostic

A separate replay on printing configurations requests playback if the selected case video is paused and calls gl.finish() then reads one RGBA pixel just before each real copy. It does **not** contribute to main cadence, interactions or fresh fps. The GL command interval alone can omit work queued to a GPU process, including SwiftShader. **Issue/finish/read/copy** in ms = remaining band GL call time, finish, 1×1 readPixels, then drawImage. Totals for first render and descending scroll of that replay. V/wait = live draws and summed live finish+read during scroll. Fresh wait is p50/p95 of summed live finish+read per fresh tick in the stationary media window.

Synchronization changes batching and can charge previous uploads or commands to the next fence. This is a blocking path, not GPU self-time. Finish and readback are separate because finish alone need not drain browser WebGL. The normal path has no explicit readPixels; internal copies or waits need not all occur in drawImage.

| ID | First B | Issue/finish/read/copy | Down B | Issue/finish/read/copy | Down V/wait | Fresh n | Fresh wait |
|:--|--:|--:|--:|--:|--:|--:|--:|
| GPU D H | 3 | 23.5/0.0/39.6/14.1 | 0 | 0.0/0.0/0.0/0.0 | 8/23 | 39 | 2.5/9.2 |
| GPU D E | 3 | 11.2/0.0/32.0/1.0 | 1 | 6.3/0.0/5.1/0.1 | 253/1098 | 28 | 1.9/5.6 |
| GPU D C | 3 | 39.4/0.0/95.3/18.5 | 3 | 376.9/0.0/10.3/0.3 | 181/769 | 47 | 4.0/8.3 |
| GPU D N | 3 | 7.4/0.0/37.2/0.4 | 15 | 109.0/0.0/26.6/1.3 | 219/788 | 62 | 4.5/7.7 |
| GPU P H | 3 | 14.8/0.0/64.5/0.3 | 0 | 0.0/0.0/0.0/0.0 | 16/285 | 39 | 1.3/2.9 |
| GPU P E | 3 | 34.4/0.0/30.3/3.5 | 5 | 30.4/0.0/12.3/0.6 | 201/650 | 40 | 1.3/2.6 |
| GPU P C | 3 | 31.6/0.0/153.5/3.0 | 1 | 50.9/0.0/12.4/0.2 | 145/412 | 54 | 3.6/9.1 |
| GPU P N | 3 | 26.1/0.0/11.4/0.5 | 5 | 13.1/0.0/5.6/0.2 | 159/536 | 47 | 2.6/5.4 |
| SW D H | 3 | 372.8/0.0/1774.3/18.0 | 0 | 0.0/0.0/0.0/0.0 | 2/2600 | 1 | 1790.5/1790.5 |
| SW D E | 3 | 815.0/0.0/1752.0/31.0 | 2 | 1185.7/0.1/70.3/16.6 | 15/3144 | 4 | 146.3/320.8 |
| SW D C | 3 | 711.6/0.0/2341.7/19.3 | 1 | 105.5/0.1/31.0/0.1 | 13/2630 | 5 | 98.0/309.9 |
| SW D N | 3 | 3250.3/0.2/2864.7/405.6 | 6 | 883.5/0.1/547.9/0.5 | 8/2790 | 8 | 87.2/125.4 |
| SW P H | 3 | 252.1/0.0/552.2/2.8 | 2 | 301.6/0.0/81.3/0.2 | 4/722 | 3 | 224.9/266.1 |
| SW P E | 3 | 1193.0/0.1/594.3/18.2 | 0 | 0.0/0.0/0.0/0.0 | 32/4335 | 9 | 97.1/154.7 |
| SW P C | 3 | 710.8/0.0/828.5/27.7 | 1 | 152.3/0.0/21.8/8.1 | 5/652 | 10 | 114.8/164.5 |
| SW P N | 3 | 299.8/0.1/833.3/0.9 | 2 | 86.0/0.1/57.0/0.1 | 22/2596 | 16 | 40.0/118.3 |
| SW4 D H | 3 | 535.7/0.4/2143.6/155.0 | 0 | 0.0/0.0/0.0/0.0 | 2/1999 | 1 | 1237.1/1237.1 |
| SW4 D E | 3 | 883.7/0.0/1771.3/176.3 | 1 | 115.3/0.0/30.7/0.1 | 20/3562 | 5 | 160.6/257.8 |
| SW4 D C | 3 | 641.0/0.0/1742.2/129.7 | 0 | 0.0/0.0/0.0/0.0 | 14/1886 | 3 | 159.7/193.6 |
| SW4 D N | 3 | 1336.5/0.0/1803.5/43.8 | 3 | 402.3/0.0/111.5/8.4 | 11/1431 | 4 | 137.3/190.6 |
| SW4 P H | 3 | 463.4/0.0/793.7/30.0 | 1 | 443.9/0.0/112.6/8.6 | 2/766 | 2 | 390.6/539.1 |
| SW4 P E | 3 | 773.8/0.2/680.8/58.2 | 1 | 26.9/0.0/23.8/8.9 | 5/418 | 1 | 345.2/345.2 |
| SW4 P C | 3 | 861.6/0.4/961.8/16.5 | 0 | 0.0/0.0/0.0/0.0 | 10/1310 | 6 | 141.9/197.5 |
| SW4 P N | 3 | 242.5/0.0/483.5/9.9 | 1 | 466.4/0.0/34.8/31.6 | 22/1241 | 10 | 49.2/100.6 |
| WK D H | 3 | 149.0/0.0/34.0/1.0 | 0 | 0.0/0.0/0.0/0.0 | 4/9 | 39 | 2.0/8.0 |
| WK D E | 3 | 166.0/0.0/22.0/35.0 | 4 | 6.0/0.0/9.0/0.0 | 289/552 | 53 | 1.0/4.0 |
| WK D C | 3 | 150.0/0.0/63.0/11.0 | 1 | 0.0/0.0/2.0/0.0 | 194/433 | 69 | 2.0/4.0 |
| WK D N | 3 | 8.0/0.0/30.0/0.0 | 5 | 24.0/0.0/15.0/0.0 | 202/430 | 63 | 3.0/9.0 |
| WK P H | 3 | 13.0/0.0/12.0/0.0 | 0 | 0.0/0.0/0.0/0.0 | 63/78 | 37 | 1.0/1.0 |
| WK P E | 3 | 41.0/0.0/14.0/0.0 | 5 | 3.0/0.0/7.0/0.0 | 377/612 | 54 | 1.0/3.0 |
| WK P C | 3 | 120.0/0.0/9.0/0.0 | 1 | 1.0/0.0/0.0/0.0 | 186/196 | 68 | 2.0/3.0 |
| WK P N | 3 | 5.0/0.0/13.0/0.0 | 7 | 37.0/0.0/9.0/0.0 | 89/79 | 47 | 3.0/4.0 |

## Interaction

Milliseconds from event timestamp to handler dispatch / first overlapping band redraw / first redraw containing a relevant figure (hover repeats first; inspector requires an unbaked figure). Slide uses the active right-edge button and can animate and smooth-scroll. First is feedback, not transition completion. A dash = no matching observed print in sample. Off shows event → next animation callback, **DOM only**. Touch dimensions use synthetic mouse move for hover, taps for clicks. Confirmed by hover match, active slide change, or aria-pressed. Synthetic hover is not a natural phone interaction.

| Mode | Poster hover | Slide change | Open inspector |
|:--|--:|--:|--:|
| GPU D | 96/540/540 | 4734/5719/7136 | 81/174/878 |
| GPU P | 2/32/32 | 258/397/650 | 73/77/178 |
| SW D | 346/6168/6168 | 489/674/5999 | 11/308/817 |
| SW P | 369/999/999 | 484/677/– | 9/58/101 |
| SW4 D | 323/7321/7321 | 176/2293/– | 557/1563/3291 |
| SW4 P | 548/2363/2363 | 1330/1994/3760 | 305/345/815 |
| Off D | DOM 37 | DOM 155 | DOM 51 |
| Off P | DOM 5 | DOM 2591 | DOM 2161 |
| WK D | 53/437/437 | 604/939/– | 4407/5604/7435 |
| WK P | 4/150/150 | 3/316/– | 0/40/201 |

## Memory at initial rest

MiB. Chrome Runtime.getHeapUsage usedSize sampled about 1.6 s after startup readiness, no forced GC. Includes instrumentation and potentially collectible objects. WK JS heap not exposed. Canvas counts and RGBA8 estimates from attached band/live dimensions; scratch = PageMirror canvas; GL buffer = renderer width × height × 4; texture allocations estimated from observed texImage2D dimensions/formats less releases. Nominal storage, **not residency**, excludes driver padding, pools, temporary copies, decoder surfaces, detached partial bands and other assets. Do not sum as process memory. Off has no print canvases; ordinary DOM video and unrelated canvases are outside these figures.

| ID | JS | N canvas | Published | Scratch | GL buffer | Textures | N tex |
|:--|--:|--:|--:|--:|--:|--:|--:|
| GPU D H | 5.0 | 4 | 53.5 | 4.9 | 19.8 | 109.4 | 8 |
| GPU D E | 5.5 | 7 | 78.8 | 3.4 | 3.2 | 87.2 | 10 |
| GPU D C | 4.6 | 7 | 78.8 | 11.5 | 11.2 | 98.1 | 10 |
| GPU D N | 6.6 | 4 | 45.0 | 2.8 | 2.6 | 62.4 | 8 |
| GPU P H | 5.1 | 6 | 20.3 | 0.5 | 5.0 | 39.2 | 10 |
| GPU P E | 6.5 | 7 | 21.3 | 2.9 | 2.8 | 26.3 | 10 |
| GPU P C | 4.7 | 7 | 21.3 | 3.1 | 3.0 | 26.6 | 10 |
| GPU P N | 7.0 | 7 | 21.3 | 0.7 | 0.6 | 22.9 | 10 |
| SW D H | 4.4 | 4 | 53.5 | 4.9 | 19.8 | 109.4 | 8 |
| SW D E | 5.3 | 7 | 78.8 | 8.4 | 8.2 | 94.4 | 10 |
| SW D C | 4.7 | 7 | 78.8 | 10.8 | 10.5 | 97.1 | 10 |
| SW D N | 6.2 | 6 | 67.5 | 2.8 | 2.6 | 73.9 | 9 |
| SW P H | 5.1 | 6 | 20.3 | 0.5 | 5.0 | 39.2 | 10 |
| SW P E | 6.6 | 7 | 21.3 | 0.7 | 0.6 | 23.0 | 10 |
| SW P C | 5.1 | 7 | 21.3 | 3.1 | 3.0 | 26.6 | 10 |
| SW P N | 6.6 | 7 | 21.3 | 3.1 | 3.0 | 26.6 | 10 |
| SW4 D H | 4.9 | 4 | 53.5 | 0.7 | 19.8 | 109.4 | 8 |
| SW4 D E | 5.3 | 7 | 78.8 | 0.2 | 0.1 | 82.1 | 10 |
| SW4 D C | 5.2 | 6 | 67.5 | 2.8 | 2.6 | 73.9 | 9 |
| SW4 D N | 6.0 | 6 | 67.5 | 0.0 | 0.0 | 69.9 | 9 |
| SW4 P H | 5.6 | 6 | 20.3 | 0.5 | 5.0 | 39.2 | 10 |
| SW4 P E | 5.6 | 7 | 21.3 | 0.7 | 0.6 | 23.0 | 10 |
| SW4 P C | 5.1 | 7 | 21.3 | 0.7 | 0.6 | 22.9 | 10 |
| SW4 P N | 6.3 | 6 | 18.3 | 3.1 | 3.0 | 23.7 | 9 |
| Off D H | 5.3 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 0 |
| Off D E | 4.5 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 0 |
| Off D C | 4.2 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 0 |
| Off D N | 7.7 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 0 |
| Off P H | 5.3 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 0 |
| Off P E | 4.9 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 0 |
| Off P C | 5.1 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 0 |
| Off P N | 7.7 | 0 | 0.0 | 0.0 | 0.0 | 0.0 | 0 |
| WK D H | – | 4 | 53.5 | 2.4 | 19.8 | 109.4 | 8 |
| WK D E | – | 5 | 56.2 | 1.0 | 0.7 | 72.9 | 9 |
| WK D C | – | 5 | 56.2 | 1.0 | 0.7 | 59.7 | 8 |
| WK D N | – | 3 | 33.8 | 1.0 | 0.7 | 50.0 | 7 |
| WK P H | – | 6 | 20.3 | 0.3 | 5.0 | 39.2 | 10 |
| WK P E | – | 5 | 15.2 | 0.3 | 0.0 | 19.1 | 9 |
| WK P C | – | 5 | 15.2 | 0.3 | 0.2 | 19.2 | 9 |
| WK P N | – | 4 | 12.2 | 0.3 | 0.2 | 16.3 | 8 |

## Reproduction and raw observations

From the worktree at b637b8a, use `npm run build` and `npx next start -p 3931 -H 127.0.0.1`. Once ready, with installed Chrome, WebKit and `out/node_modules/playwright-core`, run `node out/perf/main.cjs` serially, then `python3 out/perf/media.py` for separate desktop playback and empty windows, `node out/perf/gaps.cjs`, `python3 out/perf/analyze.py`, `python3 out/perf/report.py`. Stop your server. `SYNC=0` runs primary only; `SYNC=1` runs the synchronized replay. `MODES`, `DEVICES`, `ROUTES` are comma-separated filters (gpu,swift,slow,disable,wk; desk,phone; home,emails,cache; home includes nav). OUT selects an alternate raw subdirectory. findings.md is a hand-written interpretation of this run.

Raw `raw/<mode>-<device>-<normal|sync>-<route>.json`: configuration, exact commit/chunk, browser args, renderer, errors, input/navigation timings, live and memory snapshots, scroll arrays, original Stats and wrapped calls. rec.trace.rows stores one render or productive warm call; draws records per-output type, geometry, fn, rd, cp, uploads. Scroll frame tuple: rAF timestamp, performance.now, y, missing height, full-cover flag, first missing offset. N includes preceding H trace when same-document; reduction filters by path and input. metrics.json contains unrounded reductions. gaps.json contains pixel counts.
