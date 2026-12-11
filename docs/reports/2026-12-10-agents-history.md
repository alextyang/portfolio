# Agent file history (moved 2026-12-10)

On 2026-12-10 the status and history parts of `AGENTS.md` and `TODO.md` were moved here so
those files hold only rules and open items. This is a record, not a set of rules.

Corrections known at the time of the move:
- The repository has Git metadata again and is pushed to GitHub (`alextyang/portfolio`). The
  branch `archive/local-work-2026-09-08` and tag `portfolio-storage-archive-2026-09-08` exist on
  the remote, so the 2026-09-08 metadata-removal checklist below is no longer pending.
- The private evidence folder named in the Oracle video migration entry
  (`~/Developer/personal-network/self-hosted/ops/portfolio-assets-20261024/`) no longer exists
  at that path.

## Removed from AGENTS.md

### Storage archive (AGENTS.md lines 17-18 before cleanup)

User authorized publishing current work to the GitHub archive/local-work-2026-09-08 branch and recovery history as a release bundle, then removing local Git metadata and its SSD backup. The working files are retained. Do not infer that absence of .git means the files lack a GitHub archive.

### Rules wording before cleanup (AGENTS.md line 10)

Preserve unrelated and uncommitted changes. Maintain TODO.md. Back up Git metadata before destructive history maintenance; verify refs, index, and working-file contents afterward.

### Committed AGENTS.md wording (HEAD 689428f) that the working copy had replaced

Deployment and rollback evidence live in the private personal-network operations workspace.

## Removed from TODO.md

### [PENDING] before cleanup

- Finish the existing GitHub archive and metadata-removal checklist below.
  - Acceptance Gate: Verify the remote archive branch and downloadable recovery bundle before removing metadata; verify working-file contents remain unchanged.

### [COMPLETED]
- Distill the Center Centre introduction to one sentence about the purpose of the role.
  - Acceptance Gate: Production build, targeted ESLint, and rendered HTML assertions passed. The homepage showed one summary sentence above both project cards. Vercel deployed `689428fb39b0f3ef5cd657f0d2943f04d8da6991`, and an HTTPS check verified the new copy on the public homepage.
- Temporarily disabled the custom Cloudflare cache rule for `alexya.ng` (2026-11-20).
  - Acceptance Gate: The Cloudflare dashboard showed the portfolio rule as Disabled, and two consecutive HTTPS requests returned the current homepage with Cloudflare status `DYNAMIC`. Restore through Cache Rules by enabling “Portfolio: cache static site at Cloudflare before Vercel”. The edge mitigation script describes the enabled configuration and will re-enable the rule if reapplied.
- Describe the overall scope of the Center Centre role above the project cards.
  - Acceptance Gate: Production build and targeted ESLint passed. Rendered HTML checks confirmed that the role summary replaces the earlier project-level recap and appears before both cards. Vercel deployed `200c5a517d42c0256f2cca83b3b88bf0ada7f7e5`. Cloudflare initially served the previous homepage. On 2026-11-20, a scoped purge of `alexya.ng/` refreshed the public cache. Browser and HTTPS checks confirmed the updated tagline, section heading, and role summary above both cards.
- Update the homepage intro and summarize the Center Centre role above the project cards (2026-11-20).
  - Acceptance Gate: Production build and targeted ESLint passed. Automated assertions confirmed the rendered homepage contains the revised tagline, section label and résumé-based summary in order before both cards. Local browser verification confirmed the summary sits above both cards. Vercel deployed `8980d987488778d5be5394d1ea72b4af152dc1bd`. Cloudflare was still serving the previous homepage at the last check, and the dashboard required two-factor authentication to purge the cache.
- Temporarily hide the About, Resume and Contact navigation (2026-10-28), preserving the section for restoration.
  - Acceptance Gate: Production build and targeted ESLint passed. Automated browser assertions confirmed all three buttons are hidden with a zero-height navigation container, while the intro and both project posters remain visible. Published as `787d88b7988c2a2f5900bbc5d5c30b06cad3eaaa`; Vercel deployment succeeded, and automated live browser checks confirmed the hidden navigation after cache refresh, with no browser errors. A separate Python HTTP probe received Cloudflare 403; live browser verification passed.
- Rename the homepage section label (2026-10-25): Fellowship @ Center Centre replaces Web & Email Dev @ Center Centre.
  - Acceptance Gate: Production build and targeted ESLint passed; automated assertions against the generated homepage HTML confirmed the new label and absence of the former label. Published as `0750d1beede5a77b1a6171d8a5e24189de353d12`; Vercel deployment succeeded and public HTTP/browser checks confirmed the renamed label after cache refresh.
- Strengthen acceleration at the very end (2026-10-25): a 40% linear/60% cubic reveal keeps the initial speed and 0.72-second duration while raising endpoint speed by 37.5% over the previous curve.
  - Acceptance Gate: The previous curve failed the sharper-final-quarter check. Actual Three.js material/uniform frame checks now pass at 30/60/120 fps for completion, initial/end speed and continuous reversal. Production build, targeted ESLint and browser WebGL hover checks passed without errors. Published as `f8541d870a50f5aea406f0ea23513b5a073bd13b`; Vercel deployment succeeded and public application checks confirm the cubic curve with unchanged duration after cache refresh.
- Add the greeting and soften reveal opening (2026-10-25): tagline begins Hi!; a 40% linear/60% quadratic curve reduces initial reveal speed by 11.1% while preserving the 0.72-second duration and quick finish.
  - Acceptance Gate: Actual Three.js material/uniform checks passed at 30/60/120 fps for completion, slower initial speed, fast endpoint and continuous reversal. Production build, targeted ESLint, rendered greeting assertion and real browser WebGL hover checks passed without errors. Published as `206f0777ea5b0e0599accdbcd36f4acd2f3953fb`; Vercel deployment succeeded and public HTTP checks confirm the greeting, updated easing and unchanged 0.72-second duration after cache refresh.
- Sharpen the poster reveal finish (2026-10-25): duration is now 0.72 seconds with a 45% linear/55% quadratic curve, retaining the prior initial speed while increasing endpoint speed by 14.8%.
  - Acceptance Gate: Actual Three.js material/uniform frame checks passed at 30/60/120 fps, including full reveal, unchanged initial speed, increased endpoint speed and continuous reversal. Production build, targeted ESLint and browser WebGL hover checks passed without errors. Published as `c403974b0405f3e4a39e5087897403cbf8db3e85`; Vercel deployment succeeded and live application chunks confirm the 0.72-second duration and updated easing after cache refresh.
- Accelerate poster hover reveals (2026-10-25): full transition shortened from 1.92 to 0.8 seconds with a responsive quadratic curve that speeds up toward the image and reverses continuously.
  - Acceptance Gate: The original frame callback failed the 0.8-second acceptance check. The updated callback, exercised with real Three.js material/uniforms at 30/60/120 fps, passed completion, faster final-quarter movement, idle return and interrupted-reversal checks. Production build and targeted ESLint passed; real browser hover changed 18% of poster pixels with no WebGL/browser errors. Browser unhover returned pixel-for-pixel to the original idle image. Published as `418f13d790b1f985a38fa083584e22b23a6d53d4`; Vercel deployment succeeded and the public application serves the accelerated shader after cache refresh.
- Remove navigation italics (2026-10-25): About, Resume and Contact now use normal text in both default and selected states.
  - Acceptance Gate: Passed production build, targeted ESLint and browser-computed font-style assertions for all three links in the default, About, Resume and Contact states. Published as `a557912c6e3052942927180fe2548f5f49fba661`; Vercel deployment succeeded, and public HTTP/browser checks confirmed all three links render with normal font style after cache refresh.
- Synchronize project titles (2026-10-24): renamed the first poster and email case study to Content Operations App; renamed the cache case study to Enrollment Data Cache to match its poster.
  - Acceptance Gate: Passed production build, targeted ESLint and automated HTTP checks of both homepage poster titles, case-study h1 headings, browser titles, Open Graph titles and Twitter titles. Published as `f55acd2e150efc36036e64c574cba13faca4cf09`; Vercel deployment succeeded and the same HTTP checks passed on public alexya.ng after cache refresh.
- Oracle About video migration (2026-10-24): all 13 videos (709,668,039 bytes) now live at `https://assets.alexya.ng/about/`; removed the 12 available local MP4s and all 13 from GitHub main. Playlist uses absolute asset URLs; legacy `/about/` URLs redirect to Oracle; MP4s are ignored by Git. Older commits and the storage archive remain intact.
  - Acceptance Gate: Passed local/GitHub blob comparisons and independent Oracle SHA-256 readback, HTTPS HEAD plus byte-matched beginning/end ranges for all 13 videos, MIME/cache/CORS/negative-path checks, local and integrated GitHub-candidate production builds/lint, all 13 redirects, and advancing browser playback. GitHub main tree readback proved the video removals and preservation of unrelated blobs. Caddy/Home/PostgreSQL retained their PIDs; all 16 prior Caddy files were unchanged and existing Home/Harvestworks/Campfire HTTP checks returned 200. Source commit: `3c716ff6eb1797c1a9d414114e14e50e991b60ce`; completion record: `0e84ddc512fc492766141360ff2b6cfd4945caae`. Private runbook/evidence: `/Users/alexyang/Developer/personal-network/self-hosted/ops/portfolio-assets-20261024/`. Vercel production deployment completed; public alexya.ng checks passed after a scoped cache-prefix purge, including all 13 external URLs/redirects and live browser playback.
- Homepage copy and visibility revision (2026-10-24): updated the intro's three rotating phrases and both poster titles/descriptions; hid Independent Work while preserving its project data.
  - Acceptance Gate: Passed `npm run build` and ESLint for all three changed source files. Automated HTTP checks confirmed exact poster copy, exactly two posters, no Independent Work section, all three intro phrases in the served app, and successful case-study routes. Browser DOM assertions confirmed the rendered intro and poster titles with Independent Work absent.
- Local Git cleanup (2026-09-08), detailed below.
  - Acceptance Gate: Recorded full Git integrity check and verification of working-file hashes, status, index, HEAD, and refs.

### Local Git cleanup — completed 2026-09-08
- [x] Inspect object storage and working changes.
- [x] Back up and checksum-verify original .git on Portable Drive.
- [x] Expire unreachable reflog entries and garbage-collect/repack.
- [x] Verify all pre-existing working-file hashes, status, index, HEAD, and refs unchanged.
- [x] Run full Git integrity check successfully.
- [x] Record reduction from 2,018,568 KiB to 1,393,048 KiB: 610.86 MiB recovered.

### Recovery
Original Git metadata: `/Volumes/Portable Drive/Backups/portfolio-git-2026-09-08/.git`. No remote push or shared-history rewrite. These AGENTS.md and TODO.md files are the only new working-tree changes introduced by this task.

### GitHub archive and metadata removal — 2026-09-08
- [x] User authorized publishing local work and recovery history, then removing local Git metadata and its SSD backup.
- [ ] Archive current work on GitHub branch `archive/local-work-2026-09-08`.
- [ ] Preserve complete recovery history as a downloadable Git bundle in the GitHub storage archive release.
- [ ] Verify remote archives, then remove local .git and the SSD backup.
Working files remain in this directory; use a fresh clone to resume Git development afterward.
