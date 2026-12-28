---
change_id: aliases-and-visits
spec_impact: new_delta
grilled: false
grilled_at: 
approved_by: 
---

# Proposal: aliases-and-visits

## Why
Alex, 2026-12-27: "Add 'alex.garden' URL as a portfolio alias, defaulting to print mode. And, 'alexya.ng/portfolio',
defaulting to non-print. And, add a unique url referrer param that can be added to resume pdf link to monitor which job
applications led to opens, and rich analytics for sessions. Have an automation that waits for new PDF resume exports in
macbook downloads, then adjusts the ref param based on the name of the most recent edited resume docx, which should
always have the company name in it. It should work on any of the url variations"

## Scope & Non-Goals
- **In Scope:** alex.garden serving the portfolio in print by default; alexya.ng/portfolio serving it plain by default;
  a `?ref=` company tag on any portfolio URL; session analytics on Alex's own server; a MacBook automation that tags
  the portfolio links in newly exported resume PDFs.
- **Non-Goals:** changing what the pages look like; tracking other sites (genre.alex.garden, other subdomains);
  cookies or third-party analytics services; editing the resume documents or any PDF exported before the automation
  was switched on.

## Decided in the request
- "Default" means the visitor's own choice still wins: an explicit `?print=` value, then the saved footer switch, then
  the address.
- Aliases keep their own address in the browser; search engines are pointed at alexya.ng.
- The ref is the company from the newest edited resume docx. If that name has no company, the PDF is left alone and
  Alex is notified, because crediting the wrong company is worse than none.

## Open decisions

| # | Question | Recommended | Alternatives |
|---|---|---|---|
| 1 | Should the site also record a video-like replay of each visit? | No replays: a timeline of pages, clicks, reading time and scroll per visit | Replays of every visit |
| 2 | Where should the visits dashboard open? | Only on Alex's own devices, over his private network | From anywhere, behind a login |
