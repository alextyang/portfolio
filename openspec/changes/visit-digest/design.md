# Design: visit-digest

- **Where:** Oracle, beside the visits database (`/etc/portfolio/visits/`), as `ubuntu`. Source in `services/visits/`:
  `digest.py` (Python 3.10, standard library only), `digest.sql`, `run-digest.sh`, `test_digest.py`.
- **Data:** read-only SQL over `portfolio_visits` (Umami 3.5.1) through `psql`, connection taken from `visits.env` the way
  `run-cleanup.sh` does. Human means `session_data` has `human=yes`. Company is the `application` value or the event `tag`.
- **Time:** the schedule entry checks every 15 minutes with `run-digest.sh --due`; it is due when the latest 21:00
  America/Los_Angeles is later than the last sent window's end. Sending covers the last sent end up to that 21:00, at most
  7 days back. A visit still going on at the cut-off belongs to the next email, whole.
- **Once only:** the window is saved in `state.json` after the hub reports that the mail was accepted; the send carries a stable id
  made from the window's end, so a retry can't send twice.
- **Quiet day:** a due window without human visits is saved as done without sending, once the database has been read
  successfully.
- **Mail:** through Alex's own assistant hub on Oracle, which already holds the mailbox (Alex, 2026-12-27: "Just use the
  hub"). The hub fixes the recipient; the job passes only the letter and an id for the window. No mail credential or address
  is kept in the repository or beside this job.
- **Untrusted text:** the collector is public, so every stored value is untrusted: known paths map to known titles, everything
  is escaped, shortened and stripped of control characters, and the only links are built from ids on `https://visits.lan`.
- **Floods:** a stranger can post any number of made-up visits, so the letter tells at most 40 application visits and 12
  others and counts the rest; no number of visits can stop the email.
