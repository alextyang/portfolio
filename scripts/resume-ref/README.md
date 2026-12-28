# Resume ref tagger

`run.sh` makes one pass over top-level, non-hidden resume PDFs in Downloads,
then exits. Its first scan records existing PDFs without changing them. Run it
once before enabling the Downloads watcher so the first new export is eligible.
Later scans handle new or overwritten exports, using the company in the newest
resume docx across Downloads and `~/Write/Resumes`. Word's `~$` lock files are
ignored. A nameless newest docx prevents tagging; it never falls back to an older
company. That PDF retries when it or the newest docx changes.

Only HTTP(S) link annotations to alexya.ng or alex.garden (including www) change.
Other query parameters keep their original encoding and order; paths and
fragments survive. Existing ref parameters are replaced. Subdomains, email and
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

`build.sh` uses `/usr/bin/python3 -m pip install --upgrade --target vendor -r
requirements.txt`. Re-run it after changing the pinned dependencies, then copy
the entire directory, **including ignored vendor/**, to the service's install
directory. Only building requires network access. `run.sh` resolves its own
location and uses `/usr/bin/python3` (Python 3.9 compatible); execution needs
neither uv, a cache, a particular working directory nor an expanded PATH.
An unchanged scan does not import pypdf.

The pinned pypdf incremental writer uses a small `_write_increment` override to
emit a traditional xref table. Its default xref stream caused Quartz repair
warnings on both real exports. The override preserves the complete original PDF
as a prefix and appends only modified objects and a new trailer. Recheck real
Quartz/Word exports and rendering when changing the pypdf pin.

## Flags

- `--file PATH`: handle one existing PDF immediately, bypassing first-scan seeding.
- `--dry-run`: report only; no PDF, state, lock creation or notifications.
- `--no-notify`: suppress macOS notifications.
- `--downloads PATH`: override Downloads (PDFs and docx files, top level).
- `--docx-dir PATH`: override the additional docx folder; repeat for multiple
  folders. Without this flag it is `~/Write/Resumes`. Downloads is always searched.
- `--state PATH`: override `~/Library/Application Support/portfolio-resume-ref/state.json`.
  The lock lives beside it as `state.json.lock`.
- `--timeout SECONDS`, `--stable-seconds SECONDS`: override export wait limits for tests.

An explicit `--file` invocation also creates state if missing. It handles that
file immediately; normal first-scan seeding applies only to a run without
`--file`. For a preview before installation, combine `--file` and `--dry-run`.
Transient parse/write errors are retried on the next invocation. Deterministic
skips are remembered separately from handled files to avoid repeat notifications
until the PDF or newest docx changes. Corrupt state fails closed without edits;
removing state deliberately starts a new baseline scan.

## Switch off

Stop the registered Downloads watcher with `ops stop NAME`, using the service
name assigned during installation. This directory never installs or loads a
launchd job itself. To suppress only notifications, add `--no-notify` to its
registered command. Keep state when stopping/restarting so old exports remain
untouched.
