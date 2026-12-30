#!/usr/bin/env node
// Applies saved edits from an edits.json file back into the source files of the current checkout.
// Usage: node scripts/edit/apply.mjs --edits FILE [--check] [--root DIR]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const TSX_SCAN_DIRS = ["app", "components", "content"];
const TSX_EXCLUDED_SEGMENTS = [
  `${path.sep}components${path.sep}edit${path.sep}`,
  `${path.sep}components${path.sep}print${path.sep}`,
];
// Print files that DO contain user-facing footer notes we allow matching:
const EXTRA_TS_FILES = [
  "components/print/printEngine.ts",
  "components/print/livePrinter.ts",
  "components/print/PagePrintOverlay.tsx",
];

// Decode a JS template literal starting at the opening backtick, returning the
// runtime string and a map from each runtime index (0..runtime.length) to its
// raw offset in the file.
export function parseTemplateLiteral(source, openTickIndex) {
  let runtime = "";
  const rawIndex = [];
  let i = openTickIndex + 1;

  while (i < source.length) {
    const ch = source[i];
    if (ch === "`") {
      rawIndex.push(i);
      return { runtime, rawIndex, closeTickIndex: i };
    }
    if (ch === "\\") {
      const next = source[i + 1];
      rawIndex.push(i);
      if (next === "n") runtime += "\n";
      else if (next === "r") runtime += "\r";
      else if (next === "t") runtime += "\t";
      else if (next === "\\" || next === "`" || next === "$") runtime += next;
      else runtime += next ?? "";
      i += 2;
      continue;
    }
    if (ch === "\r" && source[i + 1] === "\n") {
      rawIndex.push(i);
      runtime += "\n";
      i += 2;
      continue;
    }
    rawIndex.push(i);
    runtime += ch;
    i++;
  }

  throw new Error("Unterminated template literal");
}

export function escapeForTemplateLiteral(text) {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${")
    .replace(/\r/g, "\\r");
}

export function escapeJsString(text, quote) {
  let out = text
    .replace(/\\/g, "\\\\")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  if (quote === '"') out = out.replace(/"/g, '\\"');
  else out = out.replace(/'/g, "\\'");
  return out;
}

export function decodeJsxEntities(raw) {
  return raw.replace(/&(?:amp|apos|quot|lt|gt|nbsp|#\d+|#x[0-9a-fA-F]+);/g, (entity) => {
    switch (entity) {
      case "&amp;":
        return "&";
      case "&apos;":
        return "'";
      case "&quot;":
        return '"';
      case "&lt;":
        return "<";
      case "&gt;":
        return ">";
      case "&nbsp;":
        return "\u00a0";
      default:
        if (entity.startsWith("&#x") || entity.startsWith("&#X")) {
          const cp = parseInt(entity.slice(3, -1), 16);
          return Number.isFinite(cp) ? String.fromCodePoint(cp) : entity;
        }
        if (entity.startsWith("&#")) {
          const cp = parseInt(entity.slice(2, -1), 10);
          return Number.isFinite(cp) ? String.fromCodePoint(cp) : entity;
        }
        return entity;
    }
  });
}

export function encodeJsxText(text, originalRaw = "") {
  let out = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;");
  if (originalRaw.includes("&apos;")) out = out.replace(/'/g, "&apos;");
  if (originalRaw.includes("&quot;")) out = out.replace(/"/g, "&quot;");
  return out;
}

export function encodeJsxTextWithBreaks(text, originalRaw = "") {
  return text
    .split("\n")
    .map((line) => encodeJsxText(line, originalRaw))
    .join("<br />");
}

export function encodeJsxAttr(text, quote) {
  let out = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;")
    .replace(/\n/g, "&#10;");
  if (quote === '"') out = out.replace(/"/g, "&quot;");
  else out = out.replace(/'/g, "&apos;");
  return out;
}

export function countTsSyntaxErrors(filePath, source) {
  const kind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, false, kind);
  return Array.isArray(sf.parseDiagnostics) ? sf.parseDiagnostics.length : 0;
}

// Find the `export default \`...\`;` template literal in content/<slug>/content.tsx.
export function findContentTemplateLiteral(fileSource) {
  const match = /export\s+default\s+`/.exec(fileSource);
  if (!match) return null;
  const openTick = match.index + match[0].length - 1;
  return parseTemplateLiteral(fileSource, openTick);
}

function isNonContentStringLiteral(node) {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isImportDeclaration(parent) && parent.moduleSpecifier === node) return true;
  if (ts.isExportDeclaration(parent) && parent.moduleSpecifier === node) return true;
  if (ts.isExternalModuleReference(parent) && parent.expression === node) return true;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true;
  if (ts.isLiteralTypeNode(parent)) return true;
  return false;
}

function isJsxBrElement(node) {
  if (ts.isJsxSelfClosingElement(node)) {
    return ts.isIdentifier(node.tagName) && node.tagName.text.toLowerCase() === "br";
  }
  if (ts.isJsxElement(node)) {
    return (
      ts.isIdentifier(node.openingElement.tagName) &&
      node.openingElement.tagName.text.toLowerCase() === "br" &&
      node.children.length === 0
    );
  }
  return false;
}

function getJsxElementTagName(node) {
  if (!ts.isJsxElement(node)) return "";
  return ts.isIdentifier(node.openingElement.tagName) ? node.openingElement.tagName.text : "";
}

function buildContinuationOpeningTag(openingEl, sf, source) {
  const tagName = ts.isIdentifier(openingEl.tagName) ? openingEl.tagName.text : openingEl.tagName.getText(sf);
  const parts = [];
  for (const prop of openingEl.attributes.properties) {
    if (ts.isJsxAttribute(prop)) {
      const attrName = ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText(sf);
      if (attrName === "key" || attrName === "id") continue;
      if (attrName === "className" && prop.initializer && ts.isStringLiteral(prop.initializer)) {
        const quote = source[prop.initializer.getStart(sf)] || '"';
        const cleaned = prop.initializer.text
          .split(/\s+/)
          .filter((cls) => cls && cls !== "mt-0!" && cls !== "mt-0")
          .join(" ");
        if (cleaned) parts.push(`className=${quote}${cleaned}${quote}`);
        continue;
      }
    }
    parts.push(source.slice(prop.getStart(sf), prop.getEnd()));
  }
  return parts.length > 0 ? `<${tagName} ${parts.join(" ")}>` : `<${tagName}>`;
}

function isCaptionOrSubtitleJsxElement(node) {
  let cur = node;
  while (cur) {
    if (ts.isJsxElement(cur)) {
      for (const prop of cur.openingElement.attributes.properties) {
        if (!ts.isJsxAttribute(prop) || !prop.initializer || !ts.isStringLiteral(prop.initializer)) continue;
        const name = ts.isIdentifier(prop.name) ? prop.name.text : "";
        const val = prop.initializer.text;
        if (name === "data-ink" && val.endsWith("-caption")) return true;
        if (name === "className" && val.split(/\s+/).includes("case-caption")) return true;
      }
    }
    cur = cur.parent;
  }
  return false;
}

function decodeJsxRun(run, source) {
  let decoded = "";
  let firstStart = -1;
  let lastEnd = -1;
  let hasText = false;

  for (let i = 0; i < run.length; i++) {
    const child = run[i];
    if (isJsxBrElement(child)) {
      decoded = decoded.replace(/[ \t]+$/, "") + "\n";
      const s = child.getStart ? child.getStart() : child.pos;
      if (firstStart < 0) firstStart = s;
      lastEnd = child.end;
      continue;
    }
    if (ts.isJsxText(child)) {
      const raw = source.slice(child.pos, child.end);
      const trimmed = raw.trim();
      if (!trimmed) continue;
      hasText = true;
      const leadLen = raw.match(/^(\s*)/)?.[1].length ?? 0;
      const tailLen = raw.match(/(\s*)$/)?.[1].length ?? 0;
      const s = child.pos + leadLen;
      const e = child.end - tailLen;
      if (firstStart < 0) firstStart = s;
      lastEnd = e;
      let piece = decodeJsxEntities(raw.slice(leadLen, raw.length - tailLen)).replace(/\s+/g, " ");
      if (decoded.endsWith("\n")) piece = piece.replace(/^ +/, "");
      decoded += piece;
    }
  }

  if (!hasText || firstStart < 0 || lastEnd <= firstStart) return null;
  const normalized = decoded
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n");
  return {
    contentStart: firstStart,
    contentEnd: lastEnd,
    rawInner: source.slice(firstStart, lastEnd),
    decoded: normalized,
  };
}

function formatRepeatedJsxElement(slot, nextValue, source) {
  const parts = nextValue.split("\n\n");
  const lineStart = source.lastIndexOf("\n", slot.elStart - 1) + 1;
  const indent = source.slice(lineStart, slot.elStart).match(/^[ \t]*/)?.[0] ?? "";
  const lines = parts.map((part, idx) => {
    const open = idx === 0 ? slot.openingRaw : slot.continuationOpeningRaw;
    const body = encodeJsxTextWithBreaks(part, slot.rawInner);
    return `${idx === 0 ? "" : indent}${open}${body}${slot.closingTagRaw}`;
  });
  const joined = lines.join("\n");
  const replacement = slot.parentIsJsxContainer ? joined : `<>\n${indent}${joined}\n${indent}</>`;
  return {
    replaceStart: slot.elStart,
    replaceEnd: slot.elEnd,
    replacement,
  };
}

function formatRemovedJsxElement(slot, source) {
  let replaceStart = slot.elStart;
  let replaceEnd = slot.elEnd;
  const lineStart = source.lastIndexOf("\n", replaceStart - 1) + 1;
  const beforeOnLine = source.slice(lineStart, replaceStart);
  const lineEndIdx = source.indexOf("\n", replaceEnd);
  const afterOnLine = lineEndIdx >= 0 ? source.slice(replaceEnd, lineEndIdx) : source.slice(replaceEnd);
  if (/^[ \t]*$/.test(beforeOnLine) && /^[ \t]*$/.test(afterOnLine)) {
    replaceStart = lineStart;
    replaceEnd = lineEndIdx >= 0 ? lineEndIdx + 1 : source.length;
  }
  return { replaceStart, replaceEnd, replacement: "" };
}

function getJsxElementAttrText(openingEl, attrName) {
  for (const prop of openingEl.attributes.properties) {
    if (!ts.isJsxAttribute(prop) || !prop.initializer || !ts.isStringLiteral(prop.initializer)) continue;
    const name = ts.isIdentifier(prop.name) ? prop.name.text : "";
    if (name === attrName) return prop.initializer.text;
  }
  return null;
}

export function findConsecutiveJsxElementMatches(filePath, source, wantParts, sourceFile) {
  if (wantParts.length < 2) return [];
  const kind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = sourceFile || ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);
  const matches = [];

  const elementDecoded = (el) => {
    if (!ts.isJsxElement(el)) return null;
    const meaningful = [];
    for (const ch of el.children) {
      if (ts.isJsxText(ch) || isJsxBrElement(ch)) meaningful.push(ch);
      else return null;
    }
    return decodeJsxRun(meaningful, source)?.decoded ?? null;
  };

  const visit = (node) => {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      const elems = [];
      for (const ch of node.children) {
        if (ts.isJsxText(ch) && !source.slice(ch.pos, ch.end).trim()) continue;
        elems.push(ch);
      }
      for (let i = 0; i <= elems.length - wantParts.length; i++) {
        const first = elems[i];
        if (!ts.isJsxElement(first)) continue;
        const tag = getJsxElementTagName(first);
        if (tag !== "p" && tag !== "li") continue;
        let ok = true;
        for (let k = 0; k < wantParts.length; k++) {
          const cur = elems[i + k];
          if (!ts.isJsxElement(cur) || getJsxElementTagName(cur) !== tag) {
            ok = false;
            break;
          }
          if (elementDecoded(cur) !== wantParts[k]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          matches.push({
            filePath,
            tag,
            elStart: first.getStart(sf),
            elEnd: elems[i + wantParts.length - 1].end,
            dataInk: getJsxElementAttrText(first.openingElement, "data-ink"),
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return matches;
}

function matchesSequenceAtSlot(filePath, source, slot, editValue, sourceCache) {
  if (!editValue.includes("\n\n") || slot.context !== "jsx-text" || !slot.canRepeatElement) return false;
  const wantParts = editValue.split("\n\n");
  const matches = findConsecutiveJsxElementMatches(filePath, source, wantParts, sourceCache?.parse(filePath, source).sourceFile);
  return matches.some((m) => m.elStart === slot.elStart);
}

export function findSequenceAlreadyAppliedFile(edit, fileContents, sourceCache) {
  if (!edit.value.includes("\n\n")) return null;
  const wantParts = edit.value.split("\n\n");
  const allMatches = [];
  for (const [filePath, src] of fileContents.entries()) {
    allMatches.push(...findConsecutiveJsxElementMatches(filePath, src, wantParts, sourceCache?.parse(filePath, src).sourceFile));
  }
  if (allMatches.length === 0) return null;

  // Narrow by edit.source / edit.id location hints so a sequence in another file or element
  // type cannot masquerade as the edited element's original location.
  let filtered = allMatches;
  const [srcHintFile, srcHintTag] = (edit.source || "").split(":");
  if (srcHintFile) {
    const fileMatchExists = Array.from(fileContents.keys()).some(
      (f) => path.basename(f, path.extname(f)).toLowerCase() === srcHintFile.toLowerCase(),
    );
    if (fileMatchExists) {
      filtered = filtered.filter(
        (m) => path.basename(m.filePath, path.extname(m.filePath)).toLowerCase() === srcHintFile.toLowerCase(),
      );
    }
  }
  if (srcHintTag === "p" || srcHintTag === "li") {
    filtered = filtered.filter((m) => m.tag === srcHintTag);
  }
  if (edit.id === "home:work" || srcHintTag === "work") {
    const withInk = filtered.filter((m) => m.dataInk === "work");
    if (withInk.length > 0 || filtered.some((m) => m.dataInk !== null)) {
      filtered = withInk;
    }
  }

  return filtered.length === 1 ? filtered[0].filePath : null;
}

// Extract all text-bearing AST slots from a TS/TSX file so every replacement is
// encoded for its exact syntactic context.
// Keep property ownership alongside offsets; labels never participate in matching.
function propertyOwner(node) {
  const prop = node.parent;
  if (!prop || !ts.isPropertyAssignment(prop) || prop.initializer !== node ||
      !ts.isObjectLiteralExpression(prop.parent)) return {};
  const name = prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) ? prop.name.text : undefined;
  const slug = prop.parent.properties.find(p => ts.isPropertyAssignment(p) &&
    (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === "slug" && ts.isStringLiteral(p.initializer));
  return { property: name, caseSlug: slug?.initializer.text, objectStart: prop.parent.pos };
}

function landingHeaderTagHint(edit, fileSlots) {
  const tag = /^landingHeader:(p|li|a)$/.exec(edit.source || "")?.[1];
  if (!tag) return null;
  for (const filePath of fileSlots.keys()) {
    if (filePath.endsWith(`${path.sep}components${path.sep}content${path.sep}landingHeader.tsx`)) {
      return { filePath, tag };
    }
  }
  return null;
}

function chooseCaseProperty(hits, edit) {
  if (!hits.length || new Set(hits.map(h => h.filePath)).size !== 1 ||
      !hits[0].filePath.endsWith(`${path.sep}content${path.sep}cases.tsx`) ||
      hits.some(h => !h.slot.property || !h.slot.caseSlug)) return null;
  const poster = /^poster:(.+)-caption:(title|sub)$/.exec(edit.id || "");
  const page = /^\/case\/([^/]+)\/?$/.exec(edit.page || "");
  const part = poster?.[2] || (/^case:.*-title$/.test(edit.id || "") ? "title" :
    /^case:.*-subtitle$/.test(edit.id || "") ? "sub" : null);
  const slug = poster?.[1] || page?.[1];
  if (!slug || !part || (!poster && edit.id !== `case:${slug}-${part === "sub" ? "subtitle" : "title"}`)) return null;
  const scoped = hits.filter(h => h.slot.caseSlug === slug);
  if (!scoped.length || new Set(scoped.map(h => h.slot.objectStart)).size !== 1 ||
      new Set(scoped.map(h => h.slot.property)).size !== scoped.length) return null;
  const property = poster ? (part === "title" ? "previewTitle" : "previewSubtitle") :
    part === "title" ? "title" : "subtitle";
  return scoped.find(h => h.slot.property === property) || null;
}

export function extractAstTextSlots(filePath, source, sourceFile) {
  const kind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = sourceFile || ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);
  const slots = [];

  const visit = (node) => {
    if (ts.isStringLiteral(node) && !isNonContentStringLiteral(node)) {
      const start = node.getStart(sf);
      const end = node.getEnd();
      const quote = source[start];
      if ((quote === '"' || quote === "'") && end >= start + 2) {
        const contentStart = start + 1;
        const contentEnd = end - 1;
        const rawInner = source.slice(contentStart, contentEnd);
        if (node.parent && ts.isJsxAttribute(node.parent) && node.parent.initializer === node) {
          slots.push({
            context: "jsx-attr",
            quote,
            contentStart,
            contentEnd,
            rawInner,
            decoded: decodeJsxEntities(rawInner),
            encode: (nextValue) => encodeJsxAttr(nextValue, quote),
          });
        } else {
          slots.push({
            ...propertyOwner(node),
            context: quote === '"' ? "double-string" : "single-string",
            quote,
            contentStart,
            contentEnd,
            rawInner,
            decoded: node.text,
            encode: (nextValue) => escapeJsString(nextValue, quote),
          });
        }
      }
      return;
    }

    if (ts.isNoSubstitutionTemplateLiteral(node)) {
      const start = node.getStart(sf);
      const end = node.getEnd();
      if (source[start] === "`" && end >= start + 2) {
        slots.push({
          ...propertyOwner(node),
          context: "template-string",
          quote: "`",
          contentStart: start + 1,
          contentEnd: end - 1,
          rawInner: source.slice(start + 1, end - 1),
          decoded: node.text,
          encode: (nextValue) => escapeForTemplateLiteral(nextValue),
        });
      }
      return;
    }

    if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const start = node.getStart(sf);
      const end = node.getEnd();
      const contentStart = start + 1;
      const contentEnd = ts.isTemplateTail(node) ? end - 1 : end - 2;
      if (contentEnd >= contentStart) {
        slots.push({
          ...propertyOwner(node),
          context: "template-string",
          quote: "`",
          contentStart,
          contentEnd,
          rawInner: source.slice(contentStart, contentEnd),
          decoded: node.text,
          encode: (nextValue) => escapeForTemplateLiteral(nextValue),
        });
      }
      return;
    }

    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      if (ts.isJsxElement(node)) {
        visit(node.openingElement);
      }
      const children = node.children;
      const onlyTextAndBr = children.every((ch) => ts.isJsxText(ch) || isJsxBrElement(ch));
      const tagName = ts.isJsxElement(node) ? getJsxElementTagName(node) : "";
      const canRepeat =
        ts.isJsxElement(node) &&
        onlyTextAndBr &&
        (tagName === "p" || tagName === "li") &&
        !isCaptionOrSubtitleJsxElement(node);

      let i = 0;
      while (i < children.length) {
        if (ts.isJsxText(children[i]) || isJsxBrElement(children[i])) {
          const run = [];
          while (i < children.length && (ts.isJsxText(children[i]) || isJsxBrElement(children[i]))) {
            run.push(children[i]);
            i++;
          }
          const decodedRun = decodeJsxRun(run, source);
          if (decodedRun) {
            const slot = {
              context: "jsx-text",
              ...(tagName ? { tagName: tagName.toLowerCase() } : {}),
              quote: "",
              contentStart: decodedRun.contentStart,
              contentEnd: decodedRun.contentEnd,
              rawInner: decodedRun.rawInner,
              decoded: decodedRun.decoded,
              encode: (nextValue) => encodeJsxTextWithBreaks(nextValue, decodedRun.rawInner),
              canRepeatElement: canRepeat,
            };
            if (canRepeat) {
              slot.elStart = node.getStart(sf);
              slot.elEnd = node.getEnd();
              slot.openingRaw = source.slice(node.openingElement.getStart(sf), node.openingElement.getEnd());
              slot.continuationOpeningRaw = buildContinuationOpeningTag(node.openingElement, sf, source);
              slot.closingTagRaw = source.slice(node.closingElement.getStart(sf), node.closingElement.getEnd());
              slot.parentIsJsxContainer = Boolean(
                node.parent && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent)),
              );
              slot.parentHasOtherJsxSiblings = Boolean(
                slot.parentIsJsxContainer &&
                  node.parent.children.some(
                    (ch) => ch !== node && !(ts.isJsxText(ch) && !source.slice(ch.pos, ch.end).trim()),
                  ),
              );
            }
            slots.push(slot);
          }
          continue;
        }
        visit(children[i]);
        i++;
      }
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return slots;
}

export function collectCandidateFiles(rootDir) {
  const files = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(tsx|ts)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
        if (TSX_EXCLUDED_SEGMENTS.some((seg) => full.includes(seg))) continue;
        // Skip content/<slug>/content.tsx from generic TSX scan; those are applied by offset.
        if (full.endsWith(`${path.sep}content.tsx`) && full.includes(`${path.sep}content${path.sep}`)) continue;
        files.push(full);
      }
    }
  };
  for (const rel of TSX_SCAN_DIRS) walk(path.join(rootDir, rel));
  for (const rel of EXTRA_TS_FILES) {
    const full = path.join(rootDir, rel);
    if (fs.existsSync(full) && !files.includes(full)) files.push(full);
  }
  return files.sort();
}

function findAllOccurrences(haystack, needle) {
  if (!needle) return [];
  const positions = [];
  let from = 0;
  while (true) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    positions.push(idx);
    from = idx + needle.length;
  }
  return positions;
}

function writeAtomic(filePath, content) {
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, filePath);
}

// Write a file (unless check mode), then re-parse with TypeScript; restore on any new syntax error.
function writeAndValidateTs(filePath, originalSource, nextSource, check, sourceCache) {
  const syntaxErrors = text => sourceCache ? sourceCache.parse(filePath, text).sourceFile.parseDiagnostics.length : countTsSyntaxErrors(filePath, text);
  const origErrors = syntaxErrors(originalSource);
  if (!check) {
    writeAtomic(filePath, nextSource);
  }
  const written = check ? nextSource : fs.readFileSync(filePath, "utf8");
  const nextErrors = syntaxErrors(written);
  if (nextErrors > origErrors) {
    if (!check) {
      writeAtomic(filePath, originalSource);
    }
    return { ok: false, origErrors, nextErrors };
  }
  return { ok: true, origErrors, nextErrors };
}

export function applyEdits({ editsPath, edits, rootDir, check = false, keys, sourceCache, snapshot }) {
  const parsed = edits ? { edits } : JSON.parse(fs.readFileSync(editsPath, "utf8"));
  const selected = keys ? new Set(keys) : null;
  const recordList = Object.entries(parsed?.edits ?? {}).filter(([key]) => !selected || selected.has(key)).map(([, edit]) => edit);

  const applied = [];
  const alreadyApplied = [];
  const unsure = [];
  const changes = [];

  // Group case-body / caption offset edits by slug.
  const bySlug = new Map();
  const genericEdits = [];

  for (const edit of recordList) {
    if (!edit || edit.deleted) continue;
    if (typeof edit.original !== "string" || typeof edit.value !== "string") continue;
    if (edit.original === edit.value) continue;

    if ((edit.kind === "case-body" || edit.kind === "caption") && edit.slug && typeof edit.start === "number" && typeof edit.end === "number") {
      const list = bySlug.get(edit.slug) ?? [];
      list.push(edit);
      bySlug.set(edit.slug, list);
    } else {
      genericEdits.push(edit);
    }
  }

  // 1. Apply offset-based edits in content/<slug>/content.tsx.
  for (const [slug, slugEdits] of bySlug.entries()) {
    const relFile = `content/${slug}/content.tsx`;
    const filePath = path.join(rootDir, "content", slug, "content.tsx");
    if (!fs.existsSync(filePath)) {
      for (const edit of slugEdits) {
        unsure.push({ edit, reason: `Missing file ${relFile}` });
      }
      continue;
    }

    const fileSource = snapshot?.contents.get(filePath) ?? fs.readFileSync(filePath, "utf8");
    const tpl = sourceCache ? sourceCache.template(filePath, fileSource) : findContentTemplateLiteral(fileSource);
    if (!tpl) {
      for (const edit of slugEdits) {
        unsure.push({ edit, reason: `Could not locate template literal in ${relFile}` });
      }
      continue;
    }

    const planned = [];
    for (const edit of slugEdits) {
      const slice = tpl.runtime.slice(edit.start, edit.end);
      const blankAlreadyApplied =
        edit.value === "" &&
        edit.kind === "case-body" &&
        findAllOccurrences(tpl.runtime, edit.original).length === 0 &&
        (edit.start === 0 || tpl.runtime[edit.start - 1] === "\n") &&
        (edit.start >= tpl.runtime.length || tpl.runtime[edit.start] === "\n");
      if (slice === edit.value || blankAlreadyApplied || (edit.value.length > 0 && tpl.runtime.startsWith(edit.value, edit.start))) {
        alreadyApplied.push({ edit, file: relFile });
        continue;
      }
      let start = edit.start;
      let end = edit.end;
      if (edit.original === "") {
        if (edit.restoration?.runtimePrefix === undefined || edit.value !== edit.restoration.originalValue) {
          unsure.push({ edit, reason: "Ask Claude to put this text back." });
          continue;
        }
        const r = edit.restoration, needle = r.runtimePrefix + r.runtimeSuffix;
        const at = needle ? tpl.runtime.indexOf(needle) : -1;
        if (at < 0 || tpl.runtime.indexOf(needle, at + 1) >= 0) {
          const alreadyNeedle = r.runtimePrefix + r.originalValue + r.runtimeSuffix;
          if (alreadyNeedle && tpl.runtime.includes(alreadyNeedle)) {
            alreadyApplied.push({ edit, file: relFile });
            continue;
          }
          unsure.push({ edit, reason: "The paragraph's surroundings changed. Ask Claude to put this text back." });
          continue;
        }
        start = at + r.runtimePrefix.length;
        end = start;
      } else if (slice !== edit.original) {
        // Relocate only if the original text still occurs uniquely in the document.
        const hits = findAllOccurrences(tpl.runtime, edit.original);
        if (hits.length === 1) {
          start = hits[0];
          end = start + edit.original.length;
        } else if (hits.length === 0 && findAllOccurrences(tpl.runtime, edit.value).length === 1) {
          alreadyApplied.push({ edit, file: relFile });
          continue;
        } else {
          unsure.push({
            edit,
            reason: `Offset ${edit.start}:${edit.end} in ${relFile} did not match original (${hits.length} exact matches)`,
          });
          continue;
        }
      }

      const rawStart = tpl.rawIndex[start];
      const rawEnd = tpl.rawIndex[end];
      if (rawStart === undefined || rawEnd === undefined) {
        unsure.push({ edit, reason: `Out-of-bounds offset ${start}:${end} in ${relFile}` });
        continue;
      }

      planned.push({ edit, start, end, rawStart, rawEnd });
    }

    planned.sort((a, b) => a.rawStart - b.rawStart);
    const nonOverlapping = [];
    for (let i = 0; i < planned.length; i++) {
      const prev = nonOverlapping[nonOverlapping.length - 1];
      if (prev && planned[i].rawStart < prev.rawEnd) {
        unsure.push({
          edit: planned[i].edit,
          reason: `Overlaps with another edit (${prev.start}:${prev.end}) in ${relFile}`,
        });
        continue;
      }
      nonOverlapping.push(planned[i]);
    }

    if (nonOverlapping.length === 0) continue;

    let nextSource = fileSource;
    for (let i = nonOverlapping.length - 1; i >= 0; i--) {
      const item = nonOverlapping[i];
      const escaped =
        item.edit.kind === "caption"
          ? escapeForTemplateLiteral(item.edit.value).replace(/\n/g, "\\n")
          : escapeForTemplateLiteral(item.edit.value);
      nextSource = nextSource.slice(0, item.rawStart) + escaped + nextSource.slice(item.rawEnd);
    }

    const validation = writeAndValidateTs(filePath, fileSource, nextSource, check, sourceCache);
    if (!validation.ok) {
      for (const item of nonOverlapping) {
        unsure.push({
          edit: item.edit,
          reason: `TypeScript syntax error after editing ${relFile} (errors ${validation.origErrors} -> ${validation.nextErrors}); restored file`,
        });
      }
      continue;
    }

    changes.push({ file: relFile, before: fileSource, after: nextSource });
    let nextRuntime = tpl.runtime;
    for (let i = nonOverlapping.length - 1; i >= 0; i--) {
      const item = nonOverlapping[i];
      nextRuntime = nextRuntime.slice(0, item.start) + item.edit.value + nextRuntime.slice(item.end);
    }
    let runtimeShift = 0;
    for (const item of nonOverlapping) {
      const finalStart = item.start + runtimeShift;
      applied.push({
        edit: item.edit,
        file: relFile,
        detail: `case-study markdown ${item.start}:${item.end}`,
        ...(item.edit.value === "" ? { restoration: { originalValue: item.edit.original,
          runtimePrefix: nextRuntime.slice(Math.max(0, finalStart - 100), finalStart),
          runtimeSuffix: nextRuntime.slice(finalStart, finalStart + 100) } } : {}),
      });
      runtimeShift += item.edit.value.length - (item.end - item.start);
    }
  }

  // 2. Apply generic TSX/TS edits using TypeScript AST context detection and encoding.
  if (genericEdits.length > 0) {
    const candidateFiles = snapshot?.files || collectCandidateFiles(rootDir);
    const originalContents = new Map(candidateFiles.map((f) => [f, snapshot?.contents.get(f) ?? fs.readFileSync(f, "utf8")]));
    const slotsFor = (file, text) => sourceCache ? sourceCache.parse(file, text).slots : extractAstTextSlots(file, text);
    const fileContents = new Map(originalContents);
    const fileSlots = new Map(candidateFiles.map((f) => [f, slotsFor(f, originalContents.get(f))]));
    const appliedByFile = new Map();

    const encodeForRestoredContext = (value, r) => {
      if (r.context === "double-string") return escapeJsString(value, '"');
      if (r.context === "single-string") return escapeJsString(value, "'");
      if (r.context === "template-string") return escapeForTemplateLiteral(value);
      if (r.context === "jsx-attr") return encodeJsxAttr(value, r.quote || '"');
      if (r.context === "jsx-text") return encodeJsxTextWithBreaks(value, r.removed || "");
      return null;
    };

    const restorationPlanByFile = new Map();
    const regularGenericEdits = [];
    for (const edit of genericEdits) {
      if (edit.original !== "") {
        regularGenericEdits.push(edit);
        continue;
      }
      if (!edit.restoration) {
        unsure.push({ edit, reason: "Ask Claude to put this text back." });
        continue;
      }
      const r = edit.restoration;
      const restoredContent =
        edit.value === r.originalValue
          ? r.removed
          : r.context
            ? encodeForRestoredContext(edit.value, r)
            : null;
      if (typeof restoredContent !== "string") {
        unsure.push({ edit, reason: "Ask Claude to put this text back." });
        continue;
      }
      const filePath = path.resolve(rootDir, r.file);
      const origText = originalContents.get(filePath);
      const needle = r.prefix + r.suffix;
      const at = origText === undefined ? -1 : origText.indexOf(needle);
      if (!needle || at < 0 || origText.indexOf(needle, at + 1) >= 0) {
        const alreadyNeedle = r.prefix + restoredContent + r.suffix;
        if (origText !== undefined && alreadyNeedle && origText.includes(alreadyNeedle)) {
          alreadyApplied.push({ edit, file: r.file });
          continue;
        }
        unsure.push({ edit, reason: "The text's surroundings changed. Ask Claude to put this text back." });
        continue;
      }
      const pos = at + r.prefix.length;
      const list = restorationPlanByFile.get(filePath) || [];
      list.push({ edit, r, restoredContent, pos });
      restorationPlanByFile.set(filePath, list);
    }

    for (const [filePath, items] of restorationPlanByFile.entries()) {
      items.sort((a, b) => b.pos - a.pos);
      let current = fileContents.get(filePath);
      const entries = appliedByFile.get(filePath) || [];
      let prevPos = -1;
      for (const item of items) {
        if (item.pos === prevPos) {
          unsure.push({ edit: item.edit, reason: "Overlaps with another restoration in the same file" });
          continue;
        }
        prevPos = item.pos;
        current = current.slice(0, item.pos) + item.restoredContent + current.slice(item.pos);
        entries.push({ edit: item.edit, file: item.r.file, detail: item.r.context ? `${item.r.context}-restore` : "jsx-restore", position: item.pos });
      }
      fileContents.set(filePath, current);
      fileSlots.set(filePath, slotsFor(filePath, current));
      if (entries.length) appliedByFile.set(filePath, entries);
    }

    for (const edit of regularGenericEdits) {
      const headerHint = landingHeaderTagHint(edit, fileSlots);
      const matchesHeaderHint = (filePath, slot) =>
        !headerHint || (filePath === headerHint.filePath && slot.context === "jsx-text" && slot.tagName === headerHint.tag);

      let exactHits = [];
      if (edit.original.includes("\n\n")) {
        for (const [filePath, src] of fileContents) {
          for (const match of findConsecutiveJsxElementMatches(filePath, src, edit.original.split("\n\n"), sourceCache?.parse(filePath, src).sourceFile)) {
            const first = fileSlots.get(filePath).find(slot => slot.elStart === match.elStart && slot.context === "jsx-text");
            if (first && matchesHeaderHint(filePath, first)) {
              exactHits.push({ filePath, slot: { ...first, decoded: edit.original, elEnd: match.elEnd, sequence: true }, mode: "exact" });
            }
          }
        }
      }
      for (const [filePath, slots] of fileSlots.entries()) {
        for (const slot of slots) {
          if (slot.decoded === edit.original && matchesHeaderHint(filePath, slot)) {
            exactHits.push({ filePath, slot, mode: "exact" });
          }
        }
      }

      const propertyCandidates = [...exactHits];
      const exactAllInCases = exactHits.every((h) => h.filePath.endsWith(`${path.sep}content${path.sep}cases.tsx`));
      if (exactAllInCases) {
        for (const [filePath, slots] of fileSlots) {
          for (const slot of slots) {
            if (slot.decoded !== edit.value) continue;
            if (edit.value === "" && (!filePath.endsWith(`${path.sep}content${path.sep}cases.tsx`) || !["title", "subtitle", "previewTitle", "previewSubtitle"].includes(slot.property))) {
              continue;
            }
            propertyCandidates.push({ filePath, slot, mode: "exact" });
          }
        }
      }
      const propertyHit = chooseCaseProperty(propertyCandidates, edit);
      if (propertyHit?.slot.decoded === edit.value) {
        alreadyApplied.push({ edit, file: path.relative(rootDir, propertyHit.filePath) });
        continue;
      }
      if (propertyHit) exactHits = [propertyHit];
      else if ((/^poster:.+-caption:(title|sub)$/.test(edit.id || "") ||
          /^case:.+-(title|subtitle)$/.test(edit.id || "")) &&
          propertyCandidates.some(h => h.slot.caseSlug && h.filePath.endsWith(`${path.sep}content${path.sep}cases.tsx`))) {
        unsure.push({ edit, reason: "No unique matching case-study property; refusing ambiguous edit" });
        continue;
      }
      let chosen = null;
      if (exactHits.length === 1) {
        const hit = exactHits[0];
        if (matchesSequenceAtSlot(hit.filePath, fileContents.get(hit.filePath), hit.slot, edit.value, sourceCache)) {
          alreadyApplied.push({ edit, file: path.relative(rootDir, hit.filePath) });
          continue;
        }
        chosen = hit;
      } else if (exactHits.length > 1) {
        const where = [...new Set(exactHits.map((m) => path.relative(rootDir, m.filePath)))].join(", ");
        unsure.push({
          edit,
          reason: `Matched ${exactHits.length} times (across ${where}); refusing ambiguous edit`,
        });
        continue;
      } else {
        // Original is gone: check if value is already uniquely present as an exact slot match
        // (or as consecutive repeated JSX <p>/<li> elements sitting where the original was).
        const valueHits = [];
        for (const [filePath, slots] of fileSlots.entries()) {
          for (const slot of slots) {
            if (slot.decoded === edit.value && matchesHeaderHint(filePath, slot)) valueHits.push(filePath);
          }
        }
        if (valueHits.length === 0) {
          const seqFile = findSequenceAlreadyAppliedFile(edit, fileContents, sourceCache);
          if (seqFile) valueHits.push(seqFile);
        }
        if (valueHits.length === 1) {
          alreadyApplied.push({ edit, file: path.relative(rootDir, valueHits[0]) });
          continue;
        }

        // Check for a unique substring inside a known text-bearing AST slot.
        const subHits = [];
        if (edit.original.length >= 4) {
          for (const [filePath, slots] of fileSlots.entries()) {
            for (const slot of slots) {
              if (!matchesHeaderHint(filePath, slot)) continue;
              const occs = findAllOccurrences(slot.decoded, edit.original);
              if (occs.length === 1) {
                subHits.push({ filePath, slot, mode: "substring" });
              } else if (occs.length > 1) {
                subHits.push({ filePath, slot, mode: "ambiguous" });
              }
            }
          }
        }

        if (subHits.length === 1 && subHits[0].mode === "substring") {
          chosen = subHits[0];
        } else if (subHits.length > 1 || (subHits.length === 1 && subHits[0].mode === "ambiguous")) {
          const where = [...new Set(subHits.map((m) => path.relative(rootDir, m.filePath)))].join(", ");
          unsure.push({
            edit,
            reason: `Matched multiple substrings (across ${where}); refusing ambiguous edit`,
          });
          continue;
        } else {
          // Check if the raw text appears outside recognized AST text slots.
          let rawFoundIn = null;
          for (const [filePath, src] of fileContents.entries()) {
            if (src.includes(edit.original)) {
              rawFoundIn = path.relative(rootDir, filePath);
              break;
            }
          }
          unsure.push({
            edit,
            reason: rawFoundIn
              ? `Found in ${rawFoundIn} but syntactic context cannot be determined; skipped`
              : `No exact match found for "${edit.original.slice(0, 60)}"`,
          });
          continue;
        }
      }

      const { filePath, slot, mode } = chosen;
      const currentSrc = fileContents.get(filePath);
      const nextDecoded =
        mode === "exact" ? edit.value : slot.decoded.replace(edit.original, edit.value);

      const shouldRepeat =
        mode === "exact" &&
        slot.context === "jsx-text" &&
        slot.canRepeatElement &&
        nextDecoded.includes("\n\n") &&
        edit.kind !== "caption" &&
        !edit.source?.includes(":subtitle") &&
        !edit.id?.startsWith("poster:");
      const shouldRemove =
        mode === "exact" &&
        slot.context === "jsx-text" &&
        slot.canRepeatElement &&
        slot.parentHasOtherJsxSiblings &&
        nextDecoded === "" &&
        edit.kind !== "caption" &&
        !edit.source?.includes(":subtitle") &&
        !edit.id?.startsWith("poster:");

      let updated;
      let restoration;
      let replaceStart;
      let replaceEnd;
      let replacementLen;
      let restorationPos;
      let detail = slot.context;
      if (shouldRepeat || (slot.sequence && nextDecoded !== "")) {
        const rep = formatRepeatedJsxElement(slot, nextDecoded, currentSrc);
        replaceStart = rep.replaceStart;
        replaceEnd = rep.replaceEnd;
        replacementLen = rep.replacement.length;
        updated = currentSrc.slice(0, rep.replaceStart) + rep.replacement + currentSrc.slice(rep.replaceEnd);
        detail = "jsx-repeat";
      } else if (shouldRemove) {
        const rep = formatRemovedJsxElement(slot, currentSrc);
        replaceStart = rep.replaceStart;
        replaceEnd = rep.replaceEnd;
        replacementLen = rep.replacement.length;
        restorationPos = rep.replaceStart;
        updated = currentSrc.slice(0, rep.replaceStart) + rep.replacement + currentSrc.slice(rep.replaceEnd);
        detail = "jsx-remove";
        restoration = { file: path.relative(rootDir, filePath), originalValue: edit.original,
          removed: currentSrc.slice(rep.replaceStart, rep.replaceEnd),
          prefix: "",
          suffix: "" };
      } else {
        const encoded = slot.encode(nextDecoded);
        replaceStart = slot.contentStart;
        replaceEnd = slot.contentEnd;
        replacementLen = encoded.length;
        updated =
          currentSrc.slice(0, slot.contentStart) +
          encoded +
          currentSrc.slice(slot.contentEnd);
        if (mode === "exact" && nextDecoded === "") {
          restorationPos = slot.contentStart;
          restoration = {
            file: path.relative(rootDir, filePath),
            originalValue: edit.original,
            removed: currentSrc.slice(slot.contentStart, slot.contentEnd),
            prefix: "",
            suffix: "",
            context: slot.context,
            quote: slot.quote,
          };
        }
      }

      fileContents.set(filePath, updated);
      fileSlots.set(filePath, slotsFor(filePath, updated));

      const delta = replacementLen - (replaceEnd - replaceStart);
      const list = appliedByFile.get(filePath) ?? [];
      for (const prev of list) {
        if (typeof prev._restorationPos === "number" && replaceStart < prev._restorationPos) {
          prev._restorationPos += delta;
        }
      }

      const rel = path.relative(rootDir, filePath);
      const entry = {
        edit,
        file: rel,
        detail,
        position: slot.contentStart,
        ...(restoration ? { restoration, _restorationPos: restorationPos } : {}),
      };
      list.push(entry);
      appliedByFile.set(filePath, list);
    }

    for (const [filePath, entries] of appliedByFile.entries()) {
      const orig = originalContents.get(filePath);
      const next = fileContents.get(filePath);
      for (const entry of entries) {
        if (entry.restoration && typeof entry._restorationPos === "number") {
          entry.restoration.prefix = next.slice(Math.max(0, entry._restorationPos - 100), entry._restorationPos);
          entry.restoration.suffix = next.slice(entry._restorationPos, entry._restorationPos + 100);
          delete entry._restorationPos;
        }
      }
      const validation = writeAndValidateTs(filePath, orig, next, check, sourceCache);
      if (!validation.ok) {
        const rel = path.relative(rootDir, filePath);
        for (const entry of entries) {
          unsure.push({
            edit: entry.edit,
            reason: `TypeScript syntax error after editing ${rel} (errors ${validation.origErrors} -> ${validation.nextErrors}); restored file`,
          });
        }
        continue;
      }
      changes.push({ file: path.relative(rootDir, filePath), before: orig, after: next });
      applied.push(...entries);
    }
  }

  return { applied, alreadyApplied, unsure, changes };
}

function parseArgs(argv) {
  const args = { editsPath: "", check: false, rootDir: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--edits" && argv[i + 1]) {
      args.editsPath = path.resolve(argv[++i]);
    } else if (token === "--check") {
      args.check = true;
    } else if (token === "--root" && argv[i + 1]) {
      args.rootDir = path.resolve(argv[++i]);
    } else if (token === "--help" || token === "-h") {
      console.log("Usage: node scripts/edit/apply.mjs --edits FILE [--check] [--root DIR]");
      process.exit(0);
    }
  }
  return args;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.editsPath) {
    console.error("Missing required --edits FILE");
    process.exit(1);
  }
  const result = applyEdits(args);
  const verb = args.check ? "Would apply" : "Applied";
  console.log(`${verb} ${result.applied.length} edit(s).`);
  for (const item of result.applied) {
    console.log(`  [ok] ${item.file} (${item.detail}): ${item.edit.id}`);
  }
  if (result.alreadyApplied.length > 0) {
    console.log(`Already applied: ${result.alreadyApplied.length} edit(s).`);
    for (const item of result.alreadyApplied) {
      console.log(`  [already] ${item.file}: ${item.edit.id}`);
    }
  }
  if (result.unsure.length > 0) {
    console.log(`Skipped (unsure): ${result.unsure.length} edit(s).`);
    for (const item of result.unsure) {
      console.log(`  [unsure] ${item.edit.page} ${item.edit.id}: ${item.reason}`);
    }
  }
}
