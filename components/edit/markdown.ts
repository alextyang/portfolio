// Shared types and markdown/HTML round-trip utilities for the editable portfolio mirror.
// Pure functions with zero browser globals so they run in both browser and Node tests.

export type EditKind = "case-body" | "caption" | "text" | "abbr-title";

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
  visitsView?: 0 | 1;
  printerNotesOpen?: boolean;
}

export interface EditRecord {
  id: string;
  page: string;
  kind: EditKind;
  original: string;
  value: string;
  source: string;
  commit: string;
  updatedAt: number;
  deleted?: boolean;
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
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function unescapeAttr(value: string): string {
  return value.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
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

// Move leading/trailing spaces outside inline markdown markers (**bold**, *italic*, [link](href)).
function wrapInlineWithMovedSpaces(
  outSoFar: string,
  inner: string,
  wrap: (core: string) => string,
): string {
  if (!inner) return "";
  const lead = /^(\s*)/.exec(inner)?.[1] ?? "";
  const trail = /(\s*)$/.exec(inner)?.[1] ?? "";
  const core = inner.slice(lead.length, inner.length - trail.length);
  if (!core) return inner;
  const cleanLead = outSoFar.endsWith(" ") && lead ? "" : lead;
  return `${cleanLead}${wrap(core)}${trail}`;
}

export function inlineNodesToMarkdown(nodes: ArrayLike<DomLikeNode>, keepAuthorNbsp = false): string {
  let out = "";
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.nodeType === 3) {
      const raw = node.textContent ?? "";
      out += keepAuthorNbsp ? raw : raw.replace(/\u00a0/g, " ");
      continue;
    }
    if (node.nodeType !== 1) continue;
    const tag = tagOf(node);
    if (tag === "br") {
      if (i < nodes.length - 1) out += "\n";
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
    if (hasClass(el, "split-heading")) {
      let titlePart = "";
      let detailPart = "";
      for (let i = 0; i < el.childNodes.length; i++) {
        const child = el.childNodes[i];
        if (child.nodeType === 1 && hasClass(child, "split-heading-detail")) {
          detailPart += inlineNodesToMarkdown(child.childNodes, keepAuthorNbsp);
        } else {
          titlePart +=
            child.nodeType === 3
              ? normalizePlainText(child.textContent ?? "", keepAuthorNbsp)
              : inlineNodesToMarkdown([child], keepAuthorNbsp);
        }
      }
      const cleanTitle = titlePart.replace(/\s+/g, " ").trim();
      const cleanDetail = detailPart.replace(/\s+/g, " ").trim();
      return cleanDetail ? `${prefix} ${cleanTitle} - ${cleanDetail}` : `${prefix} ${cleanTitle}`;
    }
    const text = inlineNodesToMarkdown(el.childNodes, keepAuthorNbsp).replace(/\s*\n+\s*/g, " ").trim();
    return `${prefix} ${text}`;
  }

  if (tag === "ul" || tag === "ol") {
    const lines: string[] = [];
    let num = 1;
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i];
      if (child.nodeType !== 1 || tagOf(child) !== "li") continue;
      const itemText = inlineNodesToMarkdown(child.childNodes, keepAuthorNbsp).replace(/\s*\n+\s*/g, " ").trim();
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

  return inlineNodesToMarkdown(el.childNodes, keepAuthorNbsp).replace(/[ \t]+\n/g, "\n").trim();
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
  const trimmed = headingText.trim();
  const colon = trimmed.indexOf(":");
  if (colon < 0) return { label: trimmed || `Step ${index + 1}`, subtitle: "" };
  return {
    label: trimmed.slice(0, colon).trim() || `Step ${index + 1}`,
    subtitle: trimmed.slice(colon + 1).trim(),
  };
}
