# Plain-Mode Chart Restyling & Emails Results Subheaders (T-15)

Date: 2026-12-19  
Change: `openspec/changes/print-toggle/` (`product/spec.md#colour-charts-in-plain-mode`)

## Palette and Semantic Meanings

All plain-mode chart colours are defined as CSS variables on `html:not([data-print])` in `app/globals.css`, derived from the original Datawrapper charts (`#1d81a2`, `#f7aa3a`, `#c71e1d`), Cache `QualityTag` badges (`#23743b`, `#a34700`, `#b42318`), and the site accent (`#2d388a`). Every text pair clears WCAG AA (≥ 4.5:1) and every graphical mark clears ≥ 3:1 against white.

| Token | Value | Contrast vs `#fff` | Meaning across charts |
|---|---|---|---|
| `--chart-before` | `#c67514` | 3.53:1 | Manual / before era (active-work stages, urgent build stems, QA tallies), **Caught in QA** columns, cache-miss dashed arrows |
| `--chart-before-text` | `#a34700` | 6.07:1 | AA text for manual/before labels, medians, rate pill, miss step badges (5.61:1 on `#fdf5e9`) |
| `--chart-before-soft` | `#fdf5e9` | — | Soft tint for manual review range, rate pill, miss step badges |
| `--chart-after` | `#187594` | 5.24:1 | App / after era (active-work stages, urgent build stems & median, QA tallies & pill, freed-time counts), **User's Browser** frame/title (4.82:1 on `#eef7fa`) |
| `--chart-after-soft` | `#eef7fa` | — | Soft tint for app-era rate pill and Browser frame |
| `--chart-error` | `#b42318` | 6.57:1 | Critical severity: **Reached production** in stacked issue columns |
| `--chart-good` | `#23743b` | 5.78:1 | Savings (`−75 min` pill), **Local Cache** nodes (tinted when existing, solid when added in that phase), fast local-snapshot check & preload arrows |
| `--chart-good-soft` | `#eef8f1` | — | Soft tint for `−75 min` pill and existing cache nodes (5.32:1 with `#23743b`) |
| `--chart-accent` | `#2d388a` | 10.27:1 | **Our Droplet** frame/title and newly added middleware app node (`Next.js App` in Phase 1) |
| `--chart-accent-soft` | `#f2f4fb` | — | Soft tint for Our Droplet frame (9.35:1 with `#2d388a`) |
| `--chart-ink` | `#273244` | 12.8:1 | Standard every-request arrows and step pills in Cache flowcharts |
| `--chart-neutral` | `#8490a0` | 3.24:1 | Minor/secondary marks: **No-impact nits** columns, QA-wait legend swatch |
| `--chart-muted` | `#525d6d` | 6.68:1 | Axis labels, ticks, legends, notes, and external system headings (`Netlify`, `Airtable`) |
| `--chart-surface` / `--chart-border` / `--chart-grid` | `#f7f8fa` / `#d5dce4` / `#e8ecf1` | — | Soft cards, external system frames, 1px borders, and light horizontal gridlines |

## Plain-Mode Restyling Summary

Every plain-mode rule is scoped under `html:not([data-print])`, so both live (`?print=on`) and prebaked (`?print=baked`) print modes stay 100% ink-only and structurally unchanged:

- **Active work per email (`ActiveWorkChart`)**: Sans labels/totals, solid colour stages (amber manual vs teal-blue app), soft tinted review spans (hiding `.rf-hatch` SVGs), green `−75 min` pill callout, subtle light axis.
- **Hours saved split-flap counter (`HoursSavedClock`)**: Pure CSS restyling (zero TSX edits) with tabular sans numerals on dark slate split-flap cards (`#273447` / `#1d2736`), teal-blue colons, subtle shadow, preserving all flap animations.
- **Urgent emails timeline (`UrgentTurnaroundChart`)**: Amber manual stems/median vs teal-blue app stems/median, light horizontal gridlines, dashed phase divider, clean sans period bars and axis labels.
- **Serious QA issues tally (`QaTallyChart`)**: Soft rounded card table with light row dividers, amber vs teal-blue tallies, and tinted rate pills (`2–5 a day` / `1–2 a week`).
- **Flagged issues per 100 emails (`IssueRateChart`)**: Solid stacked bars (red production, amber caught in QA, cool grey no-impact nits; `.rf-hatch` hidden), clean white segment hairlines, light gridlines, era-coloured period rules and average lines.
- **Freed time ledger (`FreedTimeLedger`)**: 4-up (2×2 mobile) soft-surface metric cards with teal-blue tabular numerals and sans labels.
- **Cache request flowcharts (`InitialFlowChart`, `RuntimeFlowChart`, `PreloadFlowChart`)**: Breakout `--case-width` in plain mode so desktop renders left-to-right (`cf-across`) like the original diagrams, while narrow screens stack (`cf-down`) with preserved left rail clearance; rounded 14px role-tinted system frames, 10px elevated node cards, emerald cache/preload path, amber dashed miss path, rounded pill step badges.

## Emails Results Stat-Led Subheaders (Both Modes)

Updated `# Results` in `content/emails/content.tsx` so every chart section has a stat-led `##` subheader (auto-tagged with `data-ink` by `CaseBody`):

1. `75% less active work` *(kept — Active work per email)*
2. `About 20 hours a week returned` *(added — Hours saved counter)*
3. `77 min to 18 min for urgent builds` *(added — Urgent emails timeline)*
4. `2–5 serious QA issues a day, down to 1–2 a week` *(replaced "Fewer serious QA issues" — QA issues tally)*
5. `56% fewer serious issues per 100 emails` *(added — Flagged issues per 100 emails)*
6. `3 product launches, 5 site redesigns, and more` *(replaced "What we did with the time" — Freed time ledger)*

Note: Live print mode (`?print=on`) prints all six headings through the WebGL shader automatically. Prebaked print mode (`?print=baked`) renders the five new/updated headings in `--proof` DOM ink until the next `npm run bake:print` re-bake; all prebaked chart atoms remain unchanged.

## Verification

- `npx tsc --noEmit -p .`: passed (0 errors).
- `npx eslint content/emails/resultsFigures.tsx content/emails/content.tsx content/cache/flowFigures.tsx`: passed (0 errors; 1 pre-existing anonymous-default-export warning on `content/emails/content.tsx`).
- `npm run build`: passed cleanly.
- Browser verification via `ops browser` (light Chromium & WebKit, 1440×900 & 390×844) against `next start -p 4400`:
  - Plain mode before vs after for all 6 Emails charts, 3 Cache flowcharts, and all Results subheaders.
  - `?print=on` before vs after confirmed unchanged ink-only charts and live-printed subheaders.
  - `?print=baked` spot-checks on `/case/emails?print=baked` and `/case/cache?print=baked` confirmed prebaked chart atoms are unchanged.
  - Split-flap counter animation verified ticking across both engines and viewports (`17522330` → `17522428`).
  - Screenshots saved under `/Users/alexyang/Runtime/portfolio/tmp/thread-b2d0ea8878c5/screenshots/{before,after}/`.
