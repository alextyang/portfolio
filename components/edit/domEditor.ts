"use client";

import type { BlockRef } from "./api";
import {
  blocksToMarkdown,
  editStorageKey,
  markdownToBlocks,
  normalizePlainText,
  normalizeSingleLine,
  parseEditSrc,
  parseStageHeading,
  type BlockCaret,
  type EditRecord,
  type RevealState,
} from "./markdown";
import { shouldIgnorePageUndoTarget } from "./stateHelpers";
import type { EditStore, HistoryEntry } from "./store";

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

interface FieldInfo {
  id: string;
  el: HTMLElement;
  kind: "caption" | "text";
  original: string;
  source: string;
  slug?: string;
  start?: number;
  end?: number;
  captionSlot?: "desktop" | "mobile";
  syncKey?: string;
  trailingNbsp?: string;
  carouselTab?: { carousel: HTMLElement; slideIndex: number; part: "title" | "sub" };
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
function normalizeInlineWhitespace(el: HTMLElement, keepTrailingNbsp = false) {
  if (el.tagName === "PRE") return;
  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let tn = walker.nextNode() as Text | null;
  while (tn) {
    if (!tn.parentElement?.closest("pre, code")) textNodes.push(tn);
    tn = walker.nextNode() as Text | null;
  }
  for (let i = 0; i < textNodes.length; i++) {
    let val = (textNodes[i].nodeValue ?? "").replace(/[ \t\r\n]+/g, " ");
    if (i === 0) val = val.replace(/^ +/, "");
    if (i === textNodes.length - 1) {
      val = keepTrailingNbsp ? val.replace(/ +$/, "") : val.replace(/ +$/, "");
    }
    if (textNodes[i].nodeValue !== val) textNodes[i].nodeValue = val;
  }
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
        if (li.tagName === "LI") normalizeInlineWhitespace(li);
      }
      for (const n of Array.from(child.childNodes)) {
        if (n.nodeType === 3 && !(n.nodeValue ?? "").trim()) n.remove();
      }
    } else if (BLOCK_TAGS.has(child.tagName)) {
      normalizeInlineWhitespace(child);
    }
  }
}

// Block-aware caret helpers (used ONLY for undo/redo across reloads, never during live typing).
function getOffsetWithin(node: Node, targetNode: Node, targetOffset: number): number | undefined {
  if (!node.contains(targetNode)) return undefined;
  try {
    const pre = document.createRange();
    pre.selectNodeContents(node);
    pre.setEnd(targetNode, targetOffset);
    return pre.toString().length;
  } catch {
    return undefined;
  }
}

function setOffsetWithin(root: HTMLElement, offset: number) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, offset);
  let lastText: Text | null = null;
  let node = walker.nextNode() as Text | null;
  while (node) {
    lastText = node;
    const len = node.nodeValue?.length ?? 0;
    if (remaining <= len) {
      const range = document.createRange();
      range.setStart(node, remaining);
      range.collapse(true);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      return;
    }
    remaining -= len;
    node = walker.nextNode() as Text | null;
  }
  const range = document.createRange();
  if (lastText) range.setStart(lastText, lastText.nodeValue?.length ?? 0);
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

export class DomEditorController {
  private page = "/";
  private store: EditStore;
  private onLayoutChange: () => void;
  private onOpenPopup: (kind: "abbr" | "printer-notes", target: HTMLElement | null) => void;

  private rawSources = new Map<string, string>();
  private docContainers = new Map<HTMLElement, { islands: HTMLElement[]; columns: boolean }>();
  private slots = new Map<string, ProseSlot>();
  private fields = new Map<string, FieldInfo>();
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
    this.docContainers.clear();
    this.slots.clear();
    this.fields.clear();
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
        if (m.target instanceof Element && m.target.closest("[data-edit-ui]")) continue;
        if (m.type === "childList" && m.target instanceof HTMLElement && this.docContainers.has(m.target)) {
          this.ensureIslandsIntact(m.target);
          continue;
        }
        if (m.type === "childList" && m.addedNodes.length > 0) {
          const insideEditable = m.target instanceof Element && !!m.target.closest("[data-edit-doc], [data-edit-field]");
          for (const added of Array.from(m.addedNodes)) {
            if (!(added instanceof Element) || added.closest("[data-edit-ui]") || added.hasAttribute("data-edit-inline-wrap")) {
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

  updateAbbrTitle(abbrEl: HTMLElement, newTitle: string) {
    if ((abbrEl.getAttribute("data-edit-abbr-title") ?? "") === newTitle) return;
    abbrEl.setAttribute("data-edit-abbr-title", newTitle);
    const doc = abbrEl.closest<HTMLElement>("[data-edit-doc]");
    if (doc) {
      this.commitDocChanges(doc, { forceNewGroup: false, groupKey: `abbr:${abbrEl.textContent ?? ""}` });
    }
  }

  registerExternalField(el: HTMLElement, id: string, original: string, source: string) {
    this.withApplying(() => {
      const info: FieldInfo = { id, el, kind: "text", original, source };
      this.fields.set(id, info);
      this.fieldByEl.set(el, info);
      el.setAttribute("contenteditable", "true");
      el.setAttribute("data-edit-field", id);
      el.setAttribute("spellcheck", "true");
      const saved = this.store.getEdit(this.page, id);
      if (saved) this.appliedFieldIds.add(id);
      el.textContent = saved ? saved.value : original;
    });
  }

  unregisterExternalField(el: HTMLElement) {
    const info = this.fieldByEl.get(el);
    if (!info) return;
    this.fieldByEl.delete(el);
    this.fields.delete(info.id);
    this.appliedFieldIds.delete(info.id);
  }

  // Return the contract BlockRef that the editor itself would write for a DOM block or field.
  getBlockRefForElement(el: HTMLElement): BlockRef | undefined {
    const commit = this.store.getCommit();
    const fieldEl =
      el.closest<HTMLElement>("[data-edit-field]") ??
      el.querySelector<HTMLElement>(":scope > [data-edit-field], :scope > [data-edit-caption-slot] > [data-edit-field]");
    const field = fieldEl ? this.fieldByEl.get(fieldEl) : undefined;
    if (field) {
      const keepNbsp = field.original.includes("\u00a0");
      const value = normalizeSingleLine(field.el.textContent ?? "", keepNbsp);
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
      const value = normalizeSingleLine(abbrEditor.textContent ?? "");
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
    const visits = document.querySelector<HTMLElement>("[data-edit-visits-view]");
    if (visits) {
      const v = Number(visits.dataset.editVisitsView ?? "0");
      if (v === 1) reveal.visitsView = 1;
    }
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

    const register = (
      el: HTMLElement | null,
      opts: {
        baseId: string;
        kind?: "caption" | "text";
        source: string;
        srcAttr?: string | null;
        captionSlot?: "desktop" | "mobile";
        syncKey?: string;
        carouselTab?: FieldInfo["carouselTab"];
        skipContentEditable?: boolean;
      },
    ) => {
      if (!el || this.fieldByEl.has(el) || el.closest("[data-edit-ui]")) return;
      if (el.closest(".rf-flip-card, .rf-flip-colon, .case-video-time, .case-video-controls")) return;

      const rawText = el.textContent ?? "";
      const trailingNbsp = /(\u00a0+)$/.exec(rawText)?.[1] ?? "";
      normalizeInlineWhitespace(el, Boolean(trailingNbsp));
      const cleanOriginal = normalizeSingleLine(rawText);
      if (!cleanOriginal) return;

      const parsed = parseEditSrc(opts.srcAttr);
      const rawSource = parsed ? this.rawSources.get(parsed.slug) : undefined;
      const original = parsed && rawSource ? rawSource.slice(parsed.start, parsed.end) : cleanOriginal;
      const id = parsed ? opts.srcAttr! : uniqueId(opts.baseId);

      const info: FieldInfo = {
        id,
        el,
        kind: opts.kind ?? "text",
        original,
        source: opts.srcAttr || opts.source,
        slug: parsed?.slug,
        start: parsed?.start,
        end: parsed?.end,
        captionSlot: opts.captionSlot,
        syncKey: opts.syncKey,
        trailingNbsp: trailingNbsp || undefined,
        carouselTab: opts.carouselTab,
      };

      this.fields.set(id, info);
      this.fieldByEl.set(el, info);
      el.setAttribute("data-edit-field", id);
      el.setAttribute("spellcheck", "true");
      if (!opts.skipContentEditable) el.setAttribute("contenteditable", "true");
      el.closest("a")?.setAttribute("draggable", "false");

      if (opts.syncKey) {
        const group = this.syncGroups.get(opts.syncKey) ?? new Set<FieldInfo>();
        group.add(info);
        this.syncGroups.set(opts.syncKey, group);
      }
    };

    const registerWrappedRuns = (el: HTMLElement, basePrefix: string, source: string) => {
      wrapDirectTextRuns(el).forEach((span, rIdx) => {
        const id = rIdx === 0 ? basePrefix : `${basePrefix}:${rIdx}`;
        register(span, { baseId: id, source });
      });
    };

    // 1. Homepage header, intro, Resume & Contact panels
    register(document.querySelector<HTMLElement>('h2[data-ink="name"]'), { baseId: "home:name", source: "landingHeader:name" });
    register(document.querySelector<HTMLElement>('span[data-ink="intro-prefix"]'), { baseId: "home:intro-prefix", source: "landingHeader:intro-prefix" });
    document.querySelectorAll<HTMLElement>("[data-edit-phrase]").forEach((el) => {
      const idx = el.dataset.editPhrase ?? "0";
      register(el, { baseId: `home:phrase:${idx}`, source: `landingHeader:phrase:${idx}` });
    });

    document.querySelectorAll<HTMLElement>("[data-edit-subpage] :is(p, li, a)").forEach((el) => {
      if (el.closest(".hidden, [data-slot='writing-text']")) return;
      if (el.querySelector("span[data-ink='intro-prefix'], [data-slot='writing-text']")) return;
      if (el.tagName === "P" && el.children.length === 1 && el.children[0].tagName === "A") return;
      const text = normalizeSingleLine(el.textContent ?? "");
      if (text) register(el, { baseId: `header:${stableHash(text)}`, source: `landingHeader:${el.tagName.toLowerCase()}` });
    });

    // 2. Homepage sections & poster captions
    register(document.querySelector<HTMLElement>('[data-ink="centre"] > span:first-child'), { baseId: "home:section:centre", source: "homePageClient:centre" });
    register(document.querySelector<HTMLElement>('p[data-ink="work"]'), { baseId: "home:work", source: "homePageClient:work" });
    register(document.querySelector<HTMLElement>('[data-ink="experiments"] > span:first-child'), { baseId: "home:section:experiments", source: "experimentsSection:heading" });
    document.querySelectorAll<HTMLElement>('[data-ink$="-caption"]').forEach((box) => {
      const key = box.getAttribute("data-ink") ?? "caption";
      register(box.querySelector<HTMLElement>("h3"), { baseId: `poster:${key}:title`, source: `${key}:title` });
      register(box.querySelector<HTMLElement>("p"), { baseId: `poster:${key}:sub`, source: `${key}:subtitle` });
    });

    // 3. Case study header & footer links
    document.querySelectorAll<HTMLElement>(
      'h2[data-ink$="-author"], h1[data-ink$="-title"], h2[data-ink$="-subtitle"], h2[data-ink$="-return"], h2[data-ink$="-footer"]',
    ).forEach((el) => {
      const ink = el.getAttribute("data-ink") ?? "case-el";
      register(el, { baseId: `case:${ink}`, source: `casePage:${ink}` });
    });
    document.querySelectorAll<HTMLElement>('[data-ink$="-details"] > p').forEach((p, idx) => {
      const ink = p.parentElement?.getAttribute("data-ink") ?? "details";
      register(p, { baseId: `case:${ink}:${idx}`, source: `casePage:${ink}:${idx}` });
    });

    // 4. Figure captions (desktop & mobile separate where dual)
    document.querySelectorAll<HTMLElement>(".case-caption").forEach((cap) => {
      const figure = cap.closest<HTMLElement>("figure.figure-container");
      const capSrc = figure?.getAttribute("data-edit-caption-src");
      const mobSrc = figure?.getAttribute("data-edit-mobile-caption-src");
      if (cap.hasAttribute("data-edit-dual-caption")) {
        const d = cap.querySelector<HTMLElement>('[data-edit-caption-slot="desktop"]');
        const m = cap.querySelector<HTMLElement>('[data-edit-caption-slot="mobile"]');
        register(d, { baseId: `caption:${stableHash(d?.textContent ?? "d")}:desktop`, kind: capSrc ? "caption" : "text", source: capSrc || "figure:caption:desktop", srcAttr: capSrc, captionSlot: "desktop" });
        register(m, { baseId: `caption:${stableHash(m?.textContent ?? "m")}:mobile`, kind: mobSrc ? "caption" : "text", source: mobSrc || "figure:caption:mobile", srcAttr: mobSrc, captionSlot: "mobile" });
      } else {
        const effectiveSrc = cap.parentElement === figure ? capSrc : null;
        register(cap, {
          baseId: `caption:${cap.getAttribute("data-ink") || stableHash(cap.textContent ?? "")}`,
          kind: effectiveSrc ? "caption" : "text",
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

    // 6. Charts (.rf-*), Flowcharts (.cf-*), Tables, and Footer VisitsNotice
    document.querySelectorAll<HTMLElement>(
      ".rf-chart-title, .rf-process-name, .rf-note, .rf-dimension > span, .rf-flip-label, .rf-tally-day, .rf-tally-rate, .rf-tally-name, .rf-ledger-count, .rf-ledger-label, .rf-ledger-foot, .rf-timeline-axis > span, .rf-month-axis > span, .rf-month-label",
    ).forEach((el) => {
      const text = normalizeSingleLine(el.textContent ?? "");
      if (!text) return;
      const key = el.closest("[data-ink]")?.getAttribute("data-ink") ?? "rf";
      register(el, { baseId: `chart:${key}:${el.className || el.tagName}:${stableHash(text)}`, source: `chart:${key}` });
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

    document.querySelectorAll<HTMLElement>(".cf-system, .cf-note, .cf-step, .cf-route").forEach((el, idx) => {
      const text = normalizeSingleLine(el.textContent ?? "");
      if (!text) return;
      const key = el.closest(".cf-flow")?.getAttribute("data-ink") ?? "cf";
      register(el, { baseId: `flow:${key}:${el.className}:${idx}:${stableHash(text)}`, source: `flowFigures:${key}` });
    });

    document.querySelectorAll<HTMLElement>(".cf-part").forEach((el, idx) => {
      const key = el.closest(".cf-flow")?.getAttribute("data-ink") ?? "cf";
      const small = el.querySelector<HTMLElement>("small");
      if (small) {
        registerWrappedRuns(el, `flow:${key}:part:${idx}:label`, `flowFigures:${key}`);
        register(small, { baseId: `flow:${key}:part:${idx}:note`, source: `flowFigures:${key}` });
      } else {
        register(el, { baseId: `flow:${key}:part:${idx}`, source: `flowFigures:${key}` });
      }
    });

    document.querySelectorAll<HTMLElement>("[data-edit-sync]").forEach((el, idx) => {
      const syncKey = el.getAttribute("data-edit-sync") ?? undefined;
      register(el, { baseId: syncKey ? `sync:${stableHash(syncKey)}` : `flow:step:${idx}`, source: `flowFigures:${syncKey ?? idx}`, syncKey });
    });

    document.querySelectorAll<HTMLElement>(".figure-container table").forEach((table, tIdx) => {
      table.querySelectorAll<HTMLElement>("thead th").forEach((th, cIdx) => {
        register(th, { baseId: `table:${tIdx}:th:${cIdx}`, source: `table:${tIdx}:head:${cIdx}` });
      });
      table.querySelectorAll<HTMLElement>("tbody tr").forEach((tr, rIdx) => {
        const cells = Array.from(tr.children) as HTMLElement[];
        register(cells[0] ?? null, { baseId: `table:${tIdx}:r${rIdx}:label`, source: `table:${tIdx}:row:${rIdx}` });
        for (let c = 1; c < cells.length; c++) {
          const tagSpan = cells[c].querySelector<HTMLElement>(":scope > span");
          if (tagSpan) registerWrappedRuns(tagSpan, `table:${tIdx}:r${rIdx}:c${c}`, `table:${tIdx}:cell:${rIdx}:${c}`);
          else register(cells[c], { baseId: `table:${tIdx}:r${rIdx}:c${c}`, source: `table:${tIdx}:cell:${rIdx}:${c}` });
        }
      });
    });

    document.querySelectorAll<HTMLElement>(".visits-notice > p").forEach((p, idx) => {
      register(p.querySelector<HTMLElement>(":scope > span"), { baseId: `footer:visits:${idx}:text`, source: `VisitsNotice:${idx}:text` });
      register(p.querySelector<HTMLElement>(":scope > button > span"), { baseId: `footer:visits:${idx}:btn`, source: `VisitsNotice:${idx}:button` });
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
    const pageEdits = this.store.getEditsForPage(this.page);
    const published: { key: string; updatedAt: number }[] = [];
    const unfitted: EditRecord[] = [];

    // 1. Resolve case-body edits (exact offset -> unique original relocation -> unfitted; never guess).
    const caseBodyEdits = pageEdits.filter((e) => e.kind === "case-body");
    const slotEdits = new Map<string, EditRecord[]>();

    for (const edit of caseBodyEdits) {
      const key = editStorageKey(this.page, edit.id);
      const rawSource = edit.slug ? this.rawSources.get(edit.slug) : undefined;
      if (!rawSource || typeof edit.start !== "number" || typeof edit.end !== "number") {
        if (reconcile) unfitted.push(edit);
        continue;
      }

      const sliceAtOwn = rawSource.slice(edit.start, edit.end);
      if (sliceAtOwn === edit.value) {
        if (reconcile) published.push({ key, updatedAt: edit.updatedAt });
        continue;
      }

      let resolvedStart = edit.start;
      let resolvedEnd = edit.end;
      if (sliceAtOwn !== edit.original) {
        const hits = findAllOccurrences(rawSource, edit.original);
        if (hits.length === 1) {
          resolvedStart = hits[0];
          resolvedEnd = resolvedStart + edit.original.length;
        } else {
          if (reconcile) unfitted.push(edit);
          continue;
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
        if (reconcile) unfitted.push(edit);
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
    for (const edit of pageEdits) {
      if (edit.kind === "case-body") continue;
      const key = editStorageKey(this.page, edit.id);
      let field = this.fields.get(edit.id);

      if (field && field.original === edit.value) {
        if (reconcile) published.push({ key, updatedAt: edit.updatedAt });
        continue;
      }
      if (!field || field.original !== edit.original) {
        const matches = Array.from(this.fields.values()).filter((f) => f.original === edit.original);
        if (matches.length === 1) field = matches[0];
        else field = undefined;
      }

      if (!field) {
        const deferred =
          edit.id.startsWith("caption:") ||
          edit.id.startsWith("footer:printer-note:") ||
          edit.source.startsWith("figure:caption:") ||
          edit.source.startsWith("segmented:");
        if (reconcile && !deferred) unfitted.push(edit);
        continue;
      }

      nextAppliedFields.add(field.id);
      if (document.activeElement !== field.el) {
        this.setFieldDomValue(field, edit.value);
      }
    }

    // Restore original text for any field whose edit disappeared or became deleted!
    for (const prevId of this.appliedFieldIds) {
      if (nextAppliedFields.has(prevId)) continue;
      const field = this.fields.get(prevId);
      if (field && document.activeElement !== field.el) {
        this.setFieldDomValue(field, field.original);
      }
    }
    this.appliedFieldIds = nextAppliedFields;

    if (reconcile) {
      this.store.setUnfittedForPage(this.page, unfitted);
      if (published.length > 0) this.store.reportPublished(published);
    }
  }

  private setFieldDomValue(field: FieldInfo, value: string) {
    const suffix = field.trailingNbsp && document.activeElement !== field.el ? field.trailingNbsp : "";
    const desired = value + suffix;
    if (field.el.textContent !== desired) field.el.textContent = desired;
    if (field.syncKey) {
      for (const peer of this.syncGroups.get(field.syncKey) ?? []) {
        if (peer.el !== field.el && peer.el.textContent !== desired) peer.el.textContent = desired;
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
    const visitsP = el.closest<HTMLElement>(".visits-notice > p");
    if (visitsP?.parentElement) {
      const idx = Array.from(visitsP.parentElement.children).indexOf(visitsP);
      if (idx === 0 || idx === 1) reveal.visitsView = idx;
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
      if (wrap && Number(wrap.dataset.editPhraseActive) !== reveal.phraseIndex) {
        window.dispatchEvent(new CustomEvent("edit:phrase", { detail: { index: reveal.phraseIndex } }));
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
    if (reveal.visitsView !== undefined) {
      const notice = document.querySelector<HTMLElement>("[data-edit-visits-view]");
      if (notice && Number(notice.dataset.editVisitsView) !== reveal.visitsView) {
        window.dispatchEvent(new CustomEvent("edit:visits-notice", { detail: { index: reveal.visitsView } }));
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

    await this.ensureRevealed(entry.reveal, this.fields.get(id)?.el ?? null);

    let focusTarget: HTMLElement | null = null;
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
            focusTarget = slot.container;
            isDocTarget = true;
            return;
          }
        }
      }

      const field = this.fields.get(id);
      if (field) {
        this.setFieldDomValue(field, record ? record.value : field.original);
        if (record) this.appliedFieldIds.add(field.id);
        else this.appliedFieldIds.delete(field.id);
        focusTarget = field.el;
      }
    });

    if (focusTarget) {
      const el = focusTarget as HTMLElement;
      const scrollEl = isDocTarget && caret ? (docBlocksOf(el)[caret.blockIndex] ?? el) : el;
      const rect = scrollEl.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) {
        scrollEl.scrollIntoView({ block: "center", behavior: "instant" });
      }
      const editableHost = el.closest<HTMLElement>('[contenteditable="true"]') ?? el;
      editableHost.focus({ preventScroll: true });
      if (caret) restoreBlockCaret(editableHost, caret, isDocTarget);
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
    if (!this.composing) tidySingleLineField(field.el);
    const keepNbsp = field.original.includes("\u00a0");
    const value = normalizeSingleLine(field.el.textContent ?? "", keepNbsp);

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
        if (peer.el !== field.el && peer.el.textContent !== value) peer.el.textContent = value;
      }
    }

    const beforeCaret = this.activeBeforeCaret.get(field.el);
    const afterCaret = captureBlockCaret(field.el, false);
    if (afterCaret) this.activeBeforeCaret.set(field.el, afterCaret);

    const rec: EditRecord | null =
      value === field.original
        ? null
        : {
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

    this.store.recordEdit({
      page: this.page,
      id: field.id,
      record: rec,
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

    const testRange = document.createRange();
    testRange.selectNodeContents(block);
    if (direction === "backward") {
      testRange.setEnd(range.startContainer, range.startOffset);
      if (testRange.toString().length > 0) return false;
      const prev = block.previousElementSibling;
      return !prev || prev.matches(ISLAND_SELECTOR);
    }
    testRange.setStart(range.startContainer, range.startOffset);
    if (testRange.toString().length > 0) return false;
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

  private handlePaste(event: ClipboardEvent) {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    const field = this.findField(target);
    const doc = !field ? target.closest<HTMLElement>("[data-edit-doc]") : null;
    if (!field && !doc) return;

    event.preventDefault();
    const raw = normalizePlainText(event.clipboardData?.getData("text/plain") ?? "");
    if (!raw) return;

    if (field) {
      document.execCommand("insertText", false, normalizeSingleLine(raw));
      this.commitFieldChange(field, { forceNewGroup: true });
      return;
    }

    if (doc) {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (this.rangeSpansIsland(doc, range)) this.deleteSelectionPreservingIslands(doc, range);

      const paragraphs = raw
        .split(/\n\s*\n+/)
        .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
        .filter(Boolean);

      if (paragraphs.length <= 1) {
        document.execCommand("insertText", false, paragraphs[0] ?? "");
        this.commitDocChanges(doc, { forceNewGroup: true });
        return;
      }

      const activeRange = sel.getRangeAt(0);
      activeRange.deleteContents();
      let block: Node | null = activeRange.startContainer;
      while (block && block.parentNode !== doc) block = block.parentNode;

      if (!(block instanceof HTMLElement) || block.matches(ISLAND_SELECTOR)) {
        document.execCommand("insertText", false, paragraphs.join(" "));
        this.commitDocChanges(doc, { forceNewGroup: true });
        return;
      }

      const tailRange = document.createRange();
      tailRange.setStart(activeRange.startContainer, activeRange.startOffset);
      tailRange.setEnd(block, block.childNodes.length);
      const tailFrag = tailRange.extractContents();

      block.appendChild(document.createTextNode(paragraphs[0]));
      const srcAttr = block.getAttribute("data-edit-src");
      const slotAttr = block.getAttribute("data-edit-slot");
      let lastNode: HTMLElement = block;

      for (let i = 1; i < paragraphs.length; i++) {
        const p = document.createElement("p");
        if (srcAttr) p.setAttribute("data-edit-src", srcAttr);
        if (slotAttr) p.setAttribute("data-edit-slot", slotAttr);
        p.textContent = paragraphs[i];
        lastNode.insertAdjacentElement("afterend", p);
        lastNode = p;
      }

      const endCaret = lastNode.textContent?.length ?? 0;
      if (tailFrag.textContent?.length) lastNode.appendChild(tailFrag);
      setOffsetWithin(lastNode, endCaret);
      this.commitDocChanges(doc, { forceNewGroup: true });
    }
  }

  private findField(el: HTMLElement | null): FieldInfo | null {
    const match = el?.closest<HTMLElement>("[data-edit-field]");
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
          if (field.trailingNbsp && field.el.textContent?.endsWith(field.trailingNbsp)) {
            field.el.textContent = field.el.textContent.slice(0, -field.trailingNbsp.length);
          }
          const c = captureBlockCaret(field.el, false);
          if (c) this.activeBeforeCaret.set(field.el, c);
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
            field.el.textContent = normalizeSingleLine(field.el.textContent ?? "") + field.trailingNbsp;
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

        const field = this.findField(target);
        if (field) {
          if (mod && key === "a") {
            event.preventDefault();
            selectAllIn(field.el);
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            field.el.blur();
            return;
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
        if (!target || this.findField(target)) return;
        const doc = target.closest<HTMLElement>("[data-edit-doc]");
        if (!doc) return;

        if (event.inputType.startsWith("delete") || event.inputType === "insertText" || event.inputType === "insertParagraph") {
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
        if (!target) return;
        const isBoundaryBurst =
          this.lastInputType === "insertParagraph" ||
          this.lastInputType === "insertFromPaste" ||
          (event as InputEvent).data === " ";

        const field = this.findField(target);
        if (field) {
          this.commitFieldChange(field, { forceNewGroup: isBoundaryBurst });
          return;
        }
        const doc = target.closest<HTMLElement>("[data-edit-doc]");
        if (doc) this.commitDocChanges(doc, { forceNewGroup: isBoundaryBurst });
      },
      { capture: true },
    );

    listen("paste", (event: ClipboardEvent) => this.handlePaste(event), { capture: true });
  }
}
