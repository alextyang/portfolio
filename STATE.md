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
    `https://assets.alexya.ng/about/about-loop-print-900p.mp4` live, with the animated intro,
    moving image behind frosted glass and a 40 MiB limit for cached paper grain.
  - The home panel's frost differs by path. Hardware GL prints the video blurred under the panel
    (`PrintLayers.frost`, `PrintGL.backdrop`): the stylesheet's `backdrop-filter` radius (16px) read from the
    computed style, the panel's rounded corners, mobile clipping and current opacity, inserted between the video and the
    bands. The video crop is composed into a target at 4 CSS px per texel and blurred by two 25-tap passes, so cost
    follows panel area, not viewport pixels. The panel's 80% white still prints from the mirror. Software GL prints an
    opaque grey tint (no movie shows through, no blur). The unprinted fallback has no `backdrop-filter` and is 90% white.
  - Software GL (SwiftShader, llvmpipe, WARP, Basic Render or software renderer strings) plays native AVC
    from `https://assets.alexya.ng/about/home-print-<width>x<height>-h264.mp4` beneath transparent
    static bands. The frost is a fixed tint. Rotating words have small cached canvases; the movie
    never drives a live print. At mount, choose the first covering 2× raster: 780x1688, 860x1880,
    2880x1800 or 3840x2400. Centre on whole device pixels and only re-crop on resize. Larger views use
    the last print at an integer multiple: the full 5120x3200 bake exceeded twice the source bytes and
    WebKit rejected the 5K AVC decode test. Four phone and two desktop chapter starts have clean AVC
    seek points. The complete loop plays.
  - No WebGL or failed startup: plain colour `https://assets.alexya.ng/about/about-loop.mp4`.
    Live and colour players choose among all ten chapter starts.

  The four software files are staged. See [measurements and playback checks](docs/reports/site-prerender-home-video.md).
  Run `npm run bake:video` (Node 22.13+, Playwright WebKit, ffmpeg, ffprobe, cc, pkg-config and x264
  headers/library) after changing the shader or grey master. Check ignored outputs under
  `out/home-video/candidate/` for byte budget and decoder support before replacing the hosted files.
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
  loading the original for ink. The perimeter preserves ordinary keyline sampling. Ink stays fixed to the
  image while colour and paper grain follow the document. Unmatched widths, missing plates and
  native-size inspection stay live; no-WebGL shows the original. Videos stay live because H.264
  disturbed stationary dots and grew the desktop assistant clip at CRF 18.
- The centred case screenshot or video (a comparison pair together) fades to its original colour
  over 600 ms and back to ink before the next one lights up. Reduced motion switches immediately;
  native-size inspection stays printed. The colour is "colour printed on this paper": the original times the
  paper, so white shows the print's own white (about rgb(237, 238, 242)). Playing video does this in the riso
  shader with the document-locked grained paper; stills and the frozen paused frame sit in an isolated wrapper
  under a flat `--print-paper` multiply overlay (`print.css`), fading on the compositor with no per-frame work.
- Case videos play inline. Beneath each frame, one typeset line set like the caption (no boxes) gives play/pause, elapsed time, a hairline timeline to tap or drag, and the length; paused reads in full ink. Tap either recording in a cache comparison to toggle the pair; its single line spans both and adds Restart.
