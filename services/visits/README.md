# Private visits dashboard

`gateway.mjs` is a dependency-free Node 22 HTTP proxy. Umami listens on
`127.0.0.1:28795`; the gateway listens on `127.0.0.1:28796`. The existing private
TLS proxy for `https://visits.lan` must point to **28796**, never the public collector.
No public listener or public DNS routing is added here.

`compose.yml` preserves the existing Umami service and adds the gateway.
`cleanup.sql` removes unsaved replay chunks and heatmaps after 180 days, then
removes whole oldest unsaved visits until replay event bytes are at most 2 GiB.
Saved visits are always retained, even if they alone exceed the cap. Run it daily
against the Umami database with `psql -v ON_ERROR_STOP=1 -f cleanup.sql`; it uses
one transaction and reports deleted row counts. Locks briefly pause collection
and saving replays while cleanup runs. It is safe to rerun.
`gateway.test.mjs` exercises a loopback fake upstream with Node's test runner.

Deploy through the registered portfolio deployment workflow: install
`gateway.mjs` at `/etc/portfolio/visits/gateway.mjs`, install this Compose file,
provision `/etc/portfolio/secrets/visits-gateway.env` through Ops, then recreate
the gateway service and update the private TLS upstream. Check `/site-panel`
with an allowed Origin and open the embedded Applications, Visits and Replays
pages on an enrolled device. Roll back by restoring the previous gateway file
and Compose version through that workflow and recreating the gateway; restore
the previous private TLS upstream if needed. Cleanup deletes cannot be rolled
back except from the existing database backups. Nothing here schedules or deploys itself.

Secrets: `UMAMI_USER`, `UMAMI_PASSWORD` in `visits-gateway.env`; existing Umami
database/app secrets remain in `visits.env`. A dedicated read-only Umami account
without 2FA or a pending password change is recommended. Password is required
at startup. Other settings: `UPSTREAM`, `PORT`, `HOST`, `PUBLIC_ORIGIN`,
`WEBSITE_ID`, `PANEL_ORIGINS` (comma or whitespace separated exact origins).
Defaults use `https://visits.lan`, the portfolio website, and the four production
portfolio origins. Keep the gateway private: Fetch Metadata is a browser
cross-origin protection, not authentication against arbitrary network clients.

Authentication is lazy, shared in memory, and retried once on upstream 401.
Only requests marked `Sec-Fetch-Site: same-origin` with no Origin or the exact
dashboard Origin are signed; inbound Authorization and cookies are stripped.
Credential-issuing routes are blocked; `/api/auth/verify` returns user details.
Bodies stream with backpressure. To bound memory, only the first 8 MiB of a
signed body can be retained for retry; an expired session on a larger upload
returns 502 after refreshing rather than replaying an incomplete write.
All API responses lose CORS headers and all proxy responses use `no-store`.
Only `/site-panel` allows CORS (and requested private-network preflight) for the
configured portfolio origins. It reports healthy only while Umami does.

Verify: `node --test services/visits/*.test.mjs`.
