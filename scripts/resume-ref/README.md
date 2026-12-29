# Resume ref tagger

`run.sh` scans top-level, non-hidden resume PDFs in Downloads and exits after
no new exports remain. It rescans after handling a batch to catch exports that
arrived during processing. Its first scan records existing PDFs without changing them. Run it
once before enabling the Downloads watcher so the first new export is eligible.
Later scans handle new or overwritten exports, using the company in the newest
resume docx across Downloads and `~/Write/Resumes`. Word's `~$` lock files are
ignored. A nameless newest docx prevents tagging; it never falls back to an older
company. That PDF retries when it or the newest docx changes. Working words
(including numbered versions such as final2) are trimmed only from the edges of
the company name. A leading company word “New” survives, including New Relic
and New.Co & Sons; working words inside company names survive too.

Only HTTP(S) link annotations to alexya.ng or alex.garden (including www) change.
Landing links (empty path, `/`, `/portfolio`, `/Portfolio`, or an earlier short
code) become `https://HOST/SEGMENT/X`; exported host spelling, other query
parameters and fragments survive, and old `ref` parameters are removed.
Other site pages keep the existing `?ref=COMPANY` behavior. The visible PDF
label and extracted text never change. Subdomains, email and
other links stay unchanged. A notification reports the company or why tagging
was skipped. Signed and encrypted PDFs are left untouched.

The script waits for a second of stable file size/mtime and a parseable PDF,
with a 30-second limit. It builds and reopens the update in memory, checking page
count, extracted text, all link URIs and the original-byte prefix before writing.
It updates the same inode, preserving xattrs and creation time, and attempts to
restore the original bytes if a write fails. A final file identity/content check
rejects an export changed during processing. State records the post-write
mtime/size, so the watcher's response to our own write is a no-op. A separate
nonblocking lock prevents overlapping invocations.

## Build and run

```sh
./build.sh
./run.sh
/usr/bin/python3 -m unittest discover -s scripts/resume-ref -v  # from repo root
```

`build.sh` uses `/usr/bin/python3 -m pip install --target ... -r requirements.txt`
in a fresh temporary directory beside the script, then swaps in the new vendor
directory. Failed builds preserve the previous vendor directory; successful
builds remove stale packages. `RESUME_REF_BUILD_PYTHON` can override the build
interpreter. Re-run the build after changing the pinned dependencies, then copy
the entire directory, **including ignored vendor/**, to the service's install
directory. Only building requires network access. `run.sh` resolves its own
location and uses `/usr/bin/python3` (Python 3.9 compatible); execution needs
neither uv, a cache, a particular working directory nor an expanded PATH.
An unchanged scan does not import pypdf.

Private `state.json` adds `referrals: {code: {name, registered}}`. One code is
reused per host/name, allocating `portfolio/a–z`, `A–Z`, `0–9`, then `Portfolio/`
in the same order, then two-character codes. `www` shares its host's allocation.
Choices are saved before writing the PDF. Missing referral state first fetches
the server list; if unavailable, PDFs stay unchanged and retry next invocation.
After writing, registration failures remain pending and retry at every run,
even without a new PDF. Conflicts import the server list and retag with another
code. Notifications include the name and code. Never commit real state or names.
The default registration command uses the absolute `ops` executable found on
PATH (also checking `/opt/homebrew/bin` and `/usr/local/bin` for launchd), then
`run --as ubuntu@oracle -- /etc/portfolio/visits/referral.sh set CODE`, with
one validated name line on stdin. The server passes it to psql through a temporary
environment variable. Registration and notification names never enter argv;
success logs contain only counts and public codes. Notifications and private state
retain the name. A saved tagged signature is a completed write after interruption;
conflict repairs use the settled PDF signature and the latest export's docx.

The pinned pypdf incremental writer uses a small `_write_increment` override to
preserve the newest source cross-reference format: a traditional table for
classic and hybrid inputs, or an XRef stream (including its own entry) for pure
XRef-stream inputs. This retains annotations inside compressed object streams
in PDFKit while avoiding Quartz repair warnings on classic exports. The
override preserves the complete original PDF as a prefix and appends only
modified objects and a new trailer. Tests build compressed-object fixtures and
check classic, stream and hybrid URLs in macOS PDFKit through JXA (skipped only
when macOS/JXA/PDFKit is unavailable). Recheck real
Quartz/Word exports and rendering when changing the pypdf pin.

## Flags

- `--file PATH`: handle one existing PDF immediately, bypassing first-scan seeding.
- `--dry-run`: report only; no PDF, state, lock creation or notifications.
- `--registration-command COMMAND`: override the command prefix for scratch tests.
- `--registration-timeout SECONDS`: per-command limit (default 20).
- `--no-notify`: suppress macOS notifications.
- `--downloads PATH`: override Downloads (PDFs and docx files, top level).
- `--docx-dir PATH`: override the additional docx folder; repeat for multiple
  folders. Without this flag it is `~/Write/Resumes`. Downloads is always searched.
- `--state PATH`: override `~/Library/Application Support/portfolio-resume-ref/state.json`.
  The lock lives beside it as `state.json.lock`.
- `--timeout SECONDS`, `--stable-seconds SECONDS`: override export wait limits for tests.

An explicit `--file` invocation also creates state if missing. It handles that
file immediately and records `seeded: false`; the first subsequent folder
scan seeds old Downloads PDFs while keeping existing handled entries. Folder
scans record `seeded: true`. Missing flags are treated as unseeded; this tool
has no installed state requiring migration. Parent directories are canonicalised
without following a symlink at the PDF itself, which remains refused. For a preview before installation, combine `--file` and `--dry-run`.
Exports still growing at the timeout and transient write errors retry on the
next invocation. A settled but unreadable PDF is recorded as pending after the
timeout, preventing repeated waits and notifications until its signature
changes (a newest-docx change also allows retry). Deterministic skips are
remembered separately from handled files to avoid repeat notifications
until the PDF or newest docx changes. Corrupt state fails closed without edits;
removing state deliberately starts a new baseline scan.

## Switch off

Stop the registered Downloads watcher with `ops stop NAME`, using the service
name assigned during installation. This directory never installs or loads a
launchd job itself. To suppress only notifications, add `--no-notify` to its
registered command. Keep state when stopping/restarting so old exports remain
untouched.

## Update the MacBook service

Install the server migration first (see `services/visits/README.md`). From the
reviewed checkout, build the vendor folder, then use the existing service:

```sh
./scripts/resume-ref/build.sh
ops stop com.alexyang.portfolio.resume-ref
ops register service com.alexyang.portfolio.resume-ref --from scripts/resume-ref --trigger path:/Users/alexyang/Downloads --permission full-disk --project portfolio
ops start com.alexyang.portfolio.resume-ref
```

The install source must include ignored `vendor/`. Preserve the existing
`~/Library/Application Support/portfolio-resume-ref/state.json` and its lock;
do not seed again or run a test against real Downloads. Registration refreshes
the service's installed files; no manual plist edits are needed. To test, use
`--file`, `--downloads`, `--docx-dir`, `--state` and `--registration-command`
against scratch copies. The unittest suite does this without contacting Oracle.
