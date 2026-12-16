# Portfolio state

- Production is https://alexya.ng, deployed by Vercel from `main` and fronted by Cloudflare.
- Print mode (the blue riso full-page print overlay) is the only mode: always on for every visitor and page, with no
  `?print` query or stored preference. If the print engine cannot start (no WebGL, shader failure, failed import) it drops
  `data-print` and the normal unprinted page shows; a transient `webglcontextlost` that restores does not.
- Ordinary poster clicks use the client router so the root print survives. On navigation a single fixed snapshot
  holds the previous viewport while the engine reprints at the restored scroll position. Video mode swaps on the
  first printed movie frame, not the end of the fade. A second navigation reuses the snapshot; a 2.5 s safety
  timeout releases it if printing or playback stalls. The underlying paper cover stays in place throughout.
- Video mode is the homepage default (`/`, `/?p=video`, and legacy `?p=about`); Resume and Contact
  retain their own panels without video. Below 640px, a `100svh - 56px` spacer precedes the clipped
  frosted panel. New visits and client navigation home enter with 28px of video above the panel;
  scrolling to zero reveals video with 56px of panel at the bottom. Previously visited history
  entries retain browser scroll restoration. The Center Centre heading uses a full-ink 2px rule so halftone printing keeps it continuous.
  The glass wrapper clips only on mobile; desktop overflow stays visible for the print mirror.
  Video mode shows the plain
  homepage over one joined video served from Oracle at `https://assets.alexya.ng/about/`:
  `about-loop-print-900p.mp4` (grey, same timeline; the colour `about-loop.mp4` is the no-print fallback).
  The 13 original clips remain on that asset host unused. A frosted panel extends 64px (md and up)
  past the content. Posters are printed like the rest of the page (blue halftone) but in video mode from
  `poster-keyed.png` (white keyed to transparent with the poster shader's white rule, un-premultiplied
  colour), so the printed panel shows through. In the no-WebGL fallback posters are plain images
  (`poster.png`, or `poster-keyed.png` in video mode); the poster WebGL scene is no longer mounted. Regenerate a case's keyed PNG if its `poster.png` changes.
  Only the two homepage cases (`emails`, `cache`) have one.
- Printed paper colour: the shader's base paper is rgb(238, 239, 243), but the halftone speckle makes blank paper average
  rgb(235.9, 237.1, 242.1) (measured on a production build at 1440x900, dpr 1 and 2). The html background, the paper cover
  (`--print-paper`) and Next's `themeColor` (`#ecedf2`, all schemes, since the page is paper in dark mode too) use that
  mean so Safari's tab bar, status area and overscroll match. The cover reaches `--print-bleed` (240px) past the viewport
  top and bottom, and the print window reaches `REACH` (240px) past it, so iOS toolbars that float over the page and resize
  it show paper, not raw content. On touch (`pointer: coarse`) browsers a toolbar-sized innerHeight change no longer
  discards the printed bands. Checked at rest on the iOS 27 simulator (floating toolbar, no raw content under it); scrolling, toolbar collapse and rubber-band are not yet verified there or on a real iPhone, because the simulator's device service cannot start on this Mac.
- Print raster is fixed at 2 raster px per CSS px at every device pixel ratio (`RASTER` in `printBands.ts`), so the halftone
  cell is always 0.75 CSS px and text prints as legibly on a 1x screen as on Retina; below DPR 2 the browser scales the
  canvases down. Only visible bands exceeding 640 MB (about 4K-wide and larger) lowers it; the idle margin is budgeted by band
  count (192 MB). DPR 2 and 3 output is unchanged.
- As of 2026-11-20 the Cloudflare cache rule "Portfolio: cache static site at Cloudflare before
  Vercel" was disabled. Restore it by enabling that rule under Cache Rules; the edge mitigation
  script describes the enabled configuration and re-enables the rule if reapplied.
- Cloudflare's custom rule "Portfolio: block paths that cannot resolve before Vercel 404s" answers
  every path it does not list with a 403 page. Since 2026-12-16 it also allows `/case/emails/charts/`
  (the self-hosted Datawrapper charts); the edge mitigation script does not include that yet, so
  reapplying it would block the charts again. A new public folder or file type needs a rule entry.
- Only the rounded interiors of case screenshots and videos use the sharp riso plate
  (`components/print/riso.ts`): a 0.42 ink threshold, 5-raster-pixel 45° screen and quarter-scale halo.
  After changing a screenshot, its tone, widths or the ink shader, rerun `npm run bake:riso`
  (Node 22.13+; install the matching headless WebKit once with `npx playwright-core install webkit`).
  The offline passes use the live GLSL and paper/reverse filters. They write lossless coverage PNGs
  and one compact source perimeter per screenshot beside the originals; commit these with
  `components/print/risoSizes.json`. The perimeter keeps the ordinary keyline kernel unchanged.
  At a matching rounded 2× content width the mirror loads these two files, not the full original.
  The plate samples at 1:1, with ink fixed to the image and paper, colour and grain applied in
  document space. Odd widths, missing plates and native-size tap/keyboard inspection stay live.
  Drag or use arrow keys to pan; tap again or press Escape to reset. No-WebGL shows the original.
  Videos stay live: H.264 changed stationary dots and the desktop assistant clip grew at CRF 18.
  The original extended gutters and document grid keep the live print continuous across bands.
