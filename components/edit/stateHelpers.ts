// Pure state, outbox, polling, reload, undo-target, and Publish dialog helpers.
// Zero React or browser-global dependencies so every rule is unit-tested directly in Node.

import type { Comment, EditorState, Message, PendingText, PublishPhase, PublishState } from "./api";

export const OUTBOX_ITEM_PREFIX = "portfolio-edit-comment-outbox:v2:";
export const LEGACY_OUTBOX_KEY = "portfolio-edit-comment-outbox:v1";
export const RELOAD_IDLE_MS = 3000;

export type OutboxItem =
  | { id: string; kind: "create"; comment: Comment; createdAt: number; failedReason?: string }
  | { id: string; kind: "reply"; commentId: string; message: Message; createdAt: number; failedReason?: string };

export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

// ---------- Per-item outbox storage (no cross-tab overwrite) ----------

function parseOutboxItem(raw: string | null): OutboxItem | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OutboxItem>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.id !== "string") return null;
    if (parsed.kind === "create" && parsed.comment && typeof parsed.comment.id === "string") {
      return {
        id: parsed.id,
        kind: "create",
        comment: parsed.comment,
        createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : parsed.comment.createdAt || 0,
        ...(typeof parsed.failedReason === "string" ? { failedReason: parsed.failedReason } : {}),
      };
    }
    if (parsed.kind === "reply" && typeof parsed.commentId === "string" && parsed.message && typeof parsed.message.id === "string") {
      return {
        id: parsed.id,
        kind: "reply",
        commentId: parsed.commentId,
        message: parsed.message,
        createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : parsed.message.at || 0,
        ...(typeof parsed.failedReason === "string" ? { failedReason: parsed.failedReason } : {}),
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function writeOutboxItem(storage: StorageLike | null, item: OutboxItem): void {
  if (!storage) return;
  try {
    storage.setItem(OUTBOX_ITEM_PREFIX + item.id, JSON.stringify(item));
  } catch {
    // Ignore storage quota errors.
  }
}

export function removeOutboxItem(storage: StorageLike | null, itemId: string): void {
  if (!storage) return;
  try {
    storage.removeItem(OUTBOX_ITEM_PREFIX + itemId);
  } catch {
    // Ignore storage errors.
  }
}

export function readAllOutboxItems(storage: StorageLike | null): OutboxItem[] {
  if (!storage) return [];
  const byId = new Map<string, OutboxItem>();

  // Migrate any legacy v1 array entries into per-item keys without overwriting existing v2 items.
  try {
    const legacyRaw = storage.getItem(LEGACY_OUTBOX_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          const item = parseOutboxItem(JSON.stringify(entry));
          if (item && !storage.getItem(OUTBOX_ITEM_PREFIX + item.id)) {
            writeOutboxItem(storage, item);
          }
        }
      }
      storage.removeItem(LEGACY_OUTBOX_KEY);
    }
  } catch {
    // Ignore malformed legacy entry.
  }

  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !key.startsWith(OUTBOX_ITEM_PREFIX)) continue;
    const item = parseOutboxItem(storage.getItem(key));
    if (item) byId.set(item.id, item);
  }

  return Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt);
}

// ---------- Queue drain & plain failure reasons ----------

export function hasRetryableOutboxItems(items: readonly OutboxItem[]): boolean {
  return items.some((item) => !item.failedReason);
}

// Drain loop that keeps picking up newly enqueued items arriving while an earlier item is in flight.
export function createOutboxDrainer(sendItem: (item: OutboxItem) => Promise<"sent" | "refused" | "transient">) {
  let draining = false;
  let drainAgain = false;

  return async function drain(
    readQueue: () => OutboxItem[],
  ): Promise<{ sentAny: boolean; transientFailedIds: Set<string> }> {
    if (draining) {
      drainAgain = true;
      return { sentAny: false, transientFailedIds: new Set() };
    }
    draining = true;
    const attemptedTransient = new Set<string>();
    const transientFailedIds = new Set<string>();
    let sentAny = false;

    try {
      while (true) {
        drainAgain = false;
        const nextBatch = readQueue().filter((item) => !item.failedReason && !attemptedTransient.has(item.id));
        if (nextBatch.length === 0) {
          if (!drainAgain) break;
          continue;
        }
        for (const item of nextBatch) {
          const outcome = await sendItem(item);
          if (outcome === "sent") {
            sentAny = true;
          } else if (outcome === "transient") {
            attemptedTransient.add(item.id);
            transientFailedIds.add(item.kind === "create" ? item.comment.id : item.commentId);
          }
        }
      }
    } finally {
      draining = false;
    }

    return { sentAny, transientFailedIds };
  };
}

export function isPermanentClientFailure(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export function formatRefusalReason(status: number, rawMessage?: string): string {
  const clean = (rawMessage || "").trim();
  if (status === 404) return "This comment no longer exists on the server.";
  if (status === 409) return "This comment changed before your message arrived.";
  if (status === 403) return "This window is not allowed to save comments.";
  if (status === 413) return "This message is too long to save.";
  if (clean && !/^HTTP \d+$/i.test(clean)) return clean;
  return "The server could not save this.";
}

// ---------- Build reload guards ----------

export function shouldTriggerBuildReload(params: {
  servedCommit: string;
  buildCommit: string;
  lastReloadedCommit: string | null;
}): boolean {
  const { servedCommit, buildCommit, lastReloadedCommit } = params;
  if (!servedCommit || !buildCommit) return false;
  if (servedCommit === buildCommit) return false;
  if (lastReloadedCommit && lastReloadedCommit === servedCommit) return false;
  return true;
}

export function canExecuteBuildReload(params: {
  now: number;
  lastTypingAt: number;
  composing: boolean;
  editsSaved: boolean;
  hasRetryableOutbox: boolean;
  idleMs?: number;
}): boolean {
  if (params.composing) return false;
  if (params.now - params.lastTypingAt < (params.idleMs ?? RELOAD_IDLE_MS)) return false;
  if (!params.editsSaved) return false;
  if (params.hasRetryableOutbox) return false;
  return true;
}

// ---------- Fast polling rhythm ----------

export function isRunningPublishPhase(phase: PublishPhase): phase is RunningPublishPhase {
  return phase === "checking" || phase === "publishing" || phase === "deploying";
}

export function shouldUseFastPoll(params: {
  editorState: EditorState;
  comments: readonly Comment[];
  hasRetryableOutbox: boolean;
}): boolean {
  if (params.editorState.updating) return true;
  if (isRunningPublishPhase(params.editorState.publish.phase)) return true;
  if (params.hasRetryableOutbox) return true;
  return params.comments.some((c) => c.status === "open" || c.status === "working");
}

// ---------- Publish dialog state rules ----------

export type RunningPublishPhase = "checking" | "publishing" | "deploying";

export function initialPublishDialogView(
  publishState: PublishState,
  seenFailedAt: number | null,
): "review" | "progress" {
  if (isRunningPublishPhase(publishState.phase)) return "progress";
  if (publishState.phase === "failed") {
    const stamp = publishState.finishedAt ?? publishState.startedAt ?? -1;
    if (seenFailedAt === null || stamp !== seenFailedAt) return "progress";
  }
  return "review";
}

export function computePhaseStepState(
  current: PublishPhase,
  step: RunningPublishPhase,
  lastRunningPhase: RunningPublishPhase,
  pushed = false,
): "done" | "active" | "pending" | "failed" {
  const order: Record<RunningPublishPhase, number> = {
    checking: 0,
    publishing: 1,
    deploying: 2,
  };
  if (current === "live") return "done";
  if (current === "failed") {
    const failedPhase: RunningPublishPhase = pushed ? "deploying" : lastRunningPhase;
    const failedIdx = order[failedPhase] ?? 0;
    const stepIdx = order[step];
    if (stepIdx < failedIdx) return "done";
    if (stepIdx === failedIdx) return "failed";
    return "pending";
  }
  const curIdx = isRunningPublishPhase(current) ? order[current] : -1;
  const stepIdx = order[step];
  if (curIdx > stepIdx) return "done";
  if (curIdx === stepIdx) return "active";
  return "pending";
}

export function reconcileUncheckedKeys(
  prevUnchecked: ReadonlySet<string>,
  nextItems: readonly PendingText[],
): Set<string> {
  const present = new Set(nextItems.map((t) => t.key));
  const next = new Set<string>();
  for (const key of prevUnchecked) {
    if (present.has(key)) next.add(key);
  }
  return next;
}

// ---------- Page undo/redo target guard ----------

export interface UndoTargetLike {
  tagName?: string;
  closest?(selector: string): unknown;
}

// Page-level Cmd/Ctrl+Z and Ctrl+Y must ignore inputs, textareas, selects, and editor UI
// controls that are not editable copies of page text.
export function shouldIgnorePageUndoTarget(target: UndoTargetLike | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.closest?.("input, textarea, select")) return true;
  if (target.closest?.("[data-edit-ui]")) {
    const isEditablePageCopy = Boolean(
      target.closest?.("[data-edit-field], [data-edit-abbr-editor]"),
    );
    if (!isEditablePageCopy) return true;
  }
  return false;
}

// ---------- Hidden-copy popup editable text check ----------

export function isNonContentEditUi(el: { closest?(selector: string): unknown } | null | undefined): boolean {
  if (!el) return false;
  if (!el.closest?.("[data-edit-ui]")) return false;
  if (el.closest?.("[data-edit-abbr-editor], .edit-notes-item")) return false;
  return true;
}

export const LIVE_NOTICE_MS = 10 * 60 * 1000;

export function shouldShowLiveNotice(publish: PublishState, pendingCount: number, now: number): boolean {
  return publish.phase === "live" && pendingCount === 0 &&
    typeof publish.finishedAt === "number" && now < publish.finishedAt + LIVE_NOTICE_MS;
}
