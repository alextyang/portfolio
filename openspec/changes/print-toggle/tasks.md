# Tasks — `print-toggle`

<!-- Generated from tasks.json via `ops spec sync-tasks`. Edit tasks.json, not this file. -->

- [ ] **T-01**: Phase 1: plain site by default on every page (no data-print in server HTML, no atom-host probe, ?print= still opens today's print); fix plain-mode gaps (home video poster frame) (`status=in_progress | role=implementer | sha=247e963fee | worker=w-78fa95ca`)
  - spec_refs: product/spec.md#plain-site-by-default
  - allow_paths: app/**, components/**, public/**, STATE.md
- [x] **T-02**: Phase 2a: Swiss-modernist outline risograph printer SVG, two or three variants shown to Alex before wiring (`status=verified | role=implementer | sha=b3e121c182 | verification=reconciled | worker=w-867e92cf`)
  - spec_refs: product/spec.md#footer-printer-switch
  - allow_paths: components/content/**, docs/reports/**
- [x] **T-03**: Phase 2b: universal site footer with the printer switch (button, aria-pressed, label, animation, reduced motion), saved choice and ?print=on|off; switch turns on today's print until T-04 (`status=verified | role=implementer | sha=bb6c8f0762 | verification=reconciled | worker=w-2122d3da`)
  - spec_refs: product/spec.md#footer-printer-switch
  - allow_paths: app/**, components/**, STATE.md
- [x] **T-04**: Phase 3: simple live shader print mode (one main-thread context, print each element once, live video planes, frosted panel), compared side by side with a local 2fb9a20 build (`status=verified | role=implementer | sha=c40578218d | verification=reconciled | worker=w-9b2127b8`)
  - spec_refs: product/spec.md#simple-live-shader-print-mode
  - allow_paths: components/**, app/**, STATE.md, docs/reports/**
- [ ] **T-05**: Phase 4: measure the live print budget on Mac Safari/Chrome and a phone; fix misses in the shader path, pre-baking media only (per Alex) (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#measured-pre-baking
  - allow_paths: scripts/**, components/**, docs/reports/**, STATE.md
- [ ] **T-06**: Phase 5: keep the prebaked mode reachable as ?print=baked (no removal, per Alex); re-bake for the footer, stage, and sweep both modes (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#prebaked-mode-kept
  - allow_paths: components/print/**, scripts/**, STATE.md, docs/reports/**
- [x] **T-07**: Footer revision (Alex): flat 2D printer drawing (variant A), outline when off and filled when on, print noise pre-baked into both, centred, no divider, no copyright line, more space (`status=verified | role=implementer | sha=c0b5ded80d | verification=reconciled | worker=w-b15f8230`)
  - spec_refs: product/spec.md#footer-printer-switch
  - allow_paths: app/**, components/**, public/footer/**, scripts/**, STATE.md, docs/reports/**
- [x] **T-08**: Ink-only figures (Alex): Web Inspector network timelines and other chart-like media show only their print in both print modes, no colour layer (`status=verified | role=implementer | sha=1e3f830bb3 | verification=reconciled | worker=w-30e9f8b5`)
  - spec_refs: product/spec.md#ink-only-figures
  - allow_paths: components/**, content/**, STATE.md
- [x] **T-09**: Homepage poster glyph shader (Alex): restore GlyphImageHoverNoiseMesh on the homepage posters in plain mode, printed live underneath the print shader in print mode (`status=verified | role=implementer | sha=5a147dcbac | verification=reconciled | worker=w-02e032a9`)
  - spec_refs: product/spec.md#homepage-poster-glyph-shader
  - allow_paths: components/**, AGENTS.md, STATE.md, docs/reports/**
- [ ] **T-10**: Glyph shader plain-only and smooth print/page transitions (Alex): no glyph in print mode; crossfade print toggle and page navigation (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#smooth-transitions, product/spec.md#homepage-poster-glyph-shader
  - allow_paths: components/**, app/layout.tsx, app/template.tsx, STATE.md, docs/reports/**, AGENTS.md
- [ ] **T-11**: Plain-mode type and tone (Alex): undo print-motivated weight/darkness increases outside print mode (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#plain-mode-type-and-tone
  - allow_paths: app/globals.css, components/**, content/**, app/**/*.tsx, STATE.md, docs/reports/**
- [ ] **T-12**: Everything but media through the shader (Alex): in live print mode every visible non-media element (text, rules, icons, arrows, controls, charts, animated figures) is drawn live by the print shader; media may keep pre-made files; no overscroll rubber-band on any page (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#everything-through-the-shader, product/spec.md#no-overscroll-bounce
  - allow_paths: components/**, content/**, app/globals.css, app/layout.tsx, STATE.md, docs/reports/**
