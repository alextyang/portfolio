# Design: print-toggle

Target look for print mode: the pre-optimization shader view (build `2fb9a20`). Its Vercel deployment is gone, so
phase 3 compares against a local build of that commit in a separate worktree.

## 1. Modes and state

| Mode | `<html>` | What renders |
|---|---|---|
| Plain (default) | no `data-print` | The unfiltered site. Print CSS is inert because every print rule is scoped under `html[data-print]`. |
| Print | `data-print="1"`, `data-print-gl="hardware"` | The live shader (section 4). |
| Prebaked print | `data-print="1"`, `data-print-gl="software"`, `data-atoms` | Today's zero-WebGL pre-rendered print, kept as its own mode (`?print=baked`). |
| Print unavailable | plain, plus `data-print-unavailable` on the switch | Plain site; the switch is disabled with a note (decision 1). |

- **Server HTML is always plain.** `app/layout.tsx` stops emitting `data-print` and stops probing the atom host, so
  pages stay static and the first paint is always correct for the default.
- **Choice:** `localStorage["print-mode"] = "on" | "off"` (decision 2). A tiny inline script at the start of
  `<head>` sets `data-print` before first paint for returning visitors who chose print. URL `?print=on|off` wins
  over storage and is carried across internal links, as `?print=` is today. `?print=baked` opens the prebaked
  mode; the existing developer values (`gpu`, `gpu-main`, `cpu`, `proof`) keep working.
- **One store:** `printMode.ts` keeps `setPrintMode` and `usePagePrintMode` and adds `togglePrintMode()`, which
  updates storage, the attribute and the event the hooks already listen to. Nothing reloads the page.
- **Switching on:** the plain page stays fully visible until each element's print is ready, then that element swaps
  to its print (150 ms fade). No blank or half-printed screen at any point. **Switching off:** print layers are
  removed at once and the GL context is released.

## 2. Plain default (phase 1)

- Drop `data-print="1"` and `inkAvailable()` from `app/layout.tsx`; keep `?print=…` working so today's print can
  still be opened for comparison until phase 5.
- Home: plain mode already plays the colour master `about-loop-v2.mp4` behind the 90% white panel. Fix found gaps:
  the panel currently sits on white for a few seconds before the video's first frame (add a colour still from the
  first frame as the video's poster).
- Check every page in Safari and Chrome, desktop and phone width: home video, Resume, Contact, Emails, Cache,
  carousel, zoom, video controls, poster hover.

## 3. Footer and printer illustration (phase 2)

- **Component:** `components/content/siteFooter.tsx`, rendered once in `app/layout.tsx` after the page content, so
  it appears on every page. On the home video page it scrolls in after the panel, like normal content.
- **Contents (Alex, revised):** only the printer switch and its label, centred in the page column, with generous space
  above and below. No divider above and no copyright line.
- **Illustration (Alex: "Use the 2d one, not the 3d one"):** variant A from `docs/reports/print-toggle/` — the flat
  side view (feed tray left, receiving tray right, drum window, keys, display, ink cylinder). Off: the outline. On:
  "fill it when print is on" — the same drawing filled with ink.
- **Pre-baked print noise in both modes (Alex):** both states ship as small static images in `public/` with the print
  grain baked in, made by a script from the SVG with the same paper and halftone the print uses. Plain mode shows
  them too, so they make no request to the print host and need no WebGL.
- **Switch behaviour:** a real `<button aria-pressed>` wrapping the drawing (decorative) and the visible label
  "Print mode: off/on". Keyboard focus ring. On press the filled print sweeps across the outline (or back), about
  900 ms, CSS only. Print mode then turns on. Reduced motion: no animation, immediate switch.
- **Until phase 3 lands** (decision 4) the switch turns on today's zero-WebGL print.

## 4. Simple live shader (phase 3)

One rule: **print each element once and let the browser scroll it.** Only moving media print every frame.

- **One WebGL context** on the main thread, created when print mode turns on. It requires hardware graphics:
  `failIfMajorPerformanceCaveat` plus the existing software-renderer check. No worker, no bands, no tiers, no
  governor.
- **Static ink** (every `data-ink` block: type, rules, captions, charts, the footer drawing): `mirrorAtom` paints the
  element with `PageMirror`, `PrintGL.draw(..., { atom: true })` prints it, and the result is shown on the element
  through the same `--live-ink` image slot the atom CSS already uses. The browser composites and scrolls it like any
  image, so scrolling is native and never shows unprinted strips. Order: elements in view first, then by distance,
  in idle slices of 8 ms or less. Reprint one element on resize, font load or content change. Hover and active
  states print on first use and are cached.
- **Still media** (posters, case screenshots): printed once from the original image (posters with the poster shader,
  screenshots with the sharp riso pass in `riso.ts`) into a canvas laid over the image.
- **Moving media** (the home video and case videos): printed every frame straight from the `<video>` texture with
  `VideoPlane`, only while visible and playing. The frosted panel is a blur of the printed video under the panel's
  rectangle, as in the reference.
- **Paper:** the existing document-locked paper tile under everything, and the same `paper.webp` atlas inside the
  shader, so grain lines up across elements.
- **Context loss or slow device:** print mode turns itself off, back to the plain site, and the switch shows why.
- **Kept modules:** `printGL`, `plate`, `printFragment`, `riso`, `pageMirror`, `atomPrinter`, `videoPlane`,
  `liveFrame`. Most of `printEngine` and `printLayers` are rewritten around the rule above.

## 5. Budget and pre-baking (phase 4)

Measure with `scripts/perf-print.mjs` on a recent Mac (Safari and Chrome) and on a mid-range phone, home and both case
studies:

| Check | Budget |
|---|---|
| Switch press to the first printed screen | ≤ 500 ms desktop, ≤ 1 s phone |
| Scrolling | no unprinted strips; no print task over 16 ms on the main thread |
| Printed videos | full frame rate while visible |
| Battery/heat | nothing printing while the page is idle and no video plays |

Pre-bake only what misses a budget row, from this candidate list, highest expected impact first:
1. **Home video halftone** (full screen, every frame): if it can't hold frame rate, bake the print into the video file
   and keep only the panel blur live.
2. **First screen of the home page** (name, intro, first section, the two posters): if the first printed screen is
   slow, ship those few prints as files so the switch flips instantly.
3. **Case screenshots** (large PNGs, sharp pass): reuse the existing `.riso-W.png` plates if live printing them stalls
   scrolling.

Already baked and kept: `paper.webp`, the grey home-video master, the case screenshot originals.

## 6. Keep the prebaked mode (phase 5)

Alex: "Keep the prebaked mode though, don't remove it yet." The zero-WebGL pre-render system (atoms, CSS halftone
tiles, native plates, pre-printed videos, width snapping) stays in the code and on the asset host, reachable as
`?print=baked` (and, until phase 3 lands, from the footer switch per decision 4). The live shader must not break it:
both modes share `print.css` rules scoped by `data-print-gl`. After the footer lands, re-bake (`npm run bake:print --
--chrome`) so the footer's text has prebaked ink, stage the new files, and check both modes.

## Executable Fitness Checks
- `npm run build` and `npx tsc --noEmit -p .` pass; `npx eslint` is clean on changed files.
- Plain default: fetching any page's HTML shows no `data-print` attribute; the page makes no request to the print host
  and creates no WebGL context until the switch is pressed (checked in the browser).
- Switch: keyboard and pointer both toggle; `aria-pressed` follows the state; the choice survives a reload (decision 2);
  `?print=on|off` overrides.
- Print mode: side-by-side captures against the local `2fb9a20` build in Safari and Chrome at 1440×900 and phone
  width; the budget table above, measured.
- Phase 5: `?print=baked` loads every prebaked piece with no fallbacks on home, Emails and Cache (WebKit and Chromium sweeps), footer included.

## 7. Additions from review (Alex, 2026-12-18)

- **Ink-only figures:** "the chart should not replace itself, its not a color-needed figure." The Cache recording
  pairs put a Web Inspector network timeline (the comparison video) beside each screen recording; in print mode its
  colour layer covers the print. Mark chart-like media ink-only (a `CaseVideo` comparison option or a data attribute
  on the figure) so neither the prebaked colour wrapper nor the live shader's colour pass applies to them.
- **Homepage poster glyph shader:** "add back the original glyph shader on the homepage, including underneath the
  print mode shader." Restore `GlyphImageHoverNoiseMesh` (deleted in the poster print port, last version at the
  commit before `9930dc2`) with its shared poster canvas host and the poster hover/phone-centred reveal. Plain mode
  shows it directly (the homepage's only WebGL). In live print mode its canvas is a moving source: the print shader
  prints it per frame while it is visible and changing, the same way it prints videos, and holds the last print when
  it is still. Prebaked mode keeps its baked posters. `AGENTS.md`'s poster-reveal rule names the restored mesh again.

## 8. Additions from review (Alex, 2026-12-19)

- **Glyph shader plain-only:** "Remove glyph shader from print mode." Supersedes the §7 glyph bullet's print half:
  in print mode the glyph host does not run and posters print from `poster.png` as they did before the glyph restore;
  the glyph print bridge is removed. Plain mode keeps the restored glyph shader.
- **Plain-mode type and tone:** "undo the weight/darkness increases motivated by print shader, when not in print
  mode." Audit every weight, opacity, colour, rule and stroke change since the print work began (2026-12-15) that
  made something heavier or darker for the print; restore the earlier value in plain mode and scope the current value
  to `html[data-print]`. Includes the darker card hover background (asked for during the print work).
- **Smooth transitions:** "print and page transitions need to be smooth, not hard cuts." Toggling print crossfades
  between plain and printed; page navigation keeps the outgoing page (printed or plain) on screen until the incoming
  page is ready, then fades, with no blank or unprinted frame.
- **Everything through the shader:** Alex, on the case studies: "Are you pre-rendering it? Or are you running the
  shader? Because I see tons of things that aren't being processed by the shader, despite me telling you to just use
  the shader." Then: "The pre-made media is fine, the rest isn't." An audit of live mode on main (`5a147dc`) found
  non-media content bypassing the shader: untagged elements (carousel arrows, the Return arrow icon, the Emails
  split-flap hours counter, video control labels) and the opt-in model itself (only `[data-ink]` elements print).
  Live mode becomes "everything but media through the shader": every visible non-media element prints without
  opt-in tags, and anything that moves or animates reprints while it changes. Screenshots and videos may keep
  pre-made print and colour files (so §5 pre-baking stays allowed for media only); the footer printer art stays
  pre-baked; `?print=baked` stays as the separate kept mode.
- **Plain-mode posters:** "In non-print mode, remove the white from the poster images, make it transparent. And,
  instead of a hover bg, do a hover outline. Also, there's an extra gap above the poster info stacks." Plain mode
  keys the poster white to transparent (glyph shader `keyWhiteToAlpha`, keyed fallback image), the card hover is an
  outline instead of a filled background, and the poster-to-title gap is tightened. Print mode unchanged.
- **Plain-mode lines:** "Remove all the extra lines that we added for print mode, too." Same rule as type and tone:
  lines added or made solid for the print (homepage divider, case-study media outlines, header rule, solid dividers)
  go back to their pre-print form in plain mode and stay as now in print mode. The outlined Cache quality pills are
  left for Alex to decide.
- **Plain-mode charts and results subheaders:** "Add color to the charts in plain mode", then "re-eval the chart
  styling altogether, its hard to read in plain mode ... re-styled back to the more contemporary, sleek style", and
  "each of the chart sections in that part should get [a subheader like '75% less active work'], not just the top
  chart" (both modes).
- **Collage video control:** "in both modes, the collage section at the bottom should get one video control, not one
  beneath every video." The Emails tool gallery gets one shared control line, like the Cache recording pairs.
- **Plain-mode carousel side panels:** "Make the carousel side panel a different style in plain mode." The Emails
  carousel's full-height edge strips stay in print mode; plain mode gets compact, contemporary previous/next controls.
- **Side-projects gallery hidden:** "hide/disable the two-column video figure below 'What we did with the time' in
  both modes, for now." Not rendered in any mode; code and media kept.
- **Carousel tabs:** "lets add tabs to the top of the page 1-3 section, instead of only having the side bumpers."
  A tab row in the Cache `SegmentedContent` style at the top of the Emails carousel, both modes; bumpers stay.
- **Heading space:** "add more space above headers and 2nd headers, in both modes." About 1.5x the current space
  above `#` and `##` headings, consistent after any block.
