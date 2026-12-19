# Tasks — `print-toggle`

<!-- Generated from tasks.json via `ops spec sync-tasks`. Edit tasks.json, not this file. -->

- [ ] **T-01**: Phase 1: plain site by default on every page (no data-print in server HTML, no atom-host probe, ?print= still opens today's print); fix plain-mode gaps (home video poster frame) (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#plain-site-by-default
  - allow_paths: app/**, components/**, public/**, STATE.md
- [ ] **T-02**: Phase 2a: Swiss-modernist outline risograph printer SVG, two or three variants shown to Alex before wiring (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#footer-printer-switch
  - allow_paths: components/content/**, docs/reports/**
- [ ] **T-03**: Phase 2b: universal site footer with the printer switch (button, aria-pressed, label, animation, reduced motion), saved choice and ?print=on|off; switch turns on today's print until T-04 (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#footer-printer-switch
  - allow_paths: app/**, components/**, STATE.md
- [ ] **T-04**: Phase 3: simple live shader print mode (one main-thread context, print each element once, live video planes, frosted panel), compared side by side with a local 2fb9a20 build (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#simple-live-shader-print-mode
  - allow_paths: components/**, app/**, STATE.md, docs/reports/**
- [ ] **T-05**: Phase 4: measure the print mode budget on Mac Safari/Chrome and a phone; pre-bake only rows that miss it (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#measured-pre-baking
  - allow_paths: scripts/**, components/**, docs/reports/**, STATE.md
- [ ] **T-06**: Phase 5: retire the zero-WebGL pre-render system (atoms, CSS halftone tiles, native plates, pre-printed videos, worker, width snapping); update STATE.md; asset-server files kept pending approval (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#simple-live-shader-print-mode, product/spec.md#measured-pre-baking
  - allow_paths: scripts/**, components/**, app/**, content/**, package.json, STATE.md, docs/**
