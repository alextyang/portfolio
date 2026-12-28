---
change_id: aliases-and-resume-ref
spec_impact: new_delta
grilled: true
grilled_at: 2026-12-27
approved_by: Alex (request 2026-12-27)
---

# Proposal: aliases-and-resume-ref

## Why
Alex, 2026-12-27: "Add 'alex.garden' URL as a portfolio alias, defaulting to print mode. And, 'alexya.ng/portfolio',
defaulting to non-print. And, add a unique url referrer param that can be added to resume pdf link to monitor which job
applications led to opens, and rich analytics for sessions. Have an automation that waits for new PDF resume exports in
macbook downloads, then adjusts the ref param based on the name of the most recent edited resume docx, which should
always have the company name in it. It should work on any of the url variations"

Visit tracking itself is the separate change `visit-tracking`, which still has open decisions.

## Scope & Non-Goals
- **In Scope:** alex.garden serving the portfolio in print by default; alexya.ng/portfolio serving it plain by default; a
  MacBook automation that adds `?ref=COMPANY` to the portfolio links in newly exported resume PDFs.
- **Non-Goals:** recording visits (see `visit-tracking`); changing what the pages look like; editing resume documents,
  links to other sites (genre.alex.garden included), or PDFs exported before the automation was switched on.

## Grill Decisions

| # | Question | Decision | Source |
|---|---|---|---|
| 1 | What does alex.garden show? | The portfolio at its own address, in print mode by default. | Alex's request 2026-12-27: "Add 'alex.garden' URL as a portfolio alias, defaulting to print mode" |
| 2 | What does alexya.ng/portfolio show? | The homepage at that address, plain by default. | Alex's request 2026-12-27: "'alexya.ng/portfolio', defaulting to non-print" |
| 3 | Does a visitor's own print choice beat the address? | Yes: `?print=`, then the saved footer switch, then the address. | "defaulting"; keeps print-toggle decision 2 |
| 4 | Which PDFs are tagged, and when? | New resume PDF exports in the MacBook's Downloads, as they arrive. Existing files are left alone. | Alex's request 2026-12-27: "waits for new PDF resume exports in macbook downloads" |
| 5 | Which company is used? | The one in the name of the most recently edited resume docx. | Alex's request 2026-12-27: "based on the name of the most recent edited resume docx" |
| 6 | Which links change? | Links to alexya.ng and alex.garden at any path, with or without www. | Alex's request 2026-12-27: "It should work on any of the url variations" |
| 7 | What if the docx name has no company? | Leave the PDF alone and notify Alex. | Driver default: the request says this should not happen, and a wrong company is worse than none |
| 8 | What do search engines see? | alexya.ng stays the canonical address. | Driver default, existing behaviour kept |
