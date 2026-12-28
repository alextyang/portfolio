# Tasks — `aliases-and-resume-ref`

<!-- Generated from tasks.json via `ops spec sync-tasks`. Edit tasks.json, not this file. -->

- [ ] **T-01**: alex.garden defaults to print and /portfolio serves the plain homepage (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#portfolio-aliases
  - allow_paths: app/layout.tsx, app/portfolio/**, components/print/**, components/content/mobileVideoEntry.tsx, components/content/casePoster.tsx, next.config.ts, STATE.md
- [ ] **T-02**: Newly exported resume PDFs get the company's ref on their portfolio links (`status=pending | role=implementer`)
  - spec_refs: product/spec.md#automatic-resume-tagging
  - allow_paths: scripts/resume-ref/**
