"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import "./edit.css";
import type { Comment } from "./api";
import { CommentLayer } from "./CommentLayer";
import { CornerBar } from "./CornerBar";
import { DomEditorController } from "./domEditor";
import type { EditRecord } from "./markdown";
import { MarginControls } from "./MarginControls";
import { editorPageName } from "./pageName.mjs";
import { PublishDialog } from "./PublishDialog";
import { EditStore, type SaveStatus } from "./store";
import {
  consumeJumpTarget,
  consumeReloadSnapshot,
  saveJumpTarget,
  useEditorState,
} from "./useEditorState";

export function EditLayer() {
  const rawPathname = usePathname();
  const router = useRouter();
  const page = editorPageName(rawPathname || "/");

  const storeRef = useRef<EditStore | null>(null);
  const editorRef = useRef<DomEditorController | null>(null);

  const [status, setStatus] = useState<SaveStatus>("saved");
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [unfitted, setUnfitted] = useState<EditRecord[]>([]);
  const [layoutTick, setLayoutTick] = useState(0);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishOpenMode, setPublishOpenMode] = useState<"auto" | "live">("auto");
  const [jumpToCommentId, setJumpToCommentId] = useState<string | null>(null);
  const [externalPopupReq, setExternalPopupReq] = useState<{
    kind: "abbr" | "printer-notes";
    target: HTMLElement | null;
  } | null>(null);

  const bumpLayout = useCallback(() => {
    setLayoutTick((t) => t + 1);
  }, []);

  const syncBarState = useCallback((store: EditStore, currentPage: string) => {
    setStatus(store.getStatus());
    setCanUndo(store.canUndo(currentPage));
    setCanRedo(store.canRedo(currentPage));
    setUnfitted(store.getUnfittedForPage(currentPage));
  }, []);

  const {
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
  } = useEditorState({
    page,
    storeRef,
    editorRef,
  });

  // Trigger a quick state refresh whenever local edits finish saving so pendingCount stays accurate.
  const prevStatusRef = useRef<SaveStatus>(status);
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;
    if (prev !== "saved" && status === "saved") {
      void pollStateNow();
    }
  }, [status, pollStateNow]);

  const scrollToEditKeyOnCurrentPage = useCallback((key: string) => {
    const editor = editorRef.current;
    if (!editor) return;
    const el = editor.findElementForEditKey(key);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    const editableHost = el.closest<HTMLElement>('[contenteditable="true"]') ?? el;
    editableHost.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    let store = storeRef.current;
    if (!store) {
      store = new EditStore();
      storeRef.current = store;
    }

    let editor = editorRef.current;
    if (!editor) {
      editor = new DomEditorController(store, {
        onLayoutChange: bumpLayout,
        onOpenPopup: (kind, target) => setExternalPopupReq({ kind, target }),
      });
      editorRef.current = editor;
    }

    const activeStore = store;
    const activeEditor = editor;

    const unsubStore = activeStore.subscribe(() => syncBarState(activeStore, page));
    const unsubRemote = activeStore.onRemoteUpdate((keys) => activeEditor.applyRemoteChanges(keys));

    let alive = true;
    void activeStore.init().then(async () => {
      if (!alive) return;
      activeEditor.mount(page);
      syncBarState(activeStore, page);

      // Restore hidden copy & scroll position seamlessly after a new-build reload.
      const snap = consumeReloadSnapshot(page);
      if (snap) {
        if (snap.reveal) {
          await activeEditor.ensureRevealed(snap.reveal);
        }
        window.scrollTo({ left: snap.scrollX, top: snap.scrollY, behavior: "instant" });
      }

      document.documentElement.removeAttribute("data-edit-loading");
      bumpLayout();

      // Fulfill any pending cross-page jump from PublishDialog or CornerBar comments list.
      const jump = consumeJumpTarget(page);
      if (jump) {
        if (jump.kind === "comment") {
          setJumpToCommentId(jump.commentId);
        } else if (jump.kind === "edit") {
          window.requestAnimationFrame(() => scrollToEditKeyOnCurrentPage(jump.key));
        }
      }
    });

    const onFocus = () => {
      void activeStore.syncFromServer();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") activeStore.flushBeacon();
      else void activeStore.syncFromServer();
    };
    const onPageHide = () => activeStore.flushBeacon();
    const onOnline = () => {
      void activeStore.flushNow();
    };
    const onStorage = () => {
      void activeStore.syncFromServer();
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("online", onOnline);
    window.addEventListener("storage", onStorage);

    return () => {
      alive = false;
      activeEditor.unmount();
      unsubStore();
      unsubRemote();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("storage", onStorage);
    };
  }, [page, bumpLayout, syncBarState, scrollToEditKeyOnCurrentPage]);

  useEffect(() => {
    return () => {
      storeRef.current?.dispose();
    };
  }, []);

  const handleUndo = useCallback(() => {
    void editorRef.current?.performUndo();
  }, []);

  const handleRedo = useCallback(() => {
    void editorRef.current?.performRedo();
  }, []);

  const handleDismissUnfitted = useCallback((record: EditRecord) => {
    storeRef.current?.dismissUnfitted(record);
  }, []);

  const handleJumpToEdit = useCallback(
    (targetPage: string, key: string) => {
      if (targetPage === page) {
        scrollToEditKeyOnCurrentPage(key);
      } else {
        saveJumpTarget({ kind: "edit", page: targetPage, key, at: Date.now() });
        router.push(targetPage);
      }
    },
    [page, router, scrollToEditKeyOnCurrentPage],
  );

  const handleSelectComment = useCallback(
    (comment: Comment) => {
      if (comment.page === page) {
        setJumpToCommentId(comment.id);
      } else {
        saveJumpTarget({ kind: "comment", page: comment.page, commentId: comment.id, at: Date.now() });
        router.push(comment.page);
      }
    },
    [page, router],
  );

  return (
    <>
      <MarginControls
        layoutTick={layoutTick}
        editorRef={editorRef}
        externalPopupReq={externalPopupReq}
        onClearExternalPopupReq={() => setExternalPopupReq(null)}
      />
      <CommentLayer
        page={page}
        layoutTick={layoutTick}
        commit={editorState.commit}
        dialogOpen={publishOpen}
        comments={comments}
        resolvedUndo={resolvedUndo}
        retryingCommentIds={retryingCommentIds}
        refusedByCommentId={refusedByCommentId}
        jumpToCommentId={jumpToCommentId}
        onClearJump={() => setJumpToCommentId(null)}
        editorRef={editorRef}
        onCreateComment={createComment}
        onReplyComment={replyToComment}
        onRetryRefused={retryRefusedItem}
        onDeleteRefused={deleteRefusedItem}
        onResolveComment={(c) => void resolveComment(c)}
        onUndoResolveComment={(id) => void undoResolveComment(id)}
        onRemoveComment={removeComment}
      />
      <CornerBar
        canUndo={canUndo}
        canRedo={canRedo}
        status={status}
        unfitted={unfitted}
        pendingCount={editorState.pendingCount}
        publishState={editorState.publish}
        comments={comments}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onDismissUnfitted={handleDismissUnfitted}
        onOpenPublish={() => {
          setPublishOpenMode("auto");
          setPublishOpen(true);
        }}
        onOpenPublishLive={() => {
          setPublishOpenMode("live");
          setPublishOpen(true);
        }}
        onSelectComment={handleSelectComment}
      />
      <PublishDialog
        open={publishOpen}
        openMode={publishOpenMode}
        currentPage={page}
        publishState={editorState.publish}
        storeRef={storeRef}
        onClose={() => setPublishOpen(false)}
        onJumpToEdit={handleJumpToEdit}
        onAfterChange={() => void pollStateNow()}
      />
    </>
  );
}
