"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  buildElementAnchors,
  buildTextAnchors,
  layoutMarginCards,
  resolveCommentAnchors,
  type ResolvedCommentAnchorSet,
} from "./anchors";
import { makeClientId, type Anchor, type Comment, type CommentStatus } from "./api";
import type { DomEditorController } from "./domEditor";
import type { RevealState } from "./markdown";
import {
  collectSelectableElements,
  computeAutoScrollDelta,
  findSelectableElementAt,
  getElementDocRect,
  hitTestBoxes,
  isMediaOrNonTextTarget,
  isPointerOverText,
  mergeSelectionIds,
  normalizeRect,
  type BoxRect,
} from "./selection";
import { isNonContentEditUi } from "./stateHelpers";
import type { RefusedItemInfo } from "./useEditorState";

const DRAFTS_KEY = "portfolio-edit-comment-drafts:v1";
const HIGHLIGHT_NAME = "edit-comment-highlight";
const DRAG_THRESHOLD_PX = 5;

interface ComposerDraft {
  page: string;
  text: string;
  anchors: Anchor[];
  reveal?: RevealState;
  top: number;
  viewport: { width: number; height: number };
}

interface StoredDrafts {
  composer: Record<string, ComposerDraft>;
  replies: Record<string, string>;
}

function readStoredDrafts(): StoredDrafts {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY);
    if (!raw) return { composer: {}, replies: {} };
    const parsed = JSON.parse(raw) as Partial<StoredDrafts>;
    return {
      composer: parsed?.composer && typeof parsed.composer === "object" ? parsed.composer : {},
      replies: parsed?.replies && typeof parsed.replies === "object" ? parsed.replies : {},
    };
  } catch {
    return { composer: {}, replies: {} };
  }
}

function writeStoredDrafts(drafts: StoredDrafts) {
  try {
    if (Object.keys(drafts.composer).length === 0 && Object.keys(drafts.replies).length === 0) {
      localStorage.removeItem(DRAFTS_KEY);
    } else {
      localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
    }
  } catch {
    // Ignore storage errors.
  }
}

function CommentIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 3.5h11v7.5h-6l-3 2.5V11h-2z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-6.5" />
    </svg>
  );
}

const STATUS_WORDS: Record<CommentStatus, string> = {
  open: "Sent",
  working: "Working on it",
  done: "Done",
  question: "Needs your answer",
  resolved: "Checked off",
};

function anchorSnippet(anchors: Anchor[]): string {
  const first = anchors[0];
  if (!first) return "";
  if (first.kind === "text") {
    const q = first.quote.trim();
    return q.length > 90 ? `“${q.slice(0, 88)}…”` : `“${q}”`;
  }
  const extra = anchors.length > 1 ? ` + ${anchors.length - 1} more` : "";
  return `${first.label}${extra}`;
}

function measureContentRightDoc(): { colRightDoc: number; vw: number } {
  const vw = document.documentElement.clientWidth;
  const scrollX = window.scrollX;
  const container =
    document.querySelector<HTMLElement>("#page-content-container") ??
    document.querySelector<HTMLElement>("[data-case-page] > main") ??
    document.querySelector<HTMLElement>("main");
  if (container) {
    const r = container.getBoundingClientRect();
    if (r.width > 0) return { colRightDoc: r.right + scrollX, vw };
  }
  const colW = Math.min(650, vw - 32);
  return { colRightDoc: (vw + colW) / 2 + scrollX, vw };
}

function positionCommentTrigger(selTopDoc: number, colRightDoc: number, vw: number): { top: number; left: number } {
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const btnW = 28;
  const btnH = 26;
  const gap = 12;

  const revealRects = Array.from(document.querySelectorAll<HTMLElement>("[data-edit-margin-key]")).map((el) => {
    const r = el.getBoundingClientRect();
    return {
      left: r.left + scrollX,
      top: r.top + scrollY,
      right: r.right + scrollX,
      bottom: r.bottom + scrollY,
    };
  });

  const top = Math.max(12, Math.round(selTopDoc));
  let left = Math.round(colRightDoc + gap);

  for (const rr of revealRects) {
    const vOverlap = top < rr.bottom + 4 && top + btnH > rr.top - 4;
    const hOverlap = left < rr.right + 6 && left + btnW > rr.left - 6;
    if (vOverlap && hOverlap) {
      left = Math.round(rr.right + 6);
    }
  }

  const maxLeft = vw - btnW - 8;
  if (left > maxLeft) {
    left = Math.max(8, maxLeft);
    for (const rr of revealRects) {
      const vOverlap = top < rr.bottom + 4 && top + btnH > rr.top - 4;
      const hOverlap = left < rr.right + 6 && left + btnW > rr.left - 6;
      if (vOverlap && hOverlap) {
        return { top: Math.round(rr.bottom + 6), left };
      }
    }
  }

  return { top, left };
}

function getCssHighlightRegistry(): {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
} | null {
  if (typeof CSS === "undefined" || typeof window === "undefined") return null;
  const cssAny = CSS as unknown as { highlights?: { set(n: string, h: unknown): void; delete(n: string): void } };
  const HighlightCtor = (window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!cssAny.highlights || !HighlightCtor) return null;
  return cssAny.highlights;
}

function applyTextHighlightRanges(ranges: Range[]): BoxRect[] {
  const registry = getCssHighlightRegistry();
  const HighlightCtor = (window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (registry && HighlightCtor) {
    if (ranges.length === 0) {
      registry.delete(HIGHLIGHT_NAME);
    } else {
      try {
        registry.set(HIGHLIGHT_NAME, new HighlightCtor(...ranges));
        return [];
      } catch {
        // Fall through to overlay rects.
      }
    }
    return [];
  }

  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const rects: BoxRect[] = [];
  for (const range of ranges) {
    const clientRects = range.getClientRects();
    for (let i = 0; i < clientRects.length; i++) {
      const r = clientRects[i];
      if (r.width < 1 || r.height < 1) continue;
      rects.push({
        left: r.left + scrollX,
        top: r.top + scrollY,
        right: r.right + scrollX,
        bottom: r.bottom + scrollY,
      });
    }
  }
  return rects;
}

export function CommentLayer({
  page,
  layoutTick,
  commit,
  dialogOpen,
  comments,
  resolvedUndo,
  retryingCommentIds,
  refusedByCommentId,
  jumpToCommentId,
  onClearJump,
  editorRef,
  onCreateComment,
  onReplyComment,
  onRetryRefused,
  onDeleteRefused,
  onResolveComment,
  onUndoResolveComment,
  onRemoveComment,
}: {
  page: string;
  layoutTick: number;
  commit: string;
  dialogOpen: boolean;
  comments: Comment[];
  resolvedUndo: Map<string, Comment>;
  retryingCommentIds: Set<string>;
  refusedByCommentId: Map<string, RefusedItemInfo>;
  jumpToCommentId: string | null;
  onClearJump: () => void;
  editorRef: React.RefObject<DomEditorController | null>;
  onCreateComment: (comment: Comment) => void;
  onReplyComment: (commentId: string, text: string) => void;
  onRetryRefused: (outboxId: string) => void;
  onDeleteRefused: (outboxId: string) => void;
  onResolveComment: (comment: Comment) => void;
  onUndoResolveComment: (commentId: string) => void;
  onRemoveComment: (commentId: string) => Promise<boolean>;
}) {
  const [selectedElements, setSelectedElements] = useState<HTMLElement[]>([]);
  const [marqueeBox, setMarqueeBox] = useState<BoxRect | null>(null);
  const [textSel, setTextSel] = useState<{ range: Range; top: number } | null>(null);

  const [composer, setComposer] = useState<{
    anchors: Anchor[];
    reveal?: RevealState;
    top: number;
    viewport: { width: number; height: number };
    text: string;
    ranges: Range[];
    elements: HTMLElement[];
  } | null>(null);

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>(() =>
    typeof window !== "undefined" ? readStoredDrafts().replies : {},
  );

  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);
  const [focusedCardId, setFocusedCardId] = useState<string | null>(null);
  const [openCompactId, setOpenCompactId] = useState<string | null>(null);
  const [viewportMetrics, setViewportMetrics] = useState<{ colRightDoc: number; vw: number }>({
    colRightDoc: 1045,
    vw: 1440,
  });
  // Separate ticks: anchorLayoutTick only bumps on actual layout/width changes (never scroll or card height resize).
  const [anchorLayoutTick, setAnchorLayoutTick] = useState(0);
  const [cardHeightTick, setCardHeightTick] = useState(0);
  const [fallbackTextRects, setFallbackTextRects] = useState<BoxRect[]>([]);

  // The intro rotation observes this one state signal, rather than polling UI.
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-edit-rotation-blocked", Boolean(
      selectedElements.length || marqueeBox || composer || hoveredCardId || focusedCardId || openCompactId || dialogOpen
    ));
    return () => document.documentElement.removeAttribute("data-edit-rotation-blocked");
  }, [selectedElements.length, marqueeBox, composer, hoveredCardId, focusedCardId, openCompactId, dialogOpen]);

  const selectedElementsRef = useRef<HTMLElement[]>(selectedElements);
  const textSelRef = useRef(textSel);
  const composerRef = useRef(composer);
  const dialogOpenRef = useRef(dialogOpen);
  const cardHeightsRef = useRef<Map<string, number>>(new Map());
  const cardElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const composerInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    selectedElementsRef.current = selectedElements;
  }, [selectedElements]);
  useEffect(() => {
    textSelRef.current = textSel;
  }, [textSel]);
  useEffect(() => {
    composerRef.current = composer;
  }, [composer]);
  useEffect(() => {
    dialogOpenRef.current = dialogOpen;
  }, [dialogOpen]);

  const persistComposerDraft = useCallback(
    (next: ComposerDraft | null) => {
      const stored = readStoredDrafts();
      if (next && next.text.trim().length > 0) {
        stored.composer[page] = next;
      } else {
        delete stored.composer[page];
      }
      writeStoredDrafts(stored);
    },
    [page],
  );

  const updateReplyDraft = useCallback((commentId: string, text: string) => {
    setReplyDrafts((prev) => {
      const next = { ...prev };
      if (text) next[commentId] = text;
      else delete next[commentId];
      const stored = readStoredDrafts();
      stored.replies = next;
      writeStoredDrafts(stored);
      return next;
    });
  }, []);

  // Restore any half-written composer draft for this page on mount / page navigation (including opening compact sheet).
  useEffect(() => {
    setSelectedElements([]);
    setTextSel(null);
    setHoveredCardId(null);
    setFocusedCardId(null);

    const stored = readStoredDrafts();
    const draft = stored.composer[page];
    if (draft && draft.text.trim().length > 0) {
      const editor = editorRef.current;
      const fakeComment: Comment = {
        id: "__draft__",
        page,
        anchors: draft.anchors,
        reveal: draft.reveal,
        viewport: draft.viewport,
        top: draft.top,
        status: "open",
        messages: [],
        commit,
        createdAt: 0,
        updatedAt: 0,
      };
      const resolved = resolveCommentAnchors(fakeComment, (ref) => editor?.findElementByBlockRef(ref) ?? null);
      setComposer({
        anchors: draft.anchors,
        reveal: draft.reveal,
        top: resolved.matched ? resolved.top : draft.top,
        viewport: draft.viewport,
        text: draft.text,
        ranges: resolved.ranges,
        elements: resolved.elements,
      });
      setOpenCompactId("__composer__");
    } else {
      setComposer(null);
      setOpenCompactId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  // Re-resolve a restored composer draft's anchors once DomEditorController finishes mounting.
  useEffect(() => {
    if (!composer || composer.ranges.length > 0 || composer.elements.length > 0 || composer.anchors.length === 0) return;
    const editor = editorRef.current;
    const fakeComment: Comment = {
      id: "__draft__",
      page,
      anchors: composer.anchors,
      reveal: composer.reveal,
      viewport: composer.viewport,
      top: composer.top,
      status: "open",
      messages: [],
      commit,
      createdAt: 0,
      updatedAt: 0,
    };
    const resolved = resolveCommentAnchors(fakeComment, (ref) => editor?.findElementByBlockRef(ref) ?? null);
    if (resolved.ranges.length > 0 || resolved.elements.length > 0) {
      setComposer((prev) =>
        prev
          ? {
              ...prev,
              top: resolved.matched ? resolved.top : prev.top,
              ranges: resolved.ranges,
              elements: resolved.elements,
            }
          : null,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutTick, page]);

  const pageComments = useMemo(() => comments.filter((c) => c.page === page), [comments, page]);
  const pageResolvedUndo = useMemo(
    () => Array.from(resolvedUndo.values()).filter((c) => c.page === page),
    [resolvedUndo, page],
  );

  // Inject ::highlight(edit-comment-highlight) rule at runtime so CSS bundlers never warn on the pseudo-element.
  useEffect(() => {
    const style = document.createElement("style");
    style.setAttribute("data-edit-ui", "highlight-style");
    style.textContent = `::highlight(${HIGHLIGHT_NAME}){background-color:rgba(24,117,148,0.2);color:inherit;}`;
    document.head.appendChild(style);
    return () => {
      style.remove();
    };
  }, []);

  // Measure viewport & content column width ONLY on resize / layout changes (NEVER on scroll!).
  useEffect(() => {
    let lastSig = "";
    const syncMetrics = () => {
      const m = measureContentRightDoc();
      const bodyH = document.body.scrollHeight;
      const sig = `${Math.round(m.colRightDoc)}:${m.vw}:${bodyH}`;
      if (sig === lastSig) return;
      lastSig = sig;
      setViewportMetrics(m);
      setAnchorLayoutTick((t) => t + 1);
    };
    syncMetrics();
    window.addEventListener("resize", syncMetrics, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncMetrics) : null;
    ro?.observe(document.body);
    return () => {
      window.removeEventListener("resize", syncMetrics);
      ro?.disconnect();
    };
  }, [layoutTick, page]);

  const openComposerFromSelection = useCallback(() => {
    const editor = editorRef.current;
    const getBlockRef = (el: HTMLElement) => editor?.getBlockRefForElement(el);
    const viewport = { width: document.documentElement.clientWidth, height: window.innerHeight };

    const elems = selectedElementsRef.current.filter((el) => el.isConnected);
    if (elems.length > 0) {
      const { anchors, top, firstEl } = buildElementAnchors(elems, getBlockRef);
      if (anchors.length === 0) return;
      const reveal = firstEl ? editor?.captureRevealState(firstEl) : undefined;
      const hasReveal = reveal && Object.keys(reveal).length > 0 ? reveal : undefined;
      setSelectedElements([]);
      setTextSel(null);
      setComposer({
        anchors,
        reveal: hasReveal,
        top,
        viewport,
        text: "",
        ranges: [],
        elements: elems,
      });
      setOpenCompactId("__composer__");
      window.requestAnimationFrame(() => composerInputRef.current?.focus({ preventScroll: true }));
      return;
    }

    const sel = window.getSelection();
    const activeRange =
      sel && sel.rangeCount > 0 && !sel.isCollapsed ? sel.getRangeAt(0).cloneRange() : textSelRef.current?.range ?? null;
    if (!activeRange || activeRange.collapsed) return;

    const { anchors, top, firstEl } = buildTextAnchors(activeRange, getBlockRef);
    if (anchors.length === 0) return;

    const reveal = firstEl ? editor?.captureRevealState(firstEl) : undefined;
    const hasReveal = reveal && Object.keys(reveal).length > 0 ? reveal : undefined;

    const fakeComment: Comment = {
      id: "__composer__",
      page,
      anchors,
      reveal: hasReveal,
      viewport,
      top,
      status: "open",
      messages: [],
      commit,
      createdAt: 0,
      updatedAt: 0,
    };
    const resolved = resolveCommentAnchors(fakeComment, (ref) => editor?.findElementByBlockRef(ref) ?? null);

    setTextSel(null);
    setSelectedElements([]);
    setComposer({
      anchors,
      reveal: hasReveal,
      top,
      viewport,
      text: "",
      ranges: resolved.ranges.length > 0 ? resolved.ranges : [activeRange],
      elements: resolved.elements,
    });
    setOpenCompactId("__composer__");
    window.requestAnimationFrame(() => composerInputRef.current?.focus({ preventScroll: true }));
  }, [commit, editorRef, page]);

  const closeComposer = useCallback(() => {
    setComposer(null);
    persistComposerDraft(null);
    setOpenCompactId((cur) => (cur === "__composer__" ? null : cur));
  }, [persistComposerDraft]);

  const submitComposer = useCallback(() => {
    const cur = composerRef.current;
    if (!cur) return;
    const text = cur.text.trim();
    if (!text) return;

    const now = Date.now();
    const comment: Comment = {
      id: makeClientId(),
      page,
      anchors: cur.anchors,
      ...(cur.reveal ? { reveal: cur.reveal } : {}),
      viewport: cur.viewport,
      top: cur.top,
      status: "open",
      messages: [{ id: makeClientId(), from: "owner", text, at: now }],
      commit,
      createdAt: now,
      updatedAt: now,
    };

    onCreateComment(comment);
    setComposer(null);
    persistComposerDraft(null);
    setSelectedElements([]);
    setTextSel(null);
    setOpenCompactId(null);
    window.getSelection()?.removeAllRanges();
  }, [commit, onCreateComment, page, persistComposerDraft]);

  // Track native text selections in page content AND editable text inside hidden-copy popups.
  useEffect(() => {
    const onSelectionChange = () => {
      if (dialogOpenRef.current) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
        setTextSel((prev) => (prev ? null : prev));
        return;
      }
      const range = sel.getRangeAt(0);
      const commonEl =
        range.commonAncestorContainer.nodeType === 1
          ? (range.commonAncestorContainer as Element)
          : range.commonAncestorContainer.parentElement;
      if (!commonEl || isNonContentEditUi(commonEl)) {
        setTextSel((prev) => (prev ? null : prev));
        return;
      }
      if (!range.toString().trim()) {
        setTextSel((prev) => (prev ? null : prev));
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width < 1 && rect.height < 1) return;
      // An empty composer may close when a new selection begins; a composer with text stays open.
      if (composerRef.current && !composerRef.current.text.trim()) {
        setComposer(null);
        setOpenCompactId((cur) => (cur === "__composer__" ? null : cur));
      }
      setSelectedElements((prev) => (prev.length > 0 ? [] : prev));
      setTextSel({ range: range.cloneRange(), top: rect.top + window.scrollY });
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  // Global marquee drag, Shift-click, Option-drag, native drag prevention, and shortcuts (Escape, Cmd/Ctrl+Opt+M).
  useEffect(() => {
    let armed: {
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startDocX: number;
      startDocY: number;
      curClientX: number;
      curClientY: number;
      additive: boolean;
      shiftClickCandidate: boolean;
      downTarget: Element;
      baseSelected: HTMLElement[];
      dragging: boolean;
      items: { el: HTMLElement; id: string; rect: BoxRect }[];
      rafId: number | null;
    } | null = null;

    let suppressNextClick = false;
    let suppressTimer: number | null = null;

    const armSuppressClick = () => {
      suppressNextClick = true;
      if (suppressTimer !== null) window.clearTimeout(suppressTimer);
      suppressTimer = window.setTimeout(() => {
        suppressNextClick = false;
        suppressTimer = null;
      }, 150);
    };

    const snapshotItems = () =>
      collectSelectableElements().map((el, idx) => ({
        el,
        id: String(idx),
        rect: getElementDocRect(el),
      }));

    const updateMarquee = () => {
      if (!armed || !armed.dragging) return;
      const curDocX = armed.curClientX + window.scrollX;
      const curDocY = armed.curClientY + window.scrollY;
      const box = normalizeRect(armed.startDocX, armed.startDocY, curDocX, curDocY);
      setMarqueeBox(box);

      const hits = hitTestBoxes(box, armed.items).map((h) => h.el);
      if (armed.additive) {
        const baseMap = new Map<HTMLElement, string>();
        const allEls: HTMLElement[] = [];
        const addKey = (el: HTMLElement) => {
          let k = baseMap.get(el);
          if (!k) {
            k = String(allEls.length);
            baseMap.set(el, k);
            allEls.push(el);
          }
          return k;
        };
        const baseIds = armed.baseSelected.map(addKey);
        const hitIds = hits.map(addKey);
        const mergedIds = mergeSelectionIds(baseIds, hitIds, true);
        setSelectedElements(mergedIds.map((k) => allEls[Number(k)]));
      } else {
        setSelectedElements(hits);
      }
    };

    const autoScrollStep = () => {
      if (!armed || !armed.dragging) return;
      const delta = computeAutoScrollDelta(armed.curClientY, window.innerHeight);
      if (delta !== 0) {
        window.scrollBy(0, delta);
        armed.items = snapshotItems();
        updateMarquee();
        armed.rafId = window.requestAnimationFrame(autoScrollStep);
      } else {
        armed.rafId = null;
      }
    };

    const stopAutoScroll = () => {
      if (armed?.rafId !== null && armed?.rafId !== undefined) {
        window.cancelAnimationFrame(armed.rafId);
        armed.rafId = null;
      }
    };

    const onDragStart = (e: DragEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target || isNonContentEditUi(target)) return;
      if (
        armed ||
        target.closest("a, img, [data-print-poster], [data-glyph-poster], .case-image, .case-video")
      ) {
        e.preventDefault();
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (dialogOpenRef.current || e.button !== 0) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || isNonContentEditUi(target)) return;

      if (e.altKey) {
        e.preventDefault();
        return;
      }
      if (e.shiftKey) {
        const activeEditable =
          document.activeElement instanceof HTMLElement
            ? document.activeElement.closest<HTMLElement>('[contenteditable="true"]')
            : null;
        const insideSameEditable = activeEditable ? activeEditable.contains(target) : false;
        if (!insideSameEditable || isMediaOrNonTextTarget(target)) {
          e.preventDefault();
        }
        return;
      }
      if (!isMediaOrNonTextTarget(target) && !isPointerOverText(e.clientX, e.clientY, target)) {
        const interactive = target.closest(
          "button, input, textarea, select, [role='button'], [role='tab'], label.mantine-SegmentedControl-label",
        );
        if (!interactive) {
          e.preventDefault();
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (dialogOpenRef.current || !e.isPrimary || e.button !== 0) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || isNonContentEditUi(target)) return;

      if (e.shiftKey) {
        const activeEditable =
          document.activeElement instanceof HTMLElement
            ? document.activeElement.closest<HTMLElement>('[contenteditable="true"]')
            : null;
        const insideSameEditable = activeEditable ? activeEditable.contains(target) : false;
        if (insideSameEditable && !isMediaOrNonTextTarget(target) && isPointerOverText(e.clientX, e.clientY, target)) {
          return;
        }
        armed = {
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startDocX: e.clientX + window.scrollX,
          startDocY: e.clientY + window.scrollY,
          curClientX: e.clientX,
          curClientY: e.clientY,
          additive: true,
          shiftClickCandidate: true,
          downTarget: target,
          baseSelected: selectedElementsRef.current.filter((el) => el.isConnected),
          dragging: false,
          items: [],
          rafId: null,
        };
        return;
      }

      const overMedia = isMediaOrNonTextTarget(target);
      const overText = !e.altKey && isPointerOverText(e.clientX, e.clientY, target);
      if (!e.altKey && overText) {
        if (selectedElementsRef.current.length > 0) setSelectedElements([]);
        setOpenCompactId((cur) => (cur === "__composer__" && composerRef.current?.text.trim() ? cur : null));
        return;
      }

      const interactiveNonMedia =
        !e.altKey &&
        !overMedia &&
        Boolean(
          target.closest(
            "button, input, textarea, select, [role='button'], [role='tab'], label.mantine-SegmentedControl-label",
          ),
        );
      if (interactiveNonMedia) return;

      armed = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startDocX: e.clientX + window.scrollX,
        startDocY: e.clientY + window.scrollY,
        curClientX: e.clientX,
        curClientY: e.clientY,
        additive: false,
        shiftClickCandidate: false,
        downTarget: target,
        baseSelected: [],
        dragging: false,
        items: [],
        rafId: null,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!armed || e.pointerId !== armed.pointerId) return;
      armed.curClientX = e.clientX;
      armed.curClientY = e.clientY;

      if (!armed.dragging) {
        const dx = e.clientX - armed.startClientX;
        const dy = e.clientY - armed.startClientY;
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;

        armed.dragging = true;
        armed.shiftClickCandidate = false;
        armed.items = snapshotItems();
        window.getSelection()?.removeAllRanges();
        setTextSel(null);
        // Keep a half-written composer open; only close an empty one when starting a fresh drag.
        if (composerRef.current && !composerRef.current.text.trim()) {
          setComposer(null);
          setOpenCompactId((cur) => (cur === "__composer__" ? null : cur));
        } else {
          setOpenCompactId((cur) => (cur === "__composer__" ? cur : null));
        }
      }

      updateMarquee();
      if (armed.rafId === null && computeAutoScrollDelta(e.clientY, window.innerHeight) !== 0) {
        armed.rafId = window.requestAnimationFrame(autoScrollStep);
      }
    };

    const finishPointer = (e: PointerEvent, cancelled: boolean) => {
      if (!armed || e.pointerId !== armed.pointerId) return;
      const cur = armed;
      stopAutoScroll();
      armed = null;

      if (cur.dragging) {
        setMarqueeBox(null);
        armSuppressClick();
        return;
      }

      if (cancelled) return;

      if (cur.shiftClickCandidate) {
        const hitEl = findSelectableElementAt(cur.downTarget);
        if (hitEl) {
          armSuppressClick();
          window.getSelection()?.removeAllRanges();
          setTextSel(null);
          setSelectedElements((prev) => {
            const live = prev.filter((el) => el.isConnected);
            return live.includes(hitEl) ? live.filter((el) => el !== hitEl) : [...live, hitEl];
          });
        }
        return;
      }

      if (!isMediaOrNonTextTarget(cur.downTarget) && !cur.downTarget.closest("a[href]")) {
        if (selectedElementsRef.current.length > 0) setSelectedElements([]);
        setTextSel(null);
        setOpenCompactId((curId) => (curId === "__composer__" && composerRef.current?.text.trim() ? curId : null));
        window.getSelection()?.removeAllRanges();
      }
    };

    const onPointerUp = (e: PointerEvent) => finishPointer(e, false);
    const onPointerCancel = (e: PointerEvent) => finishPointer(e, true);

    const onClickCapture = (e: MouseEvent) => {
      if (suppressNextClick) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextClick = false;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (dialogOpenRef.current) return;
      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.altKey && (e.code === "KeyM" || e.key.toLowerCase() === "m")) {
        const hasElements = selectedElementsRef.current.length > 0;
        const sel = window.getSelection();
        const hasText = Boolean(
          (sel && sel.rangeCount > 0 && !sel.isCollapsed && sel.toString().trim()) || textSelRef.current,
        );
        if (hasElements || hasText) {
          e.preventDefault();
          e.stopPropagation();
          openComposerFromSelection();
        }
        return;
      }

      if (e.key === "Escape") {
        if (composerRef.current) {
          e.preventDefault();
          closeComposer();
          return;
        }
        if (selectedElementsRef.current.length > 0) {
          e.preventDefault();
          setSelectedElements([]);
          return;
        }
        if (openCompactId) {
          e.preventDefault();
          setOpenCompactId(null);
        }
      }
    };

    document.addEventListener("dragstart", onDragStart, true);
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);
    window.addEventListener("click", onClickCapture, true);
    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      stopAutoScroll();
      if (suppressTimer !== null) window.clearTimeout(suppressTimer);
      document.removeEventListener("dragstart", onDragStart, true);
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
      window.removeEventListener("click", onClickCapture, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [closeComposer, openComposerFromSelection, openCompactId]);

  // Resolve anchors ONLY when comments, content, layout, or width change — NEVER on scroll.
  const resolvedByCommentId = useMemo(() => {
    const map = new Map<string, ResolvedCommentAnchorSet>();
    const editor = editorRef.current;
    const findBlock = (ref: Parameters<DomEditorController["findElementByBlockRef"]>[0]) =>
      editor?.findElementByBlockRef(ref) ?? null;

    for (const c of pageComments) {
      map.set(c.id, resolveCommentAnchors(c, findBlock));
    }
    for (const c of pageResolvedUndo) {
      map.set(c.id, resolveCommentAnchors(c, findBlock));
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageComments, pageResolvedUndo, layoutTick, anchorLayoutTick, editorRef]);

  const activeHighlightCommentId =
    hoveredCardId ?? focusedCardId ?? (openCompactId && openCompactId !== "__composer__" ? openCompactId : null);

  // Sync CSS Custom Highlight API ranges & fallback rects ONLY when active highlight target changes (never on scroll).
  useLayoutEffect(() => {
    let ranges: Range[] = [];
    if (composer) {
      ranges = composer.ranges.filter((r) => r.startContainer.isConnected && r.endContainer.isConnected);
    } else if (activeHighlightCommentId) {
      const resolved = resolvedByCommentId.get(activeHighlightCommentId);
      if (resolved) {
        ranges = resolved.ranges.filter((r) => r.startContainer.isConnected && r.endContainer.isConnected);
      }
    }
    const fallback = applyTextHighlightRanges(ranges);
    setFallbackTextRects(fallback);
    return () => {
      getCssHighlightRegistry()?.delete(HIGHLIGHT_NAME);
    };
  }, [composer, activeHighlightCommentId, resolvedByCommentId]);

  // Compute element overlay outline rects ONLY for active states.
  const activeOutlineRects = useMemo<BoxRect[]>(() => {
    let els: HTMLElement[] = [];
    if (selectedElements.length > 0) {
      els = selectedElements.filter((el) => el.isConnected);
    } else if (composer) {
      els = composer.elements.filter((el) => el.isConnected);
    } else if (activeHighlightCommentId) {
      const resolved = resolvedByCommentId.get(activeHighlightCommentId);
      if (resolved) els = resolved.elements.filter((el) => el.isConnected);
    }
    return els.map((el) => getElementDocRect(el));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedElements, composer, activeHighlightCommentId, resolvedByCommentId, anchorLayoutTick]);

  const jumpToComment = useCallback(
    async (comment: Comment) => {
      const editor = editorRef.current;
      if (comment.reveal && editor) {
        await editor.ensureRevealed(comment.reveal);
        // Wait an extra frame so MarginControls popup mounts & populates before re-resolving anchor.
        await new Promise<void>((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => r())));
        setAnchorLayoutTick((t) => t + 1);
      }

      const resolved = resolveCommentAnchors(comment, (ref) => editor?.findElementByBlockRef(ref) ?? null);
      const targetEl = resolved.elements[0] ?? (resolved.ranges[0]?.startContainer.parentElement ?? null);
      if (targetEl && targetEl.isConnected) {
        targetEl.scrollIntoView({ block: "center", behavior: "smooth" });
      } else {
        window.scrollTo({ top: Math.max(0, resolved.top - window.innerHeight / 3), behavior: "smooth" });
      }

      setFocusedCardId(comment.id);
      const availableRight = viewportMetrics.vw - viewportMetrics.colRightDoc;
      if (availableRight < 290) {
        setOpenCompactId(comment.id);
      } else {
        window.requestAnimationFrame(() => {
          cardElMapRef.current.get(comment.id)?.focus({ preventScroll: true });
        });
      }
    },
    [editorRef, viewportMetrics],
  );

  useEffect(() => {
    if (!jumpToCommentId) return;
    const match = pageComments.find((c) => c.id === jumpToCommentId);
    if (!match) return;
    onClearJump();
    void jumpToComment(match);
  }, [jumpToCommentId, pageComments, onClearJump, jumpToComment]);

  const setCardRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) {
      cardElMapRef.current.set(id, el);
      const h = el.offsetHeight;
      if (h > 0 && cardHeightsRef.current.get(id) !== h) {
        cardHeightsRef.current.set(id, h);
        setCardHeightTick((t) => t + 1);
      }
    } else {
      cardElMapRef.current.delete(id);
    }
  }, []);

  const hasComposer = composer !== null;
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.editCardId;
        if (!id) continue;
        const h = Math.round(entry.borderBoxSize?.[0]?.blockSize ?? (entry.target as HTMLElement).offsetHeight);
        if (h > 0 && cardHeightsRef.current.get(id) !== h) {
          cardHeightsRef.current.set(id, h);
          changed = true;
        }
      }
      if (changed) setCardHeightTick((t) => t + 1);
    });
    for (const el of cardElMapRef.current.values()) ro.observe(el);
    return () => ro.disconnect();
  }, [pageComments.length, pageResolvedUndo.length, hasComposer]);

  const availableRight = viewportMetrics.vw - viewportMetrics.colRightDoc;
  const isCompact = availableRight < 290;
  const isPhone = viewportMetrics.vw < 640;

  const cardWidth = Math.min(280, Math.max(220, Math.floor(availableRight - 84)));
  const cardLeft = Math.round(
    Math.min(
      viewportMetrics.colRightDoc + 68,
      viewportMetrics.vw - cardWidth - 16,
    ),
  );

  // Non-overlapping vertical positions (in document coordinates).
  const cardTops = useMemo(() => {
    const compactRevealBands: { top: number; bottom: number }[] = [];
    if (isCompact && typeof document !== "undefined") {
      const markerLeft = viewportMetrics.vw - 34;
      const scrollX = window.scrollX;
      const scrollY = window.scrollY;
      document.querySelectorAll<HTMLElement>("[data-edit-margin-key]").forEach((el) => {
        const r = el.getBoundingClientRect();
        const right = r.right + scrollX;
        const left = r.left + scrollX;
        if (right > markerLeft - 6 && left < markerLeft + 32) {
          compactRevealBands.push({ top: r.top + scrollY, bottom: r.bottom + scrollY });
        }
      });
    }

    const avoidReveal = (desired: number): number => {
      let y = desired;
      for (const band of compactRevealBands) {
        if (y < band.bottom + 4 && y + 26 > band.top - 4) {
          y = Math.round(band.bottom + 6);
        }
      }
      return y;
    };

    const items: { id: string; desiredTop: number; height: number }[] = [];
    for (const c of pageComments) {
      const res = resolvedByCommentId.get(c.id);
      const rawTop = res ? res.top : c.top;
      items.push({
        id: c.id,
        desiredTop: isCompact ? avoidReveal(rawTop) : rawTop,
        height: isCompact ? 26 : cardHeightsRef.current.get(c.id) ?? 120,
      });
    }
    for (const c of pageResolvedUndo) {
      const res = resolvedByCommentId.get(c.id);
      const rawTop = res ? res.top : c.top;
      items.push({
        id: `undo:${c.id}`,
        desiredTop: isCompact ? avoidReveal(rawTop) : rawTop,
        height: 36,
      });
    }
    if (composer) {
      items.push({
        id: "__composer__",
        desiredTop: isCompact ? avoidReveal(composer.top) : composer.top,
        height: isCompact ? 26 : cardHeightsRef.current.get("__composer__") ?? 130,
      });
    }
    const focusKey = composer && !isCompact ? "__composer__" : focusedCardId;
    return layoutMarginCards(items, {
      gap: isCompact ? 6 : 10,
      minTop: 16,
      focusedId: focusKey,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageComments, pageResolvedUndo, composer, resolvedByCommentId, isCompact, focusedCardId, cardHeightTick, viewportMetrics]);

  // Floating comment trigger button when text or elements are selected (and composer closed).
  const triggerPos = useMemo(() => {
    if (composer || dialogOpen || marqueeBox) return null;
    if (selectedElements.length > 0) {
      let minTop = Number.POSITIVE_INFINITY;
      for (const el of selectedElements) {
        if (!el.isConnected) continue;
        minTop = Math.min(minTop, el.getBoundingClientRect().top + window.scrollY);
      }
      if (!Number.isFinite(minTop)) return null;
      return positionCommentTrigger(minTop, viewportMetrics.colRightDoc, viewportMetrics.vw);
    }
    if (textSel) {
      return positionCommentTrigger(textSel.top, viewportMetrics.colRightDoc, viewportMetrics.vw);
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composer, dialogOpen, marqueeBox, selectedElements, textSel, viewportMetrics, anchorLayoutTick]);

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const shortcutHint = isMac ? "⌘⌥M" : "Ctrl+Alt+M";

  const renderCardInner = (comment: Comment, isCompactSheet: boolean) => {
    const resolved = resolvedByCommentId.get(comment.id);
    const isOrphaned = resolved ? !resolved.matched : true;
    const isRetrying = retryingCommentIds.has(comment.id);
    const refused = refusedByCommentId.get(comment.id);
    const isRefusedCreate = refused?.kind === "create";
    const isAttention = comment.status === "done" || comment.status === "question";
    const isOpenUnanswered =
      comment.status === "open" && !comment.messages.some((m) => m.from === "agent");
    const canCheckOff = !isOpenUnanswered && !isRefusedCreate;
    const canDeleteOpen = isOpenUnanswered && !isRefusedCreate;
    const replyText = replyDrafts[comment.id] ?? "";
    const statusLabel = refused
      ? "Not sent"
      : isRetrying
        ? "Not sent, retrying"
        : STATUS_WORDS[comment.status];

    const sendReply = () => {
      const trimmed = replyText.trim();
      if (!trimmed) return;
      onReplyComment(comment.id, trimmed);
      updateReplyDraft(comment.id, "");
    };

    return (
      <>
        <div className="edit-comment-head">
          <span
            className="edit-comment-status"
            data-comment-status={refused || isRetrying ? "retrying" : comment.status}
          >
            {statusLabel}
          </span>
          <div className="edit-comment-head-actions">
            {canCheckOff ? (
              <button
                type="button"
                className="edit-comment-check-btn"
                title="Check off"
                aria-label="Check off"
                onClick={(e) => {
                  e.stopPropagation();
                  if (isCompactSheet) setOpenCompactId(null);
                  onResolveComment(comment);
                }}
              >
                <CheckIcon />
                <span>Check off</span>
              </button>
            ) : null}
            {canDeleteOpen ? (
              <button
                type="button"
                className="edit-comment-icon-btn"
                title="Delete comment"
                aria-label="Delete comment"
                onClick={(e) => {
                  e.stopPropagation();
                  if (isCompactSheet) setOpenCompactId(null);
                  void onRemoveComment(comment.id);
                }}
              >
                ×
              </button>
            ) : null}
            {isCompactSheet ? (
              <button
                type="button"
                className="edit-comment-icon-btn"
                title="Close"
                aria-label="Close"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenCompactId(null);
                }}
              >
                ×
              </button>
            ) : null}
          </div>
        </div>

        {isOrphaned ? (
          <div className="edit-comment-orphan-quote">{anchorSnippet(comment.anchors)}</div>
        ) : null}

        <div className="edit-comment-messages">
          {comment.messages.map((msg) => (
            <div key={msg.id} className="edit-comment-msg" data-from={msg.from}>
              <div className="edit-comment-author">{msg.from === "agent" ? "Claude" : "You"}</div>
              <div className="edit-comment-text">{msg.text}</div>
            </div>
          ))}
        </div>

        {refused ? (
          <div className="edit-comment-refused" role="alert" onClick={(e) => e.stopPropagation()}>
            <p className="edit-comment-refused-reason">{refused.reason}</p>
            <div className="edit-comment-refused-actions">
              <button
                type="button"
                className="edit-btn-secondary edit-btn-sm"
                onClick={() => onRetryRefused(refused.outboxId)}
              >
                Try again
              </button>
              <button
                type="button"
                className="edit-comment-refused-delete"
                onClick={() => {
                  if (isCompactSheet && refused.kind === "create") setOpenCompactId(null);
                  onDeleteRefused(refused.outboxId);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        ) : null}

        {isAttention ? (
          <div className="edit-comment-reply" onClick={(e) => e.stopPropagation()}>
            <textarea
              className="edit-comment-textarea"
              rows={2}
              placeholder="Reply…"
              aria-label="Reply to comment"
              value={replyText}
              onChange={(e) => updateReplyDraft(comment.id, e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  sendReply();
                }
              }}
            />
            <div className="edit-comment-actions">
              <button
                type="button"
                className="edit-btn-primary edit-btn-sm"
                disabled={!replyText.trim()}
                onClick={sendReply}
              >
                Send
              </button>
            </div>
          </div>
        ) : null}
      </>
    );
  };

  const renderComposerInner = () => {
    if (!composer) return null;
    return (
      <>
        <div className="edit-comment-head">
          <span className="edit-comment-composer-label">{anchorSnippet(composer.anchors) || "New comment"}</span>
          <button
            type="button"
            className="edit-comment-icon-btn"
            aria-label="Cancel comment"
            onClick={closeComposer}
          >
            ×
          </button>
        </div>
        <textarea
          ref={composerInputRef}
          className="edit-comment-textarea"
          rows={3}
          placeholder="What should change?"
          aria-label="What should change?"
          value={composer.text}
          onChange={(e) => {
            const text = e.target.value;
            setComposer((prev) => {
              if (!prev) return null;
              const next = { ...prev, text };
              persistComposerDraft({
                page,
                text,
                anchors: prev.anchors,
                reveal: prev.reveal,
                top: prev.top,
                viewport: prev.viewport,
              });
              return next;
            });
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              submitComposer();
            } else if (e.key === "Escape") {
              e.preventDefault();
              closeComposer();
            }
          }}
        />
        <div className="edit-comment-actions">
          <button type="button" className="edit-btn-secondary edit-btn-sm" onClick={closeComposer}>
            Cancel
          </button>
          <button
            type="button"
            className="edit-btn-primary edit-btn-sm"
            disabled={!composer.text.trim()}
            onClick={submitComposer}
          >
            Send
          </button>
        </div>
      </>
    );
  };

  const openCompactComment =
    isCompact && openCompactId && openCompactId !== "__composer__"
      ? pageComments.find((c) => c.id === openCompactId) ?? null
      : null;

  return (
    <>
      {(marqueeBox || activeOutlineRects.length > 0 || fallbackTextRects.length > 0) ? (
        <div className="edit-overlay-layer" data-edit-ui="selection-overlay" aria-hidden="true">
          {fallbackTextRects.map((r, idx) => (
            <div
              key={`txt-${idx}`}
              className="edit-text-highlight-rect"
              style={{
                left: `${r.left}px`,
                top: `${r.top}px`,
                width: `${Math.max(1, r.right - r.left)}px`,
                height: `${Math.max(1, r.bottom - r.top)}px`,
              }}
            />
          ))}
          {activeOutlineRects.map((r, idx) => (
            <div
              key={`el-${idx}`}
              className="edit-selection-outline"
              style={{
                left: `${r.left - 2}px`,
                top: `${r.top - 2}px`,
                width: `${Math.max(2, r.right - r.left + 4)}px`,
                height: `${Math.max(2, r.bottom - r.top + 4)}px`,
              }}
            />
          ))}
          {marqueeBox ? (
            <div
              className="edit-marquee-box"
              style={{
                left: `${marqueeBox.left}px`,
                top: `${marqueeBox.top}px`,
                width: `${Math.max(1, marqueeBox.right - marqueeBox.left)}px`,
                height: `${Math.max(1, marqueeBox.bottom - marqueeBox.top)}px`,
              }}
            />
          ) : null}
        </div>
      ) : null}

      {triggerPos ? (
        <div className="edit-comment-trigger-layer" data-edit-ui="comment-trigger">
          <button
            type="button"
            className="edit-comment-trigger-btn"
            style={{ top: `${triggerPos.top}px`, left: `${triggerPos.left}px` }}
            title={`Add comment (${shortcutHint})`}
            aria-label={`Add comment (${shortcutHint})`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={openComposerFromSelection}
          >
            <CommentIcon />
          </button>
        </div>
      ) : null}

      <div className="edit-comments-layer" data-edit-ui="comments">
        {!isCompact ? (
          <>
            {composer ? (
              <div
                ref={(el) => setCardRef("__composer__", el)}
                data-edit-card-id="__composer__"
                className="edit-comment-card is-composer"
                style={{
                  top: `${cardTops.get("__composer__") ?? composer.top}px`,
                  left: `${cardLeft}px`,
                  width: `${cardWidth}px`,
                }}
              >
                {renderComposerInner()}
              </div>
            ) : null}

            {pageComments.map((comment) => {
              const isAttention = comment.status === "done" || comment.status === "question";
              const isFocused = focusedCardId === comment.id;
              return (
                <div
                  key={comment.id}
                  ref={(el) => setCardRef(comment.id, el)}
                  data-edit-card-id={comment.id}
                  tabIndex={0}
                  className={`edit-comment-card${isAttention ? " is-attention" : ""}${isFocused ? " is-focused" : ""}`}
                  style={{
                    top: `${cardTops.get(comment.id) ?? comment.top}px`,
                    left: `${cardLeft}px`,
                    width: `${cardWidth}px`,
                  }}
                  onMouseEnter={() => setHoveredCardId(comment.id)}
                  onMouseLeave={() => setHoveredCardId((cur) => (cur === comment.id ? null : cur))}
                  onFocus={() => setFocusedCardId(comment.id)}
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setFocusedCardId((cur) => (cur === comment.id ? null : cur));
                    }
                  }}
                  onClick={() => void jumpToComment(comment)}
                >
                  {renderCardInner(comment, false)}
                </div>
              );
            })}

            {pageResolvedUndo.map((comment) => (
              <div
                key={`undo:${comment.id}`}
                className="edit-comment-resolved-bar"
                style={{
                  top: `${cardTops.get(`undo:${comment.id}`) ?? comment.top}px`,
                  left: `${cardLeft}px`,
                  width: `${cardWidth}px`,
                }}
                role="status"
              >
                <span>Checked off</span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  className="edit-comment-undo-btn"
                  onClick={() => void onUndoResolveComment(comment.id)}
                >
                  Undo
                </button>
              </div>
            ))}
          </>
        ) : (
          <>
            {composer ? (
              <button
                type="button"
                className={`edit-comment-marker is-draft${openCompactId === "__composer__" ? " is-open" : ""}`}
                style={{
                  top: `${cardTops.get("__composer__") ?? composer.top}px`,
                  left: `${viewportMetrics.vw - 34}px`,
                }}
                aria-label="Open draft comment"
                title="Open draft comment"
                aria-expanded={openCompactId === "__composer__"}
                onClick={() => setOpenCompactId((cur) => (cur === "__composer__" ? null : "__composer__"))}
              >
                <CommentIcon />
              </button>
            ) : null}

            {pageComments.map((comment, idx) => {
              const isAttention = comment.status === "done" || comment.status === "question";
              const isOpen = openCompactId === comment.id;
              return (
                <button
                  key={comment.id}
                  type="button"
                  className={`edit-comment-marker${isAttention ? " is-attention" : ""}${isOpen ? " is-open" : ""}`}
                  style={{
                    top: `${cardTops.get(comment.id) ?? comment.top}px`,
                    left: `${viewportMetrics.vw - 34}px`,
                  }}
                  aria-label={`Comment ${idx + 1}: ${STATUS_WORDS[comment.status]}`}
                  aria-expanded={isOpen}
                  onMouseEnter={() => setHoveredCardId(comment.id)}
                  onMouseLeave={() => setHoveredCardId((cur) => (cur === comment.id ? null : cur))}
                  onFocus={() => setFocusedCardId(comment.id)}
                  onBlur={() => setFocusedCardId((cur) => (cur === comment.id ? null : cur))}
                  onClick={() => {
                    if (isOpen) {
                      setOpenCompactId(null);
                    } else {
                      setOpenCompactId(comment.id);
                      void jumpToComment(comment);
                    }
                  }}
                >
                  {idx + 1}
                </button>
              );
            })}

            {pageResolvedUndo.map((comment) => (
              <div
                key={`undo:${comment.id}`}
                className="edit-comment-resolved-bar is-compact"
                style={{
                  top: `${cardTops.get(`undo:${comment.id}`) ?? comment.top}px`,
                  left: `${Math.max(8, viewportMetrics.vw - 166)}px`,
                }}
                role="status"
              >
                <span>Checked off</span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  className="edit-comment-undo-btn"
                  onClick={() => void onUndoResolveComment(comment.id)}
                >
                  Undo
                </button>
              </div>
            ))}
          </>
        )}
      </div>

      {isCompact && (openCompactComment || (composer && openCompactId === "__composer__")) ? (
        isPhone ? (
          <div
            className="edit-sheet-backdrop"
            data-edit-ui="comment-sheet"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                if (composer && openCompactId === "__composer__" && !composer.text.trim()) {
                  closeComposer();
                } else {
                  setOpenCompactId(null);
                }
              }
            }}
          >
            <div
              className={`edit-comment-sheet${openCompactComment && (openCompactComment.status === "done" || openCompactComment.status === "question") ? " is-attention" : ""}`}
              role="dialog"
              aria-label={composer && openCompactId === "__composer__" ? "New comment" : "Comment"}
            >
              {composer && openCompactId === "__composer__"
                ? renderComposerInner()
                : openCompactComment
                  ? renderCardInner(openCompactComment, true)
                  : null}
            </div>
          </div>
        ) : (
          <div
            className="edit-comment-popover-layer"
            data-edit-ui="comment-popover"
          >
            <div
              className={`edit-comment-card edit-comment-popover${openCompactComment && (openCompactComment.status === "done" || openCompactComment.status === "question") ? " is-attention" : ""}`}
              style={{
                top: `${Math.max(16, (openCompactComment ? cardTops.get(openCompactComment.id) : composer?.top) ?? 100)}px`,
                left: `${Math.max(12, viewportMetrics.vw - 344)}px`,
              }}
              role="dialog"
              aria-label={composer && openCompactId === "__composer__" ? "New comment" : "Comment"}
            >
              {composer && openCompactId === "__composer__"
                ? renderComposerInner()
                : openCompactComment
                  ? renderCardInner(openCompactComment, true)
                  : null}
            </div>
          </div>
        )
      ) : null}
    </>
  );
}
