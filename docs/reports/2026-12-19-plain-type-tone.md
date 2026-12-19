# Plain-mode type and tone restoration (print-toggle T-11)

Audit of every commit from `15d4411^` (pre-print baseline, 2026-12-15) through `38c9582` across `app/globals.css`, `app/**/*.tsx`, `components/**` (excluding `components/print/**`), and `content/**`. Every weight, opacity, colour, line-width, or hover-background increase motivated by the print shader is restored to its pre-print value in plain mode while keeping the heavier/darker value scoped under `html[data-print]` (covering live hardware WebGL, prebaked software print, proof mode, and bake mode).

## Restored plain-mode changes

| Where | Plain value restored | Print value kept (`html[data-print]`) | Commit | Why judged print-motivated |
|---|---|---|---|---|
| `app/globals.css` (`:root` `--hover-bg-color`) | `rgb(245, 245, 245)` | `rgb(232, 232, 232)` | `526ed63` (`poster-print-shader/T-01`, 2026-12-15) | Darkened during print-shader work so card hover (`CasePoster`, `.case-carousel-edge`) reads through the riso halftone (`hover-tile.webp` is baked from `rgb(232, 232, 232)`). Explicitly called out in `design.md` §8. |
| `components/content/homePageClient.tsx` (Center Centre heading divider `[data-ink="centre"] .border-black`) | `opacity-30` (`opacity: 0.3` on 1px rule, matching pre-`4452304` `opacity-60` × `opacity-50`) | `[html[data-print]_&]:opacity-100` (full-ink `border-black`, overridden to `--proof` in `print.css`) | `4452304` (2026-12-16; thinned from 2px back to 1px in `f8ab74d`, keeping full black) | Commit `4452304` ("Restore printed desktop glass and continuous homepage rule") and `STATE.md` state the rule was changed to full ink so halftone printing keeps it continuous. |
| `app/globals.css` (`.case-body` `--case-line-width`, `--case-rule-color`, `--case-line`; `.case-rule`) | `1px` and `rgb(10 10 10 / 30%)` (applies to `.case-rule`, `.case-image img`, `.case-video`, `.case-column-cell`, `.figure-container table`, mobile `tbody tr`) | `2px` and `var(--text-light-large)` (`rgba(10, 10, 10, 0.7)` / proof `76%` blue) | `6d99b27` (`poster-print-shader/T-01`, 2026-12-16; `.case-rule` split out in `cef917b`) | Source comment in `6d99b27` explicitly explains: `"The halftone breaks even a fully inked 1px rule into dashes."` Pre-`6d99b27` (`25163b9`) used `1px solid rgb(10 10 10 / 30%)`. |
| `app/globals.css` (`.case-caption`) | `font-weight: 225`, `color: var(--text-light)` (`rgba(10, 10, 10, 0.6)`) | `font-weight: 325`, `color: var(--text-light-large)` (`rgba(10, 10, 10, 0.7)` / proof `76%`) | `25163b9` ("Case-study print audit", `poster-print-shader/T-01`, 2026-12-16) | Pre-print captions (`15d4411^`) were `<p className="sans small opacity-60">` (`font-weight: 225` from `.sans` and 60% opacity of `--text-copy`). Raised +100 weight and darkened to 70% in the print audit so captions stay legible through the halftone screen. |
| `app/globals.css` (`.case-video-controls`, `.case-video-toggle [data-ink^="video-Pause"]`, `.case-video-rail`, `.case-video-rail span`) | `font-weight: 225`, `color: var(--text-light)`, Pause `opacity: 0.6`, rail `background: var(--case-rule-color)` (`30%`), progress bar `1px` (`--case-line-width`, no `-0.5px` offset) | `font-weight: 325`, `color: var(--text-light-large)`, Pause `opacity: .76`, rail `rgba(10, 10, 10, 0.45)` (proof `32%` in `print.css`), progress bar `2px` (`translateY(-0.5px)`) | `66423cd` (2026-12-16) and `cc10be5` (`site-prerender/T-05`, 2026-12-17) | Comment in `66423cd` explicitly sets controls `"like the caption"` (`325` / `--text-light-large`) and progress bar `"in the frame's line weight"` (`--case-line-width`); `cc10be5` hard-coded Pause `opacity: .76` to match `print.css`'s `76%` proof opacity. |

Base document typography (`p`, `li`, `.sans`, `h1`–`h3`, `td`, `th`), case page header/footer opacities (`app/case/[caseStudySlug]/page.tsx`), `CasePoster` text, `LandingHeader` text/borders, `SafeTooltip`, and `SegmentedContent` tabs were unchanged in weight/opacity since `15d4411^` (all print-specific thickening/bordering for tooltips and segmented tabs already lives under `html[data-print]` in `components/print/print.css`).

## Borderline items left alone

- **`components/ui/qualityTag.tsx` (`526ed63`, `0e28784`):** Replaced Mantine's solid-fill colour `<Pill>` badges with outlined tags + a 4-bar level SVG icon. Both use `font-medium` (500), and the outlined transparent tags are visually lighter than solid-fill pills while improving colour-blind/monochrome readability and contrast (especially yellow). Left intact as a structural/accessibility improvement rather than a weight/darkness increase.
- **Border radius `0` (`@theme inline --radius-*: 0`, `code`, `MantineProvider` `defaultRadius: 0` in `526ed63`):** Shape/corner styling rather than type weight or darkness; changing radii would alter component geometry outside this task's scope.
- **Homepage Center Centre rule geometry (`"-".repeat(400)` → CSS `border-t` in `c935848` / `f8ab74d`):** Kept the 1px CSS hairline element (avoiding copy/DOM changes) and restored its pre-`4452304` `30%` opacity in plain mode.
- **Screenshot/video frames vs pre-print `shadow-md` (`25163b9`):** Replacing drop shadows with 1px hairline frames was part of the case-study layout/zoom refactor (and `CaseImage`'s `.ink-window` zoom inset relies on `--case-line-width`). Undid the `6d99b27` print thickening/darkening (`2px`, 70% → `1px`, 30%) without re-introducing drop shadows or changing spacing.
- **Mobile stacked table row heading (`app/globals.css` `.figure-container tr > :first-child { font-weight: 525 }` in `25163b9`):** Applies only under `@media (max-width: 859px)` where the first cell becomes a full-width row header above three option columns (desktop `td` remains `225` and `th` remains `475`); this is a new mobile layout role rather than an increase of an existing plain weight.
- **Brand-new printed figures and controls (`content/emails/resultsFigures.tsx` / `.rf-*`, `content/cache/flowFigures.tsx` / `.cf-*`, `components/content/caseCarousel.tsx` / `.case-carousel-*`, `components/content/siteFooter.tsx`):** Had no earlier pre-print versions (replaced third-party embeds / static flow PNGs or added new navigation/footer UI); excluded per scope. The carousel edge hover automatically inherits the restored plain `--hover-bg-color`.
- **`app/layout.tsx` `viewport.themeColor: "#edeef2"`:** Browser chrome tint metadata, not page type or tone.

## Verification

- `npx tsc --noEmit -p .` — passed (0 errors).
- `npx eslint components/content/homePageClient.tsx` — passed (0 errors/warnings).
- `npm run build` — passed.
- Served production build on `http://127.0.0.1:4380` via `next start` and captured `1440×900` views in both Chromium and WebKit (`ops browser`, light engines) before and after the change for `/`, `/case/emails` (top + scrolled `y=900` figure/caption), and `/case/cache` (top + scrolled `y=950` figure/caption), in both plain mode (`?print=off`) and live print mode (`?print=on`), plus computed-style verification on prebaked print mode (`?print=baked`).
- **Computed styles (Chromium & WebKit):**
  - Print mode (`?print=on` and `?print=baked`): 100% identical on every audited property (`--hover-bg-color: #e8e8e8`, Center Centre divider `opacity: 1`, `.case-rule: 2px`, `.case-image img` border `2px solid rgba(45, 56, 138, 0.76)`, `.case-caption: 325`, `.case-video-controls: 325`, `.case-video-rail: rgba(45, 56, 138, 0.32)`, `.case-video-rail span: 2px`, Pause `opacity: 0.76`).
  - Plain mode: restored to `--hover-bg-color: #f5f5f5`, Center Centre divider `opacity: 0.3`, `.case-rule: 1px` / `rgba(10, 10, 10, 0.3)`, `.case-image img` border `1px solid rgba(10, 10, 10, 0.3)`, `.case-caption: 225` / `rgba(10, 10, 10, 0.6)`, `.case-video-controls: 225` / `rgba(10, 10, 10, 0.6)`, `.case-video-rail: rgba(10, 10, 10, 0.3)`, `.case-video-rail span: 1px`, Pause `opacity: 0.6`.
- **Pixel diffs (before vs after, print mode):**
  - `chromium-emails-print.png`, `chromium-cache-print.png`, `chromium-cache-fig-print.png`, `webkit-emails-print.png`, `webkit-cache-print.png`, `webkit-cache-fig-print.png`: **0.000% pixels changed (`max=0`, `mean=0.0000`)**.
  - `webkit-emails-fig-print.png`: `max=3`, `mean=0.0006`, `>5=0.000%` (live print video frame/grain).
  - `chromium-emails-fig-print.png`: `max=15`, `mean=0.0112`, `>5=0.015%` (live print video frame/grain).
  - `chromium-home-print.png` & `webkit-home-print.png`: differ only due to randomized background video chapter start; all DOM computed styles identical.
- **Screenshots saved under `/Users/alexyang/Runtime/portfolio/tmp/thread-97cc40026b23/captures/{before,after}/`:**
  - `{chromium,webkit}-{home,emails,emails-fig,cache,cache-fig}-{plain,print}.png` (20 before + 20 after PNGs).

---

## Extra lines removed in plain mode (print-toggle T-14)

Follow-up audit of every drawn line (borders, outlines, rules, dividers, solid replacements, SVG strokes) added or made solid since `15d4411^`. Plain mode drops every line that did not exist before the print work (using transparent borders/rules of the same `2px` thickness where needed so layout never shifts between modes) and restores the earlier form of lines that were changed. Print mode keeps all current lines scoped under `html[data-print]`.

| Where | Plain now | Print kept (`html[data-print]`) | Introducing commit(s) |
|---|---|---|---|
| `components/content/homePageClient.tsx` (`[data-ink="centre"]` divider) | Pre-print dashed text rule `"-".repeat(400)` (`opacity-30`, `items-baseline`, `overflow-hidden`); solid rule span `hidden` | Solid `1px` full-ink `border-t border-black` (`--proof` in `print.css`); dashed span `hidden` (`display: none`) | `c935848`, `4452304`, `0133183`, `f8ab74d`, `3adce82` |
| `app/globals.css` (`.case-rule` under case-study header) | `background: transparent` (`2px` height preserved for zero layout shift; no rule existed in `15d4411^`) | `height: 2px; background: var(--text-light-large)` | `25163b9`, `6d99b27`, `075fbfd`, `cef917b` |
| `app/globals.css` (`.case-image img, .case-video` media frames) | `border: 2px solid transparent` (no visible outline; `2px` inset preserved for `.ink-window` zoom and layout stability; focus-visible still shows `--text-copy`) | `border: 2px solid var(--text-light-large)` | `25163b9`, `6d99b27`, `075fbfd` |
| `app/globals.css` (`.case-column-cell` two-column top & middle dividers) | `border-top` / `border-left`: `2px solid transparent` (no borders existed in `ffc0ea8`–`686323a`) | `2px solid var(--text-light-large)` | `25163b9`, `6d99b27`, `075fbfd` |
| `app/globals.css` (`.figure-container table` outer `border-block`) | `border-block: 2px solid transparent` (Mantine's built-in light row dividers remain; no outer rules existed in `15d4411^`) | `border-block: 2px solid var(--text-light-large)` | `25163b9`, `6d99b27`, `075fbfd` |
| `app/globals.css` (mobile `@media (max-width: 859px)` `.figure-container tbody tr`) | `border-top: 1px solid var(--border-color)` (`rgb(235, 235, 235)`, matching Mantine's subtle desktop row dividers on stacked mobile rows) | `border-top: 2px solid var(--text-light-large)` | `25163b9`, `6d99b27`, `075fbfd` |

Unchanged pre-print lines verified identical to `15d4411^`: case-page back/return arrow SVG `strokeWidth={1.75}` (`app/case/[caseStudySlug]/page.tsx`), `SafeTooltip` inline underline (`components/content/caseBody.tsx`), `SegmentedContent` active tab `1px` `--underline-color` underline (`components/content/segmentedContent.tsx`), Resume/Contact `border-t border-black/12` (`components/content/landingHeader.tsx`), and the T-13 plain-mode homepage poster hover outline (`components/content/casePoster.tsx`, explicitly kept).

### Borderline items left alone (T-14)

- **Cache pros/cons `QualityTag` outlines (`components/ui/qualityTag.tsx`, `526ed63` / `0e28784`):** Outlined pills with 4-bar signal icons replaced solid colour Mantine `<Pill>` badges so quality reads without colour (and with higher text contrast). Left as-is for Alex to decide whether plain mode should keep them or restore solid fills.
- **Screenshot/video drop shadows (`15d4411^` `shadow-md`):** Pre-print figures used soft drop shadows instead of borders; T-14 removes the print outlines without re-adding drop shadows.
- **Brand-new UI lines with no earlier version:** Emails carousel edge strips (`1px solid var(--border-color)` in `81b54a9`), video scrubber rail (`1px` at `30%` / `1px` played bar / `2px` playhead in `66423cd`), printed Emails results charts (`.rf-*`), Cache flowcharts (`.cf-*`), and the footer printer switch.

### Verification (T-14)

- `npx tsc --noEmit -p .`, `npx eslint components/content/homePageClient.tsx`, and `npm run build` passed (0 errors).
- Served on `http://127.0.0.1:4380` via `next start` (stopped after) and captured `1440×900` and `390×844` views in Chromium (`before/` vs `after/` under `/Users/alexyang/Runtime/portfolio/tmp/thread-97cc40026b23/captures-t14/`):
  - Plain mode: dashed `"-".repeat(400)` restored on home (`centreSolidDisplay: "none"`), `.case-rule` `background: rgba(0, 0, 0, 0)`, `.case-image img`, `.case-video`, `.case-column-cell`, and `.figure-container table` borders all `2px solid rgba(0, 0, 0, 0)`, mobile `tbody tr` `1px solid rgb(235, 235, 235)`, `.case-video-rail span` `1px`.
  - Print mode (`?print=on`): computed styles 100% identical across all views; `chromium-desktop-emails-header-print.png` and `chromium-desktop-emails-cols-print.png` pixel-identical (`max=0`, `mean=0.0000`, `>0=0.000%`).
  - WebKit: all 13 `before` views and `webkit-desktop-home-plain.png` `after` captured; remaining WebKit `after` screenshots timed out in the shared `ops browser` WebKit engine daemon (`page.screenshot: Timeout 30000ms exceeded` / `light browser: request failed (timed out)`).

