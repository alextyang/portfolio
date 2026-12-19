## ADDED Requirements

### Requirement: Plain site by default
Every page SHALL load as the plain, unfiltered site for every visitor who has not turned print mode on, with no
request to the print asset host and no WebGL context.

#### Scenario: First visit
- **WHEN** a visitor opens any page with no saved choice and no `?print=` parameter
- **THEN** the page renders plain, and the server HTML carries no `data-print` attribute

### Requirement: Footer printer switch
Every page SHALL end with a footer containing a flat side-view (2D) Swiss-modernist drawing of a risograph printer that
acts as the print mode switch. The drawing and its label SHALL be centred, with space around them and no divider or
copyright line. The drawing SHALL carry pre-baked print noise in both modes: an outline when print mode is off and a
filled drawing when print mode is on.

#### Scenario: Looking at the footer
- **WHEN** a visitor reaches the end of any page, in plain or print mode
- **THEN** they see only the centred printer drawing and its label, and the drawing already shows print grain without
  any request to the print host or any WebGL

#### Scenario: Turning print mode on
- **WHEN** the visitor clicks, taps, or presses Enter or Space on the printer
- **THEN** the printer animates (unless reduced motion is set), `aria-pressed` becomes true, the label reads
  "Print mode: on", and the site switches to print mode without reloading

#### Scenario: Device without hardware graphics
- **WHEN** hardware WebGL is unavailable
- **THEN** the switch follows decision 1 in proposal.md

### Requirement: Simple live shader print mode
Print mode SHALL print each static element once in the browser and let the browser scroll it, and SHALL print only
visible, playing videos every frame. Its look SHALL match the pre-optimization shader view.

#### Scenario: Scrolling in print mode
- **WHEN** the visitor scrolls any page in print mode
- **THEN** no unprinted strip appears and no print task blocks the main thread for more than 16 ms

### Requirement: Measured pre-baking
Pre-baked print files SHALL exist only for elements that miss the print mode budget in design.md section 5.

#### Scenario: Budget review
- **WHEN** phase 4 measurement is complete
- **THEN** every pre-baked file is justified by a recorded budget miss

### Requirement: Prebaked mode kept
The prebaked zero-WebGL print SHALL remain available as its own mode (`?print=baked`), including the new footer, and
SHALL NOT be removed by this change.

#### Scenario: Opening the prebaked mode
- **WHEN** a visitor opens any page with `?print=baked`
- **THEN** every prebaked piece loads with no fallbacks, the footer included
