import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  blocksToMarkdown,
  inlineMarkdownToHtml,
  markdownToBlocks,
  parseEditSrc,
  parseStageHeading,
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
