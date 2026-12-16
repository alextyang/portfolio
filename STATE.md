# Portfolio state

- Production is https://alexya.ng, deployed by Vercel from `main` and fronted by Cloudflare.
- Print mode (the blue riso full-page print overlay) is the only mode: always on for every visitor and page, with no
  `?print` query or stored preference. If the print engine cannot start (no WebGL, shader failure, failed import) it drops
  `data-print` and the normal unprinted page shows; a transient `webglcontextlost` that restores does not.
- Video mode (`/?p=video`; `?p=about` is the legacy spelling and opens the same view) shows the plain
  homepage over one joined video served from Oracle at `https://assets.alexya.ng/about/`:
  `about-loop-print-900p.mp4` (grey, same timeline; the colour `about-loop.mp4` is the no-print fallback).
  The 13 original clips remain on that asset host unused. A frosted panel extends 64px (md and up)
  past the content. Posters are printed like the rest of the page (blue halftone) but in video mode from
  `poster-keyed.png` (white keyed to transparent with the poster shader's white rule, un-premultiplied
  colour), so the printed panel shows through. In the no-WebGL fallback posters are plain images
  (`poster.png`, or `poster-keyed.png` in video mode); the poster WebGL scene is no longer mounted. Regenerate a case's keyed PNG if its `poster.png` changes.
  Only the two homepage cases (`emails`, `cache`) have one.
- As of 2026-11-20 the Cloudflare cache rule "Portfolio: cache static site at Cloudflare before
  Vercel" was disabled. Restore it by enabling that rule under Cache Rules; the edge mitigation
  script describes the enabled configuration and re-enables the rule if reapplied.
- Case-study figures use the original local PNGs. Click or tap a screenshot to inspect it at native
  size within its printed frame; drag or use arrow keys to pan, tap again or press Escape to reset.
  Image-only levels are applied in the mirror, before the same plate as the surrounding text.
