# Design: aliases-and-resume-ref

## Architecture & Boundaries
- **Aliases:** alex.garden is attached to the same Vercel project (www redirects to it). Pages stay static and
  host-independent; the inline boot script in `app/layout.tsx` and `printModeKind()` in `printMode.ts` apply the host
  default. `/portfolio` re-exports the homepage and keeps `/` as its canonical address.
- **Resume tagger:** `scripts/resume-ref/`, installed as a MacBook service that starts when `~/Downloads` changes and
  exits. It edits link targets only, in place, after checking the rebuilt PDF.
- **Shared rule:** the company ref is lowercase `[a-z0-9-]`, at most 50 characters; `visit-tracking` reads the same form.

## Executable Fitness Checks
- `npm run build`, `npx tsc --noEmit -p .`
- `python3 scripts/resume-ref/test_resume_ref.py`
