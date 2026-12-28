# Tasks — `visit-tracking`

<!-- Generated from tasks.json via `ops spec sync-tasks`. Edit tasks.json, not this file. -->

- [x] **T-01**: Visits, replays and heatmaps are recorded with their company ref (`status=verified | role=implementer | sha=c20183206f | verification=reconciled | worker=w-4a1a13c6`)
  - spec_refs: product/spec.md#application-tracking, product/spec.md#visit-replays
  - allow_paths: app/layout.tsx, app/globals.css, components/analytics/**, components/content/siteFooter.tsx, package.json, package-lock.json, STATE.md
- [x] **T-02**: The private dashboard server signs Alex in and allows embedding by the site only (`status=verified | role=implementer | sha=c20183206f | verification=reconciled | worker=w-5abe5e9f`)
  - spec_refs: product/spec.md#private-dashboard
  - allow_paths: services/visits/**
- [x] **T-03**: The live site shows the dashboard panel on Alex's devices only (`status=verified | role=implementer | sha=c20183206f | verification=reconciled | worker=w-206f9d6e`)
  - spec_refs: product/spec.md#dev-panel
  - allow_paths: app/layout.tsx, components/dev/**
