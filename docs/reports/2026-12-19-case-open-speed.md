# Case-study open speed (`2026-12-19`)

## Environment
- Worktree base: `b3e121c` (`next build` + `npx next start -H 127.0.0.1 -p 3177`, Next.js 16.2.3 Turbopack)
- Browsers: `ops browser` light engines (`--engine chromium` and `--engine webkit`)
- Modes: plain (`/`) and prebaked print (`/?print=on`, plus `/?print=on&stats=1` param-carry check)
- Note on host state: `next start` localhost TTFB was 5–28 ms (production adds ~0.4–0.6 s edge RTT for uncached/first requests). The host also showed `WindowServer 4.5 GB` load warnings during runs.

## Root causes

1. **Plain `<a>` posters with zero prefetch (`components/content/casePoster.tsx`)**
   - In plain mode (now the default), clicking a poster triggered a **full document load**: tearing down the JS runtime and re-parsing HTML + 708 KB JS + 545–745 KB CSS.
   - In print mode (`?print=on`), `components/print/PagePrintOverlay.tsx` turned poster clicks into `router.push(...)`, but because `CasePoster` rendered a plain `<a>`, Next.js performed **zero prefetch** before click (`rscBefore: []`). Every click started a serial waterfall: `_rsc` fetch → route CSS (`atoms-emails.css` 457 KB + `atoms.css` 69 KB = 526 KB, or `atoms-cache.css` 276 KB + `atoms.css` 69 KB = 345 KB) + route JS (~151 KB) → commit → paint. Over real production latency, this serial waterfall matches the ~1.4 s gap seen in Safari between tab-title change and page paint.

2. **Eager multi-MB case video downloads (`content/shared/figures.tsx`)**
   - `CaseVideo` used `autoPlay` (implicit `preload="auto"`) and comparison followers explicitly set `preload="auto"`.
   - On `/case/cache`, all 6 MP4s (~7.5 MB total) started downloading immediately at `t = 20 ms`, keeping `load` open to 795–962 ms in Chromium even on localhost. On `/case/emails`, all videos (>3 MB) started downloading at `t = 28 ms` (`load` 265–569 ms).

3. **Unnecessary WebGL shader import on non-GPU print visits (`components/print/printEngine.ts`)**
   - `printEngine.ts` statically imported `./livePrinter` (pulling in `printGL.ts` / `liveFrame.ts` / `paper.webp`) even though `?print=on` / `?print=baked` / `?print=proof` return immediately without WebGL. Lazy-importing `./livePrinter` only for `gpu` / `gpu-main` / bake mode trims ~27 KB decoded JS on `?print=on` case pages (797,888 → 770,842 B).

4. **Remaining CSS weight (`atoms-emails.css` 457 KB, `atoms-cache.css` 276 KB, `atoms.css` 69 KB)**
   - Even after `<Link prefetch={true}>` eliminates post-click network requests (`rscAfter: []`, `newCss: []`, `newJs: []`), `app/case/emails/page.tsx` and `app/case/cache/page.tsx` import `atoms*.css` unconditionally even in plain mode. On a fresh Chromium tab's first click into a case page, Next.js has prefetched those stylesheets via `<link rel="preload" as="style">`, and inserting/parsing/matching 4,167 CSS rules on click can produce a single synchronous main-thread frame of ~354–454 ms (cold tab) vs ~85–112 ms (warm stylesheet cache).

### Hydration time check (~2.4 s coordinator report)
We did **not** reproduce a 2.4 s hydration delay on `b3e121c` with either Chromium or WebKit. Hydration (`__reactFiber` on `a[href]` and `body > div`) completed with zero console errors/warnings:

| Route | Engine | Mode | TTFB | DCL | `load` | FCP | First React (`__react*`) |
|---|---|---|---|---|---|---|---|
| `/` | Chromium | plain | 12 ms | 22 ms | 23 ms | 36 ms | **29 ms** |
| `/?print=on` | Chromium | print | 113 ms | 140 ms | 1588 ms* | 148 ms | **149 ms** |
| `/case/emails` | Chromium | plain | 11 ms | 39 ms | 265 ms | 56 ms | **51 ms** |
| `/case/emails?print=on` | Chromium | print | 12 ms | 23 ms | 323 ms | 72 ms | **46–55 ms** |
| `/case/cache` | Chromium | plain | 17 ms | 41 ms | 795 ms | 72 ms | **64–73 ms** |
| `/case/cache?print=on` | Chromium | print | 14 ms | 24 ms | 874 ms | 56 ms | **46–56 ms** |
| `/` | WebKit | plain | 15 ms | 42 ms | 54 ms | 54 ms | **84 ms** |
| `/?print=on` | WebKit | print | 12 ms | 35 ms | 63 ms | 40 ms | **72 ms** |
| `/case/emails` | WebKit | plain | 12 ms | 53 ms | 569 ms | 87 ms | **171–179 ms** |
| `/case/emails?print=on` | WebKit | print | 24 ms | 55 ms | 424 ms | 112 ms | **167–175 ms** |
| `/case/cache` | WebKit | plain | 12 ms | 45 ms | 199 ms | 79 ms | **109–129 ms** |
| `/case/cache?print=on` | WebKit | print | 28 ms | 59 ms | 226 ms | 117 ms | **131–142 ms** |

Fresh top-level Chromium tabs (no iframe): `/` plain (`--software-gl`) hydrated by **294 ms** (`maxJs: 51 ms`, `maxFont: 37 ms`, `longtasks: 0`); `/` plain (default GL) hydrated by **403 ms**; `/?print=on` hydrated by **286 ms** (`maxJs: 77 ms`); `/case/emails?print=on` hydrated by **615 ms** (`maxJs: 228 ms`, `inkReady: 2/184` at check time).

*`navLoad` on `/?print=on` varies widely (1.5–4.4 s) because it waits on external `https://assets.alexya.ng/about/about-loop-print-900p-v3.mp4` and print atom WebPs; this does not block hydration or clicks. Print atom swap (`[data-ink-ready]`) also waits on `document.fonts.ready` + `verifyInk.worker.ts` + a 300 ms batch timer (`nativeAtoms.ts`).

## Changes made
- **`components/content/casePoster.tsx`**: Replaced plain `<a>` with Next.js `<Link prefetch={true}>` (keeping plain `<a>` when `disabled`). Uses `useSyncExternalStore` (listening to `popstate` and `page-print-mode`) to carry `?print=` and `?stats=` on `href` with no `Suspense` boundary or SSR bailout.
- **`content/shared/figures.tsx`**: Switched `CaseVideo` (leader and comparison follower) to `preload="metadata"` and removed eager `autoPlay` in favor of a one-shot `IntersectionObserver` (`rootMargin: "300px 0px"`) that sets `preload = "auto"` and calls `leader.play()` when approaching the viewport (verified: scrolled video transitions to `preload: "auto"`, `paused: false`, `currentTime: 0.34`).
- **`components/print/printEngine.ts`**: Dynamically import `./livePrinter` only when `NEXT_PUBLIC_BAKE_PRINT === "1"` or `?print=gpu|gpu-main`. Non-GPU print modes immediately call `native("no hardware WebGL")` without loading `printGL` / `paper.webp`.

## Before / after numbers

### Poster click → case page title / H1 / paint

| Flow | Engine | Mode | Before (nav type) | Before click→H1 / paint | Before post-click net | After (nav type) | After click→H1 / paint | After post-click net |
|---|---|---|---|---|---|---|---|---|
| `/` → `/case/emails` | Chromium | plain | Hard load | 73 ms FCP / 259 ms load* | Full HTML + JS + CSS + MP4s | Client (`<Link>`) | **92 ms / 112 ms** warm (**454 / 471 ms** cold†) | **0** (`rscAfter: []`, `newCss: []`, `newJs: []`) |
| `/` → `/case/emails` | WebKit | plain | Hard load | 132 ms FCP / 455 ms load* | Full HTML + JS + CSS + MP4s | Client (`<Link>`) | **107 ms / 139 ms** | **0** |
| `/` → `/case/cache` | Chromium | plain | Hard load | 73 ms FCP / 963 ms load* | Full HTML + JS + CSS + ~7.5 MB MP4s | Client (`<Link>`) | **85 ms / 104 ms** warm (**451 / 531 ms** cold†) | **0** |
| `/` → `/case/cache` | WebKit | plain | Hard load | 55 ms FCP / 158 ms load* | Full HTML + JS + CSS + MP4s | Client (`<Link>`) | **63 ms / 239 ms** | **0** |
| `/?print=on` → `/case/emails?print=on` | Chromium | print | `router.push` (no prefetch) | 45 ms / 64 ms* | `_rsc` + CSS + JS waterfall | Client (`<Link>`) | **44 ms / 59 ms** | **0** |
| `/?print=on` → `/case/emails?print=on` | WebKit | print | `router.push` (no prefetch) | 99 ms / 160 ms* | `_rsc` + CSS + JS waterfall | Client (`<Link>`) | **69 ms / 115 ms** | **0** (only Return link `/?_rsc` after mount) |
| `/?print=on` → `/case/cache?print=on` | Chromium | print (+stats) | `router.push` (no prefetch) | 43 ms / 55 ms* | `_rsc` + 276 KB CSS + 151 KB JS | Client (`<Link>`) | **59 ms / 73 ms** | **0** (`?print=on&stats=1` carried) |
| `/?print=on` → `/case/cache?print=on` | WebKit | print | `router.push` (no prefetch) | 62 ms / 98 ms* | `_rsc` + CSS + JS (JS requested twice) | Client (`<Link>`) | **66 ms / 93 ms** | **0** |

*Before numbers are localhost only; in production each serial unprefetched hop (`_rsc` → 457 KB CSS → 151 KB JS) incurs full Cloudflare/network RTT. After `<Link prefetch={true}>`, all route payloads, CSS, and JS are prefetched before click (`rscBefore` includes both case routes).
†On the very first Chromium click in a fresh tab, Blink parses/indexes the preloaded 457 KB `atoms-emails.css` / 276 KB `atoms-cache.css` (`totalRules: 4167`) synchronously on commit (~354–454 ms once; ~85–112 ms thereafter).

### Initial page load & payload (Chromium iframe)

| Route | Before `load` | After `load` | Before MP4 bytes | After MP4 bytes | Before JS dec | After JS dec |
|---|---|---|---|---|---|---|
| `/` | 23 ms | 44 ms | 0 B | 0 B | 591,563 B | 752,357 B (prefetches both case routes) |
| `/case/emails` | 265 ms | **128 ms** | >3 MB | **26,157 B** | 708,347 B | 708,615 B |
| `/case/emails?print=on` | 323 ms | **104 ms** | >3 MB | **26,757 B** | 797,888 B | **770,842 B** (−27 KB) |
| `/case/cache` | 795 ms | **106 ms** | ~7.5 MB | **77,746 B** | 708,347 B | 708,615 B |
| `/case/cache?print=on` | 874 ms | **563 ms** | ~7.5 MB | **77,746 B** | 797,888 B | **770,842 B** (−27 KB) |

## Proposed changes to files outside our edit scope

1. **`app/page.tsx` & `components/content/homePageClient.tsx`** (currently uncommitted in main checkout):
   - Stop reading `searchParams` in `app/page.tsx` and read `?p=` client-side inside `HomePageClient` (`useEffect` / `useSyncExternalStore`) so `/` builds as static `○` instead of dynamic `ƒ` (`Cache-Control: private, no-cache, no-store`). This lets Cloudflare cache `/` and lets Return `<Link href="/">` prefetch hit the CDN edge cache.
2. **`app/case/[caseStudySlug]/page.tsx`**:
   - Export `generateStaticParams()` returning non-WIP slugs from `caseStudies` (and optionally carry `?print=`/`?stats=` via `<Link>` or leave to `PagePrintOverlay.tsx`). This turns `ƒ /case/[caseStudySlug]` static.
3. **`components/print/PagePrintOverlay.tsx`**:
   - Now that `CasePoster` uses `<Link>` and carries `print`/`stats` directly in `href`, remove the `isPoster` special case in `handleInternalLink` and only call `router.push(...)` when at least one carried param is actually missing from `link.search` (instead of intercepting links that already carry them).
4. **`app/case/emails/page.tsx` & `app/case/cache/page.tsx`** (follow-up, not urgent):
   - Currently `atoms-emails.css` (457 KB), `atoms-cache.css` (276 KB), and `atoms.css` (69 KB) load unconditionally even in plain mode, contributing to the ~354–454 ms first-time Chromium style-parse frame (`totalRules: 4167`). Moving them to opt-in loading when `data-print` / `data-atoms` is set would remove ~526 KB / 345 KB of CSS from plain visits and cold click commits.
5. **Minor note on `CasePoster` double prefetch in `?print=on`**:
   - Because `useSyncExternalStore` returns `""` during SSR and `"?print=on"` immediately after hydration, Next.js issues a prefetch for `/case/emails?_rsc=...` followed by `/case/emails?print=on&_rsc=...`. Both hit static cache locally, and this will stay fast once `/` is static; if you want to eliminate the duplicate prefetch on `?print=on`, you can omit `?print=`/`?stats=` from the static `<Link href>` once `PagePrintOverlay.tsx` reliably preserves the query string after client nav.
