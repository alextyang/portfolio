import assert from "node:assert/strict";
import test from "node:test";
import type * as HelpersMod from "./stateHelpers";
import type * as StoreMod from "./store";

const {
  canExecuteBuildReload,
  computePhaseStepState,
  createOutboxDrainer,
  formatRefusalReason,
  hasRetryableOutboxItems,
  initialPublishDialogView,
  isNonContentEditUi,
  isPermanentClientFailure,
  LEGACY_OUTBOX_KEY,
  OUTBOX_ITEM_PREFIX,
  readAllOutboxItems,
  reconcileUncheckedKeys,
  removeOutboxItem,
  shouldIgnorePageUndoTarget,
  shouldTriggerBuildReload,
  shouldUseFastPoll,
  writeOutboxItem,
} = (await import(new URL("./stateHelpers.ts", import.meta.url).href)) as typeof HelpersMod;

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
  };
}

function makeComment(id: string, status: "open" | "working" | "done" | "question" = "open") {
  return {
    id,
    page: "/",
    anchors: [],
    viewport: { width: 1440, height: 900 },
    top: 100,
    status,
    messages: [{ id: `m-${id}`, from: "owner" as const, text: `Comment ${id}`, at: 1000 }],
    commit: "c1",
    createdAt: 1000,
    updatedAt: 1000,
  };
}

test("per-item outbox storage prevents another tab from erasing unsent comments", () => {
  const storage = makeMemoryStorage();
  const itemA = { id: "create:cA", kind: "create" as const, comment: makeComment("cA"), createdAt: 100 };
  const itemB = { id: "create:cB", kind: "create" as const, comment: makeComment("cB"), createdAt: 200 };

  // Tab 1 writes itemA; Tab 2 writes itemB independently without overwriting itemA.
  writeOutboxItem(storage, itemA);
  writeOutboxItem(storage, itemB);
  assert.ok(storage.getItem(OUTBOX_ITEM_PREFIX + itemA.id));
  assert.ok(storage.getItem(OUTBOX_ITEM_PREFIX + itemB.id));
  assert.deepEqual(
    readAllOutboxItems(storage).map((x) => x.id),
    ["create:cA", "create:cB"],
  );

  // Tab 1 finishes sending itemA and removes only itemA; itemB stays intact.
  removeOutboxItem(storage, itemA.id);
  assert.deepEqual(
    readAllOutboxItems(storage).map((x) => x.id),
    ["create:cB"],
  );

  // Legacy v1 array migrates cleanly without dropping existing v2 entries.
  const legacyItem = { id: "create:cLegacy", kind: "create" as const, comment: makeComment("cLegacy"), createdAt: 50 };
  storage.setItem(LEGACY_OUTBOX_KEY, JSON.stringify([legacyItem]));
  assert.deepEqual(
    readAllOutboxItems(storage).map((x) => x.id),
    ["create:cLegacy", "create:cB"],
  );
  assert.equal(storage.getItem(LEGACY_OUTBOX_KEY), null);
});

test("build reload waits during IME composition and restarts 3s pause after compositionend", () => {
  assert.equal(
    canExecuteBuildReload({
      now: 10_000,
      lastTypingAt: 1_000,
      composing: true,
      editsSaved: true,
      hasRetryableOutbox: false,
    }),
    false,
  );
  assert.equal(
    canExecuteBuildReload({
      now: 12_500,
      lastTypingAt: 10_000, // compositionend reset timestamp
      composing: false,
      editsSaved: true,
      hasRetryableOutbox: false,
    }),
    false,
  );
  assert.equal(
    canExecuteBuildReload({
      now: 13_000,
      lastTypingAt: 10_000,
      composing: false,
      editsSaved: true,
      hasRetryableOutbox: false,
    }),
    true,
  );
});

test("page undo ignores comment inputs/controls while allowing editable hidden-copy popups", () => {
  const makeTarget = (tag: string, matches: string[]) => ({
    tagName: tag,
    closest(sel: string) {
      const parts = sel.split(",").map((s) => s.trim());
      return parts.some((p) => matches.includes(p)) ? {} : null;
    },
  });

  // Comment textarea & inputs inside editor UI must be ignored by page undo.
  assert.equal(shouldIgnorePageUndoTarget(makeTarget("TEXTAREA", ["textarea", "[data-edit-ui]"])), true);
  assert.equal(shouldIgnorePageUndoTarget(makeTarget("INPUT", ["input", "[data-edit-ui]"])), true);
  assert.equal(shouldIgnorePageUndoTarget(makeTarget("DIV", ["[data-edit-ui]"])), true);

  // Editable page content and hidden-copy popup fields remain page-undoable and selectable.
  const pagePara = makeTarget("P", []);
  const printerNote = makeTarget("P", ["[data-edit-ui]", "[data-edit-field]", ".edit-notes-item"]);
  const abbrEditor = makeTarget("DIV", ["[data-edit-ui]", "[data-edit-abbr-editor]"]);
  const commentCard = makeTarget("DIV", ["[data-edit-ui]"]);

  assert.equal(shouldIgnorePageUndoTarget(pagePara), false);
  assert.equal(shouldIgnorePageUndoTarget(printerNote), false);
  assert.equal(shouldIgnorePageUndoTarget(abbrEditor), false);

  assert.equal(isNonContentEditUi(pagePara), false);
  assert.equal(isNonContentEditUi(printerNote), false);
  assert.equal(isNonContentEditUi(abbrEditor), false);
  assert.equal(isNonContentEditUi(commentCard), true);
});

test("comment queued while another is in flight is drained in the same loop", async () => {
  const storage = makeMemoryStorage();
  const item1 = { id: "create:c1", kind: "create" as const, comment: makeComment("c1"), createdAt: 100 };
  const item2 = { id: "create:c2", kind: "create" as const, comment: makeComment("c2"), createdAt: 200 };
  writeOutboxItem(storage, item1);

  const sentOrder: string[] = [];
  let releaseFirst!: () => void;
  const firstInFlight = new Promise<void>((r) => {
    releaseFirst = r;
  });

  const drain = createOutboxDrainer(async (item) => {
    if (item.id === item1.id) await firstInFlight;
    sentOrder.push(item.id);
    removeOutboxItem(storage, item.id);
    return "sent";
  });

  const p1 = drain(() => readAllOutboxItems(storage));
  // Enqueue item2 while item1 is still in flight and call drain again.
  writeOutboxItem(storage, item2);
  const p2 = drain(() => readAllOutboxItems(storage));
  releaseFirst();

  await Promise.all([p1, p2]);
  assert.deepEqual(sentOrder, ["create:c1", "create:c2"]);
  assert.deepEqual(readAllOutboxItems(storage), []);
});

test("server-refused 4xx items stay visible without blocking reload or fast-polling", () => {
  assert.equal(isPermanentClientFailure(400), true);
  assert.equal(isPermanentClientFailure(409), true);
  assert.equal(isPermanentClientFailure(408), false);
  assert.equal(isPermanentClientFailure(429), false);
  assert.equal(isPermanentClientFailure(503), false);

  const reason = formatRefusalReason(404, "HTTP 404");
  assert.ok(reason.length > 0 && !reason.includes("404"));

  const refusedItems = [
    { id: "create:c1", kind: "create" as const, comment: makeComment("c1"), createdAt: 100, failedReason: reason },
  ];
  assert.equal(hasRetryableOutboxItems(refusedItems), false);
  assert.equal(
    canExecuteBuildReload({
      now: 10_000,
      lastTypingAt: 1_000,
      composing: false,
      editsSaved: true,
      hasRetryableOutbox: hasRetryableOutboxItems(refusedItems),
    }),
    true,
  );
});

test("Publish dialog opens on review except while running or on an unseen failure", () => {
  assert.equal(initialPublishDialogView({ phase: "idle" }, null), "review");
  assert.equal(initialPublishDialogView({ phase: "live", finishedAt: 500 }, null), "review");
  assert.equal(initialPublishDialogView({ phase: "publishing", startedAt: 500 }, null), "progress");
  assert.equal(initialPublishDialogView({ phase: "failed", finishedAt: 900 }, null), "progress");
  assert.equal(initialPublishDialogView({ phase: "failed", finishedAt: 900 }, 900), "review");
  assert.equal(initialPublishDialogView({ phase: "failed", finishedAt: 1200 }, 900), "progress");
});

test("Publish failure marks the last running phase rather than always Checking", () => {
  assert.equal(computePhaseStepState("failed", "checking", "deploying"), "done");
  assert.equal(computePhaseStepState("failed", "publishing", "deploying"), "done");
  assert.equal(computePhaseStepState("failed", "deploying", "deploying"), "failed");

  assert.equal(computePhaseStepState("failed", "checking", "publishing"), "done");
  assert.equal(computePhaseStepState("failed", "publishing", "publishing"), "failed");
  assert.equal(computePhaseStepState("failed", "deploying", "publishing"), "pending");

  // Even if the client missed the deploying poll, pushed=true implies failure in deploying.
  assert.equal(computePhaseStepState("failed", "checking", "checking", true), "done");
  assert.equal(computePhaseStepState("failed", "publishing", "checking", true), "done");
  assert.equal(computePhaseStepState("failed", "deploying", "checking", true), "failed");
});

test("reconcileUncheckedKeys preserves unticked items across pending list reloads", () => {
  const prevUnchecked = new Set(["/::a", "/::gone"]);
  const nextItems = [
    { key: "/::a", updatedAt: 1, page: "/", pageTitle: "Home", label: "A", before: "1", after: "2", publishable: true },
    { key: "/::b", updatedAt: 2, page: "/", pageTitle: "Home", label: "B", before: "3", after: "4", publishable: true },
  ];
  const reconciled = reconcileUncheckedKeys(prevUnchecked, nextItems);
  assert.deepEqual([...reconciled], ["/::a"]);
});

test("openComments > 0 alone does not keep 3s fast poll when comments are done/question", () => {
  const baseState = {
    commit: "c1",
    updating: false,
    editsRev: 1,
    commentsRev: 1,
    pendingCount: 0,
    openComments: 3, // server counts unresolved comments including done/question
    publish: { phase: "idle" as const },
  };
  assert.equal(
    shouldUseFastPoll({
      editorState: baseState,
      comments: [makeComment("c1", "done"), makeComment("c2", "question")],
      hasRetryableOutbox: false,
    }),
    false,
  );
  assert.equal(
    shouldUseFastPoll({
      editorState: baseState,
      comments: [makeComment("c1", "working")],
      hasRetryableOutbox: false,
    }),
    true,
  );
  assert.equal(
    shouldUseFastPoll({
      editorState: { ...baseState, openComments: 0, updating: true },
      comments: [],
      hasRetryableOutbox: false,
    }),
    true,
  );
});

test("never reloads twice for the same served commit, but reloads for a newer commit", () => {
  assert.equal(
    shouldTriggerBuildReload({ servedCommit: "c2", buildCommit: "c1", lastReloadedCommit: null }),
    true,
  );
  assert.equal(
    shouldTriggerBuildReload({ servedCommit: "c2", buildCommit: "c1", lastReloadedCommit: "c2" }),
    false,
  );
  assert.equal(
    shouldTriggerBuildReload({ servedCommit: "c3", buildCommit: "c1", lastReloadedCommit: "c2" }),
    true,
  );
});

test("reportPublished sends reason: applied-upstream with upstream-applied deletions", async () => {
  const storage = makeMemoryStorage();
  const store = new EditStore({ storage, tabId: "t1" });
  let postedBody: unknown = null;

  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.body && typeof init.body === "string") {
      postedBody = JSON.parse(init.body);
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  store.reportPublished([{ key: "/::home:name", updatedAt: 42 }], mockFetch);
  await Promise.resolve();

  assert.deepEqual(postedBody, {
    dropped: [{ key: "/::home:name", updatedAt: 42, reason: "applied-upstream" }],
    reason: "applied-upstream",
  });
  store.dispose();
});

test("Live notice expires ten minutes after completion and hides for pending changes", async () => {
  const { shouldShowLiveNotice, LIVE_NOTICE_MS } = (await import(new URL("./stateHelpers.ts", import.meta.url).href)) as typeof HelpersMod;
  const live = { phase: "live" as const, finishedAt: 1000 };
  assert.equal(shouldShowLiveNotice(live, 0, 1000), true);
  assert.equal(shouldShowLiveNotice(live, 1, 1000), false);
  assert.equal(shouldShowLiveNotice(live, 0, 1000 + LIVE_NOTICE_MS - 1), true);
  assert.equal(shouldShowLiveNotice(live, 0, 1000 + LIVE_NOTICE_MS), false);
  assert.equal(shouldShowLiveNotice({ phase: "live" }, 0, 1000), false);
  assert.equal(shouldShowLiveNotice({ phase: "deploying", finishedAt: 1000 }, 0, 1000), false);
});
