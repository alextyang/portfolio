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
`/etc/portfolio/visits`. Requires Python **3.10+** (standard library only), timezone
data and `psql`. The script reads `DATABASE_URL` from `visits.env` and parses
`RESEND_API_KEY`, `DIGEST_FROM`, `DIGEST_TO` from
`/etc/portfolio/secrets/visits-digest.env` as literal `NAME=value` lines, without
shell expansion or quotes. Keep both settings files mode 0600. Addresses and
credentials belong only on the server. Nothing is deployed or scheduled by
adding these files.

The scheduler should run `run-digest.sh --due` every 15 minutes and run
`run-digest.sh` when that exits 0; exit 1 means not due. The send command is a
quiet success when not due. The cutoff is 21:00 America/Los_Angeles, including
DST; a new installation waits until nine, and its first window is the preceding 24 hours. Later windows start at the
last completed window. Empty and bots-only windows advance the state after a
successful database read, without sending mail or reading mail settings.
The next email does not mention those quiet windows. Run previews with
`run-digest.sh --preview letter.html --since 2026-12-25T05:00:00Z --until 2026-12-26T05:00:00Z`:
this reads the database, prints plain text, writes HTML, needs no mail settings,
and changes no delivery state. An empty preview prints that no email would be
sent and writes no HTML. Treat a real preview as private visitor data.

The fixed SQL opens a read-only transaction. A visit is considered complete
30 minutes after its last recorded event, so activity near nine waits for the
following email. This is an inactivity rule; the collector has no explicit
visit-ended event. A private delivered-id ledger prevents a revived visit
being told twice and admits late-arriving visits from the first window onward.
It counts all visits before selecting at most 200 human visits and the first
200 events per visit; applications get priority, then attention, with cumulative
read totals counted once per page view. It tells at most 12 other visitors and
counts the rest. More than 200 application visits stops the send without
advancing state, requiring operator handling rather than silently dropping one.

An advisory file lock prevents overlapping sends. A mode-0600, atomically
written `digest-state.pending.json` freezes the letter and cutoff before POST;
retries reuse both the body and the cutoff-based idempotency key. Only a 2xx
response advances `digest-state.json` for a human-visit window; a quiet window
advances it after its successful database read. Both writes are atomic.
The multi-day coverage note appears only after a recorded send failure. Preserve both files and
the delivered-id ledger across restarts; the outbox contains private visit text.
An ambiguous pending request older than 24 hours stops for reconciliation
because the mail provider's idempotency guarantee expires. Check delivery in
the provider before recovering; do not blindly delete state and resend.
Windows are deliberately not truncated after seven days: the governing no-loss
requirement takes precedence over the design note's seven-day limit.

Verify without live services:
`python3 -m unittest discover -s services/visits -p 'test_digest.py' -v`.
All test visits are invented, and HTTP/database calls are mocked. Replay URLs
use Umami's `/websites/[websiteId]/replays/[replayId]` page with `visit_id`, and
are included only when the database has a replay for that visit.
