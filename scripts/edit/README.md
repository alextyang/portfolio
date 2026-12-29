# Editable Portfolio Mirror

Runs a private, live-styled editable mirror of the site on `127.0.0.1` without adding any code or API routes to the public build.

## Build and run

```bash
# 1. Build the edit mirror into its own distDir (leaves .next untouched)
NEXT_PUBLIC_EDIT=1 \
NEXT_PUBLIC_EDIT_COMMIT=$(git rev-parse HEAD) \
NEXT_DIST_DIR=.next-edit-a \
npm run build

# 2. Start the local server (store data outside the repo)
PORT=4321 \
EDIT_DATA_DIR="$HOME/.local/share/portfolio-edit" \
EDIT_ORIGIN="https://portfolio.lan" \
node scripts/edit/server.mjs
```

Writes to `/__edit/*` are accepted only when `Origin` is `http://localhost:$PORT`, `http://127.0.0.1:$PORT`, or `EDIT_ORIGIN`.

Set `EDIT_AUTO_UPDATE=1` to update the checkout in place on startup and at most every 10 minutes while in use: skips if tracked files are modified, runs `git fetch origin main` and `git checkout --detach origin/main`, runs `npm ci` when the lockfile differs from the last successful install (or there is no install marker), builds into whichever of `.next-edit-a` or `.next-edit-b` is not in use, switches over cleanly, and records the active build in `current.json`. On first start with no usable build, the server responds with a plain self-reloading `"Preparing the editor…"` page until the build is ready.

## Data files (`$EDIT_DATA_DIR`)

- `edits.json` — current saved edits and deletion tombstones, written atomically. If unreadable or invalid, the server refuses writes rather than overwriting it.
- `history.jsonl` — append-only log of every saved change for recovery.
- `current.json` — active `{ commit, distDir }` written after a successful switch so restarts serve immediately without rebuilding.

## Applying edits back to source

```bash
# Dry run
node scripts/edit/apply.mjs --edits "$EDIT_DATA_DIR/edits.json" --check

# Write changes into the current checkout
node scripts/edit/apply.mjs --edits "$EDIT_DATA_DIR/edits.json"
```

Case-study body and caption edits are applied by exact offsets in `content/<slug>/content.tsx`, leaving `FIGURE` declarations, comments, and blank lines untouched. Hard line breaks in case-study markdown use `<br>` (rendered by the public site via `rehype-raw` across paragraphs, list items, quotes, headings, and `SplitHeading`). Other edits match uniquely via TypeScript AST context detection (double-quoted strings, single-quoted strings, template literals, JSX text, JSX attributes), encode for that context, skip anything ambiguous or undetermined, and parse every modified file with TypeScript afterward (restoring it if any new syntax error appears).

## Line breaks and paragraphs

- **Shift+Return** inserts a line break (`<br>` in case-study markdown; `\n` in fields) everywhere except buttons, tabs, one-word links, and similar controls. Two consecutive Shift+Returns in a standalone `<p>`/`<li>` field promote immediately into a new sibling paragraph or list item. Literally typed `<br>`, `&#10;`, and `\n` are escaped on save so they stay literal text rather than turning into breaks.
- **Return** starts a new paragraph or list item in case-study bodies and standalone `<p>`/`<li>` fields (home intro paragraphs, Resume and Contact paragraphs and list items; Backspace at the start joins them again and Return in an emptied one removes it), inserts a paragraph gap (`\n\n`) inside captions, subtitles, and popups (`<abbr>` tooltips and printer notes), and ends editing in headings, names, labels, rotating phrases, buttons, and links.
- When applying back to source, `apply.mjs` writes `<br />` for JSX line breaks, repeats the enclosing `<p>` or `<li>` (preserving attributes minus `key`/`id` and dropping `mt-0!`/`mt-0` on continuation elements) for `\n\n` in standalone JSX paragraphs and list items, removes an emptied standalone `<p>` or `<li>` when siblings remain, writes `\n` in string literals and `FIGURE` captions (displayed via `white-space: pre-line` or `<br />` in `WritingText`), and recognizes both forms as already applied on re-run and upstream reconciliation.

## Comments and the agent CLI

Comments are saved even when publishing and waking are not configured. `comments.json`
is an atomic, revisioned store; resolved comments remain in it. An unreadable file blocks
comment writes. `comments-history.jsonl` keeps every change, including resolutions and
deletions. Messages have a 5,000 character limit; selections have at most 200 anchors.
All write endpoints require an allowed Origin and an `application/json` body.

```bash
export EDIT_URL=http://127.0.0.1:4321
# Optional when using a reverse proxy:
export EDIT_ORIGIN=https://portfolio.lan
node scripts/edit/comments.mjs list
node scripts/edit/comments.mjs list --all --json
node scripts/edit/comments.mjs show COMMENT_ID
node scripts/edit/comments.mjs start COMMENT_ID ANOTHER_ID
node scripts/edit/comments.mjs text COMMENT_ID --anchor 0 --value-file replacement.txt
node scripts/edit/comments.mjs reply COMMENT_ID --done --text-file reply.txt
node scripts/edit/comments.mjs reply COMMENT_ID --question --text-file question.txt
node scripts/edit/comments.mjs update
```

Every command supports `--json` and `--origin URL`. Refusals exit nonzero. `text`
writes a regular pending edit using the anchor's BlockRef and the current live edit
as its base. If the text changed since the comment it refuses; `--force` permits
replacement and prints the previous text. Anchor indices start at zero. `show`
includes complete block records. `update` waits for the build to finish and reports
a failure without replacing the working build.

Set `EDIT_WAKE_CMD` to an executable path. It receives one JSON object on stdin,
never in arguments: `{ reason, comments: [ids], message, detail? }`. Diagnostic detail is separate from the owner-facing message. Reasons are `comment`,
`publish-failed`, and `draft-conflict`. Comment creation and owner replies collect
for four seconds. A successful delivery stays outstanding until the agent runs
`list`; ordinary browser reads do not acknowledge it. The list and acknowledgement
are one atomic server operation. A later owner comment can then wake the agent
again. Delivery failures retry after 10 seconds, 30 seconds, two minutes, then
10 minutes repeatedly. `wake.json` retains the queue, errors and retry timing across
restarts. On restart an outstanding delivery is replayed once when it is at least
30 minutes old. `/__edit/health` exposes `wakeError` and comment store errors.

Agent-only HTTP additions (same Origin checks as all other writes):

- `POST /__edit/comments/list` with `{ all?: boolean }` returns and acknowledges
  the listed snapshot. `GET /__edit/comments` never acknowledges a wake.
- `GET /__edit/comments/:id` returns `{ comment }`, including resolved comments.
- `POST /__edit/comments/:id/text` with `{ anchor, value, force?: boolean }` checks
  the anchor and writes a normal text edit atomically on the server.
- `state` includes optional `updateError` so the CLI can distinguish an unchanged
  successful build from an update refusal or build failure.

Paragraphs and fields emptied to `value: ""` remain ordinary pending changes. Publishing may
remove a whole JSX paragraph or blank a string/JSX field in place; a trusted restoration record in `publish.json`
preserves its source and surroundings for a later undo. A changed surrounding
context or missing restoration record refuses the restoration rather than guessing. Published paragraph splits
and line breaks remain one block for agent replies and subsequent edits.
Reconciliation reports carry `reason: "applied-upstream"`; owner undo and fresh
typing clear it, so a reversal remains a new pending change.

## Drafts and publishing

Set both `EDIT_DRAFT_BRANCH` and `EDIT_DRAFT_DIR` to a branch and its existing clean
checkout. The server serves builds from that checkout; it merges `origin/main`
there before checking a new target. With no unique draft commits this is a fast
forward. With unique commits it serves their merged head. A conflict is aborted,
keeps the working build and wakes the agent. Dirty checkouts are left alone and show “Claude is still working on a change. Try again when it's done.” The server journals its merges in `draft-merge.json` before starting them. On restart it aborts only an interrupted merge whose starting head and merge target match that journal; a completed matching merge is recorded. Other merges are left alone and wake the agent once. `POST /__edit/update` checks immediately; the existing activity-based
10 minute schedule still applies. Builds still alternate between two directories
and switch only after a successful build and HTTP readiness check.

Publishing requires `EDIT_DRAFT_BRANCH`, `EDIT_DRAFT_DIR` and `EDIT_PUBLISH_CMD`.
Without them `POST /__edit/publish` returns 501 with a readable message.
`EDIT_PUBLISH_CMD` is an executable path, launched without a shell in the draft
checkout. Its stdin is `{ sha, branch, dir }`; it must publish exactly that commit
through the owner's route and return zero, or write a readable failure to stderr
and return nonzero. If stderr begins with `OWNER: `, its first line (without that prefix) is the owner-facing refusal; all remaining output is diagnostic `detail`. The editor itself never pushes to the public remote.

The review popup selects exact text keys/revisions and the complete list of non-merge draft commits. `GET /__edit/pending` also returns `head`; `POST /__edit/publish` must send that same `head` along with `text` and `design`. A different head returns 409 `changed`, even if the commit list looks identical. The server refuses changed selections and overlapping publishes. It fetches
and merges main, checks the design list again, applies only the selected text with
`applyEdits({ keys })`, verifies every selected item, runs TypeScript, and makes one
`Update portfolio text` commit listing the pages. A private index constructs exactly the reviewed parent plus the selected file changes; a compare-and-swap branch update refuses a concurrent commit. The pipeline may incorporate its own merge of main, but never another unreviewed draft commit. Design-only publishing makes no
new commit. Optional `EDIT_COMMIT_TRAILERS` is appended to text commit messages.
A text apply or check failure restores only transaction files and leaves edits
pending. A publishing command failure removes its text commit when the commit did
not reach main. Files edited independently after a crash are left untouched.

The publish command runs under a detached supervisor, with its PID, process start
time, deadline and result file saved in `publish.json` before it may start. A server
shutdown leaves it running. Restart recovery waits for that exact process group
before checking the remote or rolling back. Reused PIDs are ignored. After 10
minutes the complete process group is killed and confirmed stopped before rollback.

After the command succeeds the server fetches and verifies that `origin/main`
contains the selected SHA, marks `state.publish.pushed: true`, and starts its own
build update. Deployment status is checked every 10 seconds for up to 10 minutes:

- Prefer `EDIT_DEPLOY_STATUS_CMD`, an executable receiving `{ sha }` on stdin and
  printing one word: `pending`, `success`, `failure`, or `error`.
- Otherwise use `EDIT_DEPLOY_STATUS_URL`, replacing `{sha}` in the URL. It must
  return public JSON with `state` using the same values.

Commands run without a shell and stdout is limited to 4 KB. A deployment failure or
timeout after a confirmed push reports that the changes are saved but have not gone
live. It wakes the agent and never rolls back main. An unavailable remote while
confirming a push keeps the transaction safe and retries confirmation.
Owner-facing failures are plain `message` text; command output and technical causes
are in optional `detail` and the wake payload. HTTP errors also include `message`
and `detail` while preserving the `error: "changed"` selection-refusal code.
Update failures expose `updateError` and optional `updateDetail` in `state`.

`publish.json` records the phase, selected revisions, transaction files, commit and
published key/revision/SHA markers. Restart recovery checks Git to resume deployment
following a push, or restores an interrupted pre-push text transaction. Published
revisions leave the pending list immediately while remaining in the edits overlay
until the served build contains the published commit, at which point the server
clears matching revisions as `applied-upstream` (including blank values and hashed
ids) before pages read them. Later typing is
its own pending revision and is rebased on the published text, including typing
from a browser still showing the previous build. An owner undo from that old build becomes a pending reversal of the published text rather than disappearing as a tombstone, while dismissing an unplaced edit carries `reason: "dismissed"` so it stays deleted and never creates a reversal. Automatic reconciliation remains a deletion: `/__edit/report` tags it on the server; any automatic deletion sent through `/__edit/edits` must carry `reason: "applied-upstream"`. Owner undo/delete writes must omit or clear that reason. Pending text is ordered by page
and position, labelled by its nearest case-study heading or text kind, and checked
by a dry run; records whose value already equals source are omitted. Source parsing is shared by checkout contents; a saved edit only recomputes its own dry run. The last successfully installed lockfile hash is stored per checkout in the data folder, and changes only after a successful `npm ci`. Owners may resolve a comment from any state, including a stalled `working` state; deleting still requires an unclaimed open comment.

Run the server/CLI/Git integration suite (local bare origins and stub executables;
text/design combinations and the 13 review regressions run in parallel):

```bash
node --experimental-strip-types --test "components/edit/*.test.ts" "scripts/edit/*.test.mjs"
```
