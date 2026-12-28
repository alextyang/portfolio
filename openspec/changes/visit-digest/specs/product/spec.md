## ADDED Requirements

### Requirement: Daily visit digest
Once a day at 21:00 Pacific, when there were human visits, Alex SHALL receive one email that tells every human visit since the previous email as a short
story in plain sentences: company when known, place, device, pages in order, reading time, clicks, and a link to its
replay on the private dashboard. Visits from job applications SHALL come first and automated visits only as a count.
A day without human visits SHALL send no email.

#### Scenario: A company opened the resume link
- **WHEN** someone opened `?ref=acme`, read a case study for three minutes and downloaded the resume
- **THEN** that evening's email leads with a story that names Acme, the case study, the time and the download

#### Scenario: A quiet day
- **WHEN** nobody visited, or only bots and link scanners did
- **THEN** no email is sent, and the next email doesn't mention the quiet day

### Requirement: Digest delivery
No visit SHALL be missed or told twice when a run fails, repeats or is late. Visit data SHALL go to nobody except the mail
service that delivers the email. Text supplied by visitors SHALL be shown as short plain text without links.

#### Scenario: Sending fails at nine
- **WHEN** the mail service is unavailable at 21:00
- **THEN** the job tries again later that evening and exactly one email arrives

#### Scenario: Someone posts made-up visits
- **WHEN** a stranger sends the public collector a page title or label containing HTML, links or a very long text
- **THEN** the email shows harmless short text and no link from it
