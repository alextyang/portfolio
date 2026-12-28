# Private visits dashboard

Two registered services run as separate Compose projects: `portfolio-visits`
(`compose.yml`, Umami on `127.0.0.1:28795`) and `portfolio-visits-gateway`
(`gateway.compose.yml`, Node 22 gateway on `127.0.0.1:28796`). The private TLS
site `https://visits.lan` points at **28796**. Keep this dashboard private.
The public address is https://visits.alexya.ng (Cloudflare in front, Caddy on Oracle), which answers only `/api/send` and `/api/record`, with a 1 MB body limit.
Cloudflare's visitor location headers (a zone setting) supply the country, region and city.

`gateway.mjs` signs same-origin API requests on the server, blocks credential
issuance, and allows embedding by the four portfolio origins. Signed bodies
are buffered up to 1 MiB (413 above it) and retried once after a 401. Responses
and unsigned requests stream. Hashed Next.js assets retain upstream caching;
everything else uses `no-store`. Only `/site-panel` permits cross-origin reads.
`gateway.test.mjs` tests these boundaries against a loopback fake upstream. All gateway responses use `Referrer-Policy: no-referrer` so replay images can load through Cloudflare hotlink protection; signing checks use only `Sec-Fetch-Site` and `Origin`.

Deploy a gateway code change by replacing `/etc/portfolio/visits/gateway.mjs`
**in place** (preserve the bind-mounted inode), then, on Oracle as `ubuntu`, run
`ops start portfolio-visits-gateway --restart`. Roll back by restoring the
previous file contents in place and running the same restart. Check the panel
and embedded dashboard on an enrolled device. This repository does not deploy itself.

Secrets: `UMAMI_USER`, `UMAMI_PASSWORD` in
`/etc/portfolio/secrets/visits-gateway.env`; existing Umami secrets remain in
`visits.env`. Password is mandatory. Other gateway settings: `UPSTREAM`, `HOST`,
`PORT`, `PUBLIC_ORIGIN`, `WEBSITE_ID`, `PANEL_ORIGINS` (comma/whitespace separated).
Use an Umami account without 2FA or a pending password change.

`cleanup.sql` runs in one transaction, reports removed rows, and is safe to
rerun: unsaved replay chunks and heatmaps expire after 180 days, then oldest
unsaved visits are removed whole to cap replay event bytes at 2 GiB. Saved
visits are always retained, even above the cap. Run daily against Umami with
`psql -v ON_ERROR_STOP=1 -f cleanup.sql`; locks briefly pause writes. Restoring
deleted data requires the existing database backups.
Run `run-cleanup.sh` daily on Oracle as `ubuntu` from `/etc/portfolio/visits`; it reads only `DATABASE_URL` from `visits.env` and passes the password via `PGPASSWORD`.

Verify: `node --test services/visits/*.test.mjs`.
