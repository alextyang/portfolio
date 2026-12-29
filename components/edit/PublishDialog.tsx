"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  fetchPending,
  postDiscard,
  postPublish,
  type PendingDesign,
  type PendingText,
  type PublishPhase,
  type PublishState,
} from "./api";
import { buildReadableDiff } from "./diff";
import {
  computePhaseStepState,
  initialPublishDialogView,
  isRunningPublishPhase,
  reconcileUncheckedKeys,
  type RunningPublishPhase,
} from "./stateHelpers";
import type { EditStore } from "./store";

const PUBLIC_ORIGIN = "https://alexya.ng";
const SEEN_FAILED_KEY = "portfolio-edit-seen-failed-at:v1";

const PHASES: readonly { key: RunningPublishPhase; label: string }[] = [
  { key: "checking", label: "Checking" },
  { key: "publishing", label: "Publishing" },
  { key: "deploying", label: "Going live" },
];

function readSeenFailedAt(): number | null {
  try {
    const raw = sessionStorage.getItem(SEEN_FAILED_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function writeSeenFailedAt(stamp: number) {
  try {
    sessionStorage.setItem(SEEN_FAILED_KEY, String(stamp));
  } catch {
    // Ignore storage errors.
  }
}

function getFocusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);
}

export function PublishDialog({
  open,
  openMode = "auto",
  currentPage,
  publishState,
  storeRef,
  onClose,
  onJumpToEdit,
  onAfterChange,
}: {
  open: boolean;
  openMode?: "auto" | "live";
  currentPage: string;
  publishState: PublishState;
  storeRef: React.RefObject<EditStore | null>;
  onClose: () => void;
  onJumpToEdit: (page: string, key: string) => void;
  onAfterChange: () => void;
}) {
  const [view, setView] = useState<"review" | "progress">("review");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [discardingKey, setDiscardingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingHead, setPendingHead] = useState<string>("");
  const [textChanges, setTextChanges] = useState<PendingText[]>([]);
  const [designChanges, setDesignChanges] = useState<PendingDesign[]>([]);
  const [uncheckedKeys, setUncheckedKeys] = useState<Set<string>>(() => new Set());
  const [localFailedMsg, setLocalFailedMsg] = useState<string | null>(null);
  const [lastRunningPhase, setLastRunningPhase] = useState<RunningPublishPhase>("checking");

  const dialogRef = useRef<HTMLDivElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const viewRef = useRef(view);
  const publishStateRef = useRef(publishState);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  useEffect(() => {
    publishStateRef.current = publishState;
    if (isRunningPublishPhase(publishState.phase)) {
      setLastRunningPhase(publishState.phase as RunningPublishPhase);
    }
  }, [publishState]);

  const markFailureSeenIfShown = useCallback(() => {
    const ps = publishStateRef.current;
    if (viewRef.current === "progress" && ps.phase === "failed") {
      writeSeenFailedAt(ps.finishedAt ?? ps.startedAt ?? -1);
    }
  }, []);

  const handleClose = useCallback(() => {
    markFailureSeenIfShown();
    onClose();
  }, [markFailureSeenIfShown, onClose]);

  const loadPendingList = useCallback(
    async (opts?: { notice?: string | null; resetUnchecked?: boolean }) => {
      setLoading(true);
      setErrorMsg(null);
      if (opts && "notice" in opts) setNotice(opts.notice ?? null);
      try {
        if (storeRef.current) await storeRef.current.flushNow();
        const data = await fetchPending();
        const text = Array.isArray(data.text) ? data.text : [];
        const design = Array.isArray(data.design) ? data.design : [];
        setPendingHead(typeof data.head === "string" ? data.head : "");
        setTextChanges(text);
        setDesignChanges(design);
        setUncheckedKeys((prev) => (opts?.resetUnchecked ? new Set() : reconcileUncheckedKeys(prev, text)));
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Could not load changes.");
      } finally {
        setLoading(false);
      }
    },
    [storeRef],
  );

  // Open lifecycle: lock background scroll, remember focus, pick initial view, focus dialog itself (not close button).
  useEffect(() => {
    if (!open) return;

    prevFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const html = document.documentElement;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    html.style.overflow = "hidden";
    document.body.style.overflow = "hidden";

    setLocalFailedMsg(null);
    const nextView =
      openMode === "live" && publishState.phase === "live"
        ? "progress"
        : initialPublishDialogView(publishState, readSeenFailedAt());

    setView(nextView);
    if (nextView === "review") {
      void loadPendingList({ notice: null, resetUnchecked: true });
    }

    const focusRaf = window.requestAnimationFrame(() => {
      dialogRef.current?.focus({ preventScroll: true });
    });

    return () => {
      window.cancelAnimationFrame(focusRaf);
      html.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      const prev = prevFocusRef.current;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    };
    // Only run on open/close transitions so live phase updates don't reset view or scroll lock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Keep refreshing once publish finishes so pending counts & edits update cleanly.
  const prevPhaseRef = useRef<PublishPhase>(publishState.phase);
  useEffect(() => {
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = publishState.phase;
    if (prev !== "live" && publishState.phase === "live") {
      void storeRef.current?.syncFromServer();
      onAfterChange();
    }
  }, [publishState.phase, storeRef, onAfterChange]);

  // Focus trap (starting on dialog itself, Tab -> first control, Shift+Tab -> last control) + Escape to close.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (active === dialogRef.current) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }
        if (e.shiftKey) {
          if (active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, handleClose]);

  const groupedPages = useMemo(() => {
    const groups = new Map<string, { page: string; pageTitle: string; items: PendingText[] }>();
    for (const item of textChanges) {
      let g = groups.get(item.page);
      if (!g) {
        g = {
          page: item.page,
          pageTitle: item.pageTitle || (item.page === "/" ? "Home" : item.page),
          items: [],
        };
        groups.set(item.page, g);
      }
      g.items.push(item);
    }
    return Array.from(groups.values());
  }, [textChanges]);

  const includedText = useMemo(
    () => textChanges.filter((t) => t.publishable && !uncheckedKeys.has(t.key)),
    [textChanges, uncheckedKeys],
  );

  const totalSelected = includedText.length + designChanges.length;

  const toggleItem = (key: string) => {
    setUncheckedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleDiscard = async (item: PendingText) => {
    setDiscardingKey(item.key);
    setErrorMsg(null);
    setNotice(null);
    try {
      await postDiscard(item.key, item.updatedAt);
      setTextChanges((prev) => prev.filter((t) => t.key !== item.key));
      setUncheckedKeys((prev) => {
        const next = new Set(prev);
        next.delete(item.key);
        return next;
      });
      await storeRef.current?.syncFromServer();
      onAfterChange();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await loadPendingList({
          notice: "Something changed while you were reviewing. The list has been updated.",
          resetUnchecked: false,
        });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Could not discard that change.");
      }
    } finally {
      setDiscardingKey(null);
    }
  };

  const handlePublish = async () => {
    if (totalSelected === 0 || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    setNotice(null);
    setLocalFailedMsg(null);
    setLastRunningPhase("checking");

    try {
      await postPublish({
        head: pendingHead,
        text: includedText.map((t) => ({ key: t.key, updatedAt: t.updatedAt })),
        design: designChanges.map((d) => d.sha),
      });
      setView("progress");
      onAfterChange();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await loadPendingList({
          notice: "Something changed while you were reviewing. The list has been updated.",
          resetUnchecked: false,
        });
      } else {
        setLocalFailedMsg(err instanceof Error ? err.message : "Publishing could not start.");
        setView("progress");
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const effectivePhase: PublishPhase = localFailedMsg
    ? "failed"
    : publishState.phase === "idle" && view === "progress"
      ? "checking"
      : publishState.phase;
  const isPushedFailure = effectivePhase === "failed" && !localFailedMsg && Boolean(publishState.pushed);
  const effectiveFailMessage = localFailedMsg || publishState.message || "Publishing did not finish.";
  const publicUrl = `${PUBLIC_ORIGIN}${currentPage === "/" ? "/" : currentPage}`;

  const dialogTitle =
    view === "review"
      ? "Review changes"
      : effectivePhase === "live"
        ? "Live on the site"
        : effectivePhase === "failed"
          ? isPushedFailure
            ? "Not live yet"
            : "Could not publish"
          : "Publishing";

  return (
    <div
      className="edit-dialog-backdrop"
      data-edit-ui="publish-dialog"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        ref={dialogRef}
        className="edit-publish-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-publish-title"
        tabIndex={-1}
      >
        <div className="edit-publish-header">
          <h2 id="edit-publish-title" className="edit-publish-title">
            {dialogTitle}
          </h2>
          <button
            type="button"
            className="edit-publish-close"
            aria-label="Close"
            onClick={handleClose}
          >
            ×
          </button>
        </div>

        {view === "review" ? (
          <>
            <div className="edit-publish-body">
              {notice ? (
                <div className="edit-publish-notice" role="status">
                  {notice}
                </div>
              ) : null}
              {errorMsg ? (
                <div className="edit-publish-error" role="alert">
                  {errorMsg}
                </div>
              ) : null}

              {loading ? (
                <p className="edit-publish-empty">Loading changes…</p>
              ) : textChanges.length === 0 && designChanges.length === 0 ? (
                <p className="edit-publish-empty">No unpublished changes.</p>
              ) : (
                <>
                  {groupedPages.map((group) => (
                    <section key={group.page} className="edit-publish-group">
                      <h3 className="edit-publish-group-title">{group.pageTitle}</h3>
                      <div className="edit-publish-list">
                        {group.items.map((item) => {
                          const diff = buildReadableDiff(item.before, item.after);
                          const isChecked = item.publishable && !uncheckedKeys.has(item.key);
                          return (
                            <div
                              key={item.key}
                              className={`edit-publish-item${item.publishable ? "" : " is-unpublishable"}`}
                            >
                              <div className="edit-publish-item-top">
                                <label className="edit-publish-check">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    disabled={!item.publishable}
                                    onChange={() => toggleItem(item.key)}
                                  />
                                  <span className="edit-publish-label">{item.label}</span>
                                </label>
                                <button
                                  type="button"
                                  className="edit-publish-discard"
                                  disabled={discardingKey === item.key}
                                  onClick={() => void handleDiscard(item)}
                                >
                                  {discardingKey === item.key ? "Discarding…" : "Discard"}
                                </button>
                              </div>

                              <button
                                type="button"
                                className="edit-publish-passage"
                                onClick={() => {
                                  handleClose();
                                  onJumpToEdit(item.page, item.key);
                                }}
                              >
                                {diff.map((seg, idx) =>
                                  seg.kind === "del" ? (
                                    <del key={idx} className="edit-diff-del">
                                      {seg.text}
                                    </del>
                                  ) : seg.kind === "add" ? (
                                    <ins key={idx} className="edit-diff-add">
                                      {seg.text}
                                    </ins>
                                  ) : (
                                    <span key={idx}>{seg.text}</span>
                                  ),
                                )}
                              </button>

                              {!item.publishable ? (
                                <p className="edit-publish-reason">
                                  {item.reason || "Left out — cannot be applied automatically."}
                                </p>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))}

                  {designChanges.length > 0 ? (
                    <section className="edit-publish-group">
                      <h3 className="edit-publish-group-title">Design changes</h3>
                      <ul className="edit-publish-design-list">
                        {designChanges.map((commit) => (
                          <li key={commit.sha} className="edit-publish-design-item">
                            <span>{commit.title}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
                </>
              )}
            </div>

            <div className="edit-publish-footer">
              <button type="button" className="edit-btn-secondary" onClick={handleClose}>
                Cancel
              </button>
              <button
                type="button"
                className="edit-btn-primary"
                disabled={loading || submitting || totalSelected === 0}
                onClick={() => void handlePublish()}
              >
                {submitting
                  ? "Starting…"
                  : totalSelected === 1
                    ? "Publish 1 change"
                    : `Publish ${totalSelected} changes`}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="edit-publish-body">
              <ul className="edit-publish-phases" aria-live="polite">
                {PHASES.map((step) => {
                  const st = computePhaseStepState(effectivePhase, step.key, lastRunningPhase, isPushedFailure);
                  return (
                    <li key={step.key} className="edit-publish-phase" data-phase-state={st}>
                      <span className="edit-publish-phase-dot" aria-hidden="true" />
                      <span>{step.label}</span>
                    </li>
                  );
                })}
              </ul>

              {effectivePhase === "live" ? (
                <div className="edit-publish-live">
                  <p className="edit-publish-live-title">Live on the site</p>
                  <a
                    href={publicUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="edit-publish-live-link"
                  >
                    Open public page
                  </a>
                </div>
              ) : null}

              {effectivePhase === "failed" ? (
                <div className="edit-publish-error" role="alert">
                  <p className="edit-publish-error-main">{effectiveFailMessage}</p>
                  {!isPushedFailure ? (
                    <p className="edit-publish-error-note">
                      Nothing was lost. Your changes are still saved here.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="edit-publish-footer">
              {effectivePhase === "failed" ? (
                <button
                  type="button"
                  className="edit-btn-secondary"
                  onClick={() => {
                    markFailureSeenIfShown();
                    setLocalFailedMsg(null);
                    setView("review");
                    void loadPendingList({ notice: null, resetUnchecked: false });
                  }}
                >
                  Back to review
                </button>
              ) : null}
              <button type="button" className="edit-btn-primary" onClick={handleClose}>
                Close
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
