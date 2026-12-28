## ADDED Requirements

### Requirement: Portfolio aliases
`https://alex.garden` SHALL serve the portfolio with print mode on by default, and `https://alexya.ng/portfolio` SHALL
serve the homepage with print mode off by default. Both SHALL keep their own address, and an explicit `?print=` value or
the visitor's saved choice SHALL win over the default.

#### Scenario: First visit to alex.garden
- **WHEN** a visitor with no saved choice opens any page on alex.garden
- **THEN** the page is in print mode from its first paint

#### Scenario: Print switched off on alex.garden
- **WHEN** a visitor switches print mode off on alex.garden and returns later
- **THEN** the page is plain

#### Scenario: The portfolio path
- **WHEN** a visitor with no saved choice opens alexya.ng/portfolio
- **THEN** the plain homepage renders at that address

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

### Requirement: Automatic resume tagging
When a resume PDF is newly exported to the MacBook's Downloads, its links to alexya.ng and alex.garden SHALL be given
`?ref=` with the company from the most recently edited resume docx, replacing any earlier ref, with every other link and
the page itself unchanged.

#### Scenario: Exporting a resume for a company
- **WHEN** Alex exports `AlexanderYang_Resume.pdf` after editing `AlexanderYang_Resume_IDME_tailored.docx`
- **THEN** its portfolio link becomes `https://alexya.ng/?ref=idme` and a notification names the company

#### Scenario: No company in the name
- **WHEN** the most recently edited resume docx has no company in its name
- **THEN** the PDF is left unchanged and a notification says why
