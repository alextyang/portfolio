# Portfolio state

- Production is https://alexya.ng, deployed by Vercel from `main` and fronted by Cloudflare.
- Print mode (the blue riso full-page print overlay) is the only mode: always on for every visitor and page, with no
  `?print` query or stored preference. If the print engine cannot start (no WebGL, shader failure, failed import) it drops
  `data-print` and the normal unprinted page shows; a transient `webglcontextlost` that restores does not.
- Ordinary poster clicks use the client router so the root print survives. On navigation a single fixed snapshot
  holds the previous viewport while the engine reprints at the restored scroll position. Video mode swaps on the
  first composite containing the live movie (hardware GL) or the first playable native frame
  (software GL), not the end of the fade. A second navigation reuses the snapshot; a 2.5 s safety
  timeout releases it if printing or playback stalls. The underlying paper cover stays in place throughout.
- Video mode is the homepage default (`/`, `/?p=video`, and legacy `?p=about`); Resume and Contact
  retain their own panels without video. Below 640px, a `100svh - 56px` spacer precedes the clipped
  frosted panel. New visits and client navigation home enter with 28px of video above the panel;
  scrolling to zero reveals video with 56px of panel at the bottom. Previously visited history
  entries retain browser scroll restoration. The Center Centre heading uses a full-ink 2px rule so halftone printing keeps it continuous.
  The glass wrapper clips only on mobile; desktop overflow stays visible for the print mirror.
  The home player waits for the engine's renderer check and successful shader link before mounting.
  The same check controls print-on-scroll and sets `data-print-gl` on the root:
  - Hardware GL (including Chrome Metal and WebKit on the reference Mac) prints the grey
    `https://assets.alexya.ng/about/about-loop-print-900p-v2.mp4` live, with the animated intro,
    moving image behind frosted glass and the same small paper atlas as the case pages.
  - The home panel's frost differs by path. Hardware GL prints the video blurred under the panel
    (`PrintLayers.frost`, `PrintGL.backdrop`): the stylesheet's `backdrop-filter` radius (16px) read from the
    computed style, the panel's rounded corners, mobile clipping and current opacity, inserted between the video and the
    bands. The video crop is composed into a target at 4 CSS px per texel and blurred by two 25-tap passes, so cost
    follows panel area, not viewport pixels. The panel's 80% white still prints from the mirror. Software GL prints an
    opaque grey tint (no movie shows through, no blur). The unprinted fallback has no `backdrop-filter` and is 90% white.
  - Software GL (SwiftShader, llvmpipe, WARP, Basic Render or software renderer strings) plays native AVC
    from `https://assets.alexya.ng/about/home-print-v2-<width>x<height>-h264.mp4` beneath transparent
    static bands. The frost is a fixed tint. Rotating words have small cached canvases; the movie
    never drives a live print. At mount, choose the first covering 2× raster: 780x1688, 860x1880,
    2880x1800 or 3840x2400. Centre on whole device pixels and only re-crop on resize. Larger views use
    the last print at an integer multiple: the full 5120x3200 bake exceeded twice the source bytes and
    WebKit rejected the 5K AVC decode test. Phone playback starts on the street or at the stream;
    desktop playback starts on the street. Only those entries have a clean nearby AVC seek point.
    Both play the full loop.
  - No WebGL or failed startup: plain colour `https://assets.alexya.ng/about/about-loop-v2.mp4`.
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
  colour), so the printed panel shows through. In the no-WebGL fallback posters are plain images
  (`poster.png`, or `poster-keyed.png` in video mode); the poster WebGL scene is no longer mounted. Regenerate a case's keyed PNG if its `poster.png` changes.
  Only the two homepage cases (`emails`, `cache`) have one.
- Printed paper colour: the shader's base paper is rgb(238, 239, 243), but the halftone speckle makes blank paper average
  rgb(236.6, 237.7, 242.3) (production build, 1440×900, Chrome and WebKit at DPR 1 and 2, equal weight per
  capture; sampled the blank left margin at x=24..188, y=80..860 CSS px on /case/emails). The html background, the paper cover
  (`--print-paper`) and Next's `themeColor` (`#edeef2`, all schemes, since the page is paper in dark mode too) use that
  mean so Safari's tab bar, status area and overscroll match. The cover reaches `--print-bleed` (240px) past the viewport
  top and bottom, and the print window reaches `REACH` (240px) past it, so iOS toolbars that float over the page and resize
  it show paper, not raw content. On touch (`pointer: coarse`) browsers a toolbar-sized innerHeight change no longer
  discards the printed bands. Checked at rest on the iOS 27 simulator (floating toolbar, no raw content under it); scrolling, toolbar collapse and rubber-band are not yet verified there or on a real iPhone, because the simulator's device service cannot start on this Mac.
- During scrolling, hardware GL fills visible gaps first, then the 240px reach, in adaptive strips ordered by
  travel direction; detected software GL waits for idle, as does the wider cache margin on every renderer.
- The main print uses one halftone cell per raster pixel. At the usual 2× raster (`RASTER` in `printBands.ts`),
  that's 0.5 CSS px per cell, independent of display DPR. The mirror, plate and crop share a document-pixel grid
  across bands, idle strips and partial repaints. The 17.6° tint screen still repeats every 1.875 CSS px (3.75 cells).
  Paper grain keeps its original 1.5-raster-pixel units on the page and in riso media, at 75% amplitude. Bare paper
  also has a quarter less ground and speckle, with softer ink to compensate for sampling every speck at its centre.
  Only screens whose visible bands exceed the 640 MiB budget lower the raster. The 192 MiB cache limits the
  idle margin by band count; at 1440px, each band still takes 22.8 MiB. Baked riso ink and widths are unchanged.
- `npm run bake:paper` exports the page shader’s position-only gain and film to
  `components/print/paper.webp` (73,508 bytes, two periodic 512² planes, 256 CSS px per repeat).
  The live page and sharp media sample this atlas in document space; the native compositor
  uses its decoded gain, not a second noise source. If it fails to decode, keep procedural paper
  and the GL plate reader. The fingerprinted `/_next/static/media/` path is already allowed
  by the Cloudflare rule. Existing hosted home-video encodes have not been replaced.
- As of 2026-11-20 the Cloudflare cache rule "Portfolio: cache static site at Cloudflare before
  Vercel" was disabled. Restore it by enabling that rule under Cache Rules; the edge mitigation
  script describes the enabled configuration and re-enables the rule if reapplied.
- Cloudflare's custom rule "Portfolio: block paths that cannot resolve before Vercel 404s" answers
  every path it does not list with a 403 page, so a new public folder or file type needs a rule
  entry. Its `/case/emails/charts/` entry (2026-12-16) is unused: the Emails charts are now drawn
  in content/emails/resultsFigures.tsx, with no embeds or chart files.
- Case-study figures use the original local PNGs. Click or tap a screenshot to inspect it at native
  size within its printed frame; drag or use arrow keys to pan, tap again or press Escape to reset.
  Only the rounded interiors of these screenshots and case videos use the sharp riso plate
  (`components/print/riso.ts`): a 0.42 ink threshold and a 5-raster-pixel 45° screen, with no halo.
  Paper/reverse tone comes from the mirror's canvas filter, or from the riso shader where the browser
  ignores canvas filters (WebKit). Extended gutters and document-locked sampling keep the screen and
  grain continuous across bands and live frames; outlines and text keep the ordinary plate.
  Run `npm run bake:riso` after changing a screenshot, its tone, widths or the ink shader
  (Node 22.13+; install the matching headless WebKit with `npx playwright-core install webkit`).
  Both bake passes apply the live shader's paper/reverse tone to the unfiltered source.
  Commit the lossless ink plates and compact source perimeters next to the originals along with
  `components/print/risoSizes.json`. Each matching rounded 2× width uses its plate at 1:1 instead of
  loading the original for ink. A native image multiplies its ink into the shared paper inside
  the rounded clip. The rim preserves ordinary printed keyline sampling. Width, tone, dimensions
  and both files must match. Unmatched widths, missing plates and native-size inspection stay
  live; no-WebGL shows the original.
- The centred case screenshot or video (a comparison pair together) fades to its original colour
  over 600 ms and back to ink before the next one lights up. Reduced motion switches immediately;
  native-size inspection stays printed. The colour is "colour printed on this paper": original pixels
  multiplied by `--print-paper` (rgb(237, 238, 242)) so white matches the print's white. The compositor
  animates opacity only, on an isolated still wrapper (`print.css` multiply overlay) or on the original
  video itself (`#case-print-paper` SVG filter). The fade never requests a GL pass.
- Case motion: hardware GL retains the live sharp pass. Software GL uses verified 30 fps AVC
  plates only at matched widths. The original drives controls, sync and colour. Until the print is
  playable (including a 404 or wrong size), show a sharp poster, refreshed on paused seek. No
  WebGL keeps normal colour playback. The policy switch is `NativeMedia.preprinted`.
  Rebuild with `npm run bake:case-video -- --all --retry`, then `npm run bake:case-manifest`.
  Stage **only** the files named in ignored `out/case-video/stage.json` at
  `https://assets.alexya.ng/about/case-print-<sha256>.mp4` with byte ranges. The browser manifest is
  `components/print/caseVideoSizes.json`; see [results and limits](docs/reports/site-prerender-phase2-media.md).
- Case videos play inline. Beneath each frame, one typeset line set like the caption (no boxes) gives play/pause, elapsed time, a hairline timeline to tap or drag, and the length; paused reads in full ink. Tap either recording in a cache comparison to toggle the pair; its single line spans both and adds Restart.
