---
change_id: visit-digest
spec_impact: new_delta
grilled: true
grilled_at: 2026-12-27
approved_by: Alex (request 2026-12-27)
---

# Proposal: visit-digest

## Why
Alex, 2026-12-27: "Send an email digest to [address] once per day with the stories of sessions of the day"

## Scope & Non-Goals
- **In Scope:** one email a day that tells each human visit as a short readable story, with a link to its replay
  on the private dashboard; the script, its schedule on Oracle, and its settings.
- **Non-Goals:** new tracking or changes to the site; other recipients; live alerts; charts; AI-written text; sending
  anything besides that one email.

## Grill Decisions

| # | Question | Decision | Source |
|---|---|---|---|
| 1 | Who gets it, and how often? | Alex's inbox, once a day. The address is set only on the server, because this repository is public. | Alex 2026-12-27: "Send an email digest to [address] once per day with the stories of sessions of the day" |
| 2 | When? | 9 pm Pacific, covering everything since the last email, so late visits appear the next day and none are lost. | Driver default |
| 3 | Who writes the stories? | A script on Alex's own server, from the recorded facts. No AI service sees the visits. | Alex 2026-12-27: "we will not be sharing this analytic data" |
| 4 | A day without visits? | No email. A day with only bots or link scanners counts as a day without visits. | Alex 2026-12-27: "No quiet day emails." |
| 5 | Which visits get a story? | Human visits (the recorder's own test), job applications first. Bots and link scanners are one line with a count. | Same meaning of "human" as visit-tracking decision 5 |
