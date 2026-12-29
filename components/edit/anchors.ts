// Anchor creation, re-anchoring (block -> quote+prefix/suffix -> CSS path -> top),
// and non-overlapping margin card layout.
// Pure algorithms have zero browser globals so they run in Node tests.

import type { Anchor, BlockRef, Comment, ElementAnchor, TextAnchor } from "./api";

function isNonContentEditUi(el: Element | null | undefined): boolean {
  if (!el || !el.closest("[data-edit-ui]")) return false;
  if (el.closest("[data-edit-abbr-editor], .edit-notes-item")) return false;
  return true;
}

export const MAX_QUOTE_CHARS = 2000;
export const CONTEXT_CHARS = 60;

export interface TextMatch {
  start: number;
  end: number;
}

export interface CardLayoutInput {
  id: string;
  desiredTop: number;
  height: number;
}

export function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen);
}

export function extractContext(
  fullText: string,
  start: number,
  end: number,
  maxQuote = MAX_QUOTE_CHARS,
  ctxLen = CONTEXT_CHARS,
): { quote: string; prefix: string; suffix: string } {
  const safeStart = Math.max(0, Math.min(start, fullText.length));
  const safeEnd = Math.max(safeStart, Math.min(end, fullText.length));
  const quote = truncateText(fullText.slice(safeStart, safeEnd), maxQuote);
  const prefix = fullText.slice(Math.max(0, safeStart - ctxLen), safeStart);
  const suffix = fullText.slice(safeEnd, Math.min(fullText.length, safeEnd + ctxLen));
  return { quote, prefix, suffix };
}

function scoreContextMatch(
  haystack: string,
  start: number,
  end: number,
  prefix: string,
  suffix: string,
): number {
  let score = 0;
  if (prefix) {
    const before = haystack.slice(Math.max(0, start - prefix.length), start);
    let matched = 0;
    while (
      matched < before.length &&
      matched < prefix.length &&
      before[before.length - 1 - matched] === prefix[prefix.length - 1 - matched]
    ) {
      matched++;
    }
    score += matched * 2;
  }
  if (suffix) {
    const after = haystack.slice(end, Math.min(haystack.length, end + suffix.length));
    let matched = 0;
    while (matched < after.length && matched < suffix.length && after[matched] === suffix[matched]) {
      matched++;
    }
    score += matched * 2;
  }
  return score;
}

function collapseWhitespaceWithMap(raw: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  let inSpace = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      if (!inSpace && text.length > 0) {
        text += " ";
        map.push(i);
        inSpace = true;
      }
    } else {
      text += ch;
      map.push(i);
      inSpace = false;
    }
  }
  if (text.endsWith(" ")) {
    text = text.slice(0, -1);
    map.pop();
  }
  return { text, map };
}

// Find quote inside haystack, disambiguating multiple matches with prefix/suffix.
// Falls back to whitespace-normalized matching if exact match fails.
export function findQuoteInText(
  haystack: string,
  quote: string,
  prefix = "",
  suffix = "",
): TextMatch | null {
  if (!haystack || !quote) return null;

  const exactHits: number[] = [];
  let from = 0;
  while (true) {
    const idx = haystack.indexOf(quote, from);
    if (idx < 0) break;
    exactHits.push(idx);
    from = idx + 1;
  }

  if (exactHits.length === 1) {
    return { start: exactHits[0], end: exactHits[0] + quote.length };
  }
  if (exactHits.length > 1) {
    let bestIdx = exactHits[0];
    let bestScore = -1;
    for (const idx of exactHits) {
      const s = scoreContextMatch(haystack, idx, idx + quote.length, prefix, suffix);
      if (s > bestScore) {
        bestScore = s;
        bestIdx = idx;
      }
    }
    return { start: bestIdx, end: bestIdx + quote.length };
  }

  // Fallback: whitespace-normalized match.
  const normQuote = quote.replace(/\s+/g, " ").trim();
  if (!normQuote) return null;
  const normHay = collapseWhitespaceWithMap(haystack);
  const normPrefix = prefix.replace(/\s+/g, " ").trim();
  const normSuffix = suffix.replace(/\s+/g, " ").trim();

  const normHits: number[] = [];
  from = 0;
  while (true) {
    const idx = normHay.text.indexOf(normQuote, from);
    if (idx < 0) break;
    normHits.push(idx);
    from = idx + 1;
  }
  if (normHits.length === 0) return null;

  let bestNorm = normHits[0];
  let bestScore = -1;
  for (const idx of normHits) {
    const s = scoreContextMatch(normHay.text, idx, idx + normQuote.length, normPrefix, normSuffix);
    if (s > bestScore) {
      bestScore = s;
      bestNorm = idx;
    }
  }

  const origStart = normHay.map[bestNorm];
  const lastNormIdx = bestNorm + normQuote.length - 1;
  const origEnd = (normHay.map[lastNormIdx] ?? origStart) + 1;
  return { start: origStart, end: Math.min(haystack.length, origEnd) };
}

// Lay out margin cards vertically so they never overlap.
// Cards are pushed down in order; the focused card keeps its desired position when possible.
export function layoutMarginCards(
  items: readonly CardLayoutInput[],
  opts?: { gap?: number; minTop?: number; focusedId?: string | null },
): Map<string, number> {
  const gap = opts?.gap ?? 10;
  const minTop = opts?.minTop ?? 16;
  const focusedId = opts?.focusedId ?? null;

  const sorted = [...items].sort((a, b) => a.desiredTop - b.desiredTop);
  const result = new Map<string, number>();
  if (sorted.length === 0) return result;

  const tops = new Array<number>(sorted.length);
  const focusIdx = focusedId ? sorted.findIndex((it) => it.id === focusedId) : -1;

  if (focusIdx < 0) {
    for (let i = 0; i < sorted.length; i++) {
      const prevBottom = i > 0 ? tops[i - 1] + sorted[i - 1].height + gap : minTop;
      tops[i] = Math.max(minTop, sorted[i].desiredTop, prevBottom);
    }
  } else {
    tops[focusIdx] = Math.max(minTop, sorted[focusIdx].desiredTop);

    // Push items above the focused card upward if they would collide with it.
    for (let i = focusIdx - 1; i >= 0; i--) {
      const maxTop = tops[i + 1] - sorted[i].height - gap;
      tops[i] = Math.min(sorted[i].desiredTop, maxTop);
    }

    // If pushing upward violated minTop, clamp from minTop downward so zero overlap still holds.
    if (tops[0] < minTop) {
      tops[0] = minTop;
      for (let i = 1; i <= focusIdx; i++) {
        tops[i] = Math.max(tops[i], tops[i - 1] + sorted[i - 1].height + gap);
      }
    }

    // Push items below the focused card downward in order.
    for (let i = focusIdx + 1; i < sorted.length; i++) {
      const prevBottom = tops[i - 1] + sorted[i - 1].height + gap;
      tops[i] = Math.max(minTop, sorted[i].desiredTop, prevBottom);
    }
  }

  for (let i = 0; i < sorted.length; i++) {
    result.set(sorted[i].id, Math.round(tops[i]));
  }
  return result;
}

// Verify that a candidate block found via BlockRef actually still holds the stored quote/text
// (prevents attaching to the wrong paragraph after source text is inserted above).
export function doesCandidateBlockMatchAnchor(
  anchor: Anchor,
  candidateText: string,
  candidateTag = "",
): boolean {
  if (anchor.kind === "text") {
    if (!anchor.quote.trim()) return false;
    return findQuoteInText(candidateText, anchor.quote, anchor.prefix, anchor.suffix) !== null;
  }
  const expectedText = anchor.text.trim();
  if (expectedText) {
    return findQuoteInText(candidateText, expectedText) !== null;
  }
  return !anchor.tag || candidateTag.toLowerCase() === anchor.tag.toLowerCase();
}

// ---------- Browser DOM helpers below ----------

const TEXT_BLOCK_SELECTOR =
  "p, li, h1, h2, h3, h4, h5, h6, figcaption, .case-caption, blockquote, pre, td, th, [data-edit-field], [data-edit-abbr-editor]";

function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);
}

function isUniqueSelector(sel: string, el: Element): boolean {
  try {
    const matches = document.querySelectorAll(sel);
    return matches.length === 1 && matches[0] === el;
  } catch {
    return false;
  }
}

export function buildCssPath(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;

  while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
    if (cur.id) {
      const idSel = `#${cssEscape(cur.id)}`;
      if (isUniqueSelector(idSel, cur)) {
        parts.unshift(idSel);
        break;
      }
    }

    const ink = cur.getAttribute("data-ink");
    if (ink) {
      const inkSel = `[data-ink="${cssEscape(ink)}"]`;
      if (isUniqueSelector(inkSel, cur)) {
        parts.unshift(inkSel);
        break;
      }
    }

    const editField = cur.getAttribute("data-edit-field");
    if (editField) {
      const fieldSel = `[data-edit-field="${cssEscape(editField)}"]`;
      if (isUniqueSelector(fieldSel, cur)) {
        parts.unshift(fieldSel);
        break;
      }
    }

    const editSrc = cur.getAttribute("data-edit-src");
    if (editSrc) {
      const srcSel = `[data-edit-src="${cssEscape(editSrc)}"]`;
      if (isUniqueSelector(srcSel, cur)) {
        parts.unshift(srcSel);
        break;
      }
    }

    const tag = cur.tagName.toLowerCase();
    if (tag === "body" || tag === "main" || tag === "footer") {
      if (isUniqueSelector(tag, cur)) {
        parts.unshift(tag);
        break;
      }
    }

    const parent: HTMLElement | null = cur.parentElement;
    if (!parent) {
      parts.unshift(tag);
      break;
    }

    const sameTagSiblings = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
    if (sameTagSiblings.length === 1) {
      parts.unshift(tag);
    } else {
      const idx = sameTagSiblings.indexOf(cur) + 1;
      parts.unshift(`${tag}:nth-of-type(${idx})`);
    }
    cur = parent;
  }

  return parts.join(" > ");
}

export function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();

  if (el.hasAttribute("data-print-poster") || el.hasAttribute("data-glyph-poster")) {
    const link = el.closest("a");
    const title = link?.querySelector("h3")?.textContent?.trim();
    return title ? `Poster: ${title}` : "Poster";
  }

  if (el.classList.contains("case-image") || tag === "img") {
    const img = tag === "img" ? (el as HTMLImageElement) : el.querySelector("img");
    const alt = img?.getAttribute("alt")?.trim();
    return alt ? `Image: ${truncateText(alt, 48)}` : "Image";
  }

  if (el.classList.contains("case-video") || tag === "video") {
    return "Video";
  }

  if (el.classList.contains("case-caption") || tag === "figcaption") {
    return "Caption";
  }

  if (el.classList.contains("case-rule") || tag === "hr") {
    return "Divider";
  }

  if (el.classList.contains("rf-chart")) return "Chart";
  if (el.classList.contains("cf-flow")) return "Diagram";
  if (tag === "table") return "Table";

  if (/^h[1-6]$/.test(tag)) return "Heading";
  if (tag === "p") return "Paragraph";
  if (tag === "li") return "List item";
  if (tag === "blockquote") return "Quote";
  if (tag === "pre") return "Code block";
  if (tag === "button" || el.getAttribute("role") === "button") return "Button";
  if (tag === "a") return "Link";
  if (tag === "label") return "Label";

  return tag.charAt(0).toUpperCase() + tag.slice(1);
}

function getElementSummaryText(el: Element): string {
  if (el.hasAttribute("data-print-poster") || el.hasAttribute("data-glyph-poster")) {
    const link = el.closest("a");
    const title = link?.querySelector("h3")?.textContent?.trim() ?? "";
    const sub = link?.querySelector("p")?.textContent?.trim() ?? "";
    return truncateText([title, sub].filter(Boolean).join(" — "), MAX_QUOTE_CHARS);
  }
  if (el.classList.contains("case-image") || el.tagName.toLowerCase() === "img") {
    const img = el.tagName.toLowerCase() === "img" ? el : el.querySelector("img");
    const alt = img?.getAttribute("alt")?.trim() ?? "";
    const figCap = el.closest("figure")?.querySelector(".case-caption, figcaption")?.textContent?.trim() ?? "";
    return truncateText(alt || figCap, MAX_QUOTE_CHARS);
  }
  return truncateText((el.textContent ?? "").replace(/\s+/g, " ").trim(), MAX_QUOTE_CHARS);
}

function getTextOffsetInRoot(root: Node, targetNode: Node, targetOffset: number): number | null {
  if (!root.contains(targetNode)) return null;
  try {
    const r = document.createRange();
    r.selectNodeContents(root);
    r.setEnd(targetNode, targetOffset);
    return r.toString().length;
  } catch {
    return null;
  }
}

export function rangeFromTextOffsets(root: Node, start: number, end: number): Range | null {
  if (start < 0 || end < start) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;

  let cur = walker.nextNode() as Text | null;
  while (cur) {
    const len = cur.nodeValue?.length ?? 0;
    if (!startNode && pos + len >= start) {
      startNode = cur;
      startOffset = Math.max(0, start - pos);
    }
    if (startNode && pos + len >= end) {
      endNode = cur;
      endOffset = Math.max(0, end - pos);
      break;
    }
    pos += len;
    cur = walker.nextNode() as Text | null;
  }

  if (!startNode || !endNode) return null;
  try {
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
  } catch {
    return null;
  }
}

function findIntersectedTextBlocks(range: Range): HTMLElement[] {
  const common = range.commonAncestorContainer;
  const rootEl = common.nodeType === 1 ? (common as Element) : common.parentElement;
  if (!rootEl) return [];

  const closestBlock = rootEl.closest<HTMLElement>(TEXT_BLOCK_SELECTOR);
  if (closestBlock && !isNonContentEditUi(closestBlock)) {
    return [closestBlock];
  }

  const candidates = Array.from(rootEl.querySelectorAll<HTMLElement>(TEXT_BLOCK_SELECTOR)).filter(
    (el) => !isNonContentEditUi(el) && range.intersectsNode(el),
  );

  // Keep leaf blocks (e.g. if a blockquote contains p's, keep the p's).
  const leaf = candidates.filter((el) => !candidates.some((other) => other !== el && el.contains(other)));
  if (leaf.length > 0) return leaf;

  return rootEl instanceof HTMLElement && !isNonContentEditUi(rootEl) ? [rootEl] : [];
}

export function buildTextAnchors(
  range: Range,
  getBlockRef: (el: HTMLElement) => BlockRef | undefined,
): { anchors: TextAnchor[]; top: number; firstEl: HTMLElement | null } {
  const blocks = findIntersectedTextBlocks(range);
  const anchors: TextAnchor[] = [];
  let firstEl: HTMLElement | null = null;

  for (const block of blocks) {
    const blockRange = document.createRange();
    blockRange.selectNodeContents(block);

    const clipped = document.createRange();
    if (range.compareBoundaryPoints(Range.START_TO_START, blockRange) > 0) {
      clipped.setStart(range.startContainer, range.startOffset);
    } else {
      clipped.setStart(blockRange.startContainer, blockRange.startOffset);
    }
    if (range.compareBoundaryPoints(Range.END_TO_END, blockRange) < 0) {
      clipped.setEnd(range.endContainer, range.endOffset);
    } else {
      clipped.setEnd(blockRange.endContainer, blockRange.endOffset);
    }

    const rawSelected = clipped.toString();
    if (!rawSelected.trim()) continue;

    const fullText = blockRange.toString();
    const startOff = getTextOffsetInRoot(block, clipped.startContainer, clipped.startOffset) ?? 0;
    const endOff = getTextOffsetInRoot(block, clipped.endContainer, clipped.endOffset) ?? startOff + rawSelected.length;

    // Trim leading/trailing pure whitespace offsets so quote matching stays tight.
    const leadWs = /^(\s*)/.exec(rawSelected)?.[1].length ?? 0;
    const trailWs = /(\s*)$/.exec(rawSelected)?.[1].length ?? 0;
    const tightStart = Math.min(endOff, startOff + leadWs);
    const tightEnd = Math.max(tightStart, endOff - trailWs);

    const { quote, prefix, suffix } = extractContext(fullText, tightStart, tightEnd);
    if (!quote.trim()) continue;

    if (!firstEl) firstEl = block;
    const ref = getBlockRef(block);
    anchors.push({
      kind: "text",
      quote,
      prefix,
      suffix,
      path: buildCssPath(block),
      ...(ref ? { block: ref } : {}),
    });
  }

  const rect = range.getBoundingClientRect();
  const fallbackRect = firstEl?.getBoundingClientRect();
  const topPx = (rect.height > 0 ? rect.top : fallbackRect?.top ?? 0) + window.scrollY;
  return { anchors, top: Math.round(topPx), firstEl };
}

export function buildElementAnchors(
  elements: HTMLElement[],
  getBlockRef: (el: HTMLElement) => BlockRef | undefined,
): { anchors: ElementAnchor[]; top: number; firstEl: HTMLElement | null } {
  const anchors: ElementAnchor[] = [];
  let minTop = Number.POSITIVE_INFINITY;
  let firstEl: HTMLElement | null = null;

  for (const el of elements) {
    if (!el.isConnected) continue;
    const rect = el.getBoundingClientRect();
    const docTop = rect.top + window.scrollY;
    if (docTop < minTop) {
      minTop = docTop;
      firstEl = el;
    }
    const ref = getBlockRef(el);
    anchors.push({
      kind: "element",
      tag: el.tagName.toLowerCase(),
      label: describeElement(el),
      text: getElementSummaryText(el),
      path: buildCssPath(el),
      ...(ref ? { block: ref } : {}),
    });
  }

  return {
    anchors,
    top: Number.isFinite(minTop) ? Math.round(minTop) : 0,
    firstEl,
  };
}

function isRenderedAndVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return false;
  if (el.closest(".case-carousel-slide.is-inactive, .ink-parked, [aria-hidden='true']")) return false;
  let cur: HTMLElement | null = el;
  while (cur && cur !== document.body) {
    const style = window.getComputedStyle(cur);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) < 0.05) {
      return false;
    }
    if ((style.overflow === "hidden" || style.overflowY === "hidden") && cur.getBoundingClientRect().height < 2) {
      return false;
    }
    cur = cur.parentElement;
  }
  return true;
}

export interface ResolvedAnchor {
  range?: Range;
  element?: HTMLElement;
  top: number;
}

function findQuoteRangeInElement(el: HTMLElement, quote: string, prefix: string, suffix: string): Range | null {
  const fullText = el.textContent ?? "";
  const match = findQuoteInText(fullText, quote, prefix, suffix);
  if (!match) return null;
  return rangeFromTextOffsets(el, match.start, match.end);
}

function searchQuoteAcrossDocument(quote: string, prefix: string, suffix: string): { range: Range; element: HTMLElement } | null {
  const blocks = Array.from(document.querySelectorAll<HTMLElement>(TEXT_BLOCK_SELECTOR)).filter(
    (el) => !isNonContentEditUi(el) && isRenderedAndVisible(el),
  );
  // Prefer leaf blocks so we don't duplicate ancestor + child searches.
  const leaf = blocks.filter((el) => !blocks.some((other) => other !== el && el.contains(other)));

  let best: { range: Range; element: HTMLElement; score: number } | null = null;
  for (const blk of leaf) {
    const text = blk.textContent ?? "";
    const m = findQuoteInText(text, quote, prefix, suffix);
    if (!m) continue;
    const score = scoreContextMatch(text, m.start, m.end, prefix, suffix);
    if (!best || score > best.score) {
      const range = rangeFromTextOffsets(blk, m.start, m.end);
      if (range) best = { range, element: blk, score };
    }
  }
  return best ? { range: best.range, element: best.element } : null;
}

function expandOwnedBlockCandidates(blkEl: HTMLElement): HTMLElement[] {
  const owner = blkEl.getAttribute("data-edit-field-owner");
  if (owner && blkEl.parentElement) {
    const owned = Array.from(blkEl.parentElement.children).filter(
      (c): c is HTMLElement => c instanceof HTMLElement && c.getAttribute("data-edit-field-owner") === owner,
    );
    if (owned.length > 0) return owned;
  }
  const src = blkEl.getAttribute("data-edit-src");
  if (src && blkEl.parentElement) {
    const siblings = Array.from(blkEl.parentElement.children).filter(
      (c): c is HTMLElement => c instanceof HTMLElement && c.getAttribute("data-edit-src") === src,
    );
    if (siblings.length > 0) return siblings;
  }
  return [blkEl];
}

// Re-anchor following strict priority: block record (only when stored quote/text matches) -> quote with prefix/suffix -> CSS path -> null (fallback to top).
export function resolveAnchor(
  anchor: Anchor,
  findBlockByRef: (ref: BlockRef) => HTMLElement | null,
): ResolvedAnchor | null {
  // 1. Block record — accept only if the block (or one of its Return-added sibling blocks) still contains the stored quote/text.
  if (anchor.block) {
    const firstBlk = findBlockByRef(anchor.block);
    if (firstBlk) {
      for (const blkEl of expandOwnedBlockCandidates(firstBlk)) {
        if (!isRenderedAndVisible(blkEl)) continue;
        if (anchor.kind === "text") {
          if (doesCandidateBlockMatchAnchor(anchor, blkEl.textContent ?? "", blkEl.tagName)) {
            const range = findQuoteRangeInElement(blkEl, anchor.quote, anchor.prefix, anchor.suffix);
            if (range) {
              const r = range.getBoundingClientRect();
              if (r.height > 0 || r.width > 0) {
                return { range, element: blkEl, top: Math.round(r.top + window.scrollY) };
              }
            }
            return { element: blkEl, top: Math.round(blkEl.getBoundingClientRect().top + window.scrollY) };
          }
        } else if (doesCandidateBlockMatchAnchor(anchor, getElementSummaryText(blkEl), blkEl.tagName)) {
          return { element: blkEl, top: Math.round(blkEl.getBoundingClientRect().top + window.scrollY) };
        }
      }
    }
  }

  // 2. Quote with prefix/suffix
  if (anchor.kind === "text" && anchor.quote) {
    const found = searchQuoteAcrossDocument(anchor.quote, anchor.prefix, anchor.suffix);
    if (found) {
      const r = found.range.getBoundingClientRect();
      return {
        range: found.range,
        element: found.element,
        top: Math.round((r.height > 0 ? r.top : found.element.getBoundingClientRect().top) + window.scrollY),
      };
    }
  } else if (anchor.kind === "element" && anchor.text) {
    const tagSel = anchor.tag || "*";
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(tagSel)).filter(
      (el) => !isNonContentEditUi(el) && isRenderedAndVisible(el),
    );
    const targetNorm = anchor.text.replace(/\s+/g, " ").trim();
    const matched = candidates.filter((el) => getElementSummaryText(el) === targetNorm);
    if (matched.length === 1) {
      return { element: matched[0], top: Math.round(matched[0].getBoundingClientRect().top + window.scrollY) };
    }
  }

  // 3. CSS path
  if (anchor.path) {
    try {
      const el = document.querySelector<HTMLElement>(anchor.path);
      if (el && !isNonContentEditUi(el) && isRenderedAndVisible(el)) {
        if (anchor.kind === "text") {
          const range = findQuoteRangeInElement(el, anchor.quote, anchor.prefix, anchor.suffix);
          if (range) {
            const r = range.getBoundingClientRect();
            return {
              range,
              element: el,
              top: Math.round((r.height > 0 ? r.top : el.getBoundingClientRect().top) + window.scrollY),
            };
          }
        }
        return { element: el, top: Math.round(el.getBoundingClientRect().top + window.scrollY) };
      }
    } catch {
      // Invalid selector; fall through to top.
    }
  }

  return null;
}

export interface ResolvedCommentAnchorSet {
  matched: boolean;
  top: number;
  ranges: Range[];
  elements: HTMLElement[];
}

export function resolveCommentAnchors(
  comment: Comment,
  findBlockByRef: (ref: BlockRef) => HTMLElement | null,
): ResolvedCommentAnchorSet {
  const ranges: Range[] = [];
  const elements: HTMLElement[] = [];
  let minTop = Number.POSITIVE_INFINITY;

  for (const anchor of comment.anchors) {
    const res = resolveAnchor(anchor, findBlockByRef);
    if (!res) continue;
    if (res.top < minTop) minTop = res.top;
    if (res.range) {
      ranges.push(res.range);
    } else if (res.element) {
      elements.push(res.element);
    }
  }

  if (ranges.length === 0 && elements.length === 0) {
    return { matched: false, top: Math.max(16, Math.round(comment.top)), ranges: [], elements: [] };
  }

  return {
    matched: true,
    top: Number.isFinite(minTop) ? minTop : Math.max(16, Math.round(comment.top)),
    ranges,
    elements,
  };
}
