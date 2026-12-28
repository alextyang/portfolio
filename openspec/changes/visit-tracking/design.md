# Design: visit-tracking

## Architecture & Boundaries
- **Collector:** Umami 3.5.1 on Oracle. The public host exposes only `/api/send`. The site sends visits with its own
  small sender in `components/analytics/`; no third-party script loads on the page.
- **Company credit:** `?ref=` is normalized to `[a-z0-9-]`, remembered on the device for 90 days, and sent as the
  Umami tag of every request plus an `application` session property. It is never sent as a visitor identity, which
  would merge several people from one company.

## Executable Fitness Checks
- `npm run build`, `npx tsc --noEmit -p .`
- `node --experimental-strip-types --test components/analytics/*.test.ts`
