# Design: aliases-and-visits

## Architecture & Boundaries
- **Aliases:** alex.garden is attached to the same Vercel project (www redirects to it). Pages stay static and
  host-independent; the inline boot script in `app/layout.tsx` and `printModeKind()` in `printMode.ts` apply the host
  default. `/portfolio` re-exports the homepage and keeps `/` as its canonical address.
- **Collector:** Umami 3.5.1 on Oracle. The public host exposes only `/api/send`. The site sends visits with its own
  small sender in `components/analytics/`; no third-party script loads on the page.
- **Company credit:** `?ref=` is normalized to `[a-z0-9-]`, remembered on the device for 90 days, and sent as the
  Umami tag of every request plus an `application` session property. It is never sent as a visitor identity, which
  would merge several people from one company.
- **Resume tagger:** `scripts/resume-ref/`, installed as a MacBook service that starts when `~/Downloads` changes and
  exits. It edits link targets only, in place, after checking the rebuilt PDF.

## Executable Fitness Checks
- `npm run build`, `npx tsc --noEmit -p .`
- `node --experimental-strip-types --test components/analytics/*.test.ts`
- `python3 scripts/resume-ref/test_resume_ref.py`
