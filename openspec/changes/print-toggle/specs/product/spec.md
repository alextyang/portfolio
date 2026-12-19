## ADDED Requirements

### Requirement: Plain site by default
Every page SHALL load as the plain, unfiltered site for every visitor who has not turned print mode on, with no
request to the print asset host and no WebGL context, except the homepage poster glyph shader (next requirement).

#### Scenario: First visit
- **WHEN** a visitor opens any page with no saved choice and no `?print=` parameter
- **THEN** the page renders plain, and the server HTML carries no `data-print` attribute

### Requirement: Homepage poster glyph shader
The homepage case posters SHALL render through the original glyph shader (`GlyphImageHoverNoiseMesh`: the poster
drawn as glyph cells that resolve to the image on hover, or when centred on a phone) in plain mode only. In print mode
(live and prebaked) the glyph shader SHALL NOT run; the posters print from their poster image (Alex: "Remove glyph
shader from print mode.").

#### Scenario: Hovering a poster
- **WHEN** a visitor hovers a homepage poster in plain mode
- **THEN** the glyph cells resolve to the poster with the original reveal timing

#### Scenario: Turning print on
- **WHEN** a visitor turns print mode on from the homepage
- **THEN** no glyph canvas is drawn and both posters print from their poster image

### Requirement: Plain-mode type and tone
Weight and darkness increases and extra lines made for the print shader (heavier weights, raised opacities, darker
colours, added or solid rules, borders and outlines) SHALL apply only in print mode; plain mode SHALL use the values
and lines from before the print work (Alex: "undo the weight/darkness increases", "Remove all the extra lines").

#### Scenario: Reading a case study in plain mode
- **WHEN** a visitor reads a page in plain mode
- **THEN** its type weights, opacities and colours match the pre-print site, while print mode keeps the heavier values

### Requirement: Everything through the shader
In live print mode every visible part of a page other than media SHALL be drawn live by the print shader: text,
rules, borders, icons, arrows, controls, charts and animated figures (Alex: "just use the shader"). Screenshots and
videos MAY use pre-made print files ("The pre-made media is fine, the rest isn't"), as may the footer printer art.

#### Scenario: Scrolling a case study with print on
- **WHEN** a visitor scrolls `/case/emails` or `/case/cache` in live print mode
- **THEN** every visible non-media element, including carousel arrows, the Return arrow and the split-flap counter,
  is the shader's output, and anything that moves is reprinted while it moves

### Requirement: Plain-mode charts
In plain mode the case-study charts (Emails results graphics, Cache flowcharts) SHALL use a contemporary, sleek,
easy-to-read style with meaningful colour; print mode keeps the ink-only print graphics (Alex: "Add color to the
charts in plain mode", "re-styled back to the more contemporary, sleek style").

#### Scenario: Reading the Emails results in plain mode
- **WHEN** a visitor views the Emails results charts with print off
- **THEN** the charts read clearly in the plain style with colour separating their series, and with print on they
  print in ink

### Requirement: Stat subheaders for results charts
Each chart section in the Emails "Results" part SHALL have a short stat-led subheader like "75% less active work", in
both modes, using only figures stated in the case study.

#### Scenario: Scanning the results
- **WHEN** a visitor scans the Emails results
- **THEN** every chart section starts with a stat-led subheader

### Requirement: No overscroll bounce
Pages SHALL NOT scroll or rubber-band past their top and bottom edges (Alex: "prevent scrolling from going beyond the
boundary of the page, prevent the safari-type rubberband that breaks the layouts"), in plain and print mode.

#### Scenario: Pulling past the top in Safari
- **WHEN** a visitor scrolls past the top or bottom of a page in Safari (Mac trackpad or iPhone)
- **THEN** the page stops at its edge and the layout and print stay in place

### Requirement: Smooth transitions
Turning print mode on or off, and moving between pages, SHALL be smooth: a short crossfade or progressive reveal, never
a hard cut, blank frame or flash of unprinted content (Alex: "print and page transitions need to be smooth, not hard
cuts"; earlier: "page navigation should be seamless, shader shouldn't cut out between pages").

#### Scenario: Opening a case study with print on
- **WHEN** a visitor clicks a homepage poster with print mode on
- **THEN** the printed homepage fades into the printed case study without a frame of plain or blank page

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

### Requirement: Ink-only figures
Charts and chart-like recordings (the Web Inspector network timelines beside the Cache screen recordings, the drawn
Emails and Cache charts) SHALL show only their print in both print modes, with no colour layer over or in place of
the print. Colour stays for figures that need it (screens, photos).

#### Scenario: Watching a network timeline in print mode
- **WHEN** a visitor views a Cache recording pair in print mode
- **THEN** the network timeline stays printed in ink the whole time; only the screen recording beside it shows colour
