# Design: print-toggle

Target look for print mode: the pre-optimization shader view (build `2fb9a20`). Its Vercel deployment is gone, so
phase 3 compares against a local build of that commit in a separate worktree.

## 1. Modes and state

| Mode | `<html>` | What renders |
|---|---|---|
| Plain (default) | no `data-print` | The unfiltered site. Print CSS is inert because every print rule is scoped under `html[data-print]`. |
| Print | `data-print="1"`, `data-print-gl="hardware"` | The live shader (section 4). |
| Print unavailable | plain, plus `data-print-unavailable` on the switch | Plain site; the switch is disabled with a note (decision 1). |

- **Server HTML is always plain.** `app/layout.tsx` stops emitting `data-print` and stops probing the atom host, so
  pages stay static and the first paint is always correct for the default.
- **Choice:** `localStorage["print-mode"] = "on" | "off"` (decision 2). A tiny inline script at the start of
  `<head>` sets `data-print` before first paint for returning visitors who chose print. URL `?print=on|off` wins
  over storage and is carried across internal links, as `?print=` is today. The existing developer values
  (`gpu`, `gpu-main`, `cpu`, `proof`, `off`) are removed in phase 5.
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
- **Contents:** the printer switch, its label, and the copyright line (decision 3). Type: Atkinson Hyperlegible,
  small, aligned to the page column. A hairline rule above, matching the existing section rules.
- **Illustration:** hand-built inline SVG, Swiss-modernist outline style.
  - A side view of a risograph duplicator: rectangular body, the feed tray angled in on the left with a short
    stack of sheets, the receiving tray out on the right, the print drum as a circle seen through a window, a control
    panel with a row of small round keys and a small display, the ink cylinder.
  - One stroke weight (1.5 px, `vector-effect: non-scaling-stroke`), square caps, no fills or shading, every
    point on an 8-unit grid, about 320 × 160 units. One optional accent: the drum or the printed sheet in the
    ink blue.
  - Stroke uses `currentColor`, so plain mode draws it in the text colour and print mode prints it like every other
    vector.
  - I'll draft two or three variants and show them before wiring the switch.
- **Switch behaviour:** a real `<button aria-pressed>` wrapping the SVG (`aria-hidden`) and the visible label
  "Print mode: off/on". Keyboard focus ring; hover nudges the drum. On press the drum turns once and a sheet feeds
  from the left tray to the right (about 900 ms, CSS transforms and stroke-dashoffset only). Print mode then turns
  on. Reduced motion: no animation, immediate switch.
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

## 6. Retire the old pre-render system (phase 5)

Delete once phase 3 is live and verified: the atom bake (`scripts/bake-print.mjs`, `bake-state-plates.mjs`,
`components/print/atoms*.css`, `atoms.json`, `nativeAtoms.ts`, `nativeStates.ts`, `verifyInk.worker.ts`), the
CSS halftone tiles and their stack in `print.css`, native plates and colour planes (`nativeMedia.ts`,
`nativePlates.ts`, `mediaColour.ts`), the pre-printed case and home videos (`bake-case-video.mjs`, `bake-video.mjs`,
`case-ink.c`, `print-avc.c`, `caseVideoSizes.json`, `homeVideoSizes.json`), the worker path (`livePrint.worker.ts`),
the layout-width snapping (`print-widths.mjs`, `widths.css`, if nothing else uses it) and the clock glyph sprite.
Update `STATE.md` and archive the `site-prerender` change.

Files on the asset server (about 14,000 print images and the pre-printed videos) are left in place. Removing them
needs Alex's approval, done through `ops remove`.

## Executable Fitness Checks
- `npm run build` and `npx tsc --noEmit -p .` pass; `npx eslint` is clean on changed files.
- Plain default: fetching any page's HTML shows no `data-print` attribute; the page makes no request to the print host
  and creates no WebGL context until the switch is pressed (checked in the browser).
- Switch: keyboard and pointer both toggle; `aria-pressed` follows the state; the choice survives a reload (decision 2);
  `?print=on|off` overrides.
- Print mode: side-by-side captures against the local `2fb9a20` build in Safari and Chrome at 1440×900 and phone
  width; the budget table above, measured.
- Phase 5: no remaining imports of the deleted modules; the build no longer needs `bake:print`.
