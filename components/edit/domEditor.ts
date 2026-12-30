"use client";

import { fieldLabel } from "./fieldLabel";
import type { BlockRef } from "./api";
import {
  blocksToMarkdown,
  editStorageKey,
  fieldDomToText,
  findAdjacentRealBrAtCaret,
  isImeComposingKeyEvent,
  isLinkOnlyParagraph,
  markdownToBlocks,
  normalizeMultiLine,
  normalizePlainText,
  normalizeSingleLine,
  parseEditSrc,
  parseStageHeading,
  shouldSkipFieldRegistration,
  type BlockCaret,
  type EditRecord,
  type FieldBreakMode,
  type RevealState,
} from "./markdown";
import {
  isCaseBodyPublishedInSource,
  resolveFieldEdit,
  shouldIgnorePageUndoTarget,
  shouldReconcilePage,
} from "./stateHelpers";
import { BUILD_COMMIT, type EditStore, type HistoryEntry } from "./store";

const BLOCK_TAGS = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "BLOCKQUOTE", "PRE", "HR"]);
const ISLAND_SELECTOR =
  ".figure-container, .case-columns, .case-carousel, .case-rule, .case-carousel-tabs, .case-carousel-edge";

interface OrigBlockInfo {
  src: string;
  slug: string;
  start: number;
  end: number;
  original: string;
}

interface ProseSlot {
  slotId: string;
  slug: string;
  slotStart: number;
  slotEnd: number;
  container: HTMLElement;
  columns: boolean;
  origBlocks: OrigBlockInfo[];
  rawSource: string;
  anchorAfter: ChildNode | null;
  activeKeys: Set<string>;
}

interface FieldRegisterOpts {
  baseId: string;
  kind?: "caption" | "text";
  breakMode?: FieldBreakMode;
  source: string;
  srcAttr?: string | null;
  captionSlot?: "desktop" | "mobile";
  syncKey?: string;
  carouselTab?: FieldInfo["carouselTab"];
  skipContentEditable?: boolean;
}

interface EmptyFieldEntry {
  el: HTMLElement;
  opts: FieldRegisterOpts;
}

interface FieldInfo {
  label: string;
  id: string;
  el: HTMLElement;
  kind: "caption" | "text";
  breakMode: FieldBreakMode;
  host?: HTMLElement;
  wrappedHost?: HTMLElement;
  original: string;
  source: string;
  slug?: string;
  start?: number;
  end?: number;
  captionSlot?: "desktop" | "mobile";
  syncKey?: string;
  trailingNbsp?: string;
  carouselTab?: { carousel: HTMLElement; slideIndex: number; part: "title" | "sub" };
  emptyRestoreOpts?: FieldRegisterOpts;
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function findAllOccurrences(haystack: string, needle: string): number[] {
  if (!needle) return [];
  const out: number[] = [];
  let from = 0;
  while (true) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    out.push(idx);
    from = idx + needle.length;
  }
  return out;
}

function selectAllIn(el: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

function configureExecCommands() {
  try {
    document.execCommand("defaultParagraphSeparator", false, "p");
    document.execCommand("styleWithCSS", false, "false");
  } catch {
    // Ignore unsupported commands.
  }
}

// One-time whitespace normalization on mount so `white-space: pre-wrap` renders
// pixel-identically to normal HTML whitespace collapsing while preserving spaces during typing.
function normalizeInlineWhitespace(el: HTMLElement, keepTrailingNbsp = false, preserveNewlines = false) {
  if (el.tagName === "PRE") return;
  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let tn = walker.nextNode() as Text | null;
  while (tn) {
    if (!tn.parentElement?.closest("pre, code")) textNodes.push(tn);
    tn = walker.nextNode() as Text | null;
  }
  for (let i = 0; i < textNodes.length; i++) {
    const node = textNodes[i];
    if (preserveNewlines && /[\r\n]/.test(node.nodeValue ?? "")) {
      const lines = (node.nodeValue ?? "").replace(/\r\n?/g, "\n").split("\n");
      const frag = document.createDocumentFragment();
      for (let l = 0; l < lines.length; l++) {
        if (l > 0) frag.appendChild(document.createElement("br"));
        let seg = lines[l].replace(/[ \t]+/g, " ");
        if (l > 0 || i === 0) seg = seg.replace(/^ +/, "");
        if (l < lines.length - 1 || (i === textNodes.length - 1 && !keepTrailingNbsp)) {
          seg = seg.replace(/ +$/, "");
        }
        if (seg) frag.appendChild(document.createTextNode(seg));
      }
      node.parentNode?.replaceChild(frag, node);
      continue;
    }
    let val = (node.nodeValue ?? "").replace(/[ \t\r\n]+/g, " ");
    if (i === 0) val = val.replace(/^ +/, "");
    if (i === textNodes.length - 1) {
      val = keepTrailingNbsp ? val.replace(/ +$/, "") : val.replace(/ +$/, "");
    }
    if (node.nodeValue !== val) node.nodeValue = val;
  }
  if (preserveNewlines) syncTrailingSentinel(el);
}

export function syncDocBlockSentinels(block: HTMLElement) {
  if (block.tagName === "PRE" || block.tagName === "HR") return;
  if (block.tagName === "UL" || block.tagName === "OL") {
    for (const li of Array.from(block.children) as HTMLElement[]) {
      if (li.tagName === "LI") syncTrailingSentinel(li);
    }
    return;
  }
  if (block.tagName === "BLOCKQUOTE") {
    for (const child of Array.from(block.children) as HTMLElement[]) {
      syncDocBlockSentinels(child);
    }
    return;
  }
  if (block.classList.contains("split-heading")) {
    const detail = block.querySelector<HTMLElement>(".split-heading-detail");
    if (detail) syncTrailingSentinel(detail);
    return;
  }
  syncTrailingSentinel(block);
}

function normalizeDocContainerWhitespace(container: HTMLElement) {
  // Remove whitespace-only text nodes sitting directly between block/island siblings.
  for (const child of Array.from(container.childNodes)) {
    if (child.nodeType === 3 && !(child.nodeValue ?? "").trim()) {
      child.remove();
    }
  }
  for (const child of Array.from(container.children) as HTMLElement[]) {
    if (child.matches(ISLAND_SELECTOR) || child.tagName === "PRE") continue;
    if (child.tagName === "UL" || child.tagName === "OL") {
      for (const li of Array.from(child.children) as HTMLElement[]) {
        if (li.tagName === "LI") {
          normalizeInlineWhitespace(li);
          syncTrailingSentinel(li);
        }
      }
      for (const n of Array.from(child.childNodes)) {
        if (n.nodeType === 3 && !(n.nodeValue ?? "").trim()) n.remove();
      }
    } else if (BLOCK_TAGS.has(child.tagName)) {
      normalizeInlineWhitespace(child);
      syncDocBlockSentinels(child);
    }
  }
}

function isSentinelBr(node: Node | null): node is HTMLBRElement {
  return node !== null && node.nodeType === 1 && (node as Element).tagName === "BR" && (node as Element).hasAttribute("data-edit-sentinel");
}

function isRealBr(node: Node | null): node is HTMLBRElement {
  return node !== null && node.nodeType === 1 && (node as Element).tagName === "BR" && !(node as Element).hasAttribute("data-edit-sentinel");
}

function measureBrAwareNode(node: Node): number {
  if (node.nodeType === 3) return node.nodeValue?.length ?? 0;
  if (node.nodeType !== 1) return 0;
  const el = node as HTMLElement;
  if (el.tagName === "BR") return el.hasAttribute("data-edit-sentinel") ? 0 : 1;
  let total = 0;
  for (const child of Array.from(el.childNodes)) total += measureBrAwareNode(child);
  return total;
}

function getLastMeaningfulNode(root: Node): Node | null {
  for (let i = root.childNodes.length - 1; i >= 0; i--) {
    const child = root.childNodes[i];
    if (isSentinelBr(child)) continue;
    if (child.nodeType === 3) {
      if ((child.nodeValue?.length ?? 0) > 0) return child;
      continue;
    }
    if (child.nodeType === 1) {
      const el = child as HTMLElement;
      if (el.tagName === "BR") return el;
      const inner = getLastMeaningfulNode(el);
      if (inner) return inner;
    }
  }
  return null;
}

function syncTrailingSentinel(block: HTMLElement, requireEmptySentinel = false) {
  const sentinels = Array.from(block.querySelectorAll<HTMLBRElement>("br[data-edit-sentinel]"));
  const lastMeaningful = getLastMeaningfulNode(block);
  const needsSentinel =
    (lastMeaningful === null && requireEmptySentinel) ||
    (lastMeaningful !== null && isRealBr(lastMeaningful));

  if (!needsSentinel) {
    for (const s of sentinels) s.remove();
    return;
  }

  let kept: HTMLBRElement | null = null;
  for (const s of sentinels) {
    if (!kept && s === block.lastChild) {
      kept = s;
    } else {
      s.remove();
    }
  }
  if (!kept) {
    const br = document.createElement("br");
    br.setAttribute("data-edit-sentinel", "");
    block.appendChild(br);
  }
}

function appendTextWithBreaks(target: Node, text: string) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) target.appendChild(document.createElement("br"));
    if (lines[i]) target.appendChild(document.createTextNode(lines[i]));
  }
}

function textToFieldDom(
  el: HTMLElement,
  text: string,
  opts?: { trailingNbsp?: string; requireEmptySentinel?: boolean },
) {
  const frag = document.createDocumentFragment();
  appendTextWithBreaks(frag, text);
  if (opts?.trailingNbsp) {
    frag.appendChild(document.createTextNode(opts.trailingNbsp));
  }
  el.replaceChildren(frag);
  syncTrailingSentinel(el, Boolean(opts?.requireEmptySentinel));
}

function createContinuationBlock(templateEl: HTMLElement, ownerId: string): HTMLElement {
  const next = document.createElement(templateEl.tagName.toLowerCase());
  for (const attr of Array.from(templateEl.attributes)) {
    if (
      attr.name === "id" ||
      attr.name === "contenteditable" ||
      attr.name === "spellcheck" ||
      attr.name === "data-edit-field" ||
      attr.name === "data-edit-field-owner"
    ) {
      continue;
    }
    if (attr.name === "class") {
      const cleaned = attr.value
        .split(/\s+/)
        .filter((cls) => cls && cls !== "mt-0!" && cls !== "mt-0")
        .join(" ");
      if (cleaned) next.setAttribute("class", cleaned);
      continue;
    }
    next.setAttribute(attr.name, attr.value);
  }
  next.setAttribute("data-edit-field-owner", ownerId);
  return next;
}

function trimEdgeSpacesAtFragment(beforeEl: HTMLElement, afterFrag: DocumentFragment) {
  // Trim a single ASCII space immediately before the split or immediately after it
  // so split lines/paragraphs start flush-left, matching public HTML / pre-line.
  const firstText = (() => {
    const w = document.createTreeWalker(afterFrag, NodeFilter.SHOW_TEXT);
    let n = w.nextNode() as Text | null;
    while (n && !(n.nodeValue?.length)) n = w.nextNode() as Text | null;
    return n;
  })();
  if (firstText && firstText.nodeValue?.startsWith(" ")) {
    firstText.nodeValue = firstText.nodeValue.slice(1);
    return;
  }
  const lastText = (() => {
    let last: Text | null = null;
    const w = document.createTreeWalker(beforeEl, NodeFilter.SHOW_TEXT);
    let n = w.nextNode() as Text | null;
    while (n) {
      if (n.nodeValue?.length) last = n;
      n = w.nextNode() as Text | null;
    }
    return last;
  })();
  if (lastText && lastText.nodeValue?.endsWith(" ")) {
    lastText.nodeValue = lastText.nodeValue.slice(0, -1);
  }
}

function findInlineBreakBoundary(root: HTMLElement, node: Node): HTMLElement | null {
  let cur: Node | null = node;
  let found: HTMLElement | null = null;
  while (cur && cur !== root) {
    if (cur instanceof HTMLElement) {
      const tag = cur.tagName;
      if (
        tag === "A" ||
        tag === "CODE" ||
        tag === "STRONG" ||
        tag === "B" ||
        tag === "EM" ||
        tag === "I" ||
        cur.hasAttribute("data-edit-abbr-title")
      ) {
        found = cur;
      }
    }
    cur = cur.parentNode;
  }
  return found;
}

function insertBreaksInElement(
  root: HTMLElement,
  count: 1 | 2,
  opts?: { escapeInlineBoundary?: boolean; requireEmptySentinel?: boolean },
): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0).cloneRange();
  if (!root.contains(range.startContainer)) return false;

  if (!range.collapsed) {
    range.deleteContents();
  }

  if (opts?.escapeInlineBoundary) {
    const inlineEl = findInlineBreakBoundary(root, range.startContainer);
    if (inlineEl) {
      const pos = getOffsetWithin(inlineEl, range.startContainer, range.startOffset);
      const len = measureBrAwareNode(inlineEl);
      if (pos !== undefined && pos === len) {
        range.setStartAfter(inlineEl);
        range.collapse(true);
      } else if (pos === 0) {
        range.setStartBefore(inlineEl);
        range.collapse(true);
      }
    }
  }

  // Consume one adjacent ASCII space right at a mid-sentence split so the next line
  // starts flush-left (matching public HTML / white-space: pre-line).
  if (range.startContainer.nodeType === 3) {
    const tn = range.startContainer as Text;
    const val = tn.nodeValue ?? "";
    const off = range.startOffset;
    if (off < val.length && val[off] === " ") {
      tn.deleteData(off, 1);
    } else if (off > 0 && val[off - 1] === " " && off < val.length) {
      tn.deleteData(off - 1, 1);
      range.setStart(tn, off - 1);
      range.collapse(true);
    }
  } else if (range.startContainer instanceof HTMLElement) {
    const nextNode = range.startContainer.childNodes[range.startOffset];
    if (nextNode && nextNode.nodeType === 3 && nextNode.nodeValue?.startsWith(" ")) {
      (nextNode as Text).deleteData(0, 1);
    }
  }

  let lastBr: HTMLBRElement | null = null;
  for (let i = 0; i < count; i++) {
    const br = document.createElement("br");
    range.insertNode(br);
    range.setStartAfter(br);
    range.collapse(true);
    lastBr = br;
  }

  syncTrailingSentinel(root, Boolean(opts?.requireEmptySentinel));

  if (lastBr) {
    const after = document.createRange();
    after.setStartAfter(lastBr);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
  }
  return true;
}

// Block-aware caret helpers (used for undo/redo and block splits, accounting for <br>).
function getOffsetWithin(node: Node, targetNode: Node, targetOffset: number): number | undefined {
  if (!node.contains(targetNode)) return undefined;
  let count = 0;
  const walk = (cur: Node): number | null => {
    if (cur === targetNode) {
      if (cur.nodeType === 3) return count + targetOffset;
      const limit = Math.min(targetOffset, cur.childNodes.length);
      for (let i = 0; i < limit; i++) count += measureBrAwareNode(cur.childNodes[i]);
      return count;
    }
    if (cur.nodeType === 3) {
      count += cur.nodeValue?.length ?? 0;
      return null;
    }
    if (cur.nodeType === 1) {
      const el = cur as HTMLElement;
      if (el.tagName === "BR") {
        if (!el.hasAttribute("data-edit-sentinel")) count += 1;
        return null;
      }
      for (const child of Array.from(el.childNodes)) {
        const hit = walk(child);
        if (hit !== null) return hit;
      }
    }
    return null;
  };
  const res = walk(node);
  return res === null ? undefined : res;
}

function setOffsetWithin(root: HTMLElement, offset: number) {
  let remaining = Math.max(0, offset);
  let lastText: Text | null = null;
  const place = (node: Node): boolean => {
    if (node.nodeType === 3) {
      const tn = node as Text;
      lastText = tn;
      const len = tn.nodeValue?.length ?? 0;
      if (remaining <= len) {
        const range = document.createRange();
        range.setStart(tn, remaining);
        range.collapse(true);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        return true;
      }
      remaining -= len;
      return false;
    }
    if (node.nodeType === 1) {
      const el = node as HTMLElement;
      if (el.tagName === "BR") {
        if (el.hasAttribute("data-edit-sentinel")) return false;
        if (remaining === 0) {
          const range = document.createRange();
          range.setStartBefore(el);
          range.collapse(true);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          return true;
        }
        remaining -= 1;
        if (remaining === 0) {
          const range = document.createRange();
          range.setStartAfter(el);
          range.collapse(true);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          return true;
        }
        return false;
      }
      for (const child of Array.from(el.childNodes)) {
        if (place(child)) return true;
      }
    }
    return false;
  };

  if (place(root)) return;

  const range = document.createRange();
  const sentinel = root.lastChild && isSentinelBr(root.lastChild) ? root.lastChild : null;
  if (sentinel) range.setStartBefore(sentinel);
  else if (lastText) range.setStart(lastText, (lastText as Text).nodeValue?.length ?? 0);
  else range.selectNodeContents(root);
  range.collapse(true);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

function docBlocksOf(container: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const child of Array.from(container.children) as HTMLElement[]) {
    if (child.matches(ISLAND_SELECTOR)) continue;
    if (child.tagName === "UL" || child.tagName === "OL") {
      for (const li of Array.from(child.children) as HTMLElement[]) {
        if (li.tagName === "LI") out.push(li);
      }
    } else {
      out.push(child);
    }
  }
  return out;
}

function captureBlockCaret(root: HTMLElement, isDoc: boolean): BlockCaret | undefined {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return undefined;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return undefined;

  if (!isDoc) {
    const offset = getOffsetWithin(root, range.startContainer, range.startOffset);
    return offset !== undefined ? { blockIndex: 0, offset } : undefined;
  }

  const blocks = docBlocksOf(root);
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].contains(range.startContainer)) {
      const offset = getOffsetWithin(blocks[i], range.startContainer, range.startOffset);
      if (offset !== undefined) return { blockIndex: i, offset };
    }
  }
  const fallback = getOffsetWithin(root, range.startContainer, range.startOffset);
  return fallback !== undefined ? { blockIndex: 0, offset: fallback } : undefined;
}

function restoreBlockCaret(root: HTMLElement, caret: BlockCaret, isDoc: boolean) {
  if (!isDoc) {
    setOffsetWithin(root, caret.offset);
    return;
  }
  const blocks = docBlocksOf(root);
  const target = blocks[Math.min(Math.max(0, caret.blockIndex), Math.max(0, blocks.length - 1))] ?? root;
  setOffsetWithin(target, caret.offset);
}

// Wrap EVERY contiguous run of direct text nodes (merging across React hydration comment nodes)
// inside an element that mixes inline elements/icons and text, so all visible pieces are editable.
function wrapDirectTextRuns(parent: HTMLElement): HTMLElement[] {
  const existing = Array.from(parent.querySelectorAll<HTMLElement>(":scope > [data-edit-inline-wrap]"));
  if (existing.length > 0) return existing;

  const runs: ChildNode[][] = [];
  let current: ChildNode[] = [];
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === 3 || child.nodeType === 8) {
      current.push(child);
    } else if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  }
  if (current.length > 0) runs.push(current);

  const wrapped: HTMLElement[] = [];
  for (const run of runs) {
    const combined = run
      .filter((n) => n.nodeType === 3)
      .map((n) => n.nodeValue ?? "")
      .join("");
    if (!combined.trim()) continue;

    const lead = /^(\s*)/.exec(combined)?.[1] ?? "";
    const trail = /(\s*)$/.exec(combined)?.[1] ?? "";
    const core = combined.slice(lead.length, combined.length - trail.length).replace(/[ \t\r\n]+/g, " ");

    const span = document.createElement("span");
    span.setAttribute("data-edit-inline-wrap", "");
    span.textContent = core;

    const frag = document.createDocumentFragment();
    if (lead) frag.appendChild(document.createTextNode(lead.replace(/[ \t\r\n]+/g, " ")));
    frag.appendChild(span);
    if (trail) frag.appendChild(document.createTextNode(trail.replace(/[ \t\r\n]+/g, " ")));

    parent.insertBefore(frag, run[0]);
    for (const node of run) node.remove();
    wrapped.push(span);
  }
  return wrapped;
}

// Check cheaply whether a document container actually has browser-injected junk to tidy.
// Leaves <b> and <i> untouched while typing so pending bold/italic and carets never reset.
function needsDocTidy(container: HTMLElement): boolean {
  for (const child of Array.from(container.children)) {
    if (child.matches(ISLAND_SELECTOR)) continue;
    if (child.tagName === "DIV") return true;
    if (!BLOCK_TAGS.has(child.tagName)) continue;
    if (child.hasAttribute("style")) return true;
    for (const el of Array.from(child.querySelectorAll("*"))) {
      if (el.hasAttribute("style")) return true;
      if (
        el.tagName === "FONT" ||
        (el.tagName === "SPAN" &&
          !el.classList.contains("split-heading-detail") &&
          !el.hasAttribute("data-edit-abbr-title"))
      ) {
        return true;
      }
    }
  }
  return false;
}

// Tidy ONLY when needed, preserving selection strictly by (node, offset) via replacement mapping.
function tidyDocContainer(container: HTMLElement) {
  if (!needsDocTidy(container)) return;

  const sel = window.getSelection();
  const saved =
    sel && sel.rangeCount > 0 && container.contains(sel.getRangeAt(0).startContainer)
      ? {
          startNode: sel.getRangeAt(0).startContainer,
          startOffset: sel.getRangeAt(0).startOffset,
          endNode: sel.getRangeAt(0).endContainer,
          endOffset: sel.getRangeAt(0).endOffset,
        }
      : null;

  const nodeMap = new Map<Node, { node: Node; offsetDelta: number }>();

  const mapPoint = (node: Node, offset: number): { node: Node; offset: number } => {
    let curNode = node;
    let curOffset = offset;
    while (nodeMap.has(curNode)) {
      const next = nodeMap.get(curNode)!;
      curNode = next.node;
      curOffset += next.offsetDelta;
    }
    return { node: curNode, offset: curOffset };
  };

  for (const child of Array.from(container.children)) {
    if (child.matches(ISLAND_SELECTOR)) continue;
    if (child.tagName === "DIV") {
      const p = document.createElement("p");
      while (child.firstChild) p.appendChild(child.firstChild);
      container.replaceChild(p, child);
      nodeMap.set(child, { node: p, offsetDelta: 0 });
    }
  }

  for (const child of Array.from(container.children)) {
    if (child.matches(ISLAND_SELECTOR) || !BLOCK_TAGS.has(child.tagName)) continue;
    if (child.hasAttribute("style")) child.removeAttribute("style");
    for (const el of Array.from(child.querySelectorAll("*"))) {
      if (el.hasAttribute("style")) el.removeAttribute("style");
      if (
        el.tagName === "FONT" ||
        (el.tagName === "SPAN" &&
          !el.classList.contains("split-heading-detail") &&
          !el.hasAttribute("data-edit-abbr-title"))
      ) {
        const parent = el.parentNode;
        if (!parent) continue;
        const idxInParent = Array.prototype.indexOf.call(parent.childNodes, el);
        nodeMap.set(el, { node: parent, offsetDelta: idxInParent });
        const frag = document.createDocumentFragment();
        while (el.firstChild) frag.appendChild(el.firstChild);
        parent.replaceChild(frag, el);
      }
    }
  }

  if (saved && sel && (!saved.startNode.isConnected || !saved.endNode.isConnected)) {
    const start = mapPoint(saved.startNode, saved.startOffset);
    const end = mapPoint(saved.endNode, saved.endOffset);
    if (start.node.isConnected && end.node.isConnected) {
      try {
        const r = document.createRange();
        const maxS = start.node.nodeType === 3 ? (start.node.nodeValue?.length ?? 0) : start.node.childNodes.length;
        const maxE = end.node.nodeType === 3 ? (end.node.nodeValue?.length ?? 0) : end.node.childNodes.length;
        r.setStart(start.node, Math.min(start.offset, maxS));
        r.setEnd(end.node, Math.min(end.offset, maxE));
        sel.removeAllRanges();
        sel.addRange(r);
      } catch {
        // Ignore transient range bounds errors.
      }
    }
  }
}

function tidySingleLineField(el: HTMLElement) {
  if (el.children.length === 0 && !el.hasAttribute("style")) return;
  const sel = window.getSelection();
  const offset =
    sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).startContainer)
      ? getOffsetWithin(el, sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset)
      : undefined;
  if (el.hasAttribute("style")) el.removeAttribute("style");
  if (el.children.length > 0) {
    el.textContent = (el.textContent ?? "").replace(/[\r\n]+/g, " ");
    if (offset !== undefined && document.activeElement === el) {
      setOffsetWithin(el, Math.min(offset, el.textContent.length));
    }
  }
}

function demoteBrowserEmptyPlaceholderBr(el: HTMLElement) {
  if (el.querySelector("br[data-edit-sentinel]")) return;
  const brs = el.querySelectorAll("br");
  if (brs.length === 1 && !(el.textContent ?? "").length) {
    brs[0].setAttribute("data-edit-sentinel", "");
  }
}

function tidyMultiLineField(el: HTMLElement, requireEmptySentinel = false) {
  demoteBrowserEmptyPlaceholderBr(el);
  let needsClean = el.hasAttribute("style");
  if (!needsClean) {
    for (const child of Array.from(el.querySelectorAll("*"))) {
      if (child.tagName !== "BR" || child.hasAttribute("style")) {
        needsClean = true;
        break;
      }
    }
  }
  if (!needsClean) {
    syncTrailingSentinel(el, requireEmptySentinel);
    return;
  }
  const sel = window.getSelection();
  const hadFocus = !!(sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).startContainer));
  const offset = hadFocus
    ? getOffsetWithin(el, sel!.getRangeAt(0).startContainer, sel!.getRangeAt(0).startOffset)
    : undefined;
  if (el.hasAttribute("style")) el.removeAttribute("style");
  const raw = fieldDomToText(el, "gap", true);
  textToFieldDom(el, raw, { requireEmptySentinel });
  if (hadFocus && offset !== undefined) {
    setOffsetWithin(el, offset);
  }
}

export class DomEditorController {
  private page = "/";
  private store: EditStore;
  private onLayoutChange: () => void;
  private onOpenPopup: (kind: "abbr" | "printer-notes", target: HTMLElement | null) => void;

  private rawSources = new Map<string, string>();
  private docContainers = new Map<HTMLElement, { islands: HTMLElement[]; columns: boolean }>();
  private slots = new Map<string, ProseSlot>();
  private fields = new Map<string, FieldInfo>();
  private emptyFields = new Map<string, EmptyFieldEntry>();
  private attachedEditIdByField = new Map<string, string>();
  private attachedFieldByEditKey = new Map<string, string>();
  private fieldByEl = new Map<HTMLElement, FieldInfo>();
  private appliedFieldIds = new Set<string>();
  private syncGroups = new Map<string, Set<FieldInfo>>();
  private observer: MutationObserver | null = null;
  private applying = false;
  private composing = false;
  private cleanups: (() => void)[] = [];
  private activeBeforeCaret = new WeakMap<HTMLElement, BlockCaret>();
  private lastInputType = "";

  constructor(
    store: EditStore,
    callbacks: {
      onLayoutChange: () => void;
      onOpenPopup: (kind: "abbr" | "printer-notes", target: HTMLElement | null) => void;
    },
  ) {
    this.store = store;
    this.onLayoutChange = callbacks.onLayoutChange;
    this.onOpenPopup = callbacks.onOpenPopup;
  }

  private withApplying(fn: () => void) {
    const prev = this.applying;
    this.applying = true;
    try {
      fn();
    } finally {
      this.observer?.takeRecords();
      this.applying = prev;
    }
  }

  mount(page: string) {
    this.unmount();
    this.page = page;
    configureExecCommands();
    this.loadRawSources();
    this.bindGlobalEvents();
    this.scanAndApply(true);
    this.startObserver();
  }

  unmount() {
    this.observer?.disconnect();
    this.observer = null;
    for (const fn of this.cleanups) fn();
    this.cleanups = [];
    for (const field of this.fields.values()) {
      if (field.breakMode === "blocks") {
        const blocks = this.getFieldBlocks(field);
        for (let i = 1; i < blocks.length; i++) blocks[i].remove();
        field.el.removeAttribute("data-edit-field-owner");
        if (field.wrappedHost && field.wrappedHost.parentNode && field.el.parentNode === field.wrappedHost) {
          field.wrappedHost.parentNode.insertBefore(field.el, field.wrappedHost);
          field.wrappedHost.remove();
        }
        if (field.host?.hasAttribute("data-edit-list-host")) {
          field.host.removeAttribute("data-edit-list-host");
          field.host.removeAttribute("contenteditable");
          field.host.removeAttribute("spellcheck");
        }
      }
    }
    this.docContainers.clear();
    this.slots.clear();
    this.fields.clear();
    this.emptyFields.clear();
    this.attachedEditIdByField.clear();
    this.attachedFieldByEditKey.clear();
    this.fieldByEl.clear();
    this.appliedFieldIds.clear();
    this.syncGroups.clear();
    this.rawSources.clear();
    this.composing = false;
  }

  private loadRawSources() {
    this.rawSources.clear();
    document.querySelectorAll<HTMLScriptElement>("script[data-edit-source]").forEach((script) => {
      const slug = script.dataset.editSource;
      if (!slug) return;
      try {
        const text = JSON.parse(script.textContent || '""');
        if (typeof text === "string") this.rawSources.set(slug, text);
      } catch {
        // Ignore malformed source JSON.
      }
    });
  }

  private startObserver() {
    this.observer = new MutationObserver((mutations) => {
      if (this.applying) return;
      let shouldRescan = false;
      for (const m of mutations) {
        if (m.target instanceof Element && m.target.closest("[data-edit-ui], [data-edit-ignore]")) continue;
        if (m.type === "childList" && m.target instanceof HTMLElement && this.docContainers.has(m.target)) {
          this.ensureIslandsIntact(m.target);
          continue;
        }
        if (m.type === "childList" && m.addedNodes.length > 0) {
          const insideEditable =
            m.target instanceof Element &&
            !!m.target.closest("[data-edit-doc], [data-edit-field], [data-edit-block-host], [data-edit-list-host]");
          for (const added of Array.from(m.addedNodes)) {
            if (
              !(added instanceof Element) ||
              added.closest("[data-edit-ui], [data-edit-ignore]") ||
              added.hasAttribute("data-edit-inline-wrap") ||
              added.hasAttribute("data-edit-block-host") ||
              added.hasAttribute("data-edit-field-owner")
            ) {
              continue;
            }
            if (insideEditable && !added.matches(".case-gallery, .case-pair, .figure-container, .case-caption, .case-disclosure-inner > *")) {
              continue;
            }
            shouldRescan = true;
            break;
          }
        }
        if (
          m.type === "attributes" &&
          (m.attributeName === "aria-selected" ||
            m.attributeName === "data-active" ||
            m.attributeName === "data-edit-carousel-active")
        ) {
          this.syncInteractiveTabEditability();
        }
      }
      if (shouldRescan) {
        this.scanAndApply(false);
        this.onLayoutChange();
      }
    });
    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-selected", "data-active", "data-edit-carousel-active", "aria-expanded"],
    });
  }

  scanAndApply(reconcile: boolean) {
    this.withApplying(() => {
      this.discoverDocContainers();
      this.discoverFields();
      this.syncInteractiveTabEditability();
      this.applySavedEdits(reconcile);
      this.syncAllCarouselHeaders();
    });
  }

  applyRemoteChanges(changedKeys: string[]) {
    const pagePrefix = `${this.page}::`;
    if (!changedKeys.some((k) => k.startsWith(pagePrefix))) return;
    this.withApplying(() => {
      this.applySavedEdits(false);
      this.syncAllCarouselHeaders();
    });
    this.onLayoutChange();
  }

  updateAbbrTitle(abbrEl: HTMLElement, newTitle: string, opts?: { forceNewGroup?: boolean }) {
    if ((abbrEl.getAttribute("data-edit-abbr-title") ?? "") === newTitle) return;
    abbrEl.setAttribute("data-edit-abbr-title", newTitle);
    const doc = abbrEl.closest<HTMLElement>("[data-edit-doc]");
    if (doc) {
      this.commitDocChanges(doc, {
        forceNewGroup: opts?.forceNewGroup ?? false,
        groupKey: `abbr:${abbrEl.textContent ?? ""}`,
      });
    }
  }

  bindAbbrEditor(el: HTMLElement, anchor: HTMLElement): () => void {
    const initial = anchor.getAttribute("data-edit-abbr-title") ?? "";
    textToFieldDom(el, initial, { requireEmptySentinel: true });

    const commit = (forceNewGroup = false) => {
      if (!this.composing) tidyMultiLineField(el, true);
      const next = fieldDomToText(el, "gap");
      this.updateAbbrTitle(anchor, next, { forceNewGroup });
    };

    const onInput = () => {
      if (this.applying || this.composing) return;
      commit(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (isImeComposingKeyEvent(event, this.composing)) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && (key === "b" || key === "i")) {
        event.preventDefault();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        if (insertBreaksInElement(el, event.shiftKey ? 1 : 2, { requireEmptySentinel: true })) {
          commit(true);
        }
      }
    };

    const onCompositionEnd = () => {
      this.composing = false;
      commit(false);
    };

    const onPaste = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const raw = normalizePlainText(event.clipboardData?.getData("text/plain") ?? "");
      if (!raw) return;
      this.insertPlainTextWithBreaks(el, raw, "gap", true);
      commit(true);
    };

    el.addEventListener("input", onInput);
    el.addEventListener("keydown", onKeyDown);
    el.addEventListener("compositionend", onCompositionEnd);
    el.addEventListener("paste", onPaste);
    return () => {
      el.removeEventListener("input", onInput);
      el.removeEventListener("keydown", onKeyDown);
      el.removeEventListener("compositionend", onCompositionEnd);
      el.removeEventListener("paste", onPaste);
    };
  }

  registerExternalField(
    el: HTMLElement,
    id: string,
    original: string,
    source: string,
    breakMode: FieldBreakMode = "single",
  ) {
    this.withApplying(() => {
      const info: FieldInfo = { label: fieldLabel(el, id), id, el, kind: "text", breakMode, original, source };
      this.fields.set(id, info);
      this.fieldByEl.set(el, info);
      el.setAttribute("contenteditable", "true");
      el.setAttribute("data-edit-field", id);
      el.setAttribute("spellcheck", "true");
      const saved = this.store.getEdit(this.page, id);
      if (saved) this.appliedFieldIds.add(id);
      this.setFieldDomValue(info, saved ? saved.value : original);
    });
  }

  unregisterExternalField(el: HTMLElement) {
    const info = this.fieldByEl.get(el);
    if (!info) return;
    this.fieldByEl.delete(el);
    this.fields.delete(info.id);
    this.appliedFieldIds.delete(info.id);
  }

  private serializeFieldValue(field: FieldInfo): string {
    const keepNbsp = field.original.includes("\u00a0");
    if (field.breakMode === "blocks" && field.host) {
      return this.getFieldBlocks(field)
        .map((blk) => fieldDomToText(blk, "gap", keepNbsp))
        .join("\n\n");
    }
    if (field.breakMode === "single") {
      return normalizeSingleLine(field.el.textContent ?? "", keepNbsp);
    }
    return fieldDomToText(field.el, field.breakMode, keepNbsp);
  }

  // Return the contract BlockRef that the editor itself would write for a DOM block or field.
  getBlockRefForElement(el: HTMLElement): BlockRef | undefined {
    const commit = this.store.getCommit();
    const field =
      this.findField(el) ??
      (() => {
        const nested = el.querySelector<HTMLElement>(
          ":scope > [data-edit-field], :scope > [data-edit-caption-slot] > [data-edit-field]",
        );
        return nested ? this.fieldByEl.get(nested) ?? null : null;
      })();
    if (field) {
      const value = this.serializeFieldValue(field);
      return {
        id: field.id,
        page: this.page,
        kind: field.kind,
        original: field.original,
        value,
        source: field.source,
        commit,
        ...(field.slug !== undefined ? { slug: field.slug } : {}),
        ...(field.start !== undefined ? { start: field.start } : {}),
        ...(field.end !== undefined ? { end: field.end } : {}),
        ...(field.captionSlot !== undefined ? { captionSlot: field.captionSlot } : {}),
      };
    }

    const abbrEditor = el.closest<HTMLElement>("[data-edit-abbr-editor]");
    if (abbrEditor) {
      const abbrKey = abbrEditor.getAttribute("data-edit-abbr-key") || "abbr-0";
      const abbrText = abbrEditor.getAttribute("data-edit-abbr-text") || "";
      const value = fieldDomToText(abbrEditor, "gap");
      return {
        id: `abbr:${abbrKey}`,
        page: this.page,
        kind: "abbr-title",
        original: value,
        value,
        source: `abbr:${abbrKey}`,
        commit,
        ...(abbrText ? { abbrText } : {}),
      };
    }

    const srcEl = el.closest<HTMLElement>("[data-edit-src]");
    if (srcEl) {
      const src = srcEl.getAttribute("data-edit-src");
      const slotId = srcEl.getAttribute("data-edit-slot");
      const parsed = parseEditSrc(src);
      if (src && parsed) {
        const slot = slotId ? this.slots.get(slotId) : undefined;
        const rawSource = slot?.rawSource || this.rawSources.get(parsed.slug) || "";
        const original = rawSource ? rawSource.slice(parsed.start, parsed.end) : blocksToMarkdown([srcEl]);
        const sameSrcBlocks = slot
          ? this.getSlotDomBlocks(slot).filter((b) => b.getAttribute("data-edit-src") === src)
          : [srcEl];
        const value = blocksToMarkdown(sameSrcBlocks.length > 0 ? sameSrcBlocks : [srcEl], original.includes("\u00a0"));
        return {
          id: src,
          page: this.page,
          kind: "case-body",
          original,
          value,
          source: src,
          commit,
          slug: parsed.slug,
          start: parsed.start,
          end: parsed.end,
        };
      }
    }

    return undefined;
  }

  findElementByBlockRef(ref: BlockRef): HTMLElement | null {
    if (ref.page && ref.page !== this.page) return null;
    if (ref.kind === "abbr-title") {
      return document.querySelector<HTMLElement>("[data-edit-abbr-editor]");
    }
    const directField = this.fields.get(ref.id);
    if (directField?.el.isConnected) return directField.el;

    if (ref.kind === "case-body") {
      try {
        const bySrc = document.querySelector<HTMLElement>(`[data-edit-src="${CSS.escape(ref.id)}"]`);
        if (bySrc) return bySrc;
      } catch {
        // Ignore invalid selector.
      }
      if (ref.slug && typeof ref.start === "number" && typeof ref.end === "number") {
        for (const slot of this.slots.values()) {
          if (slot.slug !== ref.slug || ref.start < slot.slotStart || ref.end > slot.slotEnd) continue;
          for (const blk of this.getSlotDomBlocks(slot)) {
            const p = parseEditSrc(blk.getAttribute("data-edit-src"));
            if (p && p.start <= ref.end && p.end >= ref.start) return blk;
          }
        }
      }
      return null;
    }

    const byOrig = Array.from(this.fields.values()).filter((f) => f.el.isConnected && f.original === ref.original);
    if (byOrig.length === 1) return byOrig[0].el;
    return null;
  }

  findElementForEditKey(key: string): HTMLElement | null {
    const prefix = `${this.page}::`;
    if (!key.startsWith(prefix)) return null;
    const id = key.slice(prefix.length);
    const directField = this.fields.get(id);
    if (directField?.el.isConnected) return directField.el;
    const attachedFieldId = this.attachedFieldByEditKey.get(key);
    if (attachedFieldId) {
      const attachedField = this.fields.get(attachedFieldId);
      if (attachedField?.el.isConnected) return attachedField.el;
    }
    try {
      const bySrc = document.querySelector<HTMLElement>(`[data-edit-src="${CSS.escape(id)}"]`);
      if (bySrc) return bySrc;
    } catch {
      // Ignore invalid selector.
    }
    const parsed = parseEditSrc(id);
    if (parsed) {
      for (const slot of this.slots.values()) {
        if (slot.slug !== parsed.slug || parsed.start < slot.slotStart || parsed.end > slot.slotEnd) continue;
        const blocks = this.getSlotDomBlocks(slot);
        for (const blk of blocks) {
          const p = parseEditSrc(blk.getAttribute("data-edit-src"));
          if (p && p.start <= parsed.end && p.end >= parsed.start) return blk;
        }
        if (blocks[0]) return blocks[0];
      }
    }
    return null;
  }

  captureCurrentPageReveal(): RevealState {
    const reveal: RevealState = {};
    const header = document.querySelector<HTMLElement>("[data-edit-subpage]");
    const sp = header?.getAttribute("data-edit-subpage");
    if (sp === "intro" || sp === "resume" || sp === "contact") reveal.subPage = sp;
    const phraseWrap = document.querySelector<HTMLElement>("[data-edit-phrase-active]");
    if (phraseWrap) reveal.phraseIndex = Number(phraseWrap.dataset.editPhraseActive ?? "0");
    document.querySelectorAll<HTMLElement>(".case-carousel[data-edit-carousel-active]").forEach((carousel, idx) => {
      const active = Number(carousel.getAttribute("data-edit-carousel-active") ?? "0");
      if (active > 0 && reveal.carouselKey === undefined) {
        reveal.carouselKey = String(idx);
        reveal.carouselIndex = active;
      }
    });
    document.querySelectorAll<HTMLElement>("[data-edit-segmented-active]").forEach((seg, idx) => {
      const active = Number(seg.getAttribute("data-edit-segmented-active") ?? "0");
      if (active > 0 && reveal.segmentedKey === undefined) {
        reveal.segmentedKey = String(idx);
        reveal.segmentedIndex = active;
      }
    });
    const openDisc = document.querySelector<HTMLElement>("[data-edit-disclosure].is-open");
    if (openDisc) reveal.disclosureKey = openDisc.getAttribute("data-edit-disclosure") ?? undefined;
    if (document.querySelector(".edit-notes-popup")) reveal.printerNotesOpen = true;
    return reveal;
  }

  private discoverDocContainers() {
    for (const container of Array.from(
      document.querySelectorAll<HTMLElement>(".case-body, .case-column-cell, .case-carousel-slide"),
    )) {
      if (this.docContainers.has(container)) continue;
      const columns = container.classList.contains("case-column-cell");
      const islands: HTMLElement[] = [];

      for (const child of Array.from(container.children)) {
        if (child instanceof HTMLElement && child.matches(ISLAND_SELECTOR)) {
          child.setAttribute("contenteditable", "false");
          islands.push(child);
        }
      }

      normalizeDocContainerWhitespace(container);
      container.setAttribute("contenteditable", "true");
      container.setAttribute("data-edit-doc", columns ? "columns" : "body");
      container.setAttribute("spellcheck", "true");
      this.docContainers.set(container, { islands, columns });

      const children = Array.from(container.children) as HTMLElement[];
      let i = 0;
      while (i < children.length) {
        const slotAttr = children[i].getAttribute("data-edit-slot");
        const parsedSlot = !children[i].matches(ISLAND_SELECTOR) ? parseEditSrc(slotAttr) : null;
        if (!slotAttr || !parsedSlot) {
          i++;
          continue;
        }
        const rawSource = this.rawSources.get(parsedSlot.slug) ?? "";
        const origBlocks: OrigBlockInfo[] = [];

        while (i < children.length && children[i].getAttribute("data-edit-slot") === slotAttr) {
          const blockEl = children[i];
          const src = blockEl.getAttribute("data-edit-src");
          const parsedBlock = parseEditSrc(src);
          if (src && parsedBlock) {
            origBlocks.push({
              src,
              slug: parsedBlock.slug,
              start: parsedBlock.start,
              end: parsedBlock.end,
              original: rawSource ? rawSource.slice(parsedBlock.start, parsedBlock.end) : blocksToMarkdown([blockEl]),
            });
          }
          i++;
        }

        if (origBlocks.length > 0 && !this.slots.has(slotAttr)) {
          this.slots.set(slotAttr, {
            slotId: slotAttr,
            slug: parsedSlot.slug,
            slotStart: parsedSlot.start,
            slotEnd: parsedSlot.end,
            container,
            columns,
            origBlocks,
            rawSource,
            anchorAfter: children[i] ?? null,
            activeKeys: new Set(),
          });
        }
      }
    }
  }

  private ensureIslandsIntact(container: HTMLElement) {
    const meta = this.docContainers.get(container);
    if (!meta) return;
    for (let i = 0; i < meta.islands.length; i++) {
      const island = meta.islands[i];
      if (island.parentElement !== container) {
        const nextAnchor = meta.islands.slice(i + 1).find((n) => n.parentElement === container) ?? null;
        container.insertBefore(island, nextAnchor);
      }
    }
  }

  private mountFieldInfo(el: HTMLElement, id: string, original: string, opts: FieldRegisterOpts, trailingNbsp = "", emptyRestoreOpts?: FieldRegisterOpts): FieldInfo {
    const breakMode: FieldBreakMode = opts.breakMode ?? "single";
    const parsed = parseEditSrc(opts.srcAttr);
    const label = fieldLabel(el, id);
    let host: HTMLElement | undefined;
    let wrappedHost: HTMLElement | undefined;

    if (breakMode === "blocks") {
      el.setAttribute("data-edit-field-owner", id);
      if (el.tagName === "LI" && el.parentElement && (el.parentElement.tagName === "UL" || el.parentElement.tagName === "OL")) {
        host = el.parentElement;
        host.setAttribute("data-edit-list-host", "");
        host.setAttribute("contenteditable", "true");
        host.setAttribute("spellcheck", "true");
      } else if (el.parentElement) {
        const wrapper = document.createElement("div");
        wrapper.setAttribute("data-edit-block-host", "");
        wrapper.setAttribute("data-edit-field-host", id);
        wrapper.setAttribute("contenteditable", "true");
        wrapper.setAttribute("spellcheck", "true");
        el.parentElement.insertBefore(wrapper, el);
        wrapper.appendChild(el);
        host = wrapper;
        wrappedHost = wrapper;
      }
    }

    const info: FieldInfo = {
      label,
      id,
      el,
      kind: opts.kind ?? "text",
      breakMode,
      host,
      wrappedHost,
      original,
      source: opts.srcAttr || opts.source,
      slug: parsed?.slug,
      start: parsed?.start,
      end: parsed?.end,
      captionSlot: opts.captionSlot,
      syncKey: opts.syncKey,
      trailingNbsp: trailingNbsp || undefined,
      carouselTab: opts.carouselTab,
      emptyRestoreOpts,
    };

    this.fields.set(id, info);
    this.fieldByEl.set(el, info);
    el.setAttribute("data-edit-field", id);
    if (breakMode !== "blocks") {
      el.setAttribute("spellcheck", "true");
      if (!opts.skipContentEditable) el.setAttribute("contenteditable", "true");
    }
    el.closest("a")?.setAttribute("draggable", "false");

    if (opts.syncKey) {
      const group = this.syncGroups.get(opts.syncKey) ?? new Set<FieldInfo>();
      group.add(info);
      this.syncGroups.set(opts.syncKey, group);
    }
    return info;
  }

  private activateEmptyField(id: string): FieldInfo | null {
    const existing = this.fields.get(id);
    if (existing) return existing;
    const entry = this.emptyFields.get(id);
    if (!entry || !entry.el.isConnected) return null;
    this.emptyFields.delete(id);
    return this.mountFieldInfo(entry.el, id, "", entry.opts, "", entry.opts);
  }

  private deactivateEmptyField(field: FieldInfo) {
    if (!field.emptyRestoreOpts) return;
    if (field.breakMode === "blocks") {
      const blocks = this.getFieldBlocks(field);
      for (let i = 1; i < blocks.length; i++) blocks[i].remove();
      field.el.removeAttribute("data-edit-field-owner");
      if (field.wrappedHost && field.wrappedHost.parentNode && field.el.parentNode === field.wrappedHost) {
        field.wrappedHost.parentNode.insertBefore(field.el, field.wrappedHost);
        field.wrappedHost.remove();
      }
    }
    field.el.textContent = "";
    field.el.removeAttribute("data-edit-field");
    field.el.removeAttribute("contenteditable");
    field.el.removeAttribute("spellcheck");
    if (field.syncKey) {
      this.syncGroups.get(field.syncKey)?.delete(field);
    }
    this.fields.delete(field.id);
    this.fieldByEl.delete(field.el);
    this.appliedFieldIds.delete(field.id);
    this.emptyFields.set(field.id, { el: field.el, opts: field.emptyRestoreOpts });
  }

  private discoverFields() {
    const usedIds = new Set<string>(this.fields.keys());
    const uniqueId = (base: string) => {
      if (!usedIds.has(base)) {
        usedIds.add(base);
        return base;
      }
      let n = 2;
      while (usedIds.has(`${base}#${n}`)) n++;
      const id = `${base}#${n}`;
      usedIds.add(id);
      return id;
    };

    const register = (el: HTMLElement | null, opts: FieldRegisterOpts) => {
      if (shouldSkipFieldRegistration(el, el ? this.fieldByEl.has(el) : false) || !el) return;

      const breakMode: FieldBreakMode = opts.breakMode ?? "single";
      const rawText = el.textContent ?? "";
      const initialClean =
        breakMode === "single"
          ? normalizeSingleLine(rawText)
          : fieldDomToText(el, breakMode);
      if (!initialClean) {
        const parsedEmpty = parseEditSrc(opts.srcAttr);
        this.emptyFields.set(parsedEmpty ? opts.srcAttr! : opts.baseId, { el, opts });
        return;
      }

      const trailingNbsp = /(\u00a0+)$/.exec(rawText)?.[1] ?? "";
      normalizeInlineWhitespace(el, Boolean(trailingNbsp), breakMode !== "single");
      const cleanOriginal =
        breakMode === "single"
          ? normalizeSingleLine(rawText)
          : fieldDomToText(el, breakMode);
      if (!cleanOriginal) {
        const parsedEmpty = parseEditSrc(opts.srcAttr);
        this.emptyFields.set(parsedEmpty ? opts.srcAttr! : opts.baseId, { el, opts });
        return;
      }

      const parsed = parseEditSrc(opts.srcAttr);
      const rawSource = parsed ? this.rawSources.get(parsed.slug) : undefined;
      const original = parsed && rawSource ? rawSource.slice(parsed.start, parsed.end) : cleanOriginal;
      const id = parsed ? opts.srcAttr! : uniqueId(opts.baseId);
      this.emptyFields.delete(id);
      this.mountFieldInfo(el, id, original, opts, trailingNbsp);
    };

    const registerWrappedRuns = (
      el: HTMLElement,
      basePrefix: string,
      source: string,
      breakMode: FieldBreakMode = "single",
    ) => {
      wrapDirectTextRuns(el).forEach((span, rIdx) => {
        const id = rIdx === 0 ? basePrefix : `${basePrefix}:${rIdx}`;
        register(span, { baseId: id, source, breakMode });
      });
    };

    // 1. Homepage header, intro, Resume & Contact panels
    register(document.querySelector<HTMLElement>('h2[data-ink="name"]'), { baseId: "home:name", source: "landingHeader:name", breakMode: "soft" });
    register(document.querySelector<HTMLElement>('span[data-ink="intro-prefix"]'), { baseId: "home:intro-prefix", source: "landingHeader:intro-prefix", breakMode: "soft" });
    document.querySelectorAll<HTMLElement>("[data-edit-phrase]").forEach((el) => {
      const idx = el.dataset.editPhrase ?? "0";
      register(el, { baseId: `home:phrase:${idx}`, source: `landingHeader:phrase:${idx}`, breakMode: "soft" });
    });

    document.querySelectorAll<HTMLElement>("[data-edit-subpage] :is(p, li, a)").forEach((el) => {
      if (el.closest(".hidden, [data-slot='writing-text'], [data-edit-ignore]")) return;
      if (el.querySelector("span[data-ink='intro-prefix'], [data-slot='writing-text']")) return;
      if (isLinkOnlyParagraph(el)) return;
      const isLink = el.tagName === "A";
      const isLabel = el.tagName === "P" && el.classList.contains("uppercase");
      const breakMode: FieldBreakMode = isLink ? "single" : isLabel ? "soft" : "blocks";
      const text = normalizeSingleLine(el.textContent ?? "");
      if (text) {
        const baseId = isLink && el.closest("nav") ? `header:link:${stableHash(text)}` : `header:${stableHash(text)}`;
        register(el, { baseId, source: `landingHeader:${el.tagName.toLowerCase()}`, breakMode });
      }
    });

    // 2. Homepage sections & poster captions
    register(document.querySelector<HTMLElement>('[data-ink="centre"] > span:first-child'), { baseId: "home:section:centre", source: "homePageClient:centre", breakMode: "soft" });
    const homeIntroPs = Array.from(
      document.querySelectorAll<HTMLElement>('[data-home-page] main p:not([data-ink="centre"]):not([data-ink="experiments"])'),
    ).filter((p) => !p.closest('a, [data-ink$="-caption"], [data-edit-block-host]'));
    homeIntroPs.forEach((p, idx) => {
      const baseId =
        idx === 0 && p.getAttribute("data-ink") === "work"
          ? "home:work"
          : `home:work:${idx}:${stableHash(normalizeSingleLine(p.textContent ?? ""))}`;
      register(p, { baseId, source: idx === 0 ? "homePageClient:work" : `homePageClient:work:${idx}`, breakMode: "blocks" });
    });
    register(document.querySelector<HTMLElement>('[data-ink="experiments"] > span:first-child'), { baseId: "home:section:experiments", source: "experimentsSection:heading", breakMode: "soft" });
    document.querySelectorAll<HTMLElement>('[data-ink$="-caption"]').forEach((box) => {
      const key = box.getAttribute("data-ink") ?? "caption";
      register(box.querySelector<HTMLElement>("h3"), { baseId: `poster:${key}:title`, source: `${key}:title`, breakMode: "soft" });
      register(box.querySelector<HTMLElement>("p"), { baseId: `poster:${key}:sub`, source: `${key}:subtitle`, breakMode: "gap" });
    });

    // 3. Case study header & footer links
    document.querySelectorAll<HTMLElement>(
      'h2[data-ink$="-author"], h1[data-ink$="-title"], h2[data-ink$="-subtitle"], h2[data-ink$="-return"], h2[data-ink$="-footer"]',
    ).forEach((el) => {
      const ink = el.getAttribute("data-ink") ?? "case-el";
      const breakMode: FieldBreakMode = ink.endsWith("-subtitle")
        ? "gap"
        : ink.endsWith("-title")
          ? "soft"
          : "single";
      register(el, { baseId: `case:${ink}`, source: `casePage:${ink}`, breakMode });
    });
    document.querySelectorAll<HTMLElement>('[data-ink$="-details"] > p').forEach((p, idx) => {
      const ink = p.parentElement?.getAttribute("data-ink") ?? "details";
      register(p, { baseId: `case:${ink}:${idx}`, source: `casePage:${ink}:${idx}`, breakMode: "soft" });
    });

    // 4. Figure captions (desktop & mobile separate where dual)
    document.querySelectorAll<HTMLElement>(".case-caption").forEach((cap) => {
      const figure = cap.closest<HTMLElement>("figure.figure-container");
      const capSrc = figure?.getAttribute("data-edit-caption-src");
      const mobSrc = figure?.getAttribute("data-edit-mobile-caption-src");
      if (cap.hasAttribute("data-edit-dual-caption")) {
        const d = cap.querySelector<HTMLElement>('[data-edit-caption-slot="desktop"]');
        const m = cap.querySelector<HTMLElement>('[data-edit-caption-slot="mobile"]');
        register(d, { baseId: `caption:${stableHash(d?.textContent ?? "d")}:desktop`, kind: capSrc ? "caption" : "text", breakMode: "gap", source: capSrc || "figure:caption:desktop", srcAttr: capSrc, captionSlot: "desktop" });
        register(m, { baseId: `caption:${stableHash(m?.textContent ?? "m")}:mobile`, kind: mobSrc ? "caption" : "text", breakMode: "gap", source: mobSrc || "figure:caption:mobile", srcAttr: mobSrc, captionSlot: "mobile" });
      } else {
        const effectiveSrc = cap.parentElement === figure ? capSrc : null;
        register(cap, {
          baseId: `caption:${cap.getAttribute("data-ink") || stableHash(cap.textContent ?? "")}`,
          kind: effectiveSrc ? "caption" : "text",
          breakMode: "gap",
          source: effectiveSrc || `figure:caption:${cap.getAttribute("data-ink") ?? ""}`,
          srcAttr: effectiveSrc,
        });
      }
    });

    // 5. Carousel tabs, SegmentedControl tabs, Disclosures
    document.querySelectorAll<HTMLElement>(".case-carousel").forEach((carousel, cIdx) => {
      carousel.querySelectorAll<HTMLButtonElement>("button.case-carousel-tab").forEach((btn, slideIndex) => {
        register(btn.querySelector<HTMLElement>(".case-carousel-tab-title"), {
          baseId: `carousel:${cIdx}:tab:${slideIndex}:title`,
          source: `carousel:${cIdx}:slide:${slideIndex}:title`,
          carouselTab: { carousel, slideIndex, part: "title" },
          skipContentEditable: true,
        });
        register(btn.querySelector<HTMLElement>(".case-carousel-tab-sub"), {
          baseId: `carousel:${cIdx}:tab:${slideIndex}:sub`,
          source: `carousel:${cIdx}:slide:${slideIndex}:sub`,
          carouselTab: { carousel, slideIndex, part: "sub" },
          skipContentEditable: true,
        });
      });
    });

    document.querySelectorAll<HTMLElement>("[data-edit-segmented-count]").forEach((seg, sIdx) => {
      seg.querySelectorAll<HTMLElement>(".mantine-SegmentedControl-label .ink-tab").forEach((tab, tIdx) => {
        const text = normalizeSingleLine(tab.textContent ?? "");
        register(tab, { baseId: `segmented:${sIdx}:tab:${tIdx}:${stableHash(text)}`, source: `segmented:${sIdx}:tab:${tIdx}`, skipContentEditable: true });
      });
    });

    document.querySelectorAll<HTMLElement>(".case-disclosure-toggle").forEach((btn, idx) => {
      register(btn.querySelector<HTMLElement>(".case-disclosure-label"), { baseId: `disclosure:${idx}:label`, source: "caseDisclosure:label" });
      register(btn.querySelector<HTMLElement>(".case-disclosure-meta"), { baseId: `disclosure:${idx}:meta`, source: "caseDisclosure:meta" });
    });

    // 6. Charts (.rf-*), Flowcharts (.cf-*), and Tables
    document.querySelectorAll<HTMLElement>(
      ".rf-chart-title, .rf-process-name, .rf-note, .rf-dimension > span, .rf-flip-label, .rf-tally-day, .rf-tally-rate, .rf-tally-name, .rf-ledger-count, .rf-ledger-label, .rf-ledger-foot, .rf-timeline-axis > span, .rf-month-axis > span, .rf-month-label",
    ).forEach((el) => {
      const text = normalizeSingleLine(el.textContent ?? "");
      if (!text) return;
      const key = el.closest("[data-ink]")?.getAttribute("data-ink") ?? "rf";
      const soft = el.matches(".rf-chart-title, .rf-note, .rf-ledger-label, .rf-ledger-foot");
      register(el, { baseId: `chart:${key}:${el.className || el.tagName}:${stableHash(text)}`, source: `chart:${key}`, breakMode: soft ? "soft" : "single" });
    });

    document.querySelectorAll<HTMLElement>(".rf-process-total, .rf-period").forEach((el, idx) => {
      const cls = el.classList.contains("rf-period") ? "period" : "process-total";
      register(el.querySelector<HTMLElement>("b"), { baseId: `chart:${cls}:${idx}:b`, source: `resultsFigures:${cls}:b` });
      registerWrappedRuns(el, `chart:${cls}:${idx}:text`, `resultsFigures:${cls}:text`);
    });

    document.querySelectorAll<HTMLElement>(".rf-legend > span, .rf-axis > span, .rf-timeline-months > span").forEach((el, idx) => {
      const key = el.closest("[data-ink]")?.getAttribute("data-ink") ?? "rf";
      registerWrappedRuns(el, `chart:${key}:item:${idx}:${stableHash(el.textContent ?? "")}`, `chart:${key}:legend`);
    });

    document.querySelectorAll<HTMLElement>(".cf-system, .cf-step").forEach((el, idx) => {
      const text = normalizeSingleLine(el.textContent ?? "");
      if (!text) return;
      const key = el.closest(".cf-flow")?.getAttribute("data-ink") ?? "cf";
      const syncKey = el.getAttribute("data-edit-sync") ?? undefined;
      register(el, {
        baseId: syncKey ? `sync:${stableHash(syncKey)}` : `flow:${key}:${el.className}:${idx}:${stableHash(text)}`,
        source: `flowFigures:${syncKey ?? key}`,
        syncKey,
        breakMode: "single",
      });
    });

    document.querySelectorAll<HTMLElement>(".cf-node").forEach((el, idx) => {
      const key = el.closest(".cf-flow")?.getAttribute("data-ink") ?? "cf";
      const small = el.querySelector<HTMLElement>("small");
      if (small) {
        const labelSpan = el.querySelector<HTMLElement>(":scope > span[data-edit-sync]");
        if (labelSpan) {
          const syncKey = labelSpan.getAttribute("data-edit-sync") ?? undefined;
          register(labelSpan, {
            baseId: syncKey ? `sync:${stableHash(syncKey)}` : `flow:${key}:node:${idx}:label`,
            source: `flowFigures:${syncKey ?? key}`,
            syncKey,
            breakMode: "soft",
          });
        } else {
          registerWrappedRuns(el, `flow:${key}:node:${idx}:label`, `flowFigures:${key}`, "soft");
        }
        const smallSync = small.getAttribute("data-edit-sync") ?? undefined;
        register(small, {
          baseId: smallSync ? `sync:${stableHash(smallSync)}` : `flow:${key}:node:${idx}:note`,
          source: `flowFigures:${smallSync ?? key}`,
          syncKey: smallSync,
          breakMode: "soft",
        });
      } else {
        const syncKey = el.getAttribute("data-edit-sync") ?? undefined;
        register(el, {
          baseId: syncKey ? `sync:${stableHash(syncKey)}` : `flow:${key}:node:${idx}`,
          source: `flowFigures:${syncKey ?? key}`,
          syncKey,
          breakMode: "soft",
        });
      }
    });

    document.querySelectorAll<HTMLElement>("[data-edit-sync]").forEach((el, idx) => {
      const syncKey = el.getAttribute("data-edit-sync") ?? undefined;
      register(el, { baseId: syncKey ? `sync:${stableHash(syncKey)}` : `flow:step:${idx}`, source: `flowFigures:${syncKey ?? idx}`, syncKey, breakMode: "soft" });
    });

    document.querySelectorAll<HTMLElement>(".figure-container table").forEach((table, tIdx) => {
      table.querySelectorAll<HTMLElement>("thead th").forEach((th, cIdx) => {
        register(th, { baseId: `table:${tIdx}:th:${cIdx}`, source: `table:${tIdx}:head:${cIdx}`, breakMode: "soft" });
      });
      table.querySelectorAll<HTMLElement>("tbody tr").forEach((tr, rIdx) => {
        const cells = Array.from(tr.children) as HTMLElement[];
        register(cells[0] ?? null, { baseId: `table:${tIdx}:r${rIdx}:label`, source: `table:${tIdx}:row:${rIdx}`, breakMode: "soft" });
        for (let c = 1; c < cells.length; c++) {
          const tagSpan = cells[c].querySelector<HTMLElement>(":scope > span");
          if (tagSpan) registerWrappedRuns(tagSpan, `table:${tIdx}:r${rIdx}:c${c}`, `table:${tIdx}:cell:${rIdx}:${c}`, "soft");
          else register(cells[c], { baseId: `table:${tIdx}:r${rIdx}:c${c}`, source: `table:${tIdx}:cell:${rIdx}:${c}`, breakMode: "soft" });
        }
      });
    });
  }

  private syncInteractiveTabEditability() {
    document.querySelectorAll<HTMLButtonElement>("button.case-carousel-tab").forEach((btn) => {
      const active = btn.getAttribute("aria-selected") === "true";
      btn.querySelectorAll<HTMLElement>("[data-edit-field]").forEach((el) => {
        if (active) el.setAttribute("contenteditable", "true");
        else el.removeAttribute("contenteditable");
      });
    });
    document.querySelectorAll<HTMLElement>(".mantine-SegmentedControl-label").forEach((label) => {
      const tab = label.querySelector<HTMLElement>(".ink-tab[data-edit-field]");
      if (!tab) return;
      if (label.hasAttribute("data-active")) tab.setAttribute("contenteditable", "true");
      else tab.removeAttribute("contenteditable");
    });
  }

  private applySavedEdits(reconcile: boolean) {
    const buildMatchesServer = shouldReconcilePage(BUILD_COMMIT, this.store.getCommit());
    const effectiveReconcile = reconcile && buildMatchesServer;
    const pageEdits = this.store.getEditsForPage(this.page);
    const published: { key: string; updatedAt: number }[] = [];
    const unfitted: EditRecord[] = [];
    this.attachedEditIdByField.clear();
    this.attachedFieldByEditKey.clear();

    // 1. Resolve case-body edits (exact offset -> unique original relocation -> unfitted; never guess).
    const caseBodyEdits = pageEdits.filter((e) => e.kind === "case-body");
    const slotEdits = new Map<string, EditRecord[]>();

    for (const edit of caseBodyEdits) {
      const key = editStorageKey(this.page, edit.id);
      const rawSource = edit.slug ? this.rawSources.get(edit.slug) : undefined;
      if (!rawSource || typeof edit.start !== "number" || typeof edit.end !== "number") {
        if (effectiveReconcile) unfitted.push(edit);
        continue;
      }

      if (isCaseBodyPublishedInSource(rawSource, edit)) {
        if (effectiveReconcile) published.push({ key, updatedAt: edit.updatedAt });
        continue;
      }

      if (edit.original === "" && edit.restoration) {
        continue;
      }

      const sliceAtOwn = rawSource.slice(edit.start, edit.end);
      const deployingSources = this.store.getDeployingSources(key);
      let resolvedStart = edit.start;
      let resolvedEnd = edit.end;
      if (sliceAtOwn !== edit.original && !deployingSources.includes(sliceAtOwn)) {
        const hits = findAllOccurrences(rawSource, edit.original);
        if (hits.length === 1) {
          resolvedStart = hits[0];
          resolvedEnd = resolvedStart + edit.original.length;
        } else {
          const depHit = deployingSources
            .map((src) => ({ src, hits: findAllOccurrences(rawSource, src) }))
            .filter((item) => item.hits.length === 1);
          if (depHit.length === 1) {
            resolvedStart = depHit[0].hits[0];
            resolvedEnd = resolvedStart + depHit[0].src.length;
          } else {
            if (effectiveReconcile) unfitted.push(edit);
            continue;
          }
        }
      }

      // Find the slot containing [resolvedStart, resolvedEnd].
      let matchedSlot: ProseSlot | null = null;
      for (const slot of this.slots.values()) {
        if (slot.slug === edit.slug && resolvedStart >= slot.slotStart && resolvedEnd <= slot.slotEnd) {
          matchedSlot = slot;
          break;
        }
      }
      if (!matchedSlot) {
        if (effectiveReconcile) unfitted.push(edit);
        continue;
      }

      const relocated: EditRecord =
        resolvedStart === edit.start && resolvedEnd === edit.end
          ? edit
          : { ...edit, start: resolvedStart, end: resolvedEnd };
      const list = slotEdits.get(matchedSlot.slotId) ?? [];
      list.push(relocated);
      slotEdits.set(matchedSlot.slotId, list);
    }

    // Identify the specific block currently containing the caret so remote updates can still
    // apply to other slots and non-active blocks in place without touching the caret.
    let activeCaretBlock: HTMLElement | null = null;
    if (!reconcile && document.activeElement instanceof HTMLElement) {
      const sel = window.getSelection();
      const anchorNode = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).startContainer : document.activeElement;
      const anchorEl = anchorNode.nodeType === 1 ? (anchorNode as Element) : anchorNode.parentElement;
      activeCaretBlock = anchorEl?.closest<HTMLElement>("[data-edit-src]") ?? null;
    }

    for (const slot of this.slots.values()) {
      const valid = slotEdits.get(slot.slotId) ?? [];
      if (!reconcile && document.activeElement && slot.container.contains(document.activeElement)) {
        const slotBlocks = this.getSlotDomBlocks(slot);
        if (activeCaretBlock && slotBlocks.includes(activeCaretBlock)) {
          // Only patch sibling blocks in this slot whose src differs from the block being typed in.
          if (valid.length > 0 || slot.activeKeys.size > 0) {
            this.renderSlotWithEditsPreservingActive(slot, valid, activeCaretBlock);
          }
          continue;
        }
      }
      if (valid.length > 0 || slot.activeKeys.size > 0) {
        this.renderSlotWithEdits(slot, valid);
      }
    }

    // 2. Resolve field edits and restore any previously-applied field whose edit was deleted remotely.
    const nextAppliedFields = new Set<string>();
    const fieldEdits = pageEdits.filter((e) => e.kind !== "case-body");
    const exactClaimed = new Set<string>();
    const findBlockSequence = (value: string, preferred?: { id: string }) => {
      const prefField = preferred ? this.fields.get(preferred.id) : undefined;
      if (prefField) {
        return this.matchesPublishedBlockSequence(value, prefField) ? prefField : null;
      }
      const parts = value.split("\n\n");
      if (parts.length < 2) return null;
      const matches = Array.from(this.fields.values()).filter(
        (f) => f.breakMode === "blocks" && f.original === parts[0] && this.matchesPublishedBlockSequence(value, f),
      );
      if (matches.length === 1) return matches[0];
      if (matches.length > 1) return "ambiguous" as const;
      return null;
    };

    for (const edit of fieldEdits) {
      const direct = this.fields.get(edit.id);
      if (!direct) continue;
      const key = editStorageKey(this.page, edit.id);
      if (
        direct.original === edit.original ||
        (edit.original.includes("\n\n") && this.matchesPublishedBlockSequence(edit.original, direct)) ||
        this.store.getDeployingSources(key).includes(direct.original)
      ) {
        exactClaimed.add(direct.id);
      }
    }

    const emptyFieldIds = new Set(this.emptyFields.keys());
    const fallbackTargets = new Map<string, EditRecord[]>();
    const resolvedFields: { edit: EditRecord; key: string; res: ReturnType<typeof resolveFieldEdit> }[] = [];
    for (const edit of fieldEdits) {
      const key = editStorageKey(this.page, edit.id);
      const res = resolveFieldEdit({
        edit,
        fields: this.fields,
        emptyFieldIds,
        claimedFieldIds: exactClaimed,
        deployingSources: this.store.getDeployingSources(key),
        rawSource: edit.slug ? this.rawSources.get(edit.slug) : undefined,
        findBlockSequence,
      });
      resolvedFields.push({ edit, key, res });
      if ((res.status === "attach" || res.status === "attach-sequence") && res.fieldId !== edit.id) {
        const list = fallbackTargets.get(res.fieldId) ?? [];
        list.push(edit);
        fallbackTargets.set(res.fieldId, list);
      }
    }

    for (const { edit, key, res } of resolvedFields) {
      if (res.status === "published") {
        if (effectiveReconcile) published.push({ key, updatedAt: edit.updatedAt });
        continue;
      }
      if (res.status === "deferred" || res.status === "restoration-pending") continue;
      if (res.status === "unfitted") {
        if (effectiveReconcile) unfitted.push(edit);
        continue;
      }
      if (res.status === "attach-empty") {
        const activated = this.activateEmptyField(res.fieldId);
        if (!activated) {
          if (effectiveReconcile) unfitted.push(edit);
          continue;
        }
        nextAppliedFields.add(activated.id);
        if (!this.isFieldFocused(activated)) {
          this.setFieldDomValue(activated, edit.value);
        }
        continue;
      }
      if (res.fieldId !== edit.id && (fallbackTargets.get(res.fieldId)?.length ?? 0) > 1) {
        if (effectiveReconcile) unfitted.push(edit);
        continue;
      }
      const field = this.fields.get(res.fieldId);
      if (!field) {
        if (effectiveReconcile) unfitted.push(edit);
        continue;
      }
      if (res.status === "attach-sequence") {
        this.adoptPublishedBlockSequence(edit.original, field);
      }
      if (field.id !== edit.id) {
        this.attachedEditIdByField.set(field.id, edit.id);
        this.attachedFieldByEditKey.set(key, field.id);
      }
      nextAppliedFields.add(field.id);
      if (!this.isFieldFocused(field)) {
        this.setFieldDomValue(field, edit.value);
      }
    }

    // Restore original text for any field whose edit disappeared or became deleted!
    for (const prevId of this.appliedFieldIds) {
      if (nextAppliedFields.has(prevId)) continue;
      if (!buildMatchesServer) {
        const raw = this.store.getRawEdit(this.page, prevId);
        if (raw?.deleted && raw.reason === "applied-upstream") {
          nextAppliedFields.add(prevId);
          continue;
        }
      }
      const field = this.fields.get(prevId);
      if (field && !this.isFieldFocused(field)) {
        if (field.original === "" && field.emptyRestoreOpts) {
          this.deactivateEmptyField(field);
        } else {
          this.setFieldDomValue(field, field.original);
        }
      }
    }
    this.appliedFieldIds = nextAppliedFields;

    if (effectiveReconcile) {
      this.store.setUnfittedForPage(this.page, unfitted);
      if (published.length > 0) this.store.reportPublished(published);
    }
  }

  private getFieldBlocks(field: FieldInfo): HTMLElement[] {
    if (field.breakMode !== "blocks" || !field.host) return [field.el];
    const owned = Array.from(field.host.children).filter(
      (c): c is HTMLElement => c instanceof HTMLElement && c.getAttribute("data-edit-field-owner") === field.id,
    );
    return owned.length > 0 ? owned : [field.el];
  }

  private isFieldFocused(field: FieldInfo): boolean {
    const active = document.activeElement;
    if (!active) return false;
    if (active === field.el) return true;
    if (field.breakMode === "blocks" && field.host && active === field.host) {
      const activeField = this.findField(field.host);
      return activeField?.id === field.id;
    }
    return false;
  }

  private getNextBlocksFieldSibling(field: FieldInfo): FieldInfo | null {
    if (field.breakMode !== "blocks") return null;
    if (field.wrappedHost) {
      const nextHost = field.wrappedHost.nextElementSibling;
      if (nextHost instanceof HTMLElement && nextHost.hasAttribute("data-edit-field-host")) {
        const nextId = nextHost.getAttribute("data-edit-field-host");
        const nextField = nextId ? this.fields.get(nextId) ?? null : null;
        return nextField && nextField.el.tagName === field.el.tagName ? nextField : null;
      }
      return null;
    }
    if (field.host?.hasAttribute("data-edit-list-host")) {
      const blocks = this.getFieldBlocks(field);
      const nextEl = blocks[blocks.length - 1]?.nextElementSibling;
      if (nextEl instanceof HTMLElement) {
        const nextOwner = nextEl.getAttribute("data-edit-field-owner");
        const nextField = nextOwner ? this.fields.get(nextOwner) ?? null : null;
        return nextField && nextField.id !== field.id && nextField.el.tagName === field.el.tagName ? nextField : null;
      }
    }
    return null;
  }

  private matchesPublishedBlockSequence(value: string, preferred?: FieldInfo): boolean {
    const parts = value.split("\n\n");
    if (parts.length < 2) return false;
    const candidates = preferred && preferred.breakMode === "blocks"
      ? [preferred]
      : Array.from(this.fields.values()).filter((f) => f.breakMode === "blocks" && f.original === parts[0]);
    for (const startField of candidates) {
      let cur: FieldInfo | null = startField;
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        if (!cur || cur.original !== parts[i]) {
          ok = false;
          break;
        }
        cur = i + 1 < parts.length ? this.getNextBlocksFieldSibling(cur) : null;
      }
      if (ok) return true;
    }
    return false;
  }

  // A published split becomes separate source elements. Rejoin only an exact sequence
  // before applying a reversal, so its former continuation is not left on the page.
  private adoptPublishedBlockSequence(value: string, field: FieldInfo) {
    if (!value.includes("\n\n") || !field.host || !this.matchesPublishedBlockSequence(value, field)) return;
    const siblings: FieldInfo[] = [];
    let current = this.getNextBlocksFieldSibling(field);
    for (let i = 1; i < value.split("\n\n").length && current; i++) {
      siblings.push(current);
      current = this.getNextBlocksFieldSibling(current);
    }
    for (const sibling of siblings) {
      for (const block of this.getFieldBlocks(sibling)) {
        block.setAttribute("data-edit-field-owner", field.id);
        block.removeAttribute("data-edit-field");
        field.host.appendChild(block);
        this.fieldByEl.set(block, field);
      }
      sibling.wrappedHost?.remove();
      this.fields.delete(sibling.id);
    }
    field.original = value;
  }

  private captureFieldCaret(field: FieldInfo): BlockCaret | undefined {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return undefined;
    const range = sel.getRangeAt(0);
    const blocks = this.getFieldBlocks(field);
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i].contains(range.startContainer)) {
        const offset = getOffsetWithin(blocks[i], range.startContainer, range.startOffset);
        if (offset !== undefined) return { blockIndex: i, offset };
      }
    }
    return undefined;
  }

  private restoreFieldCaret(field: FieldInfo, caret: BlockCaret) {
    const blocks = this.getFieldBlocks(field);
    const target = blocks[Math.min(Math.max(0, caret.blockIndex), Math.max(0, blocks.length - 1))] ?? field.el;
    setOffsetWithin(target, caret.offset);
  }

  private setFieldDomValue(field: FieldInfo, value: string) {
    if (field.breakMode === "blocks" && field.host) {
      const parts = value.split("\n\n");
      const currentBlocks = this.getFieldBlocks(field);
      const first = currentBlocks[0] ?? field.el;
      field.el = first;
      this.fieldByEl.set(first, field);
      textToFieldDom(first, parts[0] ?? "", { requireEmptySentinel: parts.length > 1 || !(parts[0]?.length) });

      let prev: HTMLElement = first;
      for (let i = 1; i < parts.length; i++) {
        let blk = currentBlocks[i];
        if (!blk) {
          blk = createContinuationBlock(first, field.id);
          prev.insertAdjacentElement("afterend", blk);
        }
        textToFieldDom(blk, parts[i] ?? "", { requireEmptySentinel: true });
        prev = blk;
      }
      for (let i = parts.length; i < currentBlocks.length; i++) {
        currentBlocks[i].remove();
      }
      return;
    }

    const suffix = field.trailingNbsp && !this.isFieldFocused(field) ? field.trailingNbsp : "";
    if (field.breakMode === "single") {
      const desired = value + suffix;
      if (field.el.textContent !== desired) field.el.textContent = desired;
      if (field.syncKey) {
        for (const peer of this.syncGroups.get(field.syncKey) ?? []) {
          if (peer.el !== field.el && peer.el.textContent !== desired) peer.el.textContent = desired;
        }
      }
      return;
    }

    textToFieldDom(field.el, value, { trailingNbsp: suffix || undefined });
    if (field.syncKey) {
      for (const peer of this.syncGroups.get(field.syncKey) ?? []) {
        if (peer.el !== field.el) textToFieldDom(peer.el, value);
      }
    }
  }

  private renderSlotWithEdits(slot: ProseSlot, edits: EditRecord[]) {
    const sorted = [...edits].sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
    const currentNodes = this.getSlotDomBlocks(slot);
    const frag = document.createDocumentFragment();
    let bi = 0;

    const makeEl = (blk: { tag: string; html: string; splitHeading?: boolean }, src: string) => {
      const el = document.createElement(blk.tag);
      if (blk.splitHeading) el.className = "split-heading";
      el.setAttribute("data-edit-src", src);
      el.setAttribute("data-edit-slot", slot.slotId);
      if (blk.html) el.innerHTML = blk.html;
      syncDocBlockSentinels(el);
      return el;
    };

    while (bi < slot.origBlocks.length) {
      const ob = slot.origBlocks[bi];
      const edit = sorted.find((e) => (e.start ?? -1) <= ob.start && (e.end ?? -1) >= ob.end);
      if (!edit) {
        for (const blk of markdownToBlocks(ob.original, { columns: slot.columns })) {
          frag.appendChild(makeEl(blk, ob.src));
        }
        bi++;
      } else {
        const parsed = markdownToBlocks(edit.value, { columns: slot.columns });
        const coveredSrc = `${slot.slug}:${edit.start}:${edit.end}`;
        if (parsed.length === 0) {
          frag.appendChild(makeEl({ tag: "p", html: "<br>" }, coveredSrc));
        } else {
          for (const blk of parsed) frag.appendChild(makeEl(blk, coveredSrc));
        }
        while (bi < slot.origBlocks.length && slot.origBlocks[bi].end <= (edit.end ?? 0)) bi++;
      }
    }

    const insertBeforeNode =
      currentNodes[0] ?? (slot.anchorAfter?.parentNode === slot.container ? slot.anchorAfter : null);
    slot.container.insertBefore(frag, insertBeforeNode);
    for (const old of currentNodes) old.remove();

    slot.activeKeys = new Set(sorted.map((e) => editStorageKey(this.page, e.id)));
  }

  // Patch non-active blocks in a slot without touching the block currently holding the user's caret.
  private renderSlotWithEditsPreservingActive(slot: ProseSlot, edits: EditRecord[], activeBlock: HTMLElement) {
    const activeSrc = activeBlock.getAttribute("data-edit-src");
    const sorted = [...edits].sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
    const currentNodes = this.getSlotDomBlocks(slot);

    for (const ob of slot.origBlocks) {
      if (ob.src === activeSrc) continue;
      const edit = sorted.find((e) => (e.start ?? -1) <= ob.start && (e.end ?? -1) >= ob.end);
      // Only patch single-block edits in-place when activeBlock is in the same slot; multi-block spans wait for blur.
      if (edit && (edit.start !== ob.start || edit.end !== ob.end)) continue;

      const existing = currentNodes.filter((n) => n.getAttribute("data-edit-src") === ob.src && n !== activeBlock);
      if (existing.length === 0) continue;

      const targetMd = edit ? edit.value : ob.original;
      const currentMd = blocksToMarkdown(existing, ob.original.includes("\u00a0"));
      if (currentMd.trim() === targetMd.trim()) continue;

      const parsed = markdownToBlocks(targetMd, { columns: slot.columns });
      const frag = document.createDocumentFragment();
      const blocksToInsert = parsed.length > 0 ? parsed : [{ tag: "p" as const, html: "<br>" }];
      for (const blk of blocksToInsert) {
        const el = document.createElement(blk.tag);
        if (blk.splitHeading) el.className = "split-heading";
        el.setAttribute("data-edit-src", ob.src);
        el.setAttribute("data-edit-slot", slot.slotId);
        if (blk.html) el.innerHTML = blk.html;
        syncDocBlockSentinels(el);
        frag.appendChild(el);
      }
      slot.container.insertBefore(frag, existing[0]);
      for (const old of existing) old.remove();
    }
  }

  private getSlotDomBlocks(slot: ProseSlot): HTMLElement[] {
    const children = Array.from(slot.container.children) as HTMLElement[];
    const firstIdx = children.findIndex((c) => c.getAttribute("data-edit-slot") === slot.slotId);
    if (firstIdx < 0) return [];

    let lastIdx = firstIdx;
    for (let i = firstIdx + 1; i < children.length; i++) {
      if (children[i].getAttribute("data-edit-slot") === slot.slotId) lastIdx = i;
    }

    const result: HTMLElement[] = [];
    for (let i = firstIdx; i <= lastIdx; i++) {
      if (!children[i].matches(ISLAND_SELECTOR)) result.push(children[i]);
    }
    for (let i = lastIdx + 1; i < children.length; i++) {
      const c = children[i];
      if (c.matches(ISLAND_SELECTOR) || c.hasAttribute("data-edit-slot")) break;
      if (BLOCK_TAGS.has(c.tagName) || c.tagName === "DIV") {
        c.setAttribute("data-edit-slot", slot.slotId);
        result.push(c);
      }
    }
    return result;
  }

  private syncAllCarouselHeaders() {
    document.querySelectorAll<HTMLElement>(".case-carousel").forEach((carousel) => {
      carousel.querySelectorAll<HTMLElement>(":scope > .case-carousel-slide").forEach((slide, idx) => {
        const h1 = slide.querySelector<HTMLElement>("h1");
        if (h1) this.syncCarouselFromHeading(carousel, idx, h1.textContent ?? "");
      });
    });
  }

  private syncCarouselFromHeading(carousel: HTMLElement, slideIndex: number, headingText: string) {
    const { label, subtitle } = parseStageHeading(headingText, slideIndex);
    const tab = carousel.querySelectorAll<HTMLButtonElement>("button.case-carousel-tab")[slideIndex];
    if (tab) {
      const titleEl = tab.querySelector<HTMLElement>(".case-carousel-tab-title");
      const subEl = tab.querySelector<HTMLElement>(".case-carousel-tab-sub");
      if (titleEl && document.activeElement !== titleEl && titleEl.textContent !== label) titleEl.textContent = label;
      if (subEl && document.activeElement !== subEl && subEl.textContent !== subtitle) subEl.textContent = subtitle;
    }
    carousel.querySelectorAll<HTMLElement>(`[data-edit-edge-slide="${slideIndex}"] .edge-label`).forEach((edgeLabel) => {
      const inner = edgeLabel.querySelector<HTMLElement>("[data-ink]") ?? edgeLabel;
      if (inner.textContent !== label) inner.textContent = label;
    });
  }

  captureRevealState(el: HTMLElement): RevealState {
    const reveal: RevealState = {};
    const header = document.querySelector<HTMLElement>("[data-edit-subpage]");
    if (header?.contains(el)) {
      const sp = header.getAttribute("data-edit-subpage");
      if (sp === "intro" || sp === "resume" || sp === "contact") reveal.subPage = sp;
    }
    const phraseEl = el.closest<HTMLElement>("[data-edit-phrase]");
    if (phraseEl) {
      reveal.subPage = "intro";
      reveal.phraseIndex = Number(phraseEl.dataset.editPhrase ?? "0");
    }
    const carousel = el.closest<HTMLElement>(".case-carousel");
    if (carousel) {
      reveal.carouselKey = String(Array.from(document.querySelectorAll(".case-carousel")).indexOf(carousel));
      const slide = el.closest<HTMLElement>(".case-carousel-slide");
      const tabBtn = el.closest<HTMLElement>("button.case-carousel-tab");
      if (slide) reveal.carouselIndex = Number(slide.dataset.slide ?? "0");
      else if (tabBtn) reveal.carouselIndex = Array.from(carousel.querySelectorAll("button.case-carousel-tab")).indexOf(tabBtn);
    }
    const seg = el.closest<HTMLElement>("[data-edit-segmented-count]");
    if (seg) {
      reveal.segmentedKey = String(Array.from(document.querySelectorAll("[data-edit-segmented-count]")).indexOf(seg));
      reveal.segmentedIndex = Number(seg.getAttribute("data-edit-segmented-active") ?? "0");
    }
    const capSlot = el.getAttribute("data-edit-caption-slot");
    if (capSlot === "desktop" || capSlot === "mobile") reveal.captionView = capSlot;
    const disclosure = el.closest<HTMLElement>("[data-edit-disclosure]");
    if (disclosure && !el.closest(".case-disclosure-toggle")) {
      reveal.disclosureKey = disclosure.getAttribute("data-edit-disclosure") ?? undefined;
    }
    if (el.closest(".edit-notes-popup")) reveal.printerNotesOpen = true;
    const abbrEditor = el.closest<HTMLElement>("[data-edit-abbr-editor]");
    if (abbrEditor) {
      reveal.abbrKey = abbrEditor.getAttribute("data-edit-abbr-key") || undefined;
    }
    return reveal;
  }

  async ensureRevealed(reveal?: RevealState, targetEl?: HTMLElement | null): Promise<void> {
    if (!reveal) return;
    let needsWait = false;

    if (reveal.subPage) {
      const header = document.querySelector<HTMLElement>("[data-edit-subpage]");
      if (header?.getAttribute("data-edit-subpage") !== reveal.subPage) {
        window.dispatchEvent(new CustomEvent("edit:subpage", { detail: { subPage: reveal.subPage === "intro" ? null : reveal.subPage } }));
        needsWait = true;
      }
    }
    if (typeof reveal.phraseIndex === "number") {
      const wrap = document.querySelector<HTMLElement>("[data-edit-phrase-active]");
      if (wrap) {
        window.dispatchEvent(new CustomEvent("edit:phrase", { detail: { index: reveal.phraseIndex, animate: false } }));
        needsWait = true;
      }
    }
    if (reveal.carouselKey !== undefined && typeof reveal.carouselIndex === "number") {
      const carousel = document.querySelectorAll<HTMLElement>(".case-carousel")[Number(reveal.carouselKey)];
      if (carousel && Number(carousel.getAttribute("data-edit-carousel-active")) !== reveal.carouselIndex) {
        carousel.dispatchEvent(new CustomEvent("edit:carousel", { detail: { index: reveal.carouselIndex } }));
        needsWait = true;
      }
    }
    if (reveal.segmentedKey !== undefined && typeof reveal.segmentedIndex === "number") {
      const seg = document.querySelectorAll<HTMLElement>("[data-edit-segmented-count]")[Number(reveal.segmentedKey)];
      if (seg && Number(seg.getAttribute("data-edit-segmented-active")) !== reveal.segmentedIndex) {
        seg.dispatchEvent(new CustomEvent("edit:segmented", { detail: { index: reveal.segmentedIndex } }));
        needsWait = true;
      }
    }
    if (reveal.captionView && targetEl) {
      const figCap = targetEl.closest<HTMLElement>("[data-edit-dual-caption]");
      if (figCap) {
        figCap.setAttribute("data-edit-caption-view", reveal.captionView);
        needsWait = true;
      }
    }
    if (reveal.disclosureKey) {
      const disc = document.querySelector<HTMLElement>(`[data-edit-disclosure="${CSS.escape(reveal.disclosureKey)}"]`);
      if (disc && !disc.classList.contains("is-open")) {
        disc.dispatchEvent(new CustomEvent("edit:disclosure", { detail: { open: true } }));
        needsWait = true;
      }
    }
    if (reveal.printerNotesOpen) {
      this.onOpenPopup("printer-notes", null);
      needsWait = true;
    }
    if (reveal.abbrKey) {
      const m = /^abbr-(\d+)$/.exec(reveal.abbrKey);
      const abbrs = Array.from(document.querySelectorAll<HTMLElement>("[data-edit-abbr-title]"));
      const target = m ? abbrs[Number(m[1])] ?? null : abbrs.find((a) => (a.textContent ?? "").trim() === reveal.abbrKey) ?? null;
      if (target) {
        this.onOpenPopup("abbr", target);
        needsWait = true;
      }
    }

    if (needsWait) {
      await new Promise<void>((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => r())));
      this.scanAndApply(false);
    }
  }

  async performUndo(): Promise<void> {
    const entry = this.store.popUndo(this.page);
    if (entry) await this.applyHistoryEntry(entry, "undo");
  }

  async performRedo(): Promise<void> {
    const entry = this.store.popRedo(this.page);
    if (entry) await this.applyHistoryEntry(entry, "redo");
  }

  private async applyHistoryEntry(entry: HistoryEntry, dir: "undo" | "redo") {
    const record = dir === "undo" ? entry.before : entry.after;
    const caret = dir === "undo" ? entry.beforeCaret : entry.afterCaret;
    const id = entry.editKey.slice(`${this.page}::`.length);

    await this.ensureRevealed(entry.reveal, this.fields.get(id)?.el ?? this.emptyFields.get(id)?.el ?? null);

    let focusTarget: HTMLElement | null = null;
    let fieldTarget: FieldInfo | null = null;
    let isDocTarget = false;

    this.withApplying(() => {
      const parsedSrc = parseEditSrc(id);
      if (parsedSrc) {
        for (const slot of this.slots.values()) {
          if (slot.slug === parsedSrc.slug && parsedSrc.start >= slot.slotStart && parsedSrc.end <= slot.slotEnd) {
            const activeInSlot = this.store
              .getEditsForPage(this.page)
              .filter(
                (e) =>
                  e.kind === "case-body" &&
                  e.slug === slot.slug &&
                  typeof e.start === "number" &&
                  typeof e.end === "number" &&
                  e.start >= slot.slotStart &&
                  e.end <= slot.slotEnd,
              );
            this.renderSlotWithEdits(slot, activeInSlot);
            this.syncAllCarouselHeaders();
            // If an abbreviation popup was open while undoing/redoing its doc block, re-sync it to the rebuilt anchor.
            const openAbbrEditor = document.querySelector<HTMLElement>("[data-edit-abbr-editor]");
            if (openAbbrEditor) {
              const abbrKey = openAbbrEditor.getAttribute("data-edit-abbr-key") || "";
              const m = /^abbr-(\d+)$/.exec(abbrKey);
              const freshAnchor = m ? document.querySelectorAll<HTMLElement>("[data-edit-abbr-title]")[Number(m[1])] ?? null : null;
              if (freshAnchor) this.onOpenPopup("abbr", freshAnchor);
            }
            focusTarget = slot.container;
            isDocTarget = true;
            return;
          }
        }
      }

      const targetValue = record ? record.value : (entry.after?.original ?? "");
      let field = this.fields.get(id);
      if (!field && targetValue.length > 0 && this.emptyFields.has(id)) {
        field = this.activateEmptyField(id) ?? undefined;
      }
      if (field) {
        this.adoptPublishedBlockSequence(entry.after?.value ?? "", field);
        const restoredSuperseded = dir === "undo" && !record && entry.superseded?.length === 1 ? entry.superseded[0] : null;
        if (restoredSuperseded) {
          this.setFieldDomValue(field, restoredSuperseded.value);
          this.appliedFieldIds.add(field.id);
          if (restoredSuperseded.id !== field.id) {
            this.attachedEditIdByField.set(field.id, restoredSuperseded.id);
            this.attachedFieldByEditKey.set(editStorageKey(this.page, restoredSuperseded.id), field.id);
          }
          focusTarget = field.host ?? field.el;
          fieldTarget = field;
        } else if (field.original === "" && field.emptyRestoreOpts && targetValue === "") {
          this.deactivateEmptyField(field);
        } else {
          this.setFieldDomValue(field, record ? record.value : (entry.after?.original ?? field.original));
          if (record || (field.original === "" && targetValue.length > 0)) this.appliedFieldIds.add(field.id);
          else this.appliedFieldIds.delete(field.id);
          focusTarget = field.host ?? field.el;
          fieldTarget = field;
        }
      }
    });

    if (focusTarget) {
      const el = focusTarget as HTMLElement;
      const scrollEl = isDocTarget && caret
        ? (docBlocksOf(el)[caret.blockIndex] ?? el)
        : fieldTarget && caret
          ? (this.getFieldBlocks(fieldTarget)[caret.blockIndex] ?? el)
          : el;
      const rect = scrollEl.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) {
        scrollEl.scrollIntoView({ block: "center", behavior: "instant" });
      }
      const editableHost = el.closest<HTMLElement>('[contenteditable="true"]') ?? el;
      editableHost.focus({ preventScroll: true });
      if (caret) {
        if (fieldTarget && (fieldTarget as FieldInfo).breakMode === "blocks") {
          this.restoreFieldCaret(fieldTarget, caret);
        } else {
          restoreBlockCaret(editableHost, caret, isDocTarget);
        }
      }
    }

    this.onLayoutChange();
  }

  private commitDocChanges(container: HTMLElement, opts?: { forceNewGroup?: boolean; groupKey?: string }) {
    if (!this.composing) tidyDocContainer(container);
    this.ensureIslandsIntact(container);

    const beforeCaret = this.activeBeforeCaret.get(container);
    const afterCaret = captureBlockCaret(container, true);
    if (afterCaret) this.activeBeforeCaret.set(container, afterCaret);

    const slide = container.closest<HTMLElement>(".case-carousel-slide");
    if (slide) {
      const carousel = slide.closest<HTMLElement>(".case-carousel");
      const h1 = slide.querySelector<HTMLElement>("h1");
      if (carousel && h1) this.syncCarouselFromHeading(carousel, Number(slide.dataset.slide ?? "0"), h1.textContent ?? "");
    }

    const now = Date.now();
    const commit = this.store.getCommit();

    for (const slot of this.slots.values()) {
      if (slot.container !== container) continue;
      const domBlocks = this.getSlotDomBlocks(slot);
      const reveal = this.captureRevealState(domBlocks[0] ?? container);

      const grouped = new Map<string, HTMLElement[]>();
      const orderedSrcs: string[] = [];
      const origSrcSet = new Set(slot.origBlocks.map((b) => b.src));
      let allMapped = true;

      for (const blk of domBlocks) {
        const src = blk.getAttribute("data-edit-src");
        if (!src || !origSrcSet.has(src)) {
          if (orderedSrcs.length > 0) {
            const prevSrc = orderedSrcs[orderedSrcs.length - 1];
            blk.setAttribute("data-edit-src", prevSrc);
            grouped.get(prevSrc)!.push(blk);
          } else {
            allMapped = false;
            break;
          }
        } else {
          if (!grouped.has(src)) {
            grouped.set(src, []);
            orderedSrcs.push(src);
          }
          grouped.get(src)!.push(blk);
        }
      }

      const sameOrder =
        allMapped &&
        orderedSrcs.length === slot.origBlocks.length &&
        orderedSrcs.every((s, idx) => s === slot.origBlocks[idx].src);

      if (sameOrder) {
        const nextActive = new Set<string>();
        for (const ob of slot.origBlocks) {
          const keepNbsp = ob.original.includes("\u00a0");
          const nextMd = blocksToMarkdown(grouped.get(ob.src) ?? [], keepNbsp);
          const key = editStorageKey(this.page, ob.src);
          if (nextMd.trim() !== ob.original.trim()) {
            nextActive.add(key);
            this.store.recordEdit({
              page: this.page,
              id: ob.src,
              record: {
                label: fieldLabel(grouped.get(ob.src)?.[0] ?? slot.container, ob.src),
                id: ob.src,
                page: this.page,
                kind: "case-body",
                slug: ob.slug,
                start: ob.start,
                end: ob.end,
                original: ob.original,
                value: nextMd,
                source: ob.src,
                commit,
                updatedAt: now,
              },
              beforeCaret,
              afterCaret,
              reveal,
              groupKey: opts?.groupKey ?? `doc:${ob.src}`,
              forceNewGroup: opts?.forceNewGroup,
            });
          } else if (this.store.getEdit(this.page, ob.src)) {
            this.store.recordEdit({
              page: this.page,
              id: ob.src,
              record: null,
              beforeCaret,
              afterCaret,
              reveal,
              groupKey: opts?.groupKey ?? `doc:${ob.src}`,
              forceNewGroup: opts?.forceNewGroup,
            });
          }
        }
        const staleInSlot = Array.from(slot.activeKeys).filter((k) => !nextActive.has(k));
        if (staleInSlot.length > 0) this.store.removeEditKeys(staleInSlot);
        slot.activeKeys = nextActive;
      } else {
        let prefix = 0;
        while (
          prefix < slot.origBlocks.length &&
          prefix < domBlocks.length &&
          domBlocks[prefix].getAttribute("data-edit-src") === slot.origBlocks[prefix].src &&
          blocksToMarkdown([domBlocks[prefix]], slot.origBlocks[prefix].original.includes("\u00a0")).trim() ===
            slot.origBlocks[prefix].original.trim()
        ) {
          prefix++;
        }

        let suffix = 0;
        while (
          suffix < slot.origBlocks.length - prefix &&
          suffix < domBlocks.length - prefix &&
          domBlocks[domBlocks.length - 1 - suffix].getAttribute("data-edit-src") ===
            slot.origBlocks[slot.origBlocks.length - 1 - suffix].src &&
          blocksToMarkdown(
            [domBlocks[domBlocks.length - 1 - suffix]],
            slot.origBlocks[slot.origBlocks.length - 1 - suffix].original.includes("\u00a0"),
          ).trim() === slot.origBlocks[slot.origBlocks.length - 1 - suffix].original.trim()
        ) {
          suffix++;
        }

        const firstOrig = slot.origBlocks[prefix];
        const lastOrig = slot.origBlocks[slot.origBlocks.length - 1 - suffix];
        if (!firstOrig || !lastOrig) continue;

        const spanId = `${slot.slug}:${firstOrig.start}:${lastOrig.end}`;
        const spanOrig = slot.rawSource.slice(firstOrig.start, lastOrig.end);
        const middleEls = domBlocks.slice(prefix, domBlocks.length - suffix);
        for (const mEl of middleEls) {
          mEl.setAttribute("data-edit-src", spanId);
          mEl.setAttribute("data-edit-slot", slot.slotId);
        }

        const nextMd = blocksToMarkdown(middleEls, spanOrig.includes("\u00a0"));
        const spanKey = editStorageKey(this.page, spanId);
        const toRemove = Array.from(slot.activeKeys).filter((k) => k !== spanKey);

        const rec: EditRecord | null =
          nextMd === spanOrig
            ? null
            : {
                label: fieldLabel(middleEls[0] ?? slot.container, spanId),
                id: spanId,
                page: this.page,
                kind: "case-body",
                slug: slot.slug,
                start: firstOrig.start,
                end: lastOrig.end,
                original: spanOrig,
                value: nextMd,
                source: spanId,
                commit,
                updatedAt: now,
              };

        this.store.recordEdit({
          page: this.page,
          id: spanId,
          record: rec,
          supersededKeys: toRemove,
          beforeCaret,
          afterCaret,
          reveal,
          groupKey: opts?.groupKey ?? `doc:${spanId}`,
          forceNewGroup: opts?.forceNewGroup ?? true,
        });
        slot.activeKeys = rec ? new Set([spanKey]) : new Set();
      }
    }

    this.onLayoutChange();
  }

  private commitFieldChange(field: FieldInfo, opts?: { forceNewGroup?: boolean }) {
    const keepNbsp = field.original.includes("\u00a0");
    let value: string;

    if (field.breakMode === "blocks" && field.host) {
      // Re-anchor if a browser deletion removed the original first block element.
      const blocks = this.getFieldBlocks(field);
      if (blocks[0] && blocks[0] !== field.el) {
        this.fieldByEl.delete(field.el);
        field.el = blocks[0];
        field.el.setAttribute("data-edit-field", field.id);
        this.fieldByEl.set(field.el, field);
      }
      if (!this.composing) {
        for (const blk of blocks) tidyMultiLineField(blk, true);
      }
      value = blocks.map((blk) => fieldDomToText(blk, "gap", keepNbsp)).join("\n\n");
    } else if (field.breakMode === "single") {
      if (!this.composing) tidySingleLineField(field.el);
      value = normalizeSingleLine(field.el.textContent ?? "", keepNbsp);
    } else {
      if (!this.composing) tidyMultiLineField(field.el);
      value = fieldDomToText(field.el, field.breakMode, keepNbsp);
    }

    if (field.carouselTab) {
      const { carousel, slideIndex, part } = field.carouselTab;
      const slide = carousel.querySelectorAll<HTMLElement>(":scope > .case-carousel-slide")[slideIndex];
      const h1 = slide?.querySelector<HTMLElement>("h1");
      if (slide && h1) {
        const tab = carousel.querySelectorAll<HTMLButtonElement>("button.case-carousel-tab")[slideIndex];
        const titleText =
          part === "title" ? value : normalizeSingleLine(tab?.querySelector(".case-carousel-tab-title")?.textContent ?? "");
        const subText =
          part === "sub" ? value : normalizeSingleLine(tab?.querySelector(".case-carousel-tab-sub")?.textContent ?? "");
        const combined = subText ? `${titleText}: ${subText}` : titleText;
        h1.textContent = combined;
        this.syncCarouselFromHeading(carousel, slideIndex, combined);
        this.commitDocChanges(slide, { forceNewGroup: opts?.forceNewGroup, groupKey: `carousel-tab:${slideIndex}:${part}` });
        return;
      }
    }

    if (field.syncKey) {
      for (const peer of this.syncGroups.get(field.syncKey) ?? []) {
        if (peer.el !== field.el) {
          if (peer.breakMode === "single") {
            if (peer.el.textContent !== value) peer.el.textContent = value;
          } else {
            textToFieldDom(peer.el, value);
          }
        }
      }
    }

    const caretHost = field.host ?? field.el;
    const beforeCaret = this.activeBeforeCaret.get(caretHost);
    const afterCaret = this.captureFieldCaret(field);
    if (afterCaret) this.activeBeforeCaret.set(caretHost, afterCaret);

    const rec: EditRecord | null =
      value === field.original
        ? null
        : {
            label: field.label,
            id: field.id,
            page: this.page,
            kind: field.kind,
            original: field.original,
            value,
            source: field.source,
            commit: this.store.getCommit(),
            updatedAt: Date.now(),
            slug: field.slug,
            start: field.start,
            end: field.end,
            captionSlot: field.captionSlot,
          };

    if (rec) this.appliedFieldIds.add(field.id);
    else this.appliedFieldIds.delete(field.id);

    const attachedEditId = this.attachedEditIdByField.get(field.id);
    const supersededKeys =
      attachedEditId && attachedEditId !== field.id
        ? [editStorageKey(this.page, attachedEditId)]
        : undefined;
    if (supersededKeys) {
      this.attachedEditIdByField.delete(field.id);
      this.attachedFieldByEditKey.delete(supersededKeys[0]);
    }

    this.store.recordEdit({
      page: this.page,
      id: field.id,
      record: rec,
      supersededKeys,
      beforeCaret,
      afterCaret,
      reveal: this.captureRevealState(field.el),
      groupKey: `field:${field.id}`,
      forceNewGroup: opts?.forceNewGroup,
    });
    this.onLayoutChange();
  }

  private deleteSelectionPreservingIslands(container: HTMLElement, range: Range, replacementText?: string) {
    const runs: HTMLElement[][] = [];
    let currentRun: HTMLElement[] = [];
    for (const child of Array.from(container.children) as HTMLElement[]) {
      if (!child.matches(ISLAND_SELECTOR) && range.intersectsNode(child)) {
        currentRun.push(child);
      } else if (currentRun.length > 0) {
        runs.push(currentRun);
        currentRun = [];
      }
    }
    if (currentRun.length > 0) runs.push(currentRun);
    if (runs.length === 0) return;

    let caretBlock: HTMLElement | null = null;
    let caretOffset = 0;

    for (let r = 0; r < runs.length; r++) {
      const run = runs[r];
      const first = run[0];
      const last = run[run.length - 1];

      const subRange = document.createRange();
      const firstRange = document.createRange();
      firstRange.selectNodeContents(first);
      if (range.compareBoundaryPoints(Range.START_TO_START, firstRange) > 0) {
        subRange.setStart(range.startContainer, range.startOffset);
      } else {
        subRange.setStart(first, 0);
      }

      const lastRange = document.createRange();
      lastRange.selectNodeContents(last);
      const endsInsideLast = range.compareBoundaryPoints(Range.END_TO_END, lastRange) < 0;
      if (endsInsideLast) subRange.setEnd(range.endContainer, range.endOffset);
      else subRange.setEnd(last, last.childNodes.length);

      subRange.deleteContents();

      for (let k = 1; k < run.length; k++) {
        const blk = run[k];
        if (blk === last && endsInsideLast) {
          while (blk.firstChild) first.appendChild(blk.firstChild);
        }
        blk.remove();
      }

      if (r === 0) {
        caretBlock = first;
        if (replacementText) {
          first.appendChild(document.createTextNode(replacementText));
          caretOffset = first.textContent?.length ?? 0;
        }
      }
      if (!first.textContent?.length) first.innerHTML = "<br>";
    }

    if (caretBlock) setOffsetWithin(caretBlock, caretOffset);
    this.commitDocChanges(container, { forceNewGroup: true });
  }

  private rangeSpansIsland(container: HTMLElement, range: Range): boolean {
    if (range.collapsed) return false;
    return this.docContainers.get(container)?.islands.some((island) => range.intersectsNode(island)) ?? false;
  }

  private isAtBoundaryNextToIsland(container: HTMLElement, range: Range, direction: "backward" | "forward"): boolean {
    if (!range.collapsed) return false;
    let block: Node | null = range.startContainer;
    while (block && block.parentNode !== container) block = block.parentNode;
    if (!(block instanceof HTMLElement)) return false;

    const offset = getOffsetWithin(block, range.startContainer, range.startOffset);
    if (offset === undefined) return false;
    if (direction === "backward") {
      if (offset > 0) return false;
      const prev = block.previousElementSibling;
      return !prev || prev.matches(ISLAND_SELECTOR);
    }
    if (offset < measureBrAwareNode(block)) return false;
    const next = block.nextElementSibling;
    return !next || next.matches(ISLAND_SELECTOR);
  }

  private guardIslandEdit(
    doc: HTMLElement,
    event: Event,
    direction: "backward" | "forward" | null,
    replacementText?: string,
  ): boolean {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (this.rangeSpansIsland(doc, range)) {
      event.preventDefault();
      this.deleteSelectionPreservingIslands(doc, range, replacementText);
      return true;
    }
    if (direction && range.collapsed && this.isAtBoundaryNextToIsland(doc, range, direction)) {
      event.preventDefault();
      return true;
    }
    return false;
  }

  private insertPlainTextWithBreaks(
    container: HTMLElement,
    raw: string,
    mode: "soft" | "gap",
    requireEmptySentinel = false,
  ) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0).cloneRange();
    if (!container.contains(range.startContainer)) return;
    range.deleteContents();

    const normalized =
      mode === "soft"
        ? normalizeMultiLine(raw.replace(/\n[ \t]*\n+/g, "\n"), "soft")
        : normalizeMultiLine(raw, "gap");

    const lines = normalized.split("\n");
    let lastNode: Node | null = null;
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) {
        const br = document.createElement("br");
        range.insertNode(br);
        range.setStartAfter(br);
        range.collapse(true);
        lastNode = br;
      }
      if (lines[i]) {
        const tn = document.createTextNode(lines[i]);
        range.insertNode(tn);
        range.setStartAfter(tn);
        range.collapse(true);
        lastNode = tn;
      }
    }

    syncTrailingSentinel(container, requireEmptySentinel);
    if (lastNode) {
      const after = document.createRange();
      after.setStartAfter(lastNode);
      after.collapse(true);
      sel.removeAllRanges();
      sel.addRange(after);
    }
  }

  private getCurrentFieldBlock(field: FieldInfo): HTMLElement {
    if (field.breakMode !== "blocks") return field.el;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const start = sel.getRangeAt(0).startContainer;
      const el = start.nodeType === 1 ? (start as HTMLElement) : start.parentElement;
      const ownerEl = el?.closest<HTMLElement>("[data-edit-field-owner]");
      if (ownerEl && ownerEl.getAttribute("data-edit-field-owner") === field.id) return ownerEl;
    }
    return this.getFieldBlocks(field)[0] ?? field.el;
  }

  private collapseMultiBlockSelectionInField(field: FieldInfo, range: Range): boolean {
    if (field.breakMode !== "blocks" || !field.host || range.collapsed) return false;
    const startNode = range.startContainer.nodeType === 1 ? (range.startContainer as HTMLElement) : range.startContainer.parentElement;
    const endNode = range.endContainer.nodeType === 1 ? (range.endContainer as HTMLElement) : range.endContainer.parentElement;
    const startBlock = startNode?.closest<HTMLElement>("[data-edit-field-owner]") ?? null;
    const endBlock = endNode?.closest<HTMLElement>("[data-edit-field-owner]") ?? null;
    if (
      !startBlock ||
      !endBlock ||
      startBlock === endBlock ||
      startBlock.getAttribute("data-edit-field-owner") !== field.id ||
      endBlock.getAttribute("data-edit-field-owner") !== field.id
    ) {
      return false;
    }

    const blocks = this.getFieldBlocks(field);
    const startIdx = blocks.indexOf(startBlock);
    const endIdx = blocks.indexOf(endBlock);
    if (startIdx < 0 || endIdx <= startIdx) return false;

    const tailRange = document.createRange();
    tailRange.setStart(range.endContainer, range.endOffset);
    tailRange.setEnd(endBlock, endBlock.childNodes.length);
    const tailFrag = tailRange.extractContents();
    for (const s of Array.from(tailFrag.querySelectorAll("br[data-edit-sentinel]"))) s.remove();

    const headCut = document.createRange();
    headCut.setStart(range.startContainer, range.startOffset);
    headCut.setEnd(startBlock, startBlock.childNodes.length);
    headCut.deleteContents();
    for (const s of Array.from(startBlock.querySelectorAll("br[data-edit-sentinel]"))) s.remove();

    const joinOffset = measureBrAwareNode(startBlock);

    for (let i = startIdx + 1; i <= endIdx; i++) {
      blocks[i].remove();
    }

    if (tailFrag.childNodes.length > 0) startBlock.appendChild(tailFrag);
    const remaining = this.getFieldBlocks(field);
    if (remaining[0] && remaining[0] !== field.el) {
      this.fieldByEl.delete(field.el);
      field.el = remaining[0];
      field.el.setAttribute("data-edit-field", field.id);
      this.fieldByEl.set(field.el, field);
    }
    syncTrailingSentinel(startBlock, remaining.length > 1);
    setOffsetWithin(startBlock, joinOffset);
    return true;
  }

  private splitBlocksFieldAtCaret(field: FieldInfo) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    let range = sel.getRangeAt(0).cloneRange();
    if (this.guardCrossOwnerSelection(field.host, range)) return;
    let didCollapseMulti = false;
    if (!range.collapsed) {
      if (this.collapseMultiBlockSelectionInField(field, range)) {
        didCollapseMulti = true;
        const refreshed = window.getSelection();
        if (!refreshed || refreshed.rangeCount === 0) return;
        range = refreshed.getRangeAt(0).cloneRange();
      } else {
        range.deleteContents();
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }

    const currentBlock = this.getCurrentFieldBlock(field);
    const blocks = this.getFieldBlocks(field);
    const idx = blocks.indexOf(currentBlock);
    const keepNbsp = field.original.includes("\u00a0");

    // Return in an emptied block removes it when there are other blocks in this field.
    if (fieldDomToText(currentBlock, "gap", keepNbsp).length === 0) {
      if (blocks.length > 1) {
        const prevBlk = idx > 0 ? blocks[idx - 1] : null;
        const nextBlk = idx + 1 < blocks.length ? blocks[idx + 1] : null;
        currentBlock.remove();
        const remaining = this.getFieldBlocks(field);
        if (remaining[0] && remaining[0] !== field.el) {
          this.fieldByEl.delete(field.el);
          field.el = remaining[0];
          field.el.setAttribute("data-edit-field", field.id);
          this.fieldByEl.set(field.el, field);
        }
        if (prevBlk) setOffsetWithin(prevBlk, measureBrAwareNode(prevBlk));
        else if (nextBlk) setOffsetWithin(nextBlk, 0);
        this.commitFieldChange(field, { forceNewGroup: true });
      } else if (didCollapseMulti) {
        this.commitFieldChange(field, { forceNewGroup: true });
      }
      return;
    }

    const tailRange = document.createRange();
    tailRange.setStart(range.startContainer, range.startOffset);
    tailRange.setEnd(currentBlock, currentBlock.childNodes.length);
    const tailFrag = tailRange.extractContents();
    // Drop any extracted sentinel <br> from the tail.
    for (const s of Array.from(tailFrag.querySelectorAll("br[data-edit-sentinel]"))) s.remove();

    // Avoid a trailing <br> right before a paragraph break ("\n" + "\n\n" -> "\n\n\n" desync).
    const lastBeforeSplit = getLastMeaningfulNode(currentBlock);
    if (lastBeforeSplit && isRealBr(lastBeforeSplit)) {
      lastBeforeSplit.remove();
    }

    trimEdgeSpacesAtFragment(currentBlock, tailFrag);

    const newBlock = createContinuationBlock(field.el, field.id);
    newBlock.appendChild(tailFrag);
    syncTrailingSentinel(currentBlock, true);
    syncTrailingSentinel(newBlock, true);
    currentBlock.insertAdjacentElement("afterend", newBlock);
    setOffsetWithin(newBlock, 0);
    this.commitFieldChange(field, { forceNewGroup: true });
  }

  private joinBlocksInField(field: FieldInfo, first: HTMLElement, second: HTMLElement) {
    for (const s of Array.from(first.querySelectorAll("br[data-edit-sentinel]"))) s.remove();
    const joinOffset = measureBrAwareNode(first);
    while (second.firstChild) {
      const child = second.firstChild;
      if (isSentinelBr(child)) {
        child.remove();
      } else {
        first.appendChild(child);
      }
    }
    second.remove();
    syncTrailingSentinel(first, this.getFieldBlocks(field).length > 1);
    setOffsetWithin(first, joinOffset);
    this.commitFieldChange(field, { forceNewGroup: true });
  }

  private guardCrossOwnerSelection(host: HTMLElement | undefined, range: Range): boolean {
    if (!host || !host.hasAttribute("data-edit-list-host") || range.collapsed) return false;
    const startEl = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement) as HTMLElement | null;
    const endEl = (range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement) as HTMLElement | null;
    const startOwner = startEl?.closest<HTMLElement>("[data-edit-field-owner]")?.getAttribute("data-edit-field-owner");
    const endOwner = endEl?.closest<HTMLElement>("[data-edit-field-owner]")?.getAttribute("data-edit-field-owner");
    if (!startOwner || !endOwner || startOwner === endOwner) return false;

    // Delete within each owner separately without merging separate source <li> elements.
    const touchedOwners = new Set<string>();
    const items = Array.from(host.children).filter(
      (c): c is HTMLElement => c instanceof HTMLElement && c.hasAttribute("data-edit-field-owner") && range.intersectsNode(c),
    );
    const byOwner = new Map<string, HTMLElement[]>();
    for (const item of items) {
      const owner = item.getAttribute("data-edit-field-owner")!;
      const list = byOwner.get(owner) ?? [];
      list.push(item);
      byOwner.set(owner, list);
    }

    let firstSurviving: HTMLElement | null = null;
    for (const [owner, ownerItems] of byOwner.entries()) {
      touchedOwners.add(owner);
      const first = ownerItems[0];
      const last = ownerItems[ownerItems.length - 1];
      const subRange = document.createRange();
      const firstR = document.createRange();
      firstR.selectNodeContents(first);
      if (range.compareBoundaryPoints(Range.START_TO_START, firstR) > 0) {
        subRange.setStart(range.startContainer, range.startOffset);
      } else {
        subRange.setStart(first, 0);
      }
      const lastR = document.createRange();
      lastR.selectNodeContents(last);
      const endsInside = range.compareBoundaryPoints(Range.END_TO_END, lastR) < 0;
      if (endsInside) subRange.setEnd(range.endContainer, range.endOffset);
      else subRange.setEnd(last, last.childNodes.length);
      subRange.deleteContents();
      for (let k = 1; k < ownerItems.length; k++) {
        const blk = ownerItems[k];
        if (blk === last && endsInside) {
          while (blk.firstChild) first.appendChild(blk.firstChild);
        }
        blk.remove();
      }
      syncTrailingSentinel(first, true);
      if (!firstSurviving) firstSurviving = first;
    }

    if (firstSurviving) setOffsetWithin(firstSurviving, measureBrAwareNode(firstSurviving));
    for (const owner of touchedOwners) {
      const f = this.fields.get(owner);
      if (f) this.commitFieldChange(f, { forceNewGroup: true });
    }
    return true;
  }

  private handleBlocksFieldBoundaryKey(field: FieldInfo, direction: "backward" | "forward", event: Event): boolean {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!range.collapsed) {
      if (this.guardCrossOwnerSelection(field.host, range)) {
        event.preventDefault();
        return true;
      }
      if (this.collapseMultiBlockSelectionInField(field, range)) {
        event.preventDefault();
        event.stopPropagation();
        this.commitFieldChange(field, { forceNewGroup: true });
        return true;
      }
      return false;
    }

    const currentBlock = this.getCurrentFieldBlock(field);
    const offset = getOffsetWithin(currentBlock, range.startContainer, range.startOffset);
    if (offset === undefined) return false;

    if (direction === "backward" && offset === 0) {
      const prev = currentBlock.previousElementSibling;
      if (prev instanceof HTMLElement && prev.getAttribute("data-edit-field-owner") === field.id) {
        event.preventDefault();
        event.stopPropagation();
        this.joinBlocksInField(field, prev, currentBlock);
        return true;
      }
      // At start of first block (or adjacent to a different source <li>): block cross-owner merge.
      event.preventDefault();
      return true;
    }

    if (direction === "forward" && offset === measureBrAwareNode(currentBlock)) {
      const next = currentBlock.nextElementSibling;
      if (next instanceof HTMLElement && next.getAttribute("data-edit-field-owner") === field.id) {
        event.preventDefault();
        event.stopPropagation();
        this.joinBlocksInField(field, currentBlock, next);
        return true;
      }
      if (next instanceof HTMLElement && next.hasAttribute("data-edit-field-owner")) {
        event.preventDefault();
        return true;
      }
    }
    return false;
  }

  private handlePaste(event: ClipboardEvent) {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    if (target.closest("input, textarea, select") || target.closest("[data-edit-abbr-editor]")) return;
    if (target.closest("[data-edit-ui]") && !target.closest("[data-edit-field]")) return;
    const field = this.findField(target);
    const doc = !field ? target.closest<HTMLElement>("[data-edit-doc]") : null;
    if (!field && !doc) return;

    event.preventDefault();
    const raw = normalizePlainText(event.clipboardData?.getData("text/plain") ?? "");
    if (!raw) return;

    if (field) {
      if (field.breakMode === "single") {
        document.execCommand("insertText", false, normalizeSingleLine(raw));
        this.commitFieldChange(field, { forceNewGroup: true });
        return;
      }
      if (field.breakMode === "soft" || field.breakMode === "gap") {
        this.insertPlainTextWithBreaks(field.el, raw, field.breakMode);
        this.commitFieldChange(field, { forceNewGroup: true });
        return;
      }
      // field.breakMode === "blocks"
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (this.guardCrossOwnerSelection(field.host, range)) return;
      this.collapseMultiBlockSelectionInField(field, range);

      const paragraphs = raw
        .split(/\n[ \t]*\n+/)
        .map((p) => normalizeMultiLine(p, "gap"))
        .filter((p) => p.length > 0);

      const currentBlock = this.getCurrentFieldBlock(field);
      if (paragraphs.length <= 1) {
        this.insertPlainTextWithBreaks(currentBlock, paragraphs[0] ?? "", "gap", this.getFieldBlocks(field).length > 1);
        this.commitFieldChange(field, { forceNewGroup: true });
        return;
      }

      const activeRange = sel.getRangeAt(0).cloneRange();
      activeRange.deleteContents();
      const tailRange = document.createRange();
      tailRange.setStart(activeRange.startContainer, activeRange.startOffset);
      tailRange.setEnd(currentBlock, currentBlock.childNodes.length);
      const tailFrag = tailRange.extractContents();
      for (const s of Array.from(tailFrag.querySelectorAll("br[data-edit-sentinel]"))) s.remove();

      for (const s of Array.from(currentBlock.querySelectorAll("br[data-edit-sentinel]"))) s.remove();
      appendTextWithBreaks(currentBlock, paragraphs[0]);
      syncTrailingSentinel(currentBlock, true);

      let lastNode: HTMLElement = currentBlock;
      for (let i = 1; i < paragraphs.length; i++) {
        const blk = createContinuationBlock(field.el, field.id);
        appendTextWithBreaks(blk, paragraphs[i]);
        lastNode.insertAdjacentElement("afterend", blk);
        lastNode = blk;
      }

      const endCaret = measureBrAwareNode(lastNode);
      if (tailFrag.childNodes.length > 0) lastNode.appendChild(tailFrag);
      syncTrailingSentinel(lastNode, true);
      setOffsetWithin(lastNode, endCaret);
      this.commitFieldChange(field, { forceNewGroup: true });
      return;
    }

    if (doc) {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (this.rangeSpansIsland(doc, range)) this.deleteSelectionPreservingIslands(doc, range);

      const paragraphs = raw
        .split(/\n[ \t]*\n+/)
        .map((p) => normalizeMultiLine(p, "gap"))
        .filter((p) => p.length > 0);

      const activeRange = sel.getRangeAt(0);
      let block: Node | null = activeRange.startContainer;
      while (block && block.parentNode !== doc) {
        if (block instanceof HTMLElement && block.tagName === "LI") break;
        block = block.parentNode;
      }

      if (paragraphs.length <= 1) {
        if (block instanceof HTMLElement && !block.matches(ISLAND_SELECTOR) && block.tagName !== "PRE") {
          this.insertPlainTextWithBreaks(block, paragraphs[0] ?? "", "gap");
        } else {
          document.execCommand("insertText", false, paragraphs[0] ?? "");
        }
        this.commitDocChanges(doc, { forceNewGroup: true });
        return;
      }

      activeRange.deleteContents();
      if (!(block instanceof HTMLElement) || block.matches(ISLAND_SELECTOR)) {
        document.execCommand("insertText", false, paragraphs.join(" "));
        this.commitDocChanges(doc, { forceNewGroup: true });
        return;
      }

      const tailRange = document.createRange();
      tailRange.setStart(activeRange.startContainer, activeRange.startOffset);
      tailRange.setEnd(block, block.childNodes.length);
      const tailFrag = tailRange.extractContents();
      for (const s of Array.from(tailFrag.querySelectorAll("br[data-edit-sentinel]"))) s.remove();

      for (const s of Array.from(block.querySelectorAll("br[data-edit-sentinel]"))) s.remove();
      appendTextWithBreaks(block, paragraphs[0]);
      const isListItem = block.tagName === "LI";
      const srcAttr = block.getAttribute("data-edit-src");
      const slotAttr = block.getAttribute("data-edit-slot");
      let lastNode: HTMLElement = block;

      for (let i = 1; i < paragraphs.length; i++) {
        const nextEl = document.createElement(isListItem ? "li" : "p");
        if (!isListItem && srcAttr) nextEl.setAttribute("data-edit-src", srcAttr);
        if (!isListItem && slotAttr) nextEl.setAttribute("data-edit-slot", slotAttr);
        appendTextWithBreaks(nextEl, paragraphs[i]);
        lastNode.insertAdjacentElement("afterend", nextEl);
        lastNode = nextEl;
      }

      const endCaret = measureBrAwareNode(lastNode);
      if (tailFrag.childNodes.length > 0) lastNode.appendChild(tailFrag);
      syncTrailingSentinel(lastNode);
      setOffsetWithin(lastNode, endCaret);
      this.commitDocChanges(doc, { forceNewGroup: true });
    }
  }

  private findField(el: HTMLElement | null): FieldInfo | null {
    if (!el) return null;
    const ownerEl = el.closest<HTMLElement>("[data-edit-field-owner]");
    if (ownerEl) {
      const id = ownerEl.getAttribute("data-edit-field-owner");
      if (id && this.fields.has(id)) return this.fields.get(id)!;
    }
    const hostEl = el.closest<HTMLElement>("[data-edit-field-host]");
    if (hostEl) {
      const id = hostEl.getAttribute("data-edit-field-host");
      if (id && this.fields.has(id)) return this.fields.get(id)!;
    }
    const listHost = el.closest<HTMLElement>("[data-edit-list-host]");
    if (listHost) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && listHost.contains(sel.getRangeAt(0).startContainer)) {
        const start = sel.getRangeAt(0).startContainer;
        const startEl = start.nodeType === 1 ? (start as HTMLElement) : start.parentElement;
        const liOwner = startEl?.closest<HTMLElement>("[data-edit-field-owner]")?.getAttribute("data-edit-field-owner");
        if (liOwner && this.fields.has(liOwner)) return this.fields.get(liOwner)!;
      }
      const firstLi = listHost.querySelector<HTMLElement>("[data-edit-field-owner]");
      const firstId = firstLi?.getAttribute("data-edit-field-owner");
      if (firstId && this.fields.has(firstId)) return this.fields.get(firstId)!;
    }
    const match = el.closest<HTMLElement>("[data-edit-field]");
    return match ? this.fieldByEl.get(match) ?? null : null;
  }

  private bindGlobalEvents() {
    const listen = <K extends keyof DocumentEventMap>(
      type: K,
      fn: (e: DocumentEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ) => {
      document.addEventListener(type, fn as EventListener, options);
      this.cleanups.push(() => document.removeEventListener(type, fn as EventListener, options));
    };

    listen("compositionstart", () => {
      this.composing = true;
    }, { capture: true });

    listen("compositionend", (event: CompositionEvent) => {
      this.composing = false;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target) return;
      const field = this.findField(target);
      if (field) {
        this.commitFieldChange(field);
        return;
      }
      const doc = target.closest<HTMLElement>("[data-edit-doc]");
      if (doc) this.commitDocChanges(doc);
    }, { capture: true });

    listen(
      "click",
      (event: MouseEvent) => {
        if (!(event.target instanceof Element)) return;
        if (event.target.closest("[data-edit-ignore] a[href]")) {
          if (event.metaKey || event.ctrlKey) return;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        const fieldEl = event.target.closest<HTMLElement>("[data-edit-field]");
        if (!fieldEl) return;

        if (fieldEl.closest("a[href]")) {
          if (event.metaKey || event.ctrlKey) return;
          event.preventDefault();
          event.stopPropagation();
          if (document.activeElement !== fieldEl) fieldEl.focus({ preventScroll: true });
          return;
        }
        if (fieldEl.getAttribute("contenteditable") === "true" && fieldEl.closest("button, label")) {
          event.preventDefault();
          event.stopPropagation();
          if (document.activeElement !== fieldEl) fieldEl.focus({ preventScroll: true });
        }
      },
      { capture: true },
    );

    listen(
      "mousedown",
      (event: MouseEvent) => {
        if (!(event.target instanceof Element)) return;
        const fieldEl = event.target.closest<HTMLElement>('[data-edit-field][contenteditable="true"]');
        if (fieldEl?.closest("label.mantine-SegmentedControl-label")) event.stopPropagation();
      },
      { capture: true },
    );

    listen(
      "focusin",
      (event: FocusEvent) => {
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (!target) return;
        const field = this.findField(target);
        if (field) {
          if (field.trailingNbsp) {
            const last = getLastMeaningfulNode(field.el);
            if (last && last.nodeType === 3 && last.nodeValue?.endsWith(field.trailingNbsp)) {
              last.nodeValue = last.nodeValue.slice(0, -field.trailingNbsp.length);
            }
          }
          const c = this.captureFieldCaret(field);
          if (c) this.activeBeforeCaret.set(field.host ?? field.el, c);
          return;
        }
        const doc = target.closest<HTMLElement>("[data-edit-doc]");
        if (doc) {
          configureExecCommands();
          const c = captureBlockCaret(doc, true);
          if (c) this.activeBeforeCaret.set(doc, c);
        }
      },
      { capture: true },
    );

    listen(
      "focusout",
      (event: FocusEvent) => {
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (!target) return;
        const field = this.findField(target);
        if (field) {
          if (field.trailingNbsp) {
            const val = fieldDomToText(field.el, field.breakMode, field.original.includes("\u00a0"));
            textToFieldDom(field.el, val, { trailingNbsp: field.trailingNbsp });
          }
          if (field.original === "" && field.emptyRestoreOpts && this.serializeFieldValue(field) === "" && !this.store.getEdit(this.page, field.id)) {
            this.withApplying(() => this.deactivateEmptyField(field));
          }
          void this.store.flushNow();
          return;
        }
        if (target.closest<HTMLElement>("[data-edit-doc]")) {
          void this.store.flushNow();
        }
      },
      { capture: true },
    );

    listen(
      "keydown",
      (event: KeyboardEvent) => {
        const mod = event.metaKey || event.ctrlKey;
        const key = event.key.toLowerCase();

        if (mod && key === "z") {
          if (shouldIgnorePageUndoTarget(event.target instanceof Element ? event.target : null)) return;
          event.preventDefault();
          event.stopPropagation();
          if (event.shiftKey) void this.performRedo();
          else void this.performUndo();
          return;
        }
        if (event.ctrlKey && !event.metaKey && key === "y") {
          if (shouldIgnorePageUndoTarget(event.target instanceof Element ? event.target : null)) return;
          event.preventDefault();
          event.stopPropagation();
          void this.performRedo();
          return;
        }

        const target = event.target instanceof HTMLElement ? event.target : null;
        if (!target) return;
        if (isImeComposingKeyEvent(event, this.composing)) return;
        if (target.closest("input, textarea, select") || target.closest("[data-edit-abbr-editor]")) return;
        if (target.closest("[data-edit-ui]") && !target.closest("[data-edit-field]")) return;

        const field = this.findField(target);
        if (field) {
          if (mod && key === "a") {
            event.preventDefault();
            if (field.breakMode === "blocks") {
              const blocks = this.getFieldBlocks(field);
              const range = document.createRange();
              range.setStart(blocks[0], 0);
              const last = blocks[blocks.length - 1];
              range.setEnd(last, last.childNodes.length);
              const sel = window.getSelection();
              sel?.removeAllRanges();
              sel?.addRange(range);
            } else {
              selectAllIn(field.el);
            }
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            if (event.shiftKey) {
              if (field.breakMode === "single") {
                field.el.blur();
                return;
              }
              if (field.breakMode === "blocks") {
                const sel = window.getSelection();
                if (sel && sel.rangeCount > 0) {
                  const r = sel.getRangeAt(0);
                  if (this.guardCrossOwnerSelection(field.host, r)) return;
                  this.collapseMultiBlockSelectionInField(field, r);
                }
                const blk = this.getCurrentFieldBlock(field);
                const curSel = window.getSelection();
                const adjBr = curSel && curSel.rangeCount > 0
                  ? (findAdjacentRealBrAtCaret(blk as unknown as import("./markdown").NodeWithSiblings, curSel.getRangeAt(0) as unknown as { collapsed: boolean; startContainer: import("./markdown").NodeWithSiblings; startOffset: number }) as unknown as HTMLBRElement | null)
                  : null;
                if (adjBr && curSel) {
                  // Two Shift+Returns in a row produce "\n\n", which stores and publishes as a new
                  // paragraph/list item: promote to a real sibling block immediately while typing.
                  const splitRange = document.createRange();
                  splitRange.setStartBefore(adjBr);
                  splitRange.collapse(true);
                  adjBr.remove();
                  curSel.removeAllRanges();
                  curSel.addRange(splitRange);
                  this.splitBlocksFieldAtCaret(field);
                  return;
                }
                if (insertBreaksInElement(blk, 1, { requireEmptySentinel: true })) {
                  this.commitFieldChange(field, { forceNewGroup: true });
                }
                return;
              }
              if (insertBreaksInElement(field.el, 1)) {
                this.commitFieldChange(field, { forceNewGroup: true });
              }
              return;
            }
            if (field.breakMode === "gap") {
              if (insertBreaksInElement(field.el, 2)) {
                this.commitFieldChange(field, { forceNewGroup: true });
              }
              return;
            }
            if (field.breakMode === "blocks") {
              this.splitBlocksFieldAtCaret(field);
              return;
            }
            field.el.blur();
            return;
          }
          if (field.breakMode === "blocks" && (event.key === "Backspace" || event.key === "Delete")) {
            if (this.handleBlocksFieldBoundaryKey(field, event.key === "Backspace" ? "backward" : "forward", event)) {
              return;
            }
          }
          if (mod && (key === "b" || key === "i")) {
            event.preventDefault();
            return;
          }
          if (event.key === " " && field.el.closest("button, label, a")) {
            event.preventDefault();
            event.stopPropagation();
            document.execCommand("insertText", false, " ");
            this.commitFieldChange(field);
            return;
          }
          if (
            field.el.closest('button[role="tab"], label.mantine-SegmentedControl-label') &&
            ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
          ) {
            event.stopPropagation();
          }
          return;
        }

        const doc = target.closest<HTMLElement>("[data-edit-doc]");
        if (!doc) return;

        if (mod && key === "a") {
          event.preventDefault();
          selectAllIn(doc);
          return;
        }
        if (event.key === "Enter" && event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          const sel = window.getSelection();
          if (!sel || sel.rangeCount === 0) return;
          const range = sel.getRangeAt(0);
          if (this.rangeSpansIsland(doc, range)) {
            this.deleteSelectionPreservingIslands(doc, range);
          }
          const curRange = sel.getRangeAt(0);
          let block: Node | null = curRange.startContainer;
          while (block && block.parentNode !== doc) {
            if (block instanceof HTMLElement && (block.tagName === "LI" || block.tagName === "P" || /^H[1-6]$/.test(block.tagName))) {
              break;
            }
            block = block.parentNode;
          }
          if (block instanceof HTMLElement && !block.matches(ISLAND_SELECTOR)) {
            if (block.tagName === "PRE") {
              document.execCommand("insertText", false, "\n");
              this.commitDocChanges(doc, { forceNewGroup: true });
              return;
            }
            if (insertBreaksInElement(block, 1, { escapeInlineBoundary: true })) {
              this.commitDocChanges(doc, { forceNewGroup: true });
            }
          }
          return;
        }
        if (mod && (key === "b" || key === "i")) {
          event.preventDefault();
          const sel = window.getSelection();
          const wasCollapsed = !sel || sel.isCollapsed;
          document.execCommand(key === "b" ? "bold" : "italic");
          // Collapsed caret: ONLY run the browser command. Touching DOM or selection would
          // cancel pending bold/italic state (queryCommandState becomes false).
          if (!wasCollapsed) {
            this.commitDocChanges(doc, { forceNewGroup: true });
          }
          return;
        }
        if (event.key === "Backspace" || event.key === "Delete") {
          this.guardIslandEdit(doc, event, event.key === "Backspace" ? "backward" : "forward");
        }
      },
      { capture: true },
    );

    listen(
      "keyup",
      (event: KeyboardEvent) => {
        if (event.key !== " ") return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target && this.findField(target)?.el.closest("button, label, a")) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      { capture: true },
    );

    listen(
      "beforeinput",
      (event: InputEvent) => {
        this.lastInputType = event.inputType;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (!target || target.closest("input, textarea, select") || target.closest("[data-edit-abbr-editor]")) return;
        if (target.closest("[data-edit-ui]") && !target.closest("[data-edit-field]")) return;
        const field = this.findField(target);
        if (field) {
          if (field.breakMode === "blocks") {
            if (event.inputType.startsWith("delete")) {
              const dir =
                event.inputType === "deleteContentBackward" || event.inputType === "deleteWordBackward"
                  ? "backward"
                  : event.inputType === "deleteContentForward" || event.inputType === "deleteWordForward"
                    ? "forward"
                    : null;
              if (dir) this.handleBlocksFieldBoundaryKey(field, dir, event);
            } else if (event.inputType === "insertText" && !this.composing) {
              const sel = window.getSelection();
              if (sel && sel.rangeCount > 0 && !sel.getRangeAt(0).collapsed) {
                const range = sel.getRangeAt(0);
                if (this.guardCrossOwnerSelection(field.host, range)) {
                  event.preventDefault();
                  return;
                }
                if (this.collapseMultiBlockSelectionInField(field, range)) {
                  event.preventDefault();
                  const text = event.data ?? "";
                  if (text) {
                    const curSel = window.getSelection();
                    if (curSel && curSel.rangeCount > 0) {
                      const r = curSel.getRangeAt(0);
                      const tn = document.createTextNode(text);
                      r.insertNode(tn);
                      const after = document.createRange();
                      after.setStart(tn, tn.nodeValue?.length ?? 0);
                      after.collapse(true);
                      curSel.removeAllRanges();
                      curSel.addRange(after);
                    }
                  }
                  const curBlk = this.getCurrentFieldBlock(field);
                  syncTrailingSentinel(curBlk, this.getFieldBlocks(field).length > 1);
                  this.commitFieldChange(field, { forceNewGroup: true });
                }
              }
            }
          }
          return;
        }
        const doc = target.closest<HTMLElement>("[data-edit-doc]");
        if (!doc) return;

        if (
          event.inputType.startsWith("delete") ||
          event.inputType === "insertText" ||
          event.inputType === "insertParagraph" ||
          event.inputType === "insertLineBreak"
        ) {
          const dir =
            event.inputType === "deleteContentBackward" || event.inputType === "deleteWordBackward"
              ? "backward"
              : event.inputType === "deleteContentForward" || event.inputType === "deleteWordForward"
                ? "forward"
                : null;
          this.guardIslandEdit(doc, event, dir, event.inputType === "insertText" ? (event.data ?? "") : undefined);
        }
      },
      { capture: true },
    );

    listen(
      "input",
      (event: Event) => {
        if (this.applying || this.composing) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (!target || target.closest("input, textarea, select") || target.closest("[data-edit-abbr-editor]")) return;
        if (target.closest("[data-edit-ui]") && !target.closest("[data-edit-field]")) return;
        const isBoundaryBurst =
          this.lastInputType === "insertParagraph" ||
          this.lastInputType === "insertLineBreak" ||
          this.lastInputType === "insertFromPaste" ||
          (event as InputEvent).data === " ";

        const field = this.findField(target);
        if (field) {
          this.commitFieldChange(field, { forceNewGroup: isBoundaryBurst });
          return;
        }
        const doc = target.closest<HTMLElement>("[data-edit-doc]");
        if (doc) {
          for (const blk of docBlocksOf(doc)) {
            if (blk.querySelector("br[data-edit-sentinel]")) syncTrailingSentinel(blk);
          }
          this.commitDocChanges(doc, { forceNewGroup: isBoundaryBurst });
        }
      },
      { capture: true },
    );

    listen("paste", (event: ClipboardEvent) => this.handlePaste(event), { capture: true });
  }
}
