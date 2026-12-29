"use client";

import { useEffect, useRef, useState } from "react";
import type { EditRecord } from "./markdown";
import type { SaveStatus } from "./store";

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

export function CornerBar({
  canUndo,
  canRedo,
  status,
  unfitted,
  onUndo,
  onRedo,
  onDismissUnfitted,
}: {
  canUndo: boolean;
  canRedo: boolean;
  status: SaveStatus;
  unfitted: EditRecord[];
  onUndo: () => void;
  onRedo: () => void;
  onDismissUnfitted: (record: EditRecord) => void;
}) {
  const [openUnfitted, setOpenUnfitted] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const undoTitle = isMac ? "Undo (⌘Z)" : "Undo (Ctrl+Z)";
  const redoTitle = isMac ? "Redo (⇧⌘Z)" : "Redo (Ctrl+Shift+Z)";
  const showPopover = openUnfitted && unfitted.length > 0;

  useEffect(() => {
    if (!showPopover) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenUnfitted(false);
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target instanceof Node ? e.target : null;
      if (!t || popoverRef.current?.contains(t) || barRef.current?.contains(t)) return;
      setOpenUnfitted(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", onDown, true);
    };
  }, [showPopover]);

  return (
    <>
      {showPopover ? (
        <div ref={popoverRef} className="edit-unfitted-popover" data-edit-ui="unfitted-popover" role="dialog" aria-label="Edits that no longer fit">
          {unfitted.map((rec) => {
            const key = `${rec.page}::${rec.id}`;
            return (
              <div key={key} className="edit-unfitted-item">
                <div className="edit-unfitted-meta">{rec.page}</div>
                <div className="edit-unfitted-text edit-unfitted-orig">{rec.original}</div>
                <div className="edit-unfitted-text">{rec.value}</div>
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
        {unfitted.length > 0 ? (
          <button
            type="button"
            className="edit-corner-unfitted"
            data-edit-unfitted-btn=""
            aria-expanded={showPopover}
            onClick={() => setOpenUnfitted((v) => !v)}
          >
            {unfitted.length === 1 ? "1 edit no longer fits" : `${unfitted.length} edits no longer fit`}
          </button>
        ) : null}
      </div>
    </>
  );
}
