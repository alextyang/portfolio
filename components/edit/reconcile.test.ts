import assert from "node:assert/strict";
import test from "node:test";
import type * as HelpersMod from "./stateHelpers";
import type * as StoreMod from "./store";
import type { EditRecord } from "./markdown";

const helpers = (await import(new URL("./stateHelpers.ts", import.meta.url).href)) as typeof HelpersMod & Record<string, unknown>;
const { EditStore } = (await import(new URL("./store.ts", import.meta.url).href)) as typeof StoreMod;

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
    removeItem(k: string) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
    keys() {
      return [...map.keys()];
    },
  };
}

function makeEdit(overrides: Partial<EditRecord> = {}): EditRecord {
  return {
    id: "home:name",
    page: "/",
    kind: "text",
    original: "Old text",
    value: "New text",
    source: "landingHeader:name",
    commit: "c1",
    updatedAt: 100,
    ...overrides,
  };
}

test("dismissUnfitted sends reason: dismissed and survives reload + offline retry", async () => {
  const storage = makeMemoryStorage();
  const prevWindow = globalThis.window;
  let online = false;
  const sentPayloads: Array<{ edits: EditRecord[] }> = [];
  const serverEdits: Record<string, EditRecord> = {
    "/::missing": makeEdit({ id: "missing", original: "Gone", value: "Draft" }),
  };

  globalThis.window = {
    localStorage: storage,
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as Window & typeof globalThis;

  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (!online) throw new Error("Offline");
    if (String(url).startsWith("/__edit/edits") && (!init?.method || init.method === "GET")) {
      return { ok: true, json: async () => ({ commit: "c2", edits: serverEdits }) };
    }
    if (String(url) === "/__edit/edits" && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { edits: EditRecord[] };
      sentPayloads.push(body);
      for (const rec of body.edits) {
        serverEdits[`${rec.page}::${rec.id}`] = rec;
      }
      return { ok: true, json: async () => ({ ok: true, commit: "c2", edits: serverEdits }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  }) as unknown as typeof fetch;

  try {
    const tab1 = new EditStore({ storage, tabId: "tab-1" });
    tab1.setUnfittedForPage("/", [serverEdits["/::missing"]]);
    tab1.dismissUnfitted(serverEdits["/::missing"]);
    assert.deepEqual(tab1.getUnfittedForPage("/"), []);

    // Offline flush fails; tombstone with reason: "dismissed" stays queued in localStorage.
    await tab1.flushNow(mockFetch);
    assert.equal(tab1.getStatus(), "retrying");

    // Simulate reload into a new tab when server is back online.
    online = true;
    const tab2 = new EditStore({ storage, tabId: "tab-2" });
    await tab2.init(mockFetch);
    await tab2.flushNow(mockFetch);

    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].edits[0].deleted, true);
    assert.equal(sentPayloads[0].edits[0].reason, "dismissed");
    assert.equal(serverEdits["/::missing"].deleted, true);
    assert.equal(serverEdits["/::missing"].reason, "dismissed");
    assert.equal(tab2.getEditsForPage("/").length, 0);

    tab1.dispose();
    tab2.dispose();
  } finally {
    globalThis.window = prevWindow;
  }
});

test("page-side reconciliation recognises published blank fields and blank case-body paragraphs without guessing", () => {
  const isCaseBodyPublishedInSource = helpers.isCaseBodyPublishedInSource as (
    rawSource: string,
    edit: Pick<EditRecord, "start" | "end" | "original" | "value">,
  ) => boolean;
  const resolveFieldEdit = helpers.resolveFieldEdit as (params: {
    edit: EditRecord;
    fields: ReadonlyMap<string, { id: string; original: string; kind: "caption" | "text"; source: string; captionSlot?: "desktop" | "mobile" }>;
    emptyFieldIds: ReadonlySet<string>;
    deployingSources?: readonly string[];
  }) => { status: "published" | "attach" | "attach-sequence" | "deferred" | "unfitted"; fieldId?: string };

  assert.equal(typeof isCaseBodyPublishedInSource, "function");
  assert.equal(typeof resolveFieldEdit, "function");

  // Case-body blanked in place: middle paragraph removed leaving blank lines.
  const blankedDoc = "First paragraph.\n\n\n\nThird paragraph.\n";
  assert.equal(
    isCaseBodyPublishedInSource(blankedDoc, {
      start: "First paragraph.\n\n".length,
      end: "First paragraph.\n\nParagraph to blank.".length,
      original: "Paragraph to blank.",
      value: "",
    }),
    true,
  );

  // Case-body rewritten upstream (not blanked): must stay unfitted (false).
  const rewrittenDoc = "First paragraph.\n\nCompletely different text.\n\nThird paragraph.\n";
  assert.equal(
    isCaseBodyPublishedInSource(rewrittenDoc, {
      start: "First paragraph.\n\n".length,
      end: "First paragraph.\n\nParagraph to blank.".length,
      original: "Paragraph to blank.",
      value: "",
    }),
    false,
  );

  // Empty field in DOM (registered in emptyFieldIds only, NOT in fields): recognised as published.
  const resBlankField = resolveFieldEdit({
    edit: makeEdit({ id: "poster:emails-caption:sub", original: "Old subtitle", value: "" }),
    fields: new Map(),
    emptyFieldIds: new Set(["poster:emails-caption:sub"]),
  });
  assert.equal(resBlankField.status, "published");

  // Non-empty changed field at same id: unfitted.
  const resChangedField = resolveFieldEdit({
    edit: makeEdit({ id: "poster:emails-caption:sub", original: "Old subtitle", value: "" }),
    fields: new Map([
      ["poster:emails-caption:sub", { id: "poster:emails-caption:sub", original: "Different subtitle", kind: "text", source: "emails:subtitle" }],
    ]),
    emptyFieldIds: new Set(),
  });
  assert.equal(resChangedField.status, "unfitted");

  // Newer edit on a changed hashed id attaches uniquely to the new field id.
  const resHashedUnique = resolveFieldEdit({
    edit: makeEdit({ id: "header:oldhash", original: "Published first", value: "Edited second", source: "landingHeader:p" }),
    fields: new Map([
      ["header:newhash", { id: "header:newhash", original: "Published first", kind: "text", source: "landingHeader:p" }],
    ]),
    emptyFieldIds: new Set(),
  });
  assert.deepEqual(resHashedUnique, { status: "attach", fieldId: "header:newhash" });

  // Ambiguous hashed-id match (two fields share the published text): must stay unfitted, never guess.
  const resHashedAmbiguous = resolveFieldEdit({
    edit: makeEdit({ id: "header:oldhash", original: "Repeated text", value: "Edited second", source: "landingHeader:p" }),
    fields: new Map([
      ["header:new1", { id: "header:new1", original: "Repeated text", kind: "text", source: "landingHeader:p" }],
      ["header:new2", { id: "header:new2", original: "Repeated text", kind: "text", source: "landingHeader:p" }],
    ]),
    emptyFieldIds: new Set(),
  });
  assert.equal(resHashedAmbiguous.status, "unfitted");

  // Rebased edit while previous publish is still deploying attaches via deployingSources on older build.
  const resDeploying = resolveFieldEdit({
    edit: makeEdit({ id: "header:oldhash", original: "First published", value: "Second while deploying", source: "landingHeader:p" }),
    fields: new Map([
      ["header:oldhash", { id: "header:oldhash", original: "Original before publish", kind: "text", source: "landingHeader:p" }],
    ]),
    emptyFieldIds: new Set(),
    deployingSources: ["Original before publish"],
  });
  assert.deepEqual(resDeploying, { status: "attach", fieldId: "header:oldhash" });

  // Undo of a published in-place blank (original: "", value: <old text>) attaches to the blank element.
  const resRestoreEmpty = resolveFieldEdit({
    edit: makeEdit({
      id: "poster:campfire-caption:sub",
      original: "",
      value: "Restored subtitle",
      source: "campfire-caption:subtitle",
    }),
    fields: new Map(),
    emptyFieldIds: new Set(["poster:campfire-caption:sub"]),
  });
  assert.deepEqual(resRestoreEmpty, { status: "attach-empty", fieldId: "poster:campfire-caption:sub" });

  // Undo of a removed paragraph (no element in DOM, trusted restoration present) is NOT unfitted.
  const resRemovedPara = resolveFieldEdit({
    edit: makeEdit({
      id: "header:gone",
      original: "",
      value: "Restored paragraph",
      source: "landingHeader:p",
      restoration: { file: "components/content/landingHeader.tsx", originalValue: "Restored paragraph" },
    } as Partial<EditRecord>),
    fields: new Map(),
    emptyFieldIds: new Set(),
  });
  assert.deepEqual(resRemovedPara, { status: "restoration-pending" });

  // Unplaceable edit with original: "" and neither matching blank element nor restoration stays unfitted.
  const resNoMatchEmptyOrig = resolveFieldEdit({
    edit: makeEdit({ id: "header:stale", original: "", value: "Orphan text", source: "landingHeader:p" }),
    fields: new Map(),
    emptyFieldIds: new Set(),
  });
  assert.equal(resNoMatchEmptyOrig.status, "unfitted");

  // Published header link edit does not cross-attach onto the Contact panel <p> sharing the old text.
  const resHeaderLinkPublished = resolveFieldEdit({
    edit: makeEdit({ id: "header:link:email", original: "Email", value: "Mail", source: "landingHeader:a" }),
    fields: new Map([
      ["header:link:mail", { id: "header:link:mail", original: "Mail", kind: "text", source: "landingHeader:a" }],
      ["header:email", { id: "header:email", original: "Email", kind: "text", source: "landingHeader:p" }],
    ]),
    emptyFieldIds: new Set(),
  });
  assert.equal(resHeaderLinkPublished.status, "published");

  // Published Contact panel <p> label edit does not cross-attach onto the header <a> link.
  const resHeaderLabelPublished = resolveFieldEdit({
    edit: makeEdit({ id: "header:github", original: "GitHub", value: "Code", source: "landingHeader:p" }),
    fields: new Map([
      ["header:link:github", { id: "header:link:github", original: "GitHub", kind: "text", source: "landingHeader:a" }],
      ["header:code", { id: "header:code", original: "Code", kind: "text", source: "landingHeader:p" }],
    ]),
    emptyFieldIds: new Set(),
  });
  assert.equal(resHeaderLabelPublished.status, "published");
});

test("EditStore applies server-normalized Undo reversal on matching updatedAt and notifies listeners", async () => {
  const storage = makeMemoryStorage();
  const prevWindow = globalThis.window;
  const prevLocalStorage = globalThis.localStorage;
  globalThis.window = {
    localStorage: storage,
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as Window & typeof globalThis;
  globalThis.localStorage = storage;

  try {
    const store = new EditStore({ storage, tabId: "undo-tab" });
    await store.init((async () => ({
      ok: true,
      json: async () => ({
        commit: "c2",
        edits: {
          "/::poster:campfire-caption:sub": makeEdit({
            id: "poster:campfire-caption:sub",
            original: "Old subtitle",
            value: "Old subtitle",
            deleted: true,
            reason: "applied-upstream",
            updatedAt: 100,
          }),
        },
      }),
    })) as unknown as typeof fetch);

    // Seed undo history as it exists after reload.
    storage.setItem(
      "portfolio-edit-history:v1:/",
      JSON.stringify({
        undo: [
          {
            id: "h1",
            page: "/",
            editKey: "/::poster:campfire-caption:sub",
            before: null,
            after: makeEdit({ id: "poster:campfire-caption:sub", original: "Old subtitle", value: "", updatedAt: 50 }),
            timestamp: 50,
          },
        ],
        redo: [],
      }),
    );

    const remoteKeys: string[][] = [];
    store.onRemoteUpdate((keys) => remoteKeys.push(keys));

    store.popUndo("/");
    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { edits: EditRecord[] };
      const sent = body.edits[0];
      assert.equal(sent.deleted, true);
      assert.equal(sent.reason, undefined);
      // Server normalizes the Undo into a live restoration edit with the SAME updatedAt.
      const normalized = {
        ...sent,
        original: "",
        value: "Old subtitle",
        deleted: undefined,
        restoration: { file: "components/content/experimentsSection.tsx", originalValue: "Old subtitle" },
      };
      return {
        ok: true,
        json: async () => ({
          ok: true,
          commit: "c2",
          edits: { "/::poster:campfire-caption:sub": normalized },
        }),
      };
    }) as unknown as typeof fetch;

    await store.flushNow(mockFetch);

    const live = store.getEdit("/", "poster:campfire-caption:sub");
    assert.ok(live, "Expected store to adopt server-normalized live restoration edit");
    assert.equal(live?.original, "");
    assert.equal(live?.value, "Old subtitle");
    assert.equal(live?.deleted, undefined);
    assert.deepEqual(remoteKeys, [["/::poster:campfire-caption:sub"]]);

    store.dispose();
  } finally {
    globalThis.window = prevWindow;
    globalThis.localStorage = prevLocalStorage;
  }
});

test("build mismatch guard suppresses reconciliation on open pages during build switch", () => {
  const shouldReconcilePage = helpers.shouldReconcilePage as (buildCommit: string, serverCommit: string) => boolean;
  assert.equal(typeof shouldReconcilePage, "function");
  assert.equal(shouldReconcilePage("c1", "c2"), false);
  assert.equal(shouldReconcilePage("c2", "c2"), true);
  assert.equal(shouldReconcilePage("local", "c2"), true);
  assert.equal(shouldReconcilePage("c1", "building"), true);
});

test("unfitted notice formats page, label, before/after, and shows (empty) for blank values", () => {
  const formatUnfittedEdit = helpers.formatUnfittedEdit as (
    rec: Pick<EditRecord, "page" | "id" | "label" | "kind" | "source" | "original" | "value">,
  ) => { page: string; label: string; before: string; after: string; beforeEmpty: boolean; afterEmpty: boolean };
  assert.equal(typeof formatUnfittedEdit, "function");

  assert.deepEqual(
    formatUnfittedEdit(makeEdit({ page: "/", id: "home:phrase:0", label: "Intro line 1", original: "Old", value: "" })),
    { page: "Home", label: "Intro line 1", before: "Old", after: "(empty)", beforeEmpty: false, afterEmpty: true },
  );
  assert.deepEqual(
    formatUnfittedEdit(makeEdit({ page: "/case/emails", id: "emails:10:20", kind: "case-body", label: undefined, original: "", value: "Restored" })),
    { page: "Emails", label: "Body text", before: "(empty)", after: "Restored", beforeEmpty: true, afterEmpty: false },
  );
});
