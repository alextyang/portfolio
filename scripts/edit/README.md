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

Set `EDIT_AUTO_UPDATE=1` to update the checkout in place on startup and at most every 10 minutes while in use: skips if tracked files are modified, runs `git fetch origin main` and `git checkout --detach origin/main`, runs `npm ci` only when `package-lock.json` changes, builds into whichever of `.next-edit-a` or `.next-edit-b` is not in use, switches over cleanly, and records the active build in `current.json`. On first start with no usable build, the server responds with a plain self-reloading `"Preparing the editor…"` page until the build is ready.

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
