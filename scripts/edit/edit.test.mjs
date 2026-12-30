import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  blocksToMarkdown,
  fieldDomToText,
  findAdjacentRealBrAtCaret,
  inlineMarkdownToHtml,
  isImeComposingKeyEvent,
  isLinkOnlyParagraph,
  markdownToBlocks,
  needsTrailingSentinelOnBlock,
  normalizeMultiLine,
  parseEditSrc,
  parseStageHeading,
  planMultiBlockSelectionCollapse,
  shouldSkipFieldRegistration,
} from "../../components/edit/markdown.ts";
import { EditStore, mergeEditRecords } from "../../components/edit/store.ts";
import {
  applyEdits,
  countTsSyntaxErrors,
  escapeForTemplateLiteral,
  findContentTemplateLiteral,
} from "./apply.mjs";
import {
  applyReportToStore,
  buildAllowedOrigins,
  createEditApiHandler,
  isAllowedOrigin,
  loadEditsStrict,
  mergeStoreEdits,
  readCurrentBuild,
  selectNextDistDir,
  SLOT_A,
  SLOT_B,
  writeCurrentBuild,
} from "./server.mjs";

// Minimal DOM-like builder for testing DOM <-> Markdown round trips in Node without extra deps.
function el(tag, children = [], attrs = {}) {
  const childNodes = children.map((c) =>
    typeof c === "string" ? { nodeType: 3, textContent: c, childNodes: [] } : c,
  );
  const classNames = (attrs.class ?? "").split(/\s+/).filter(Boolean);
  return {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    textContent: childNodes.map((c) => c.textContent ?? "").join(""),
    childNodes,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    classList: { contains: (cls) => classNames.includes(cls) },
  };
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key(i) {
      return [...map.keys()][i] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    keys() {
      return [...map.keys()];
    },
  };
}

test("markdown round trip preserves paragraphs, bold, italic, code, lists, headings, abbr, and SplitHeading", () => {
  const nodes = [
    el("h1", ["Stage 2: Machine-fillable email designs"]),
    el("h2", ["Build the schedule ", el("span", ["45 minutes"], { class: "split-heading-detail" })], {
      class: "split-heading",
    }),
    el("p", [
      "Needed ",
      el("strong", ["15–25"]),
      " emails with ",
      el("em", ["live"]),
      " ",
      el("code", ["{Session Date}"]),
      " and ",
      el("span", ["QA"], { "data-edit-abbr-title": "Quality assurance review" }),
      ".",
    ]),
    el("ol", [el("li", ["First step"]), el("li", ["Second ", el("strong", ["bold"]), " step"])]),
    el("ul", [el("li", ["Bullet one"]), el("li", ["Bullet two"])]),
  ];

  const md = blocksToMarkdown(nodes);
  assert.equal(
    md,
    [
      "# Stage 2: Machine-fillable email designs",
      "## Build the schedule - 45 minutes",
      'Needed **15–25** emails with *live* `{Session Date}` and <abbr title="Quality assurance review">QA</abbr>.',
      "1. First step\n2. Second **bold** step",
      "- Bullet one\n- Bullet two",
    ].join("\n\n"),
  );

  const parsed = markdownToBlocks(md, { columns: true });
  assert.equal(parsed.length, 5);
  assert.equal(parsed[0].tag, "h1");
  assert.equal(parsed[1].tag, "h2");
  assert.equal(parsed[1].splitHeading, true);
  assert.match(parsed[1].html, /Build the schedule <span class="split-heading-detail">45 minutes<\/span>/);
  assert.match(parsed[2].html, /<strong>15–25<\/strong>/);
  assert.match(parsed[2].html, /<em>live<\/em>/);
  assert.match(parsed[2].html, /<code>\{Session Date\}<\/code>/);
  assert.match(parsed[2].html, /data-edit-abbr-title="Quality assurance review"/);
  assert.equal(parsed[3].tag, "ol");
  assert.equal(parsed[4].tag, "ul");
});

test("markdown serializer moves edge spaces outside bold, italic, and links, and normalizes non-author nbsp", () => {
  const p = el("p", [
    "mature",
    el("b", [" big "]),
    "new",
    el("i", [" italic "]),
    el("a", [" link "], { href: "https://example.com" }),
    "today\u00a0ok",
  ]);
  assert.equal(
    blocksToMarkdown([p]),
    "mature **big** new *italic* [link](https://example.com) today ok",
  );
  // Preserves nbsp when author's original had nbsp:
  assert.equal(blocksToMarkdown([el("p", ["1\u00a0hr"])], true), "1\u00a0hr");
  assert.equal(inlineMarkdownToHtml("mature **big** new library"), "mature <strong>big</strong> new library");
});

test("parseEditSrc and parseStageHeading parse valid inputs", () => {
  assert.deepEqual(parseEditSrc("emails:12:48"), { slug: "emails", start: 12, end: 48 });
  assert.equal(parseEditSrc("bad"), null);
  assert.deepEqual(parseStageHeading("Stage 2: Machine-fillable email designs", 1), {
    label: "Stage 2",
    subtitle: "Machine-fillable email designs",
  });
  assert.deepEqual(parseStageHeading("Custom stage", 0), { label: "Custom stage", subtitle: "" });
});

test("store LWW rules keep tombstones and prevent older retries from resurrecting deletions", () => {
  const base = {
    "/::h1": {
      id: "h1",
      page: "/",
      kind: "text",
      original: "Orig",
      value: "Orig",
      source: "h1",
      commit: "c1",
      updatedAt: 200,
      deleted: true,
    },
  };
  const olderUpsert = {
    "/::h1": {
      id: "h1",
      page: "/",
      kind: "text",
      original: "Orig",
      value: "Stale edit",
      source: "h1",
      commit: "c1",
      updatedAt: 100,
    },
  };
  const { merged } = mergeEditRecords(base, olderUpsert);
  assert.equal(merged["/::h1"].deleted, true);
  assert.equal(merged["/::h1"].updatedAt, 200);

  const newerUpsert = {
    "/::h1": { ...olderUpsert["/::h1"], value: "Fresh edit", updatedAt: 300 },
  };
  const { merged: merged2 } = mergeEditRecords(merged, newerUpsert);
  assert.equal(merged2["/::h1"].deleted, undefined);
  assert.equal(merged2["/::h1"].value, "Fresh edit");
});

test("EditStore uses per-tab localStorage backup keys and recovers all tabs on restart", async () => {
  const storage = makeMemoryStorage();
  const prevWindow = globalThis.window;

  let serverOnline = false;
  const serverRecords = {};

  globalThis.window = {
    localStorage: storage,
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const mockFetch = async (url, init = {}) => {
    if (!serverOnline) throw new Error("Server offline");
    if (String(url).startsWith("/__edit/edits") && (!init.method || init.method === "GET")) {
      return { ok: true, json: async () => ({ commit: "c1", edits: serverRecords }) };
    }
    if (String(url) === "/__edit/edits" && init.method === "POST") {
      const body = JSON.parse(init.body);
      const { nextEdits } = mergeStoreEdits(serverRecords, body, { activeCommit: "c1" });
      Object.assign(serverRecords, nextEdits);
      return { ok: true, json: async () => ({ ok: true, commit: "c1", edits: serverRecords }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  try {
    const tabA = new EditStore({ storage, tabId: "tab-a" });
    const tabB = new EditStore({ storage, tabId: "tab-b" });

    tabA.recordEdit({
      page: "/",
      id: "a",
      record: { id: "a", page: "/", kind: "text", original: "A0", value: "A1", source: "a", commit: "c1", updatedAt: 10 },
      skipHistory: true,
    });
    tabB.recordEdit({
      page: "/",
      id: "b",
      record: { id: "b", page: "/", kind: "text", original: "B0", value: "B1", source: "b", commit: "c1", updatedAt: 20 },
      skipHistory: true,
    });

    // Distinct per-tab keys exist simultaneously in localStorage.
    const backupKeys = storage.keys().filter((k) => k.startsWith("portfolio-edit-pending:v2:"));
    assert.equal(backupKeys.length, 2);

    // Offline flush leaves status retrying and preserves backups.
    await tabA.flushNow(mockFetch);
    await tabB.flushNow(mockFetch);
    assert.equal(tabA.getStatus(), "retrying");
    assert.equal(tabB.getStatus(), "retrying");

    // Server comes back; a fresh tab takes over BOTH keys and clears them only after server confirms.
    serverOnline = true;
    const tabC = new EditStore({ storage, tabId: "tab-c" });
    await tabC.init(mockFetch);
    await tabC.flushNow(mockFetch);

    assert.equal(serverRecords["/::a"].value, "A1");
    assert.equal(serverRecords["/::b"].value, "B1");
    assert.equal(tabC.getStatus(), "saved");
    const remainingKeys = storage.keys().filter((k) => k.startsWith("portfolio-edit-pending:v2:"));
    assert.equal(remainingKeys.length, 0);

    tabA.dispose();
    tabB.dispose();
    tabC.dispose();
  } finally {
    globalThis.window = prevWindow;
  }
});

test("server store rules: fail-closed on corrupt edits.json, atomic commit, revision-checked report, strict origin, and slot selection", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-server-test-"));
  try {
    // 1. Corrupt edits.json fails closed and is NEVER overwritten.
    const badPath = path.join(tmp, "bad-edits.json");
    const badRaw = "{ not valid json";
    fs.writeFileSync(badPath, badRaw, "utf8");
    const badLoad = loadEditsStrict(badPath);
    assert.equal(badLoad.ok, false);

    // 2. Origin allowlist (C8).
    const allowed = buildAllowedOrigins({ port: 4321, editOrigin: "https://portfolio.lan/" });
    assert.equal(isAllowedOrigin({ headers: { origin: "https://portfolio.lan", host: "127.0.0.1:4321" } }, allowed), true);
    assert.equal(isAllowedOrigin({ headers: { origin: "http://localhost:4321" } }, allowed), true);
    assert.equal(isAllowedOrigin({ headers: { origin: "http://127.0.0.1:4321" } }, allowed), true);
    assert.equal(isAllowedOrigin({ headers: { referer: "http://127.0.0.1:4321/", host: "127.0.0.1:4321" } }, allowed), false);
    assert.equal(isAllowedOrigin({ headers: { origin: "https://evil.example" } }, allowed), false);

    // 3. Revision-checked report (C3) & tombstone LWW (C6).
    const edits1 = {
      "/::x": { id: "x", page: "/", kind: "text", original: "O", value: "V2", source: "x", commit: "c1", updatedAt: 200 },
    };
    const staleReport = applyReportToStore(edits1, { dropped: [{ key: "/::x", updatedAt: 100 }] }, { activeCommit: "c2", now: 300 });
    assert.equal(staleReport.droppedKeys.length, 0);
    assert.equal(staleReport.nextEdits["/::x"].deleted, undefined);

    const exactReport = applyReportToStore(edits1, { dropped: [{ key: "/::x", updatedAt: 200 }] }, { activeCommit: "c2", now: 300 });
    assert.deepEqual(exactReport.droppedKeys, ["/::x"]);
    assert.equal(exactReport.nextEdits["/::x"].deleted, true);

    const oldRetry = mergeStoreEdits(
      exactReport.nextEdits,
      { edits: [{ id: "x", page: "/", kind: "text", original: "O", value: "Stale", source: "x", updatedAt: 250 }] },
      { activeCommit: "c2", now: 400 },
    );
    assert.equal(oldRetry.historyLines.length, 0);
    assert.equal(oldRetry.nextEdits["/::x"].deleted, true);

    // 4. HTTP test for C1 (corrupt edits.json -> 503, untouched) & C5 (failed disk write leaves memory untouched).
    let failWrites = false;
    const goodPath = path.join(tmp, "edits.json");
    const histPath = path.join(tmp, "history.jsonl");
    const badHandler = createEditApiHandler({
      editsPath: badPath,
      historyPath: histPath,
      allowedOrigins: allowed,
      getMeta: () => ({ ready: true, commit: "c1", distDir: SLOT_A, updating: false, lastFailedCommit: "" }),
    });
    const goodHandler = createEditApiHandler({
      editsPath: goodPath,
      historyPath: histPath,
      allowedOrigins: allowed,
      getMeta: () => ({ ready: true, commit: "c1", distDir: SLOT_A, updating: false, lastFailedCommit: "" }),
      saveFn: (p, data) => {
        if (failWrites) throw new Error("Simulated EIO");
        fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
      },
    });

    const srv = http.createServer((req, res) => {
      const u = new URL(req.url || "/", "http://127.0.0.1");
      if (u.searchParams.get("bad") === "1") return void badHandler(req, res, u);
      return void goodHandler(req, res, u);
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const port = srv.address().port;

    try {
      // Corrupt store returns 503 and does NOT overwrite badPath.
      const rBad = await fetch(`http://127.0.0.1:${port}/__edit/edits?bad=1`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://portfolio.lan" },
        body: JSON.stringify({ edits: [{ id: "a", page: "/", kind: "text", original: "O", value: "N", updatedAt: 10 }] }),
      });
      assert.equal(rBad.status, 503);
      assert.equal(fs.readFileSync(badPath, "utf8"), badRaw);

      // Save an edit, then fail disk write on tombstone -> memory must still have original edit!
      const rSave = await fetch(`http://127.0.0.1:${port}/__edit/edits`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://portfolio.lan" },
        body: JSON.stringify({ edits: [{ id: "a", page: "/", kind: "text", original: "O", value: "N", updatedAt: 10 }] }),
      });
      assert.equal(rSave.status, 200);

      failWrites = true;
      const rFailDel = await fetch(`http://127.0.0.1:${port}/__edit/edits`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://portfolio.lan" },
        body: JSON.stringify({ edits: [{ id: "a", page: "/", kind: "text", original: "O", value: "O", deleted: true, updatedAt: 20 }] }),
      });
      assert.equal(rFailDel.status, 500);

      const rGet = await fetch(`http://127.0.0.1:${port}/__edit/edits`);
      const snap = await rGet.json();
      assert.equal(snap.edits["/::a"].value, "N");
      assert.equal(snap.edits["/::a"].deleted, undefined);

      // Disk recovers; retry succeeds and persists tombstone.
      failWrites = false;
      const rOkDel = await fetch(`http://127.0.0.1:${port}/__edit/edits`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://portfolio.lan" },
        body: JSON.stringify({ edits: [{ id: "a", page: "/", kind: "text", original: "O", value: "O", deleted: true, updatedAt: 20 }] }),
      });
      assert.equal(rOkDel.status, 200);
      const diskAfter = JSON.parse(fs.readFileSync(goodPath, "utf8"));
      assert.equal(diskAfter.edits["/::a"].deleted, true);
    } finally {
      await new Promise((r) => srv.close(r));
    }

    // 5. Slot selection & current.json round-trip (C7).
    assert.equal(selectNextDistDir(""), SLOT_A);
    assert.equal(selectNextDistDir(SLOT_A), SLOT_B);
    // Repeated failure while SLOT_A is active keeps choosing SLOT_B (never overwrites SLOT_A!).
    assert.equal(selectNextDistDir(SLOT_A), SLOT_B);
    assert.equal(selectNextDistDir(SLOT_B), SLOT_A);

    const curPath = path.join(tmp, "current.json");
    writeCurrentBuild(curPath, { commit: "abc1234", distDir: SLOT_B });
    assert.deepEqual(readCurrentBuild(curPath), { commit: "abc1234", distDir: SLOT_B });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("apply.mjs encodes every TS/TSX context safely, skips undetermined contexts & tombstones, and validates syntax", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-apply-test-"));
  try {
    const contentDir = path.join(tmp, "content", "demo");
    const compDir = path.join(tmp, "components", "content");
    fs.mkdirSync(contentDir, { recursive: true });
    fs.mkdirSync(compDir, { recursive: true });

    const originalContentTsx = [
      "export default `First paragraph with \\`code\\` here.",
      "",
      "",
      "<!-- keep this comment -->",
      "",
      "Second paragraph to change.",
      "",
      "FIGURE (Demo figure | Original desktop caption | Original phone caption)",
      "`;",
      "",
    ].join("\n");

    const contentPath = path.join(contentDir, "content.tsx");
    fs.writeFileSync(contentPath, originalContentTsx, "utf8");

    const headerPath = path.join(compDir, "header.tsx");
    fs.writeFileSync(
      headerPath,
      [
        `// Comment only: Undetermined context text`,
        `export const PHRASE_DOUBLE = "Double quoted phrase";`,
        `export const PHRASE_SINGLE = 'Single quoted phrase';`,
        "export const PHRASE_TPL = `Template phrase`;",
        `export function Header() {`,
        `  return (`,
        `    <div title="Attr label">`,
        `      <p>Hi! I&apos;m a developer.</p>`,
        `      <h1>Alex Yang</h1>`,
        `    </div>`,
        `  );`,
        `}`,
        "",
      ].join("\n"),
      "utf8",
    );

    const dupPath = path.join(compDir, "dup.tsx");
    fs.writeFileSync(dupPath, `export const a = "Repeated label";\nexport const b = "Repeated label";\n`, "utf8");

    const tpl = findContentTemplateLiteral(originalContentTsx);
    assert.ok(tpl);
    const para2 = "Second paragraph to change.";
    const para2Start = tpl.runtime.indexOf(para2);
    const desktopCap = "Original desktop caption";
    const capStart = tpl.runtime.indexOf(desktopCap);

    const editsPath = path.join(tmp, "edits.json");
    fs.writeFileSync(
      editsPath,
      JSON.stringify({
        version: 1,
        edits: {
          "/case/demo::p2": {
            id: "p2",
            page: "/case/demo",
            kind: "case-body",
            slug: "demo",
            // Intentionally shifted offset by +5 to verify unique relocation (C9).
            start: para2Start + 5,
            end: para2Start + 5 + para2.length,
            original: para2,
            value: "Updated **second** paragraph with `inline` code.\n\nPlus a new paragraph.",
            source: `demo:${para2Start}:${para2Start + para2.length}`,
            commit: "abc123",
            updatedAt: 100,
          },
          "/case/demo::cap": {
            id: "cap",
            page: "/case/demo",
            kind: "caption",
            slug: "demo",
            start: capStart,
            end: capStart + desktopCap.length,
            original: desktopCap,
            value: "New desktop caption",
            source: `demo:${capStart}:${capStart + desktopCap.length}`,
            commit: "abc123",
            updatedAt: 101,
          },
          "/::double": {
            id: "double",
            page: "/",
            kind: "text",
            original: "Double quoted phrase",
            value: 'Say "hi" \\ path',
            source: "double",
            commit: "abc123",
            updatedAt: 102,
          },
          "/::single": {
            id: "single",
            page: "/",
            kind: "text",
            original: "Single quoted phrase",
            value: "It's a \\ path",
            source: "single",
            commit: "abc123",
            updatedAt: 103,
          },
          "/::tpl": {
            id: "tpl",
            page: "/",
            kind: "text",
            original: "Template phrase",
            value: "Use `code` and ${expr}",
            source: "tpl",
            commit: "abc123",
            updatedAt: 104,
          },
          "/::attr": {
            id: "attr",
            page: "/",
            kind: "text",
            original: "Attr label",
            value: 'A "quoted" & <safe> title',
            source: "attr",
            commit: "abc123",
            updatedAt: 105,
          },
          "/::jsx-apos": {
            id: "jsx-apos",
            page: "/",
            kind: "text",
            original: "Hi! I'm a developer.",
            value: "Hi! I'm a systems builder.",
            source: "header",
            commit: "abc123",
            updatedAt: 106,
          },
          "/::jsx-special": {
            id: "jsx-special",
            page: "/",
            kind: "text",
            original: "Alex Yang",
            value: "Alex {Yang} & <friends>",
            source: "name",
            commit: "abc123",
            updatedAt: 107,
          },
          "/::comment-only": {
            id: "comment-only",
            page: "/",
            kind: "text",
            original: "Undetermined context text",
            value: "Should not touch comments",
            source: "comment",
            commit: "abc123",
            updatedAt: 108,
          },
          "/::ambiguous": {
            id: "ambiguous",
            page: "/",
            kind: "text",
            original: "Repeated label",
            value: "Changed label",
            source: "dup",
            commit: "abc123",
            updatedAt: 109,
          },
          "/::tombstone": {
            id: "tombstone",
            page: "/",
            kind: "text",
            original: "Original phone caption",
            value: "Should be ignored",
            deleted: true,
            source: "tombstone",
            commit: "abc123",
            updatedAt: 110,
          },
        },
      }),
      "utf8",
    );

    // Dry run (--check) must not modify files.
    const dry = applyEdits({ editsPath, rootDir: tmp, check: true });
    assert.equal(dry.applied.length, 8);
    assert.equal(dry.unsure.length, 2);
    assert.equal(fs.readFileSync(contentPath, "utf8"), originalContentTsx);

    // Real apply writes valid TS/TSX with 0 syntax errors.
    const real = applyEdits({ editsPath, rootDir: tmp, check: false });
    assert.equal(real.applied.length, 8);
    assert.equal(real.unsure.length, 2);

    const updatedContent = fs.readFileSync(contentPath, "utf8");
    assert.equal(countTsSyntaxErrors(contentPath, updatedContent), 0);
    assert.ok(updatedContent.includes("First paragraph with \\`code\\` here.\n\n\n<!-- keep this comment -->"));
    assert.ok(updatedContent.includes("Updated **second** paragraph with \\`inline\\` code.\n\nPlus a new paragraph."));
    assert.ok(updatedContent.includes("FIGURE (Demo figure | New desktop caption | Original phone caption)"));

    const updatedHeader = fs.readFileSync(headerPath, "utf8");
    assert.equal(countTsSyntaxErrors(headerPath, updatedHeader), 0);
    assert.ok(updatedHeader.includes('export const PHRASE_DOUBLE = "Say \\"hi\\" \\\\ path";'));
    assert.ok(updatedHeader.includes("export const PHRASE_SINGLE = 'It\\'s a \\\\ path';"));
    assert.ok(updatedHeader.includes("export const PHRASE_TPL = `Use \\`code\\` and \\${expr}`;"));
    assert.ok(updatedHeader.includes('title="A &quot;quoted&quot; &amp; &lt;safe&gt; title"'));
    assert.ok(updatedHeader.includes("<p>Hi! I&apos;m a systems builder.</p>"));
    assert.ok(updatedHeader.includes("<h1>Alex &#123;Yang&#125; &amp; &lt;friends&gt;</h1>"));
    assert.ok(updatedHeader.includes("// Comment only: Undetermined context text"));

    // Ambiguous file remains untouched.
    assert.ok(fs.readFileSync(dupPath, "utf8").includes('export const a = "Repeated label";'));

    // Re-running apply recognizes all 8 as already applied.
    const second = applyEdits({ editsPath, rootDir: tmp, check: true });
    assert.equal(second.applied.length, 0);
    assert.equal(second.alreadyApplied.length, 8);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("escapeForTemplateLiteral escapes backticks, backslashes, and template expressions", () => {
  assert.equal(escapeForTemplateLiteral("use `x` and ${y} and \\z"), "use \\`x\\` and \\${y} and \\\\z");
});

test("home aliases share edits, persisted undo and server keys", async () => {
  const oldStorage = globalThis.localStorage;
  const oldFetch = globalThis.fetch;
  globalThis.localStorage = makeMemoryStorage();
  globalThis.fetch = async () => new Response(JSON.stringify({ commit: "c1", edits: {} }), {status: 200});
  const stores = [];
  try {
    const first = new EditStore(); stores.push(first); await first.init();
    first.recordEdit({page: "/portfolio", id: "home-title", record: {
      page: "/portfolio", id: "home-title", kind: "text", original: "Original", value: "Edited",
      source: "home-title", commit: "c1", updatedAt: 10,
    }});
    assert.equal(first.getEdit("/", "home-title")?.value, "Edited");
    assert.equal(first.getEditsForPage("/Portfolio/k").length, 1);
    const reloaded = new EditStore(); stores.push(reloaded); await reloaded.init();
    assert.equal(reloaded.getEdit("/", "home-title")?.value, "Edited");
    assert.equal(reloaded.canUndo("/"), true);
    assert.equal(reloaded.popUndo("/")?.page, "/");
    assert.equal(reloaded.getEdit("/portfolio/a", "home-title"), null);
    assert.equal(reloaded.canRedo("/Portfolio"), true);
    reloaded.popRedo("/Portfolio/k");
    assert.equal(reloaded.getEdit("/", "home-title")?.value, "Edited");
    const body = {edits: [{page: "/Portfolio/Q", id: "home-title", original: "Original", value: "New", updatedAt: 30}]};
    const saved = mergeStoreEdits({}, body, {activeCommit: "c1", now: 40});
    assert.deepEqual(Object.keys(saved.nextEdits), ["/::home-title"]);
    assert.equal(saved.nextEdits["/::home-title"].page, "/");
    const root = mergeStoreEdits(saved.nextEdits, {edits:[{...body.edits[0], page:"/", value:"Newest", updatedAt:50}]}, {activeCommit:"c1"});
    assert.equal(Object.keys(root.nextEdits).length, 1);
    assert.equal(root.nextEdits["/::home-title"].value, "Newest");
  } finally {
    stores.forEach(store => store.dispose());
    globalThis.localStorage = oldStorage; globalThis.fetch = oldFetch;
  }
});

test("markdown round trip preserves <br> hard breaks in paragraphs, lists, quotes, headings, SplitHeading, inline formatting, and abbr tooltips", () => {
  const nodes = [
    el("h1", ["Stage 2:", el("br"), "Machine-fillable designs"]),
    el("h2", ["Build the", el("br"), "schedule ", el("span", ["45", el("br"), "minutes"], { class: "split-heading-detail" })], {
      class: "split-heading",
    }),
    el("p", [
      "Line one",
      el("br"),
      "Line two",
      el("br"),
      el("br"),
      "After double break with ",
      el("strong", ["bold", el("br"), "wrapped"]),
      " and ",
      el("span", ["QA"], { "data-edit-abbr-title": "Line 1\nLine 2\n\nSecond paragraph" }),
      ".",
    ]),
    el("ul", [
      el("li", ["Bullet one", el("br"), "continued"]),
      el("li", ["Bullet two", el("br", [], { "data-edit-sentinel": "" })]),
    ]),
    el("ol", [el("li", ["Step 1", el("br"), "details"])]),
    el("blockquote", [el("p", ["Quote line 1", el("br"), "Quote line 2"])]),
    // Empty placeholder <p><br></p> should not produce text.
    el("p", [el("br")]),
    // Trailing break with sentinel keeps the real <br>.
    el("p", ["Trailing", el("br"), el("br", [], { "data-edit-sentinel": "" })]),
  ];

  const md = blocksToMarkdown(nodes);
  assert.equal(
    md,
    [
      "# Stage 2:<br>Machine-fillable designs",
      "## Build the<br>schedule - 45<br>minutes",
      'Line one<br>Line two<br><br>After double break with **bold<br>wrapped** and <abbr title="Line 1&#10;Line 2&#10;&#10;Second paragraph">QA</abbr>.',
      "- Bullet one<br>continued\n- Bullet two",
      "1. Step 1<br>details",
      "> Quote line 1<br>Quote line 2",
      "Trailing<br>",
    ].join("\n\n"),
  );

  const parsed = markdownToBlocks(md, { columns: true });
  assert.equal(parsed.length, 7);
  assert.equal(parsed[0].html, "Stage 2:<br>Machine-fillable designs");
  assert.equal(parsed[1].splitHeading, true);
  assert.equal(
    parsed[1].html,
    'Build the<br>schedule <span class="split-heading-detail">45<br>minutes</span>',
  );
  assert.match(parsed[2].html, /Line one<br>Line two<br><br>After double break with <strong>bold<br>wrapped<\/strong>/);
  assert.match(parsed[2].html, /data-edit-abbr-title="Line 1&#10;Line 2&#10;&#10;Second paragraph"/);
  assert.equal(parsed[3].html, "<li>Bullet one<br>continued</li><li>Bullet two</li>");
  assert.equal(parsed[4].html, "<li>Step 1<br>details</li>");
  assert.equal(parsed[5].html, "<p>Quote line 1<br>Quote line 2</p>");
  assert.equal(parsed[6].html, "Trailing<br>");

  assert.deepEqual(parseStageHeading("Stage 2:<br>Machine-fillable designs", 1), {
    label: "Stage 2",
    subtitle: "Machine-fillable designs",
  });
});

test("fieldDomToText and normalizeMultiLine preserve line breaks, paragraph gaps, and ignore sentinel <br>", () => {
  const gapEl = el("p", [
    "First line",
    el("br"),
    "Second line",
    el("br"),
    el("br"),
    "Next para",
    el("br", [], { "data-edit-sentinel": "" }),
  ]);
  assert.equal(fieldDomToText(gapEl, "gap"), "First line\nSecond line\n\nNext para");
  assert.equal(fieldDomToText(gapEl, "single"), "First line Second line Next para");

  const trailingEl = el("p", ["Hello", el("br"), el("br", [], { "data-edit-sentinel": "" })]);
  assert.equal(fieldDomToText(trailingEl, "soft"), "Hello\n");

  const emptyEl = el("p", [el("br", [], { "data-edit-sentinel": "" })]);
  assert.equal(fieldDomToText(emptyEl, "gap"), "");
  // Bare browser-inserted <br> with no sentinel after select-all + Backspace also serializes to "".
  const browserEmptyEl = el("p", [el("br")]);
  assert.equal(fieldDomToText(browserEmptyEl, "gap"), "");
  assert.equal(normalizeMultiLine("  One   two \n\n  Three\r\nFour  ", "gap"), "One two\n\nThree\nFour");
});

test("apply.mjs writes JSX <br />, repeats JSX <p>/<li> minus key/id/mt-0!, writes string/caption \\n, and recognizes alreadyApplied", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-apply-breaks-"));
  try {
    const contentDir = path.join(tmp, "content", "demo");
    const compDir = path.join(tmp, "components", "content");
    fs.mkdirSync(contentDir, { recursive: true });
    fs.mkdirSync(compDir, { recursive: true });

    const contentPath = path.join(contentDir, "content.tsx");
    const origContent = [
      "export default `Paragraph one.",
      "",
      "FIGURE (Demo | Single line caption)",
      "`;",
      "",
    ].join("\n");
    fs.writeFileSync(contentPath, origContent, "utf8");

    const jsxPath = path.join(compDir, "pageBlock.tsx");
    fs.writeFileSync(
      jsxPath,
      [
        `export const SUBTITLE = "Original string subtitle.";`,
        `export function Block() {`,
        `  return (`,
        `    <div>`,
        `      <h2>Sample Heading</h2>`,
        `      <span data-ink="intro-prefix">Hi! I&apos;m building{" "}</span>`,
        `      <p key="k1" id="p1" data-ink="work" className="mt-0! max-w-[31rem]">First intro paragraph.</p>`,
        `      <ul>`,
        `        <li key="l1" id="li1" className="mt-0!">First list item.</li>`,
        `      </ul>`,
        `      <div data-ink="genre-caption">`,
        `        <p className="opacity-60 sans small">Poster subtitle text.</p>`,
        `      </div>`,
        `      <figcaption className="case-caption">Gallery caption text.</figcaption>`,
        `    </div>`,
        `  );`,
        `}`,
        "",
      ].join("\n"),
      "utf8",
    );

    const tpl = findContentTemplateLiteral(origContent);
    const pStart = tpl.runtime.indexOf("Paragraph one.");
    const cStart = tpl.runtime.indexOf("Single line caption");

    const editsPath = path.join(tmp, "edits.json");
    fs.writeFileSync(
      editsPath,
      JSON.stringify({
        version: 1,
        edits: {
          "/case/demo::p1": {
            id: "p1",
            page: "/case/demo",
            kind: "case-body",
            slug: "demo",
            start: pStart,
            end: pStart + "Paragraph one.".length,
            original: "Paragraph one.",
            value: "Paragraph<br>one.<br><br>Line three.",
            source: "demo:0:14",
            commit: "c1",
            updatedAt: 1,
          },
          "/case/demo::cap": {
            id: "cap",
            page: "/case/demo",
            kind: "caption",
            slug: "demo",
            start: cStart,
            end: cStart + "Single line caption".length,
            original: "Single line caption",
            value: "Caption line 1\nCaption line 2\n\nCaption para 2",
            source: "demo:cap",
            commit: "c1",
            updatedAt: 2,
          },
          "/::sub": {
            id: "sub",
            page: "/",
            kind: "text",
            original: "Original string subtitle.",
            value: "Line one\nLine two\n\nPara two",
            source: "cases:subtitle",
            commit: "c1",
            updatedAt: 3,
          },
          "/::name": {
            id: "name",
            page: "/",
            kind: "text",
            original: "Sample Heading",
            value: "Sample\nHeading",
            source: "landingHeader:name",
            commit: "c1",
            updatedAt: 4,
          },
          "/::prefix": {
            id: "prefix",
            page: "/",
            kind: "text",
            original: "Hi! I'm building",
            value: "Hi!\nI'm building",
            source: "landingHeader:intro-prefix",
            commit: "c1",
            updatedAt: 5,
          },
          "/::work": {
            id: "home:work",
            page: "/",
            kind: "text",
            original: "First intro paragraph.",
            value: "First intro\nline two.\n\nSecond intro paragraph.",
            source: "homePageClient:work",
            commit: "c1",
            updatedAt: 6,
          },
          "/::li": {
            id: "header:li",
            page: "/",
            kind: "text",
            original: "First list item.",
            value: "First list item.\n\nSecond list item.",
            source: "landingHeader:li",
            commit: "c1",
            updatedAt: 7,
          },
          "/::poster-sub": {
            id: "poster:genre-caption:sub",
            page: "/",
            kind: "text",
            original: "Poster subtitle text.",
            value: "Poster line 1\n\nPoster para 2",
            source: "genre-caption:subtitle",
            commit: "c1",
            updatedAt: 8,
          },
          "/::fig-cap": {
            id: "caption:gallery",
            page: "/",
            kind: "text",
            original: "Gallery caption text.",
            value: "Gallery line 1\nLine 2\n\nGallery para 2",
            source: "figure:caption:gallery",
            commit: "c1",
            updatedAt: 9,
          },
        },
      }),
      "utf8",
    );

    const res = applyEdits({ editsPath, rootDir: tmp, check: false });
    assert.equal(res.applied.length, 9);
    assert.equal(res.unsure.length, 0);

    const nextContent = fs.readFileSync(contentPath, "utf8");
    assert.equal(countTsSyntaxErrors(contentPath, nextContent), 0);
    assert.ok(nextContent.includes("Paragraph<br>one.<br><br>Line three."));
    assert.ok(nextContent.includes("FIGURE (Demo | Caption line 1\\nCaption line 2\\n\\nCaption para 2)"));

    const nextJsx = fs.readFileSync(jsxPath, "utf8");
    assert.equal(countTsSyntaxErrors(jsxPath, nextJsx), 0);
    assert.ok(nextJsx.includes('export const SUBTITLE = "Line one\\nLine two\\n\\nPara two";'));
    assert.ok(nextJsx.includes("<h2>Sample<br />Heading</h2>"));
    assert.ok(nextJsx.includes('<span data-ink="intro-prefix">Hi!<br />I&apos;m building{" "}</span>'));
    assert.ok(
      nextJsx.includes(
        '<p key="k1" id="p1" data-ink="work" className="mt-0! max-w-[31rem]">First intro<br />line two.</p>\n      <p data-ink="work" className="max-w-[31rem]">Second intro paragraph.</p>',
      ),
    );
    assert.ok(
      nextJsx.includes(
        '<li key="l1" id="li1" className="mt-0!">First list item.</li>\n        <li>Second list item.</li>',
      ),
    );
    assert.ok(
      nextJsx.includes('<p className="opacity-60 sans small">Poster line 1<br /><br />Poster para 2</p>'),
    );
    assert.ok(
      nextJsx.includes('<figcaption className="case-caption">Gallery line 1<br />Line 2<br /><br />Gallery para 2</figcaption>'),
    );

    // Re-running apply must recognize all 9 edits as alreadyApplied!
    const rerun = applyEdits({ editsPath, rootDir: tmp, check: true });
    assert.equal(rerun.applied.length, 0);
    assert.equal(rerun.alreadyApplied.length, 9);
    assert.equal(rerun.unsure.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("rescan skips Return-added <p>/<li> elements that already carry data-edit-field-owner", () => {
  const addedParagraph = {
    hasAttribute: (name) => name === "data-edit-field-owner",
    closest: () => null,
  };
  const ignoredLink = {
    hasAttribute: () => false,
    closest: (sel) => (sel.includes("[data-edit-ignore]") ? {} : null),
  };
  const freshParagraph = {
    hasAttribute: () => false,
    closest: () => null,
  };
  assert.equal(shouldSkipFieldRegistration(addedParagraph, false), true);
  assert.equal(shouldSkipFieldRegistration(ignoredLink, false), true);
  assert.equal(shouldSkipFieldRegistration(freshParagraph, false), false);
  assert.equal(shouldSkipFieldRegistration(freshParagraph, true), true);
});

test("restored trailing <br> in a doc block gets a sentinel so editing a sibling does not delete it", () => {
  const parsed = markdownToBlocks("First line<br>\n\nSecond paragraph");
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].html, "First line<br>");

  const restoredWithoutSentinel = el("p", ["First line", el("br")]);
  // Without a sentinel, trailing <br> is treated as an editor placeholder and stripped!
  assert.equal(blocksToMarkdown([restoredWithoutSentinel]), "First line");
  assert.equal(needsTrailingSentinelOnBlock(restoredWithoutSentinel), true);

  // With the sentinel attached on restore, the trailing <br> survives sibling edits in the slot.
  const restoredWithSentinel = el("p", ["First line", el("br"), el("br", [], { "data-edit-sentinel": "" })]);
  assert.equal(blocksToMarkdown([restoredWithSentinel, el("p", ["Second edited"])]), "First line<br>\n\nSecond edited");

  const normalPara = el("p", ["No trailing break"]);
  assert.equal(needsTrailingSentinelOnBlock(normalPara), false);
});

test("IME composition guards Return during active composition or keyCode 229", () => {
  assert.equal(isImeComposingKeyEvent({ isComposing: true, keyCode: 13 }, false), true);
  assert.equal(isImeComposingKeyEvent({ isComposing: false, keyCode: 13 }, true), true);
  assert.equal(isImeComposingKeyEvent({ isComposing: false, keyCode: 229 }, false), true);
  assert.equal(isImeComposingKeyEvent({ isComposing: false, keyCode: 13 }, false), false);
});

test("selection across multiple added paragraphs collapses middle blocks cleanly with no empty paragraph", () => {
  const res = planMultiBlockSelectionCollapse(["Alpha one", "Middle block", "Omega end"], 0, 6, 2, 6);
  assert.deepEqual(res, {
    blocks: ["Alpha end"],
    caretBlockIndex: 0,
    caretOffset: 6,
  });
  // Splitting at the collapsed caret produces two non-empty paragraphs, never a stray empty one.
  const left = res.blocks[0].slice(0, res.caretOffset).trimEnd();
  const right = res.blocks[0].slice(res.caretOffset).trimStart();
  assert.deepEqual([left, right], ["Alpha", "end"]);
});

test("second Shift+Return adjacent to a real <br> is detected for immediate sibling-block promotion", () => {
  function linkSiblings(parent, children) {
    parent.childNodes = children;
    parent.contains = (other) => other === parent || children.includes(other);
    for (let i = 0; i < children.length; i++) {
      children[i].previousSibling = i > 0 ? children[i - 1] : null;
      children[i].nextSibling = i + 1 < children.length ? children[i + 1] : null;
    }
    return parent;
  }

  const textA = { nodeType: 3, nodeValue: "Line 1", childNodes: [], previousSibling: null, nextSibling: null };
  const realBr = {
    nodeType: 1,
    tagName: "BR",
    childNodes: [],
    previousSibling: null,
    nextSibling: null,
    hasAttribute: () => false,
    getAttribute: () => null,
  };
  const sentinelBr = {
    nodeType: 1,
    tagName: "BR",
    childNodes: [],
    previousSibling: null,
    nextSibling: null,
    hasAttribute: (n) => n === "data-edit-sentinel",
    getAttribute: (n) => (n === "data-edit-sentinel" ? "" : null),
  };
  const block = linkSiblings(
    { nodeType: 1, tagName: "P", childNodes: [], previousSibling: null, nextSibling: null },
    [textA, realBr, sentinelBr],
  );

  // Caret right after realBr (element offset 2) finds realBr.
  assert.equal(findAdjacentRealBrAtCaret(block, { collapsed: true, startContainer: block, startOffset: 2 }), realBr);
  // Caret at end of textA (right before realBr) also finds realBr.
  assert.equal(findAdjacentRealBrAtCaret(block, { collapsed: true, startContainer: textA, startOffset: 6 }), realBr);
  // Caret in the middle of textA is NOT adjacent to a real <br>.
  assert.equal(findAdjacentRealBrAtCaret(block, { collapsed: true, startContainer: textA, startOffset: 3 }), null);
});

test("literally typed <br>, &#10;, and \\n stay literal text while legacy saved breaks still work", () => {
  // 1. Literal <br> / <br /> / &lt;br&gt; in markdown text nodes:
  const litPara = el("p", ["Type <br> and <br /> and &lt;br&gt; then ", el("br"), "real break"]);
  const md = blocksToMarkdown([litPara]);
  assert.equal(md, "Type &lt;br&gt; and &lt;br /&gt; and &amp;lt;br&gt; then<br>real break");
  const html = inlineMarkdownToHtml(md);
  assert.equal(html, "Type &lt;br&gt; and &lt;br /&gt; and &amp;lt;br&gt; then<br>real break");

  // Legacy saved <br> still renders as a real <br> tag.
  assert.equal(inlineMarkdownToHtml("Old line 1<br>Old line 2"), "Old line 1<br>Old line 2");

  // 2. Literal &#10; inside <abbr title>:
  const abbrPara = el("p", [
    el("span", ["API"], { "data-edit-abbr-title": "Literal &#10; entity\nReal newline" }),
  ]);
  const abbrMd = blocksToMarkdown([abbrPara]);
  assert.equal(abbrMd, '<abbr title="Literal &amp;#10; entity&#10;Real newline">API</abbr>');
  const abbrHtml = inlineMarkdownToHtml(abbrMd);
  assert.match(abbrHtml, /data-edit-abbr-title="Literal &amp;#10; entity&#10;Real newline"/);
  // Legacy saved <abbr title="Line 1&#10;Line 2"> keeps working.
  assert.match(inlineMarkdownToHtml('<abbr title="Line 1&#10;Line 2">API</abbr>'), /data-edit-abbr-title="Line 1&#10;Line 2"/);

  // 3. Literal \n (backslash + n) in FIGURE caption and JS string literal vs real newline:
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-literal-breaks-"));
  try {
    const contentDir = path.join(tmp, "content", "demo");
    const compDir = path.join(tmp, "components", "content");
    fs.mkdirSync(contentDir, { recursive: true });
    fs.mkdirSync(compDir, { recursive: true });

    const origContent = "export default `FIGURE (Demo | Orig cap)\n`;\n";
    const contentPath = path.join(contentDir, "content.tsx");
    fs.writeFileSync(contentPath, origContent, "utf8");

    const strPath = path.join(compDir, "str.tsx");
    fs.writeFileSync(strPath, 'export const LABEL = "Orig label";\n', "utf8");

    const tpl = findContentTemplateLiteral(origContent);
    const cStart = tpl.runtime.indexOf("Orig cap");
    const editsPath = path.join(tmp, "edits.json");
    fs.writeFileSync(
      editsPath,
      JSON.stringify({
        version: 1,
        edits: {
          "/case/demo::cap": {
            id: "cap",
            page: "/case/demo",
            kind: "caption",
            slug: "demo",
            start: cStart,
            end: cStart + "Orig cap".length,
            original: "Orig cap",
            value: "Literal \\n then\nreal break",
            source: "demo:cap",
            commit: "c1",
            updatedAt: 1,
          },
          "/::lbl": {
            id: "lbl",
            page: "/",
            kind: "text",
            original: "Orig label",
            value: "Literal \\n then\nreal break",
            source: "str:label",
            commit: "c1",
            updatedAt: 2,
          },
        },
      }),
      "utf8",
    );

    const res = applyEdits({ editsPath, rootDir: tmp, check: false });
    assert.equal(res.applied.length, 2);
    const nextContent = fs.readFileSync(contentPath, "utf8");
    // Source holds \\n for the literal backslash+n and \n for the real break.
    assert.ok(nextContent.includes("FIGURE (Demo | Literal \\\\n then\\nreal break)"));
    // Parsing the template literal decodes back to the exact runtime string.
    const nextTpl = findContentTemplateLiteral(nextContent);
    assert.ok(nextTpl.runtime.includes("Literal \\n then\nreal break"));

    const nextStr = fs.readFileSync(strPath, "utf8");
    assert.ok(nextStr.includes('export const LABEL = "Literal \\\\n then\\nreal break";'));

    const rerun = applyEdits({ editsPath, rootDir: tmp, check: true });
    assert.equal(rerun.applied.length, 0);
    assert.equal(rerun.alreadyApplied.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("neighbouring paragraph sequence never masks an unapplied edit or wrong-file location, and removing an emptied JSX paragraph works", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-paragraphs-"));
  try {
    const compDir = path.join(tmp, "components", "content");
    fs.mkdirSync(compDir, { recursive: true });

    const pagePath = path.join(compDir, "pageBlock.tsx");
    fs.writeFileSync(
      pagePath,
      [
        "export function Block() {",
        "  return (",
        "    <div>",
        "      <p>Alpha</p>",
        "      <p>Beta</p>",
        "      <p>Target paragraph to split.</p>",
        "    </div>",
        "  );",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );

    const otherPath = path.join(compDir, "landingHeader.tsx");
    fs.writeFileSync(
      otherPath,
      [
        "export function Header() {",
        "  return (",
        "    <ul>",
        "      <li>Unrelated item</li>",
        "    </ul>",
        "  );",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );

    // 1. Original still exists while a neighbouring <p>Alpha</p><p>Beta</p> also exists:
    // MUST apply to Target paragraph, NOT count as alreadyApplied!
    const editsPath1 = path.join(tmp, "edits1.json");
    fs.writeFileSync(
      editsPath1,
      JSON.stringify({
        version: 1,
        edits: {
          "/::target": {
            id: "target",
            page: "/",
            kind: "text",
            original: "Target paragraph to split.",
            value: "Alpha\n\nBeta",
            source: "pageBlock:p",
            commit: "c1",
            updatedAt: 1,
          },
          // 2. Original is gone from landingHeader:li, while <p>Alpha</p><p>Beta</p> sits in another file/tag:
          // MUST be unsure, NOT alreadyApplied!
          "/::wrong-loc": {
            id: "wrong-loc",
            page: "/",
            kind: "text",
            original: "Removed list item.",
            value: "Alpha\n\nBeta",
            source: "landingHeader:li",
            commit: "c1",
            updatedAt: 2,
          },
        },
      }),
      "utf8",
    );

    const res1 = applyEdits({ editsPath: editsPath1, rootDir: tmp, check: false });
    assert.equal(res1.applied.length, 1);
    assert.equal(res1.applied[0].edit.id, "target");
    assert.equal(res1.alreadyApplied.length, 0);
    assert.equal(res1.unsure.length, 1);
    assert.equal(res1.unsure[0].edit.id, "wrong-loc");

    const afterSplit = fs.readFileSync(pagePath, "utf8");
    assert.equal(countTsSyntaxErrors(pagePath, afterSplit), 0);
    assert.equal(afterSplit.match(/<p>Alpha<\/p>/g)?.length, 2);
    assert.equal(afterSplit.match(/<p>Beta<\/p>/g)?.length, 2);

    // 3. Removing an emptied added JSX paragraph deletes the element cleanly instead of leaving <p></p>.
    const removePath = path.join(compDir, "removeDemo.tsx");
    fs.writeFileSync(
      removePath,
      [
        "export function Demo() {",
        "  return (",
        "    <div>",
        "      <p>Keep me.</p>",
        "      <p>Added paragraph to remove.</p>",
        "    </div>",
        "  );",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    const editsPath2 = path.join(tmp, "edits2.json");
    fs.writeFileSync(
      editsPath2,
      JSON.stringify({
        version: 1,
        edits: {
          "/::rm": {
            id: "rm",
            page: "/",
            kind: "text",
            original: "Added paragraph to remove.",
            value: "",
            source: "removeDemo:p",
            commit: "c2",
            updatedAt: 3,
          },
        },
      }),
      "utf8",
    );
    const res2 = applyEdits({ editsPath: editsPath2, rootDir: tmp, check: false });
    assert.equal(res2.applied.length, 1);
    assert.equal(res2.applied[0].detail, "jsx-remove");
    const afterRemove = fs.readFileSync(removePath, "utf8");
    assert.equal(countTsSyntaxErrors(removePath, afterRemove), 0);
    assert.ok(afterRemove.includes("<p>Keep me.</p>"));
    assert.ok(!afterRemove.includes("Added paragraph to remove."));
    assert.ok(!afterRemove.includes("<p></p>"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("published paragraph splits and removals can be edited and restored through snapshots", async () => {
  const { SourceCache } = await import('./source-cache.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'paragraph-undo-'));
  try {
    fs.mkdirSync(path.join(root, 'components'));
    const file = path.join(root, 'components', 'copy.tsx');
    const before = 'export const Copy = () => <div>\n  <p>First paragraph</p>\n  <p>Keep this paragraph</p>\n</div>;\n';
    fs.writeFileSync(file, before);
    const cache = new SourceCache();
    const record = {page:'/',id:'copy',kind:'text',source:'copy:p',original:'First paragraph',value:'One\nline\n\nSecond paragraph',updatedAt:1};
    const apply = edit => applyEdits({rootDir:root,edits:{'/::copy':edit},sourceCache:cache,snapshot:cache.snapshot(root)});
    const split = apply(record);
    assert.equal(split.applied.length,1);assert.equal(split.changes.length,1);
    assert.match(split.changes[0].after, /<br/);
    const undo = apply({...record,original:record.value,value:record.original});
    assert.equal(undo.applied.length,1);assert.equal(undo.changes.length,1);
    assert.equal(fs.readFileSync(file,'utf8'),before);
    const removed = apply({...record,value:''});
    assert.equal(removed.applied[0].detail,'jsx-remove');
    assert.equal(removed.changes.length,1);
    const restored=apply({...record,original:'',value:record.original,restoration:removed.applied[0].restoration});
    assert.equal(restored.applied[0].detail,'jsx-restore');
    assert.equal(restored.changes.length,1);assert.equal(fs.readFileSync(file,'utf8'),before);
    fs.mkdirSync(path.join(root,'content','example'),{recursive:true});
    const caseFile=path.join(root,'content','example','content.tsx');
    fs.writeFileSync(caseFile,'export default `Before\\n\\nRemove this\\n\\nAfter`;');
    const caseEdit={page:'/case/example',id:'example:8:19',kind:'case-body',slug:'example',source:'example',start:8,end:19,original:'Remove this',value:'',updatedAt:1};
    const removeCase=apply(caseEdit);assert.equal(removeCase.applied.length,1);
    const restoreCase=apply({...caseEdit,original:'',value:'Remove this',restoration:removeCase.applied[0].restoration});
    assert.equal(restoreCase.applied.length,1);assert.equal(restoreCase.changes.length,1);
    assert.equal(fs.readFileSync(caseFile,'utf8'),'export default `Before\\n\\nRemove this\\n\\nAfter`;');

  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test("isLinkOnlyParagraph skips paragraphs containing only links while keeping mixed and plain paragraphs", () => {
  assert.equal(isLinkOnlyParagraph(el("p", [el("a", ["Single"])])), true);
  assert.equal(
    isLinkOnlyParagraph(el("p", [el("a", ["Email"]), el("a", ["GitHub"]), el("a", ["LinkedIn"])])),
    true,
  );
  assert.equal(
    isLinkOnlyParagraph(el("p", [" ", el("a", ["Email"]), "\n", el("a", ["GitHub"]), " "])),
    true,
  );
  assert.equal(isLinkOnlyParagraph(el("p", ["Contact ", el("a", ["Email"])])), false);
  assert.equal(isLinkOnlyParagraph(el("p", ["Email"])), false);
  assert.equal(isLinkOnlyParagraph(el("p", [])), false);
  assert.equal(isLinkOnlyParagraph(el("div", [el("a", ["Email"])])), false);
});

test("apply.mjs distinguishes landingHeader:a links from Contact panel landingHeader:p labels for Email and GitHub", () => {
  const headerFixture = [
    'const EMAIL_URL = "mailto:test@example.com";',
    'const GITHUB_URL = "https://github.com/example";',
    'const LINKEDIN_URL = "https://www.linkedin.com/in/example";',
    "export default function LandingHeader() {",
    "  return (",
    "    <div>",
    '      <nav aria-label="Contact links">',
    "        <p>",
    "          <a href={EMAIL_URL}>Email</a>",
    '          <a href={GITHUB_URL} target="_blank" rel="noreferrer">GitHub</a>',
    '          <a href={LINKEDIN_URL} target="_blank" rel="noreferrer">LinkedIn</a>',
    "        </p>",
    "      </nav>",
    '      <div data-header-panel="contact">',
    "        <div>",
    '          <p className="sans small uppercase">Email</p>',
    "          <a href={EMAIL_URL}>test@example.com</a>",
    "        </div>",
    "        <div>",
    '          <p className="sans small uppercase">GitHub</p>',
    '          <a href={GITHUB_URL} target="_blank" rel="noreferrer">github.com/example</a>',
    "        </div>",
    "      </div>",
    "    </div>",
    "  );",
    "}",
    "",
  ].join("\n");

  const cases = [
    {
      name: "header Email link",
      id: "header:link:email",
      source: "landingHeader:a",
      original: "Email",
      value: "Mail",
      expectChanged: "<a href={EMAIL_URL}>Mail</a>",
      expectUnchanged: '<p className="sans small uppercase">Email</p>',
    },
    {
      name: "Contact panel Email label",
      id: "header:email",
      source: "landingHeader:p",
      original: "Email",
      value: "Direct email",
      expectChanged: '<p className="sans small uppercase">Direct email</p>',
      expectUnchanged: "<a href={EMAIL_URL}>Email</a>",
    },
    {
      name: "header GitHub link",
      id: "header:link:github",
      source: "landingHeader:a",
      original: "GitHub",
      value: "Code",
      expectChanged: '<a href={GITHUB_URL} target="_blank" rel="noreferrer">Code</a>',
      expectUnchanged: '<p className="sans small uppercase">GitHub</p>',
    },
    {
      name: "Contact panel GitHub label",
      id: "header:github",
      source: "landingHeader:p",
      original: "GitHub",
      value: "Open source",
      expectChanged: '<p className="sans small uppercase">Open source</p>',
      expectUnchanged: '<a href={GITHUB_URL} target="_blank" rel="noreferrer">GitHub</a>',
    },
  ];

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-header-links-"));
  try {
    const headerDir = path.join(tmp, "components", "content");
    fs.mkdirSync(headerDir, { recursive: true });
    const headerPath = path.join(headerDir, "landingHeader.tsx");

    for (const tc of cases) {
      fs.writeFileSync(headerPath, headerFixture, "utf8");
      const edits = {
        [`/::${tc.id}`]: {
          id: tc.id,
          page: "/",
          kind: "text",
          original: tc.original,
          value: tc.value,
          source: tc.source,
          commit: "c1",
          updatedAt: 1,
        },
      };
      const res = applyEdits({ rootDir: tmp, edits, check: false });
      assert.equal(res.unsure.length, 0, `${tc.name}: ${JSON.stringify(res.unsure)}`);
      assert.equal(res.applied.length, 1, tc.name);

      const next = fs.readFileSync(headerPath, "utf8");
      assert.equal(countTsSyntaxErrors(headerPath, next), 0, tc.name);
      assert.ok(next.includes(tc.expectChanged), `${tc.name} should update target`);
      assert.ok(next.includes(tc.expectUnchanged), `${tc.name} should keep counterpart unchanged`);

      // Re-running must recognize the edit as alreadyApplied and never touch the counterpart.
      const rerun = applyEdits({ rootDir: tmp, edits, check: false });
      assert.equal(rerun.applied.length, 0, `${tc.name} rerun applied`);
      assert.equal(rerun.alreadyApplied.length, 1, `${tc.name} rerun alreadyApplied`);
      assert.equal(rerun.unsure.length, 0, `${tc.name} rerun unsure`);
      assert.equal(fs.readFileSync(headerPath, "utf8"), next, `${tc.name} rerun file unchanged`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
