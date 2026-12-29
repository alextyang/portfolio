"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Comment, CommentStatus, PublishState } from "./api";
import type { EditRecord } from "./markdown";
import type { SaveStatus } from "./store";
import { formatUnfittedEdit, LIVE_NOTICE_MS, shouldShowLiveNotice } from "./stateHelpers";

function UndoIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="square" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 14l-4 -4l4 -4" />
      <path d="M5 10h11a4 4 0 1 1 0 8h-1" />
    </svg>
  );
}

function RedoIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="square" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 14l4 -4l-4 -4" />
      <path d="M19 10h-11a4 4 0 1 0 0 8h1" />
    </svg>
  );
}

const STATUS_LABEL: Record<SaveStatus, string> = {
  saved: "Saved",
  saving: "Saving…",
  retrying: "Not saved, retrying",
};

const COMMENT_STATE_WORD: Record<CommentStatus, string> = {
  open: "Sent",
  working: "Working on it",
  done: "Done",
  question: "Needs your answer",
  resolved: "Resolved",
};

function pageLabel(page: string): string {
  if (page === "/") return "Home";
  if (page.startsWith("/case/")) {
    const slug = page.slice("/case/".length);
    return slug.charAt(0).toUpperCase() + slug.slice(1);
  }
  return page;
}

export function CornerBar({
  canUndo,
  canRedo,
  status,
  unfitted,
  pendingCount,
  publishState,
  comments,
  onUndo,
  onRedo,
  onDismissUnfitted,
  onOpenPublish,
  onOpenPublishLive,
  onSelectComment,
}: {
  canUndo: boolean;
  canRedo: boolean;
  status: SaveStatus;
  unfitted: EditRecord[];
  pendingCount: number;
  publishState: PublishState;
  comments: Comment[];
  onUndo: () => void;
  onRedo: () => void;
  onDismissUnfitted: (record: EditRecord) => void;
  onOpenPublish: () => void;
  onOpenPublishLive: () => void;
  onSelectComment: (comment: Comment) => void;
}) {
  const [openPopover, setOpenPopover] = useState<"unfitted" | "comments" | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const undoTitle = isMac ? "Undo (⌘Z)" : "Undo (Ctrl+Z)";
  const redoTitle = isMac ? "Redo (⇧⌘Z)" : "Redo (Ctrl+Shift+Z)";

  const showUnfitted = openPopover === "unfitted" && unfitted.length > 0;
  const showComments = openPopover === "comments" && comments.length > 0;
  const anyPopoverOpen = showUnfitted || showComments;

  const isPublishing =
    publishState.phase === "checking" ||
    publishState.phase === "publishing" ||
    publishState.phase === "deploying";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (publishState.phase !== "live" || publishState.finishedAt === undefined) return;
    const remaining = publishState.finishedAt + LIVE_NOTICE_MS - Date.now();
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, remaining));
    return () => window.clearTimeout(timer);
  }, [publishState.phase, publishState.finishedAt]);
  const isLive = shouldShowLiveNotice(publishState, pendingCount, now);
  const isFailed = publishState.phase === "failed";
  const publishDisabled = !isPublishing && !isFailed && pendingCount === 0;

  const hasWaitingComment = comments.some((c) => c.status === "done" || c.status === "question");

  const commentsByPage = useMemo(() => {
    const groups = new Map<string, Comment[]>();
    for (const c of comments) {
      const list = groups.get(c.page) ?? [];
      list.push(c);
      groups.set(c.page, list);
    }
    return Array.from(groups.entries());
  }, [comments]);

  useEffect(() => {
    if (!anyPopoverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPopover(null);
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target instanceof Node ? e.target : null;
      if (!t || popoverRef.current?.contains(t) || barRef.current?.contains(t)) return;
      setOpenPopover(null);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", onDown, true);
    };
  }, [anyPopoverOpen]);

  return (
    <>
      {showUnfitted ? (
        <div ref={popoverRef} className="edit-unfitted-popover" data-edit-ui="unfitted-popover" role="dialog" aria-label="Edits that no longer fit">
          <div className="edit-unfitted-header">
            {unfitted.length === 1
              ? "This saved edit could not be placed after the page changed."
              : "These saved edits could not be placed after the page changed."}
          </div>
          {unfitted.map((rec) => {
            const key = `${rec.page}::${rec.id}`;
            const info = formatUnfittedEdit(rec);
            return (
              <div key={key} className="edit-unfitted-item">
                <div className="edit-unfitted-meta">{info.page} · {info.label}</div>
                <div className="edit-unfitted-row">
                  <span className="edit-unfitted-k">Before</span>
                  <span className={`edit-unfitted-text edit-unfitted-orig${info.beforeEmpty ? " is-empty" : ""}`}>{info.before}</span>
                </div>
                <div className="edit-unfitted-row">
                  <span className="edit-unfitted-k">After</span>
                  <span className={`edit-unfitted-text${info.afterEmpty ? " is-empty" : ""}`}>{info.after}</span>
                </div>
                <div className="edit-unfitted-actions">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(rec.value).catch(() => {});
                      setCopiedId(key);
                      window.setTimeout(() => setCopiedId((cur) => (cur === key ? null : cur)), 1500);
                    }}
                  >
                    {copiedId === key ? "Copied" : "Copy"}
                  </button>
                  <button type="button" onClick={() => onDismissUnfitted(rec)}>
                    Dismiss
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {showComments ? (
        <div ref={popoverRef} className="edit-comments-popover" data-edit-ui="comments-popover" role="dialog" aria-label="Comments">
          {commentsByPage.map(([pg, list]) => (
            <div key={pg} className="edit-comments-popover-group">
              <div className="edit-comments-popover-page">{pageLabel(pg)}</div>
              {list.map((c) => {
                const waiting = c.status === "done" || c.status === "question";
                const firstText = c.messages[0]?.text ?? "";
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`edit-comments-popover-item${waiting ? " is-attention" : ""}`}
                    onClick={() => {
                      setOpenPopover(null);
                      onSelectComment(c);
                    }}
                  >
                    <span className="edit-comments-popover-state" data-comment-status={c.status}>
                      {COMMENT_STATE_WORD[c.status]}
                    </span>
                    <span className="edit-comments-popover-text">{firstText}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}

      <div ref={barRef} className="edit-corner-bar" data-edit-ui="corner-bar" role="toolbar" aria-label="Editing controls">
        <button
          type="button"
          className="edit-corner-btn"
          disabled={!canUndo}
          title={undoTitle}
          aria-label={undoTitle}
          data-edit-undo=""
          onMouseDown={(e) => e.preventDefault()}
          onClick={onUndo}
        >
          <UndoIcon />
        </button>
        <button
          type="button"
          className="edit-corner-btn"
          disabled={!canRedo}
          title={redoTitle}
          aria-label={redoTitle}
          data-edit-redo=""
          onMouseDown={(e) => e.preventDefault()}
          onClick={onRedo}
        >
          <RedoIcon />
        </button>
        <span className="edit-corner-status" data-status={status} role="status" aria-live="polite">
          {STATUS_LABEL[status]}
        </span>

        <span className="edit-corner-sep" aria-hidden="true" />

        {isPublishing ? (
          <button
            type="button"
            className="edit-corner-publish is-running"
            data-edit-publish-btn=""
            onClick={onOpenPublish}
          >
            Publishing…
          </button>
        ) : (
          <button
            type="button"
            className={`edit-corner-publish${pendingCount > 0 || isFailed ? " is-active" : ""}`}
            disabled={publishDisabled}
            data-edit-publish-btn=""
            onClick={onOpenPublish}
          >
            <span>Publish</span>
            <span className="edit-corner-count">{pendingCount}</span>
          </button>
        )}

        {isLive && !isPublishing ? (
          <button
            type="button"
            className="edit-corner-live"
            data-edit-live-status=""
            onClick={onOpenPublishLive}
          >
            Live
          </button>
        ) : null}

        {comments.length > 0 ? (
          <>
            <span className="edit-corner-sep" aria-hidden="true" />
            <button
              type="button"
              className={`edit-corner-comments${hasWaitingComment ? " is-attention" : ""}`}
              data-edit-comments-btn=""
              aria-expanded={showComments}
              onClick={() => setOpenPopover((cur) => (cur === "comments" ? null : "comments"))}
            >
              {comments.length === 1 ? "1 comment" : `${comments.length} comments`}
            </button>
          </>
        ) : null}

        {unfitted.length > 0 ? (
          <button
            type="button"
            className="edit-corner-unfitted"
            data-edit-unfitted-btn=""
            aria-expanded={showUnfitted}
            onClick={() => setOpenPopover((cur) => (cur === "unfitted" ? null : "unfitted"))}
          >
            {unfitted.length === 1 ? "1 edit no longer fits" : `${unfitted.length} edits no longer fit`}
          </button>
        ) : null}
      </div>
    </>
  );
}
