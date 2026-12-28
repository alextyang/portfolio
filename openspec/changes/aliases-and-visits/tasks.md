# Tasks — `aliases-and-visits`

<!-- Generated from tasks.json via `ops spec sync-tasks`. Edit tasks.json, not this file. -->

- [ ] **T-01**: alex.garden defaults to print, /portfolio defaults to plain, and visits are recorded with their company ref (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#portfolio-aliases, product/spec.md#application-tracking
  - allow_paths: app/layout.tsx, app/portfolio/**, components/analytics/**, components/print/**, components/content/mobileVideoEntry.tsx, components/content/casePoster.tsx, next.config.ts, STATE.md
- [ ] **T-02**: Newly exported resume PDFs get the company's ref on their portfolio links (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#automatic-resume-tagging
  - allow_paths: scripts/resume-ref/**
