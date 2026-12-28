## ADDED Requirements

### Requirement: Application tracking
Any portfolio address SHALL accept `?ref=COMPANY`, and each visit that arrives with it, or returns to that address's
site on the same device within 90 days, SHALL appear under that company in the visits dashboard with its pages, clicks,
reading time, device and place. Tracking SHALL use no cookies, SHALL NOT change the page, and SHALL send nothing when
the visitor asks not to be tracked or the collector is down.

#### Scenario: A recruiter opens the resume link
- **WHEN** a visitor opens `https://alex.garden/?ref=acme` and reads a case study
- **THEN** the dashboard shows a session tagged `acme` with both pages, the clicks and the time spent

#### Scenario: Alex checks his own link
- **WHEN** Alex opens a portfolio address in a browser where he has once opened `?track=off`
- **THEN** no visit is recorded
