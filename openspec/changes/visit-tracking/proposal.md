---
change_id: visit-tracking
spec_impact: new_delta
grilled: true
grilled_at: 2026-12-27
approved_by: Alex (requests 2026-12-27)
---

# Proposal: visit-tracking

## Why
Alex, 2026-12-27: "Add 'alex.garden' URL as a portfolio alias, defaulting to print mode. And, 'alexya.ng/portfolio',
defaulting to non-print. And, add a unique url referrer param that can be added to resume pdf link to monitor which job
applications led to opens, and rich analytics for sessions. Have an automation that waits for new PDF resume exports in
macbook downloads, then adjusts the ref param based on the name of the most recent edited resume docx, which should
always have the company name in it. It should work on any of the url variations"

Alex, 2026-12-27, answering the two open questions: "Actually, a video-like replay would be great for experience design,
for all human visits. And, add a special dev panel to the actual site but that appears only on my devices, that embeds
and opens a page of content with a separate .lan webserver with the dashboard"

## Scope & Non-Goals
- **In Scope:** a `?ref=` company tag on any portfolio address; session analytics, replays and heatmaps on Alex's own
  server; a private `.lan` dashboard; a panel on the live site, only on Alex's devices, that embeds and opens it.
- **Non-Goals:** changing what the pages look like, apart from one footer line and the panel on Alex's devices; tracking
  other sites (genre.alex.garden, other subdomains); cookies or third-party analytics services. The aliases and the
  resume PDF tagger are the change `aliases-and-resume-ref`.

## Grill Decisions

| # | Question | Decision | Source |
|---|---|---|---|
| 1 | Should the site record a video-like replay of each visit? | Yes, every human visit. No sampling. | Alex 2026-12-27: "a video-like replay would be great for experience design, for all human visits" (card 20261227-190615-262ccd, withdrawn as answered here) |
| 2 | Where does the visits dashboard open? | On a separate private `.lan` server, which only Alex's devices can reach. | Alex 2026-12-27: "a separate .lan webserver with the dashboard" (card 20261227-190601-567fcf, withdrawn as answered here) |
| 3 | How is it reached from the site? | A panel on the live site, visible only on Alex's devices, embeds the dashboard and opens it as a full page. | Alex 2026-12-27: "a special dev panel to the actual site but that appears only on my devices, that embeds and opens" |
| 4 | Are visitors told? | Yes, one quiet line in the footer with a way to opt out. | The card Alex answered said replays come with "a notice on the site" |
| 5 | What counts as human? | Not a known bot or automated browser, and either real input or 10 visible seconds. Link scanners still show as page views, without a replay. | Driver default |
| 6 | Browsers that ask not to be tracked (GPC, DNT)? | Ignored: they are recorded like every other human visit. The footer opt-out still works. | Alex 2026-12-27: "disregard DNT, we will not be sharing this analytic data nor cross-referencing any other source aside from the referrer tag" |
| 7 | Which are Alex's devices? | Every browser on the Mini and the MacBook, switched on for him, and any other browser where he opens `?dev=on`. Their visits are not recorded. | Alex 2026-12-27: "switch dev on to all browsers on mini and macbook" |
| 8 | How long are replays kept? | 180 days, and at most 2 GB with the oldest removed first. Replays saved by name are kept. | Driver default; the server's disk is nearly full |
