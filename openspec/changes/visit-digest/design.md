# Design: visit-digest

- **Where:** Oracle, beside the visits database (`/etc/portfolio/visits/`), as `ubuntu`. Source in `services/visits/`:
  `digest.py` (Python 3.10, standard library only), `digest.sql`, `run-digest.sh`, `test_digest.py`.
- **Data:** read-only SQL over `portfolio_visits` (Umami 3.5.1) through `psql`, connection taken from `visits.env` the way
  `run-cleanup.sh` does. Human means `session_data` has `human=yes`. Company is the `application` value or the event `tag`.
- **Time:** the schedule entry checks every 15 minutes with `run-digest.sh --due`; it is due when the latest 21:00
  America/Los_Angeles is later than the last sent window's end. Sending covers the last sent end up to that 21:00, at most
  7 days back. A visit still going on at the cut-off belongs to the next email, whole.
- **Once only:** the window is saved in `state.json` after the mail service accepts it; the send carries an idempotency key
  made from the window's end.
- **Quiet day:** a due window without human visits is saved as done without sending, once the database has been read
  successfully.
- **Mail:** Resend's HTTP API from the already verified `alexya.ng` domain. Key, sender and recipient come from
  `/etc/portfolio/secrets/visits-digest.env` (0600), never from the repository or the command line.
- **Untrusted text:** the collector is public, so every stored value is untrusted: known paths map to known titles, everything
  is escaped, shortened and stripped of control characters, and the only links are built from ids on `https://visits.lan`.
