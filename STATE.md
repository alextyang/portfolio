# Portfolio state

- Production is https://alexya.ng, deployed by Vercel from `main` and fronted by Cloudflare.
- The About background uses one joined video, `about-loop.mp4`, served from Oracle at
  `https://assets.alexya.ng/about/`. The 13 original clips remain on that asset host unused.
- As of 2026-11-20 the Cloudflare cache rule "Portfolio: cache static site at Cloudflare before
  Vercel" was disabled. Restore it by enabling that rule under Cache Rules; the edge mitigation
  script describes the enabled configuration and re-enables the rule if reapplied.
