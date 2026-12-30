// Shared types and markdown/HTML round-trip utilities for the editable portfolio mirror.
// Pure functions with zero browser globals so they run in both browser and Node tests.

export type EditKind = "case-body" | "caption" | "text" | "abbr-title";
export type FieldBreakMode = "single" | "soft" | "gap" | "blocks";

export interface BlockCaret {
  blockIndex: number;
  offset: number;
}

export interface RevealState {
  subPage?: "intro" | "resume" | "contact";
  phraseIndex?: number;
  carouselKey?: string;
  carouselIndex?: number;
  segmentedKey?: string;
  segmentedIndex?: number;
  captionView?: "desktop" | "mobile";
  disclosureKey?: string;
  abbrKey?: string;
  printerNotesOpen?: boolean;
}

export interface EditRecord {
  label?: string;
  id: string;
  page: string;
  kind: EditKind;
  original: string;
  value: string;
  source: string;
  commit: string;
  updatedAt: number;
  deleted?: boolean;
  reason?: "applied-upstream" | "dismissed";
  restoration?: Record<string, unknown>;
  slug?: string;
  start?: number;
  end?: number;
  captionSlot?: "desktop" | "mobile";
  abbrText?: string;
}

export interface EditsFile {
  version: 1;
  edits: Record<string, EditRecord>;
}

export function editStorageKey(page: string, id: string): string {
  return `${page}::${id}`;
}

export function normalizePlainText(text: string, keepAuthorNbsp = false): string {
  const lf = text.replace(/\r\n?/g, "\n");
  return keepAuthorNbsp ? lf : lf.replace(/\u00a0/g, " ");
}

export function normalizeSingleLine(text: string, keepAuthorNbsp = false): string {
  return normalizePlainText(text, keepAuthorNbsp).replace(/[ \t\n]+/g, " ").trim();
}

export function normalizeMultiLine(text: string, mode: FieldBreakMode, keepAuthorNbsp = false): string {
  if (mode === "single") return normalizeSingleLine(text, keepAuthorNbsp);
  return normalizePlainText(text, keepAuthorNbsp)
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n");
}

export function parseEditSrc(src: string | null | undefined): { slug: string; start: number; end: number } | null {
  if (!src) return null;
  const match = /^([a-z0-9-]+):(\d+):(\d+)$/i.exec(src.trim());
  if (!match) return null;
  const start = Number(match[2]);
  const end = Number(match[3]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return { slug: match[1], start, end };
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;")
    .replace(/\n/g, "&#10;");
}

function unescapeAttr(value: string): string {
  return value.replace(/&(?:amp|quot|lt|gt|#0*10|#x0*a|#0*13|#x0*d);/gi, (entity) => {
    const lower = entity.toLowerCase();
    if (lower === "&amp;") return "&";
    if (lower === "&quot;") return '"';
    if (lower === "&lt;") return "<";
    if (lower === "&gt;") return ">";
    if (lower.startsWith("&#") && (lower.endsWith("10;") || lower.endsWith("a;"))) return "\n";
    if (lower.startsWith("&#") && (lower.endsWith("13;") || lower.endsWith("d;"))) return "\r";
    return entity;
  });
}

// Escape literally typed <br> / <br/> / <br /> (and pre-existing &lt;br&gt; chains) in
// markdown text nodes so they never turn into real line breaks on load or publish.
function escapeLiteralBrInText(text: string): string {
  return text
    .replace(/&(?=(?:amp;)*lt;br\s*\/?&gt;)/gi, "&amp;")
    .replace(/<(br\s*\/?)>/gi, "&lt;$1&gt;");
}

export interface DomLikeNode {
  nodeType: number; // 1 = Element, 3 = Text
  nodeName?: string;
  tagName?: string;
  textContent: string | null;
  childNodes: ArrayLike<DomLikeNode>;
  getAttribute?(name: string): string | null;
  classList?: { contains(cls: string): boolean };
}

function tagOf(node: DomLikeNode): string {
  return (node.tagName || node.nodeName || "").toLowerCase();
}

function hasClass(node: DomLikeNode, cls: string): boolean {
  if (node.classList) return node.classList.contains(cls);
  const raw = node.getAttribute?.("class") ?? "";
  return raw.split(/\s+/).includes(cls);
}

// Move leading/trailing spaces and <br> tags outside inline markdown markers (**bold**, *italic*, [link](href)).
function wrapInlineWithMovedSpaces(
  outSoFar: string,
  inner: string,
  wrap: (core: string) => string,
): string {
  if (!inner) return "";
  const lead = /^((?:\s|<br>)*)/.exec(inner)?.[1] ?? "";
  const trail = /((?:\s|<br>)*)$/.exec(inner)?.[1] ?? "";
  const core = inner.slice(lead.length, inner.length - trail.length);
  if (!core) return inner;
  const cleanLead = outSoFar.endsWith(" ") && lead.startsWith(" ") ? lead.slice(1) : lead;
  return `${cleanLead}${wrap(core)}${trail}`;
}

function hasSentinelBr(node: DomLikeNode): boolean {
  if (node.nodeType === 1) {
    if (tagOf(node) === "br" && node.getAttribute?.("data-edit-sentinel") != null) return true;
    for (let i = 0; i < node.childNodes.length; i++) {
      if (hasSentinelBr(node.childNodes[i])) return true;
    }
  }
  return false;
}

function finalizeBlockInline(raw: string, hadSentinel: boolean): string {
  const cleaned = raw.replace(/[ \t]*<br>[ \t]*/g, "<br>").replace(/[ \t]+\n/g, "\n").trim();
  if (!hadSentinel && cleaned.endsWith("<br>")) {
    return cleaned.slice(0, -4).trimEnd();
  }
  return cleaned;
}

export function fieldDomToText(el: DomLikeNode, mode: FieldBreakMode, keepAuthorNbsp = false): string {
  let out = "";
  const walk = (nodes: ArrayLike<DomLikeNode>) => {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.nodeType === 3) {
        out += normalizePlainText(node.textContent ?? "", keepAuthorNbsp);
        continue;
      }
      if (node.nodeType !== 1) continue;
      const tag = tagOf(node);
      if (tag === "br") {
        if (node.getAttribute?.("data-edit-sentinel") != null) continue;
        out += "\n";
        continue;
      }
      if ((tag === "div" || tag === "p") && out.length > 0 && !out.endsWith("\n")) {
        out += "\n";
      }
      walk(node.childNodes);
    }
  };
  walk(el.childNodes);
  const normalized = normalizeMultiLine(out, mode, keepAuthorNbsp);
  // A bare browser-inserted <br> inside an otherwise empty block (e.g. after select-all + Backspace)
  // has no sentinel and represents an empty field, not a literal "\n" line break.
  if (mode !== "single" && normalized === "\n" && !hasSentinelBr(el)) {
    return "";
  }
  return normalized;
}

export function inlineNodesToMarkdown(nodes: ArrayLike<DomLikeNode>, keepAuthorNbsp = false): string {
  let out = "";
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.nodeType === 3) {
      const raw = node.textContent ?? "";
      const cleaned = keepAuthorNbsp ? raw : raw.replace(/\u00a0/g, " ");
      out += escapeLiteralBrInText(cleaned);
      continue;
    }
    if (node.nodeType !== 1) continue;
    const tag = tagOf(node);
    if (tag === "br") {
      if (node.getAttribute?.("data-edit-sentinel") != null) continue;
      out += "<br>";
      continue;
    }
    if (tag === "strong" || tag === "b") {
      const inner = inlineNodesToMarkdown(node.childNodes, keepAuthorNbsp);
      out += wrapInlineWithMovedSpaces(out, inner, (c) => `**${c}**`);
      continue;
    }
    if (tag === "em" || tag === "i") {
      const inner = inlineNodesToMarkdown(node.childNodes, keepAuthorNbsp);
      out += wrapInlineWithMovedSpaces(out, inner, (c) => `*${c}*`);
      continue;
    }
    if (tag === "code") {
      const text = normalizePlainText(node.textContent ?? "", keepAuthorNbsp);
      if (text) out += `\`${text}\``;
      continue;
    }
    if (tag === "a") {
      const href = node.getAttribute?.("href") ?? "";
      const inner = inlineNodesToMarkdown(node.childNodes, keepAuthorNbsp);
      out += href ? wrapInlineWithMovedSpaces(out, inner, (c) => `[${c}](${href})`) : inner;
      continue;
    }
    if (tag === "abbr" || node.getAttribute?.("data-edit-abbr-title") != null) {
      const title = node.getAttribute?.("data-edit-abbr-title") ?? node.getAttribute?.("title") ?? "";
      const inner = inlineNodesToMarkdown(node.childNodes, keepAuthorNbsp);
      out += `<abbr title="${escapeAttr(title)}">${inner}</abbr>`;
      continue;
    }
    out += inlineNodesToMarkdown(node.childNodes, keepAuthorNbsp);
  }
  return out;
}

export function blockElementToMarkdown(el: DomLikeNode, keepAuthorNbsp = false): string {
  const tag = tagOf(el);
  if (tag === "hr") return "---";

  if (/^h[1-6]$/.test(tag)) {
    const prefix = "#".repeat(Number(tag[1]));
    const hadSentinel = hasSentinelBr(el);
    if (hasClass(el, "split-heading")) {
      let titlePart = "";
      let detailPart = "";
      let detailSentinel = false;
      for (let i = 0; i < el.childNodes.length; i++) {
        const child = el.childNodes[i];
        if (child.nodeType === 1 && hasClass(child, "split-heading-detail")) {
          detailSentinel = detailSentinel || hasSentinelBr(child);
          detailPart += inlineNodesToMarkdown(child.childNodes, keepAuthorNbsp);
        } else {
          titlePart += inlineNodesToMarkdown([child], keepAuthorNbsp);
        }
      }
      const cleanTitle = finalizeBlockInline(titlePart.replace(/[ \t\r\n]+/g, " "), hadSentinel);
      const cleanDetail = finalizeBlockInline(detailPart.replace(/[ \t\r\n]+/g, " "), detailSentinel);
      return cleanDetail ? `${prefix} ${cleanTitle} - ${cleanDetail}` : `${prefix} ${cleanTitle}`;
    }
    const text = finalizeBlockInline(
      inlineNodesToMarkdown(el.childNodes, keepAuthorNbsp).replace(/[ \t\r\n]+/g, " "),
      hadSentinel,
    );
    return `${prefix} ${text}`;
  }

  if (tag === "ul" || tag === "ol") {
    const lines: string[] = [];
    let num = 1;
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i];
      if (child.nodeType !== 1 || tagOf(child) !== "li") continue;
      const itemText = finalizeBlockInline(
        inlineNodesToMarkdown(child.childNodes, keepAuthorNbsp).replace(/[ \t\r\n]+/g, " "),
        hasSentinelBr(child),
      );
      lines.push(tag === "ol" ? `${num++}. ${itemText}` : `- ${itemText}`);
    }
    return lines.join("\n");
  }

  if (tag === "blockquote") {
    const innerBlocks: string[] = [];
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i];
      if (child.nodeType === 1) innerBlocks.push(blockElementToMarkdown(child, keepAuthorNbsp));
      else if (child.nodeType === 3 && child.textContent?.trim()) innerBlocks.push(child.textContent.trim());
    }
    return innerBlocks
      .join("\n\n")
      .split("\n")
      .map((line) => (line ? `> ${line}` : ">"))
      .join("\n");
  }

  if (tag === "pre") {
    const code = normalizePlainText(el.textContent ?? "", keepAuthorNbsp).replace(/\n$/, "");
    return `\`\`\`\n${code}\n\`\`\``;
  }

  return finalizeBlockInline(inlineNodesToMarkdown(el.childNodes, keepAuthorNbsp), hasSentinelBr(el));
}

export function blocksToMarkdown(elements: DomLikeNode[], keepAuthorNbsp = false): string {
  const parts: string[] = [];
  for (const el of elements) {
    const md = blockElementToMarkdown(el, keepAuthorNbsp);
    if (md.length > 0) parts.push(md);
  }
  return parts.join("\n\n");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function inlineMarkdownToHtml(src: string): string {
  let out = "";
  let i = 0;
  const n = src.length;

  while (i < n) {
    if (src[i] === "&") {
      const escapedChain = /^&amp;((?:amp;)*lt;br\s*\/?&gt;)/i.exec(src.slice(i));
      if (escapedChain) {
        out += `&amp;${escapedChain[1]}`;
        i += escapedChain[0].length;
        continue;
      }
      const literalBr = /^&lt;(br\s*\/?)&gt;/i.exec(src.slice(i));
      if (literalBr) {
        out += `&lt;${literalBr[1]}&gt;`;
        i += literalBr[0].length;
        continue;
      }
    }
    if (src[i] === "<") {
      const brMatch = /^<br\s*\/?>/i.exec(src.slice(i));
      if (brMatch) {
        out += "<br>";
        i += brMatch[0].length;
        continue;
      }
    }
    if (src.startsWith("<abbr ", i) || src.startsWith("<abbr>", i)) {
      const match = /^<abbr(?:\s+title="([^"]*)")?\s*>([\s\S]*?)<\/abbr>/i.exec(src.slice(i));
      if (match) {
        const title = unescapeAttr(match[1] ?? "");
        const inner = inlineMarkdownToHtml(match[2]);
        out += `<span data-edit-abbr-title="${escapeAttr(title)}" tabindex="0" class="underline underline-offset-4 decoration-(--underline-color-inline) decoration-1 opacity-100 hover:opacity-60 transition-all cursor-pointer">${inner}</span>`;
        i += match[0].length;
        continue;
      }
    }
    if (src[i] === "`") {
      const close = src.indexOf("`", i + 1);
      if (close > i + 1) {
        out += `<code>${escapeHtml(src.slice(i + 1, close))}</code>`;
        i = close + 1;
        continue;
      }
    }
    if (src[i] === "*" && src[i + 1] === "*") {
      const close = src.indexOf("**", i + 2);
      if (close > i + 2) {
        out += `<strong>${inlineMarkdownToHtml(src.slice(i + 2, close))}</strong>`;
        i = close + 2;
        continue;
      }
    }
    if (src[i] === "*" && src[i + 1] !== "*" && src[i + 1] !== " " && src[i + 1] !== undefined) {
      const close = src.indexOf("*", i + 1);
      if (close > i + 1 && src[close - 1] !== " ") {
        out += `<em>${inlineMarkdownToHtml(src.slice(i + 1, close))}</em>`;
        i = close + 1;
        continue;
      }
    }
    if (src[i] === "[") {
      const match = /^\[([^\]]+)\]\(([^)]+)\)/.exec(src.slice(i));
      if (match) {
        out += `<a href="${escapeAttr(match[2])}">${inlineMarkdownToHtml(match[1])}</a>`;
        i += match[0].length;
        continue;
      }
    }
    out += escapeHtml(src[i]);
    i++;
  }
  return out;
}

const SPLIT_HEADING_SEP = /\s+[-–—]\s+/;

export interface ParsedBlock {
  tag: "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "ul" | "ol" | "blockquote" | "pre" | "hr";
  html: string;
  splitHeading?: boolean;
}

export function markdownToBlocks(markdown: string, options?: { columns?: boolean }): ParsedBlock[] {
  const lines = normalizePlainText(markdown, true).split("\n");
  const blocks: ParsedBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    if (!lines[i].trim()) {
      i++;
      continue;
    }
    const line = lines[i];

    if (/^```/.test(line.trim())) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) codeLines.push(lines[i++]);
      if (i < lines.length) i++;
      blocks.push({ tag: "pre", html: `<code>${escapeHtml(codeLines.join("\n"))}</code>` });
      continue;
    }
    if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push({ tag: "hr", html: "" });
      i++;
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      const text = headingMatch[2].trim();
      const tag = `h${level}` as ParsedBlock["tag"];
      if (options?.columns && level === 2) {
        const sep = SPLIT_HEADING_SEP.exec(text);
        if (sep) {
          blocks.push({
            tag: "h2",
            splitHeading: true,
            html: `${inlineMarkdownToHtml(text.slice(0, sep.index))} <span class="split-heading-detail">${inlineMarkdownToHtml(text.slice(sep.index + sep[0].length))}</span>`,
          });
          i++;
          continue;
        }
      }
      blocks.push({ tag, html: inlineMarkdownToHtml(text) });
      i++;
      continue;
    }

    if (/^[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i])) items.push(lines[i++].replace(/^[-*+]\s+/, "").trim());
      blocks.push({ tag: "ul", html: items.map((item) => `<li>${inlineMarkdownToHtml(item)}</li>`).join("") });
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) items.push(lines[i++].replace(/^\d+\.\s+/, "").trim());
      blocks.push({ tag: "ol", html: items.map((item) => `<li>${inlineMarkdownToHtml(item)}</li>`).join("") });
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) quoteLines.push(lines[i++].replace(/^>\s?/, ""));
      const inner = markdownToBlocks(quoteLines.join("\n"), options)
        .map((b) => `<${b.tag}>${b.html}</${b.tag}>`)
        .join("");
      blocks.push({ tag: "blockquote", html: inner });
      continue;
    }

    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s?|```|(\*{3,}|-{3,}|_{3,})\s*$)/.test(lines[i])
    ) {
      paraLines.push(lines[i++]);
    }
    blocks.push({ tag: "p", html: inlineMarkdownToHtml(paraLines.join(" ").trim()) });
  }
  return blocks;
}

export function parseStageHeading(headingText: string, index: number): { label: string; subtitle: string } {
  const trimmed = headingText
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/&lt;(br\s*\/?)&gt;/gi, "<$1>")
    .replace(/\s+/g, " ")
    .trim();
  const colon = trimmed.indexOf(":");
  if (colon < 0) return { label: trimmed || `Step ${index + 1}`, subtitle: "" };
  return {
    label: trimmed.slice(0, colon).trim() || `Step ${index + 1}`,
    subtitle: trimmed.slice(colon + 1).trim(),
  };
}

// Pure DOM-editor helpers shared with domEditor.ts so every fix rule is directly unit-tested in Node.

export function isImeComposingKeyEvent(
  event: { isComposing?: boolean; keyCode?: number },
  composing: boolean,
): boolean {
  return Boolean(composing || event.isComposing || event.keyCode === 229);
}

export function shouldSkipFieldRegistration(
  el: { hasAttribute(name: string): boolean; closest(sel: string): unknown } | null,
  alreadyRegistered: boolean,
): boolean {
  if (!el || alreadyRegistered) return true;
  if (el.hasAttribute("data-edit-field-owner")) return true;
  if (el.closest("[data-edit-ui], [data-edit-ignore]")) return true;
  if (el.closest(".rf-flip-card, .rf-flip-colon, .case-video-time, .case-video-controls")) return true;
  return false;
}

export function isLinkOnlyParagraph(node: DomLikeNode): boolean {
  if (tagOf(node) !== "p") return false;
  let hasLink = false;
  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes[i];
    if (child.nodeType === 1) {
      if (tagOf(child) !== "a") return false;
      hasLink = true;
    } else if (child.nodeType === 3) {
      if ((child.textContent ?? "").trim().length > 0) return false;
    }
  }
  return hasLink;
}

export function blockEndsWithRealBr(node: DomLikeNode): boolean {
  for (let i = node.childNodes.length - 1; i >= 0; i--) {
    const child = node.childNodes[i];
    if (child.nodeType === 1 && tagOf(child) === "br" && child.getAttribute?.("data-edit-sentinel") != null) {
      continue;
    }
    if (child.nodeType === 3) {
      if ((child.textContent?.length ?? 0) > 0) return false;
      continue;
    }
    if (child.nodeType === 1) {
      if (tagOf(child) === "br") return true;
      return blockEndsWithRealBr(child);
    }
  }
  return false;
}

export function needsTrailingSentinelOnBlock(node: DomLikeNode, requireEmptySentinel = false): boolean {
  let hasAnyMeaningful = false;
  for (let i = node.childNodes.length - 1; i >= 0; i--) {
    const child = node.childNodes[i];
    if (child.nodeType === 1 && tagOf(child) === "br" && child.getAttribute?.("data-edit-sentinel") != null) {
      continue;
    }
    if (child.nodeType === 3 && (child.textContent?.length ?? 0) === 0) continue;
    hasAnyMeaningful = true;
    break;
  }
  if (!hasAnyMeaningful) return requireEmptySentinel;
  return blockEndsWithRealBr(node);
}

export interface NodeWithSiblings {
  nodeType: number;
  tagName?: string;
  nodeName?: string;
  nodeValue?: string | null;
  childNodes: ArrayLike<NodeWithSiblings>;
  previousSibling: NodeWithSiblings | null;
  nextSibling: NodeWithSiblings | null;
  hasAttribute?(name: string): boolean;
  getAttribute?(name: string): string | null;
  contains?(other: NodeWithSiblings): boolean;
}

function isRealBrLike(node: NodeWithSiblings | null): boolean {
  if (!node || node.nodeType !== 1) return false;
  const tag = (node.tagName || node.nodeName || "").toLowerCase();
  if (tag !== "br") return false;
  return !(node.hasAttribute?.("data-edit-sentinel") || node.getAttribute?.("data-edit-sentinel") != null);
}

function isSentinelBrLike(node: NodeWithSiblings | null): boolean {
  if (!node || node.nodeType !== 1) return false;
  const tag = (node.tagName || node.nodeName || "").toLowerCase();
  if (tag !== "br") return false;
  return Boolean(node.hasAttribute?.("data-edit-sentinel") || node.getAttribute?.("data-edit-sentinel") != null);
}

export function findAdjacentRealBrAtCaret<T extends NodeWithSiblings>(
  block: T,
  range: { collapsed: boolean; startContainer: T; startOffset: number },
): T | null {
  if (!range.collapsed) return null;
  if (block.contains && !block.contains(range.startContainer)) return null;
  const isEmptyText = (n: NodeWithSiblings | null) => n !== null && n.nodeType === 3 && (n.nodeValue?.length ?? 0) === 0;

  if (range.startContainer.nodeType === 1) {
    const container = range.startContainer;
    let prev: NodeWithSiblings | null = container.childNodes[range.startOffset - 1] ?? null;
    while (isEmptyText(prev)) prev = prev!.previousSibling;
    if (isRealBrLike(prev)) return prev as T;

    let next: NodeWithSiblings | null = container.childNodes[range.startOffset] ?? null;
    while (isEmptyText(next) || isSentinelBrLike(next)) next = next!.nextSibling;
    if (isRealBrLike(next)) return next as T;
    return null;
  }

  if (range.startContainer.nodeType === 3) {
    const tn = range.startContainer;
    if (range.startOffset === 0) {
      let prev: NodeWithSiblings | null = tn.previousSibling;
      while (isEmptyText(prev)) prev = prev!.previousSibling;
      if (isRealBrLike(prev)) return prev as T;
    }
    if (range.startOffset === (tn.nodeValue?.length ?? 0)) {
      let next: NodeWithSiblings | null = tn.nextSibling;
      while (isEmptyText(next) || isSentinelBrLike(next)) next = next!.nextSibling;
      if (isRealBrLike(next)) return next as T;
    }
  }
  return null;
}

export function planMultiBlockSelectionCollapse(
  blocks: readonly string[],
  startBlockIndex: number,
  startOffset: number,
  endBlockIndex: number,
  endOffset: number,
): { blocks: string[]; caretBlockIndex: number; caretOffset: number } {
  const before = blocks[startBlockIndex].slice(0, startOffset);
  const after = blocks[endBlockIndex].slice(endOffset);
  const next = [
    ...blocks.slice(0, startBlockIndex),
    before + after,
    ...blocks.slice(endBlockIndex + 1),
  ];
  return { blocks: next, caretBlockIndex: startBlockIndex, caretOffset: before.length };
}
