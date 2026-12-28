# Design: visit-tracking

## Architecture & Boundaries
- **Collector:** Umami 3.5.1 on Oracle, `127.0.0.1:28795`. The public host `visits.alexya.ng` exposes only `/api/send`
  and `/api/record`. The site sends to it with its own code in `components/analytics/`; no third-party script is loaded.
- **Company credit:** `?ref=` is normalized to `[a-z0-9-]`, remembered on the device for 90 days, and sent as the
  Umami tag of every request plus an `application` session property. It is never sent as a visitor identity, which
  would merge several people from one company.
- **Replay:** rrweb records the page from load into memory and nothing is sent until the visit counts as human. Print
  mode draws on a canvas that rrweb cannot see, so print attributes are removed from the recording and a replay shows
  the plain page. Sent in Umami's own chunk format, so its player, session pages and heatmaps work unchanged.
- **Dashboard server:** `services/visits/gateway.mjs` on Oracle, `127.0.0.1:28796`, is what `https://visits.lan` serves.
  It proxies Umami, signs in on the server side for same-origin requests only, and is the only part that allows
  embedding, by the four production origins. It is never published.
- **Panel:** `components/dev/`. A tiny gate reads the device flag. Only an enrolled device downloads the panel or contacts
  `.lan`, because a `.lan` request would show other visitors a local-network prompt. The panel appears only when
  `https://visits.lan/site-panel` answers, and it gets its page list from there.

## Shared contract
- localStorage `visits-off` = `"1"`: nothing is sent from this device. `dev-panel` = `"1"`: enrolled device.
- `?dev=on` sets both, `?dev=off` clears both, `?track=off|on` sets only the first.
- `GET https://visits.lan/site-panel` returns `{"pages":[{"id","label","url"}]}` with CORS for the four origins.

## Executable Fitness Checks
- `npm run build`, `npx tsc --noEmit -p .`
- `node --experimental-strip-types --test components/analytics/*.test.ts`
- `node --test services/visits/*.test.mjs`
