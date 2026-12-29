"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  deleteComment,
  fetchComments,
  fetchEditorState,
  makeClientId,
  postComment,
  postCommentMessage,
  postCommentStatus,
  type Comment,
  type EditorState,
  type Message,
} from "./api";
import type { DomEditorController } from "./domEditor";
import type { RevealState } from "./markdown";
import {
  canExecuteBuildReload,
  createOutboxDrainer,
  formatRefusalReason,
  hasRetryableOutboxItems,
  isPermanentClientFailure,
  OUTBOX_ITEM_PREFIX,
  readAllOutboxItems,
  removeOutboxItem,
  shouldTriggerBuildReload,
  shouldUseFastPoll,
  writeOutboxItem,
  type OutboxItem,
} from "./stateHelpers";
import { BUILD_COMMIT, type EditStore } from "./store";

const FAST_POLL_MS = 3000;
const SLOW_POLL_MS = 20000;
const RETRY_DELAYS_MS = [1000, 2000, 3000, 5000];
const RESOLVED_UNDO_MS = 6000;

const RELOAD_STATE_KEY = "portfolio-edit-reload-state:v1";
const RELOADED_COMMIT_KEY = "portfolio-edit-reloaded-commit:v1";
const JUMP_TARGET_KEY = "portfolio-edit-jump-target:v1";

export interface ReloadSnapshot {
  page: string;
  scrollX: number;
  scrollY: number;
  reveal?: RevealState;
  at: number;
}

export type JumpTarget =
  | { kind: "comment"; page: string; commentId: string; at: number }
  | { kind: "edit"; page: string; key: string; at: number };

export interface RefusedItemInfo {
  outboxId: string;
  commentId: string;
  kind: "create" | "reply";
  reason: string;
}

const DEFAULT_STATE: EditorState = {
  commit: BUILD_COMMIT,
  updating: false,
  editsRev: -1,
  commentsRev: -1,
  pendingCount: 0,
  openComments: 0,
  publish: { phase: "idle" },
};

function getLocalStorageSafe(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function getLastReloadedCommit(): string | null {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage.getItem(RELOADED_COMMIT_KEY) : null;
  } catch {
    return null;
  }
}

function setLastReloadedCommit(commit: string | null) {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (commit) sessionStorage.setItem(RELOADED_COMMIT_KEY, commit);
    else sessionStorage.removeItem(RELOADED_COMMIT_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function saveReloadSnapshot(snap: ReloadSnapshot) {
  try {
    sessionStorage.setItem(RELOAD_STATE_KEY, JSON.stringify(snap));
  } catch {
    // Ignore storage errors.
  }
}

export function consumeReloadSnapshot(page: string): ReloadSnapshot | null {
  try {
    const raw = sessionStorage.getItem(RELOAD_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ReloadSnapshot;
    if (!parsed || parsed.page !== page || Date.now() - parsed.at > 60_000) {
      if (parsed && Date.now() - parsed.at > 60_000) sessionStorage.removeItem(RELOAD_STATE_KEY);
      return null;
    }
    sessionStorage.removeItem(RELOAD_STATE_KEY);
    return parsed;
  } catch {
    return null;
  }
}

export function saveJumpTarget(target: JumpTarget) {
  try {
    sessionStorage.setItem(JUMP_TARGET_KEY, JSON.stringify(target));
  } catch {
    // Ignore storage errors.
  }
}

export function consumeJumpTarget(page: string): JumpTarget | null {
  try {
    const raw = sessionStorage.getItem(JUMP_TARGET_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as JumpTarget;
    if (!parsed || parsed.page !== page || Date.now() - parsed.at > 30_000) {
      if (parsed && Date.now() - parsed.at > 30_000) sessionStorage.removeItem(JUMP_TARGET_KEY);
      return null;
    }
    sessionStorage.removeItem(JUMP_TARGET_KEY);
    return parsed;
  } catch {
    return null;
  }
}

export function useEditorState({
  page,
  storeRef,
  editorRef,
}: {
  page: string;
  storeRef: React.RefObject<EditStore | null>;
  editorRef: React.RefObject<DomEditorController | null>;
}) {
  const [editorState, setEditorState] = useState<EditorState>(DEFAULT_STATE);
  const [serverComments, setServerComments] = useState<Comment[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>(() => readAllOutboxItems(getLocalStorageSafe()));
  const [retryingCommentIds, setRetryingCommentIds] = useState<Set<string>>(() => new Set());
  const [resolvedUndo, setResolvedUndo] = useState<Map<string, Comment>>(() => new Map());

  const outboxRef = useRef<OutboxItem[]>(outbox);
  const lastEditsRevRef = useRef<number | null>(null);
  const lastCommentsRevRef = useRef<number | null>(null);
  const lastTypingAtRef = useRef<number>(0);
  const composingRef = useRef<boolean>(false);
  const reloadTargetCommitRef = useRef<string | null>(null);
  const retryCountRef = useRef<number>(0);
  const retryTimerRef = useRef<number | null>(null);
  const drainerRef = useRef<ReturnType<typeof createOutboxDrainer> | null>(null);
  const undoTimersRef = useRef<Map<string, number>>(new Map());
  const pollTimerRef = useRef<number | null>(null);
  const pollFnRef = useRef<() => Promise<void>>(async () => {});
  const flushOutboxRef = useRef<() => Promise<void>>(async () => {});

  const syncOutboxFromStorage = useCallback(() => {
    const all = readAllOutboxItems(getLocalStorageSafe());
    outboxRef.current = all;
    setOutbox(all);
    return all;
  }, []);

  // Track recent typing and IME composition across editable blocks and comment inputs.
  useEffect(() => {
    const markTyping = () => {
      lastTypingAtRef.current = Date.now();
    };
    const onCompStart = () => {
      composingRef.current = true;
      lastTypingAtRef.current = Date.now();
    };
    const onCompEnd = () => {
      composingRef.current = false;
      lastTypingAtRef.current = Date.now();
    };
    document.addEventListener("input", markTyping, true);
    document.addEventListener("keydown", markTyping, true);
    document.addEventListener("compositionstart", onCompStart, true);
    document.addEventListener("compositionend", onCompEnd, true);
    return () => {
      document.removeEventListener("input", markTyping, true);
      document.removeEventListener("keydown", markTyping, true);
      document.removeEventListener("compositionstart", onCompStart, true);
      document.removeEventListener("compositionend", onCompEnd, true);
    };
  }, []);

  const loadCommentsNow = useCallback(async () => {
    try {
      const data = await fetchComments();
      lastCommentsRevRef.current = data.rev;
      setServerComments(Array.isArray(data.comments) ? data.comments : []);
    } catch {
      // Transient fetch error; next poll will retry.
    }
  }, []);

  // Drain all retryable outbox items; if a new item arrives mid-flight, keep draining until empty.
  const flushOutbox = useCallback(async () => {
    const storage = getLocalStorageSafe();
    if (!drainerRef.current) {
      drainerRef.current = createOutboxDrainer(async (item) => {
        try {
          if (item.kind === "create") {
            const res = await postComment(item.comment);
            if (res?.comment) {
              setServerComments((prev) => {
                const filtered = prev.filter((c) => c.id !== res.comment.id);
                return [...filtered, res.comment];
              });
            }
            removeOutboxItem(storage, item.id);
            syncOutboxFromStorage();
            return "sent";
          }
          const res = await postCommentMessage(item.commentId, {
            id: item.message.id,
            text: item.message.text,
          });
          if (res?.comment) {
            setServerComments((prev) => {
              const exists = prev.some((c) => c.id === res.comment.id);
              return exists ? prev.map((c) => (c.id === res.comment.id ? res.comment : c)) : [...prev, res.comment];
            });
          }
          removeOutboxItem(storage, item.id);
          syncOutboxFromStorage();
          return "sent";
        } catch (err) {
          if (err instanceof ApiError && isPermanentClientFailure(err.status)) {
            const refused: OutboxItem = {
              ...item,
              failedReason: formatRefusalReason(err.status, err.message),
            };
            writeOutboxItem(storage, refused);
            syncOutboxFromStorage();
            return "refused";
          }
          return "transient";
        }
      });
    }

    const { sentAny, transientFailedIds } = await drainerRef.current(() => syncOutboxFromStorage());
    syncOutboxFromStorage();
    setRetryingCommentIds(transientFailedIds);

    if (transientFailedIds.size > 0) {
      const delay = RETRY_DELAYS_MS[Math.min(retryCountRef.current, RETRY_DELAYS_MS.length - 1)];
      retryCountRef.current += 1;
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        void flushOutboxRef.current();
      }, delay);
    } else {
      retryCountRef.current = 0;
      if (sentAny) void pollFnRef.current();
    }
  }, [syncOutboxFromStorage]);

  useEffect(() => {
    flushOutboxRef.current = flushOutbox;
  }, [flushOutbox]);

  // Trigger a safe reload once typing/IME pauses for 3s and all edits + retryable outbox items are saved.
  const scheduleSafeReload = useCallback(
    (servedCommit: string) => {
      if (reloadTargetCommitRef.current === servedCommit) return;
      reloadTargetCommitRef.current = servedCommit;

      const attempt = () => {
        if (reloadTargetCommitRef.current !== servedCommit) return;
        const store = storeRef.current;
        const editsSaved = !store || (store.getStatus() === "saved" && !store.hasPendingEdits());
        const hasRetryable = hasRetryableOutboxItems(outboxRef.current);

        if (
          canExecuteBuildReload({
            now: Date.now(),
            lastTypingAt: lastTypingAtRef.current,
            composing: composingRef.current,
            editsSaved,
            hasRetryableOutbox: hasRetryable,
          })
        ) {
          const reveal = editorRef.current?.captureCurrentPageReveal();
          setLastReloadedCommit(servedCommit);
          saveReloadSnapshot({
            page,
            scrollX: window.scrollX,
            scrollY: window.scrollY,
            reveal,
            at: Date.now(),
          });
          window.location.reload();
          return;
        }

        if (store && store.hasPendingEdits()) {
          void store.flushNow();
        }
        window.setTimeout(attempt, 500);
      };

      window.setTimeout(attempt, 200);
    },
    [editorRef, page, storeRef],
  );

  const pollStateNow = useCallback(async () => {
    try {
      const next = await fetchEditorState();
      setEditorState(next);

      if (lastEditsRevRef.current === null) {
        lastEditsRevRef.current = next.editsRev;
      } else if (next.editsRev !== lastEditsRevRef.current) {
        lastEditsRevRef.current = next.editsRev;
        void storeRef.current?.syncFromServer();
      }

      if (lastCommentsRevRef.current === null || next.commentsRev !== lastCommentsRevRef.current) {
        void loadCommentsNow();
      }

      if (next.commit && BUILD_COMMIT && next.commit === BUILD_COMMIT) {
        setLastReloadedCommit(null);
      } else if (
        shouldTriggerBuildReload({
          servedCommit: next.commit,
          buildCommit: BUILD_COMMIT,
          lastReloadedCommit: getLastReloadedCommit(),
        })
      ) {
        scheduleSafeReload(next.commit);
      }
    } catch {
      // Ignore transient offline poll failures.
    }
  }, [loadCommentsNow, scheduleSafeReload, storeRef]);

  useEffect(() => {
    pollFnRef.current = pollStateNow;
  }, [pollStateNow]);

  // Combine server comments with optimistic/refused outbox items so unsent text never disappears.
  const { comments, refusedByCommentId } = useMemo(() => {
    const byId = new Map<string, Comment>();
    const refused = new Map<string, RefusedItemInfo>();

    for (const c of serverComments) {
      if (c.status !== "resolved") byId.set(c.id, c);
    }

    for (const item of outbox) {
      if (item.kind === "create") {
        if (!byId.has(item.comment.id)) {
          byId.set(item.comment.id, item.comment);
        }
        if (item.failedReason) {
          refused.set(item.comment.id, {
            outboxId: item.id,
            commentId: item.comment.id,
            kind: "create",
            reason: item.failedReason,
          });
        }
      } else {
        const existing = byId.get(item.commentId);
        if (existing) {
          const alreadyPresent = existing.messages.some((m) => m.id === item.message.id);
          byId.set(item.commentId, {
            ...existing,
            status: item.failedReason ? existing.status : "open",
            updatedAt: Math.max(existing.updatedAt, item.message.at),
            messages: alreadyPresent ? existing.messages : [...existing.messages, item.message],
          });
        }
        if (item.failedReason) {
          refused.set(item.commentId, {
            outboxId: item.id,
            commentId: item.commentId,
            kind: "reply",
            reason: item.failedReason,
          });
        }
      }
    }

    for (const resolvedId of resolvedUndo.keys()) {
      byId.delete(resolvedId);
    }

    return {
      comments: Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt),
      refusedByCommentId: refused,
    };
  }, [serverComments, outbox, resolvedUndo]);

  const hasRetryable = useMemo(() => hasRetryableOutboxItems(outbox), [outbox]);

  const shouldPollFast = useMemo(
    () =>
      shouldUseFastPoll({
        editorState,
        comments,
        hasRetryableOutbox: hasRetryable || retryingCommentIds.size > 0,
      }),
    [comments, editorState, hasRetryable, retryingCommentIds.size],
  );

  // Visible-only polling loop + cross-tab storage pickup for unsent outbox entries.
  useEffect(() => {
    let alive = true;

    const clearPoll = () => {
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };

    const scheduleNext = () => {
      clearPoll();
      if (!alive || document.visibilityState !== "visible") return;
      pollTimerRef.current = window.setTimeout(async () => {
        if (!alive || document.visibilityState !== "visible") return;
        await pollFnRef.current();
        scheduleNext();
      }, shouldPollFast ? FAST_POLL_MS : SLOW_POLL_MS);
    };

    if (document.visibilityState === "visible") {
      scheduleNext();
    }

    const onWake = () => {
      if (!alive || document.visibilityState !== "visible") {
        clearPoll();
        return;
      }
      const items = syncOutboxFromStorage();
      void pollFnRef.current().then(() => scheduleNext());
      if (hasRetryableOutboxItems(items)) void flushOutboxRef.current();
    };

    const onOnline = () => {
      const items = syncOutboxFromStorage();
      if (hasRetryableOutboxItems(items)) void flushOutboxRef.current();
      if (document.visibilityState === "visible") void pollFnRef.current();
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && !e.key.startsWith(OUTBOX_ITEM_PREFIX)) return;
      const items = syncOutboxFromStorage();
      if (hasRetryableOutboxItems(items)) void flushOutboxRef.current();
    };

    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onOnline);
    window.addEventListener("storage", onStorage);

    return () => {
      alive = false;
      clearPoll();
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("storage", onStorage);
    };
  }, [shouldPollFast, syncOutboxFromStorage]);

  // Initial fetch on mount + pick up any outbox entries left by this or another tab.
  useEffect(() => {
    const undoTimers = undoTimersRef.current;
    const initTimer = window.setTimeout(() => {
      const items = syncOutboxFromStorage();
      if (document.visibilityState === "visible") {
        void pollFnRef.current();
      }
      if (hasRetryableOutboxItems(items)) {
        void flushOutboxRef.current();
      }
    }, 0);
    return () => {
      window.clearTimeout(initTimer);
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
      for (const t of undoTimers.values()) window.clearTimeout(t);
      undoTimers.clear();
    };
  }, [syncOutboxFromStorage]);

  const createComment = useCallback(
    (comment: Comment) => {
      const item: OutboxItem = {
        id: `create:${comment.id}`,
        kind: "create",
        comment,
        createdAt: comment.createdAt,
      };
      writeOutboxItem(getLocalStorageSafe(), item);
      syncOutboxFromStorage();
      void flushOutboxRef.current();
    },
    [syncOutboxFromStorage],
  );

  const replyToComment = useCallback(
    (commentId: string, text: string) => {
      const now = Date.now();
      const message: Message = {
        id: makeClientId(),
        from: "owner",
        text,
        at: now,
      };
      const item: OutboxItem = {
        id: `reply:${message.id}`,
        kind: "reply",
        commentId,
        message,
        createdAt: now,
      };
      writeOutboxItem(getLocalStorageSafe(), item);
      syncOutboxFromStorage();
      void flushOutboxRef.current();
    },
    [syncOutboxFromStorage],
  );

  const retryRefusedItem = useCallback(
    (outboxId: string) => {
      const storage = getLocalStorageSafe();
      const items = readAllOutboxItems(storage);
      const target = items.find((i) => i.id === outboxId);
      if (!target) return;
      const cleared: OutboxItem = { ...target };
      delete cleared.failedReason;
      writeOutboxItem(storage, cleared);
      syncOutboxFromStorage();
      void flushOutboxRef.current();
    },
    [syncOutboxFromStorage],
  );

  const deleteRefusedItem = useCallback(
    (outboxId: string) => {
      removeOutboxItem(getLocalStorageSafe(), outboxId);
      syncOutboxFromStorage();
    },
    [syncOutboxFromStorage],
  );

  const resolveComment = useCallback(
    async (comment: Comment) => {
      const prevTimer = undoTimersRef.current.get(comment.id);
      if (prevTimer !== undefined) window.clearTimeout(prevTimer);

      setResolvedUndo((prev) => {
        const next = new Map(prev);
        next.set(comment.id, comment);
        return next;
      });

      const timer = window.setTimeout(() => {
        undoTimersRef.current.delete(comment.id);
        setResolvedUndo((prev) => {
          if (!prev.has(comment.id)) return prev;
          const next = new Map(prev);
          next.delete(comment.id);
          return next;
        });
      }, RESOLVED_UNDO_MS);
      undoTimersRef.current.set(comment.id, timer);

      try {
        await postCommentStatus(comment.id, "resolved");
        setServerComments((prev) => prev.filter((c) => c.id !== comment.id));
        void pollStateNow();
      } catch {
        window.clearTimeout(timer);
        undoTimersRef.current.delete(comment.id);
        setResolvedUndo((prev) => {
          const next = new Map(prev);
          next.delete(comment.id);
          return next;
        });
      }
    },
    [pollStateNow],
  );

  const undoResolveComment = useCallback(
    async (commentId: string) => {
      const timer = undoTimersRef.current.get(commentId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        undoTimersRef.current.delete(commentId);
      }

      const saved = resolvedUndo.get(commentId);
      setResolvedUndo((prev) => {
        const next = new Map(prev);
        next.delete(commentId);
        return next;
      });

      if (saved) {
        setServerComments((prev) => {
          const filtered = prev.filter((c) => c.id !== commentId);
          return [...filtered, { ...saved, status: "done" }];
        });
      }

      try {
        const res = await postCommentStatus(commentId, "done");
        if (res?.comment) {
          setServerComments((prev) => {
            const filtered = prev.filter((c) => c.id !== res.comment.id);
            return [...filtered, res.comment];
          });
        }
        void pollStateNow();
      } catch {
        void loadCommentsNow();
      }
    },
    [loadCommentsNow, pollStateNow, resolvedUndo],
  );

  const removeComment = useCallback(
    async (commentId: string): Promise<boolean> => {
      const storage = getLocalStorageSafe();
      const unsent = readAllOutboxItems(storage).filter((x) => x.kind === "create" && x.comment.id === commentId);
      if (unsent.length > 0) {
        for (const u of unsent) removeOutboxItem(storage, u.id);
        syncOutboxFromStorage();
        setRetryingCommentIds((prev) => {
          const next = new Set(prev);
          next.delete(commentId);
          return next;
        });
        return true;
      }

      try {
        await deleteComment(commentId);
        setServerComments((prev) => prev.filter((c) => c.id !== commentId));
        void pollStateNow();
        return true;
      } catch {
        void loadCommentsNow();
        return false;
      }
    },
    [loadCommentsNow, pollStateNow, syncOutboxFromStorage],
  );

  return {
    editorState,
    comments,
    resolvedUndo,
    retryingCommentIds,
    refusedByCommentId,
    pollStateNow,
    createComment,
    replyToComment,
    retryRefusedItem,
    deleteRefusedItem,
    resolveComment,
    undoResolveComment,
    removeComment,
  };
}
