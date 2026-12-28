---
change_id: visit-tracking
spec_impact: new_delta
grilled: false
grilled_at: 
approved_by: 
---

# Proposal: visit-tracking

## Why
Alex, 2026-12-27: "Add 'alex.garden' URL as a portfolio alias, defaulting to print mode. And, 'alexya.ng/portfolio',
defaulting to non-print. And, add a unique url referrer param that can be added to resume pdf link to monitor which job
applications led to opens, and rich analytics for sessions. Have an automation that waits for new PDF resume exports in
macbook downloads, then adjusts the ref param based on the name of the most recent edited resume docx, which should
always have the company name in it. It should work on any of the url variations"

## Scope & Non-Goals
- **In Scope:** a `?ref=` company tag on any portfolio address; session analytics on Alex's own server.
- **Non-Goals:** changing what the pages look like; tracking other sites (genre.alex.garden, other subdomains); cookies or
  third-party analytics services. The aliases and the resume PDF tagger are the change `aliases-and-resume-ref`.

## Open decisions

| # | Question | Recommended | Alternatives |
|---|---|---|---|
| 1 | Should the site also record a video-like replay of each visit? | No replays: a timeline of pages, clicks, reading time and scroll per visit | Replays of every visit |
| 2 | Where should the visits dashboard open? | Only on Alex's own devices, over his private network | From anywhere, behind a login |
