# Portfolio state

- Production is https://alexya.ng, deployed by Vercel from `main` and fronted by Cloudflare.
- Print mode (the blue riso full-page print overlay) is the only mode: always on for every visitor and page, with no
  `?print` query or stored preference. If the print engine cannot start (no WebGL, shader failure, failed import) it drops
  `data-print` and the normal unprinted page shows; a transient `webglcontextlost` that restores does not.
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
  rgb(235.3, 236.6, 241.8) (measured on a production build at 1440x900, dpr 1 and 2). The html background, the paper cover
  (`--print-paper`) and Next's `themeColor` (`#ebedf2`, all schemes, since the page is paper in dark mode too) use that
  mean so Safari's tab bar, status area and overscroll match. The cover reaches `--print-bleed` (240px) past the viewport
  top and bottom, and the print window reaches `REACH` (240px) past it, so iOS toolbars that float over the page and resize
  it show paper, not raw content. On touch (`pointer: coarse`) browsers a toolbar-sized innerHeight change no longer
  discards the printed bands. Not yet verified on a real iPhone or on iOS 26 (the simulator here is iOS 18.3).
- As of 2026-11-20 the Cloudflare cache rule "Portfolio: cache static site at Cloudflare before
  Vercel" was disabled. Restore it by enabling that rule under Cache Rules; the edge mitigation
  script describes the enabled configuration and re-enables the rule if reapplied.
