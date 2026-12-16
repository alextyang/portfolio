# Portfolio state

- Production is https://alexya.ng, deployed by Vercel from `main` and fronted by Cloudflare.
- Video mode (`/?p=video`; `?p=about` is the legacy spelling and opens the same view) shows the plain
  homepage over one joined video served from Oracle at `https://assets.alexya.ng/about/`:
  `about-loop.mp4` (colour) and, in print mode, `about-loop-print-900p.mp4` (grey, same timeline).
  The 13 original clips remain on that asset host unused. A frosted panel extends 64px (md and up)
  past the content. Posters show `poster-keyed.png` (white keyed to transparent by the poster shader's
  white rule, un-premultiplied colour) instead of the halftone print; in print mode `OverlayPoster`
  draws them inside the print overlay, above the printed page. Regenerate keyed PNGs for a case with
  the same rule if its `poster.png` changes. Only the two homepage cases (`emails`, `cache`) have one.
- As of 2026-11-20 the Cloudflare cache rule "Portfolio: cache static site at Cloudflare before
  Vercel" was disabled. Restore it by enabling that rule under Cache Rules; the edge mitigation
  script describes the enabled configuration and re-enables the rule if reapplied.
