# Tasks — `aliases-and-resume-ref`

<!-- Generated from tasks.json via `ops spec sync-tasks`. Edit tasks.json, not this file. -->

- [x] **T-01**: alex.garden defaults to print and /portfolio serves the plain homepage (`status=verified | role=implementer | sha=2e462b9e61 | worker=w-6c5e2f77`)
  - spec_refs: product/spec.md#portfolio-aliases
  - allow_paths: app/layout.tsx, app/portfolio/**, components/print/**, components/content/mobileVideoEntry.tsx, components/content/casePoster.tsx, next.config.ts, STATE.md
- [x] **T-02**: Newly exported resume PDFs get the company's ref on their portfolio links (`status=verified | role=implementer | sha=13d7b0446c | verification=reconciled | worker=w-a004bb24`)
  - spec_refs: product/spec.md#automatic-resume-tagging
  - allow_paths: scripts/resume-ref/**
