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

## Daily visit letter

Install `digest.py`, `digest.sql` and executable `run-digest.sh` together in
`/etc/portfolio/visits`, with Python 3.10+, timezone data, `psql`, and the hub's
`ops` command. Run as `ubuntu` on Oracle. Only the database's `DATABASE_URL`
in `/etc/portfolio/secrets/visits.env` is needed (0600); the assistant hub fixes
the recipient and handles its own credentials. This repository installs nothing.

Check `run-digest.sh --due` every 15 minutes; exit 0 means run `run-digest.sh`,
exit 1 means not due. The cutoff is 21:00 America/Los_Angeles, including DST.
A new installation waits until nine and starts with the preceding 24 hours.
Quiet and bots-only windows advance state after a successful read without mail.
The read-only SQL considers visits complete after 30 minutes of inactivity,
keeps their page order and cumulative reading times, and returns at most 40
application stories and 12 others, by attention. All remaining visits are counted
and marked as told. If necessary fewer stories keep text plus HTML within 200 KiB.
The delivered-id ledger catches late arrivals and prevents repeat stories.

The hub adapter invokes `ops personal self-email portfolio-visits --key
portfolio-visits-YYYY-MM-DD --subject TEXT --text-file PATH --html-file PATH --json`
without a shell; the key uses the window end's UTC date. Bodies live briefly in
0600 files inside a fresh 0700 directory, removed even on failure. Timeout: 180s.
A file lock serializes runs. Preserve the private, atomically written
`digest-state.json` and `digest-state.pending.json` across restarts.

The adapter parses only the JSON `status`, regardless of exit code. `sent` and
`already_sent` commit the window. `not_sent` retries the same key while its UTC
date is valid, then rebuilds from the old start. `unclear`, `unavailable`, and
unparsable replies after command startup keep the same letter and key at any
age; the hub settles old keys. `expired_not_sent` and `key_out_of_window` rebuild
under the newest cutoff immediately. `refused` waits for the next cutoff before
rebuilding. A crash during submission counts as unclear. No manual reconciliation
is needed. At most one rebuilt submission is attempted per scheduled invocation.
Hub output and private letter content are never logged.

`run-digest.sh --preview letter.html --since 2026-12-25T05:00:00Z --until 2026-12-26T05:00:00Z`
reads the database, writes HTML and prints plain text without sending or changing
state. A quiet preview prints that no email would be sent and creates no HTML.
Treat real previews and the outbox as private visitor data. Replay links need
Alex's own network. Windows retain visits even after delays longer than seven days.

Verify: `python3 -m unittest discover -s services/visits -p 'test_digest.py' -v`.
Tests use invented visits, a fake hub executable, and no live database or delivery.
