## ADDED Requirements

### Requirement: Application tracking
Any portfolio address SHALL accept `?ref=COMPANY`, and each visit that arrives with it, or returns to that address's
site on the same device within 90 days, SHALL appear under that company in the visits dashboard with its pages, clicks,
reading time, device and place. Tracking SHALL use no cookies, SHALL NOT change the page apart from one footer notice,
and SHALL send nothing when tracking is switched off on the device or the collector is down.

#### Scenario: A recruiter opens the resume link
- **WHEN** a visitor opens `https://alex.garden/?ref=acme` and reads a case study
- **THEN** the dashboard shows a session tagged `acme` with both pages, the clicks and the time spent

#### Scenario: Alex checks his own link
- **WHEN** Alex opens a portfolio address in a browser where he has once opened `?track=off` or `?dev=on`
- **THEN** no visit is recorded

### Requirement: Visit replays
Every human visit SHALL be recorded as a replay that plays back in the dashboard and shows the page, scrolling, pointer
and clicks in both plain and print mode. Typed text SHALL be masked. Automated visits, and visitors whose browser asks
not to be tracked, SHALL NOT be replayed. The footer SHALL say that visits are recorded and offer to switch it off.

#### Scenario: Watching a print-mode visit
- **WHEN** a person scrolls and clicks through alex.garden in print mode
- **THEN** the replay shows readable text and images with the pointer, scrolling and clicks in the right places

#### Scenario: A link scanner opens the resume link
- **WHEN** an automated browser loads the page and leaves without input within 10 seconds
- **THEN** no replay is stored

### Requirement: Private dashboard
The visits dashboard SHALL be served at a `.lan` address that only Alex's devices can reach, SHALL open without a
sign-in there, and SHALL give no visitor data to requests made by other websites.

#### Scenario: Another website asks for the data
- **WHEN** a page on any other origin requests the dashboard's data from Alex's browser
- **THEN** the request is not signed in and its response cannot be read

### Requirement: Dev panel
The live site SHALL show a panel, only on Alex's enrolled devices, that embeds the dashboard and can open it as a full
page. Every other browser SHALL see no panel and SHALL make no `.lan` request.

#### Scenario: Alex opens the panel
- **WHEN** Alex opens the live site on an enrolled device and presses the panel button
- **THEN** the dashboard appears inside the page, already signed in, with a link that opens it in its own tab

#### Scenario: A visitor adds the switch
- **WHEN** someone who cannot reach the `.lan` server opens `?dev=on`
- **THEN** no panel appears
