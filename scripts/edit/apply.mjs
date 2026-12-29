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

// Extract all text-bearing AST slots from a TS/TSX file so every replacement is
// encoded for its exact syntactic context.
export function extractAstTextSlots(filePath, source) {
  const kind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);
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

    if (ts.isJsxText(node)) {
      const raw = source.slice(node.pos, node.end);
      if (raw.trim().length > 0) {
        const leadLen = raw.match(/^(\s*)/)?.[1].length ?? 0;
        const tailLen = raw.match(/(\s*)$/)?.[1].length ?? 0;
        const contentStart = node.pos + leadLen;
        const contentEnd = node.end - tailLen;
        if (contentEnd > contentStart) {
          const rawInner = source.slice(contentStart, contentEnd);
          slots.push({
            context: "jsx-text",
            quote: "",
            contentStart,
            contentEnd,
            rawInner,
            decoded: decodeJsxEntities(rawInner).replace(/\s+/g, " "),
            encode: (nextValue) => encodeJsxText(nextValue, rawInner),
          });
        }
      }
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return slots;
}

function collectCandidateFiles(rootDir) {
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
function writeAndValidateTs(filePath, originalSource, nextSource, check) {
  const origErrors = countTsSyntaxErrors(filePath, originalSource);
  if (!check) {
    writeAtomic(filePath, nextSource);
  }
  const written = check ? nextSource : fs.readFileSync(filePath, "utf8");
  const nextErrors = countTsSyntaxErrors(filePath, written);
  if (nextErrors > origErrors) {
    if (!check) {
      writeAtomic(filePath, originalSource);
    }
    return { ok: false, origErrors, nextErrors };
  }
  return { ok: true, origErrors, nextErrors };
}

export function applyEdits({ editsPath, rootDir, check = false }) {
  const raw = fs.readFileSync(editsPath, "utf8");
  const parsed = JSON.parse(raw);
  const recordList = Object.values(parsed?.edits ?? {});

  const applied = [];
  const alreadyApplied = [];
  const unsure = [];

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

    const fileSource = fs.readFileSync(filePath, "utf8");
    const tpl = findContentTemplateLiteral(fileSource);
    if (!tpl) {
      for (const edit of slugEdits) {
        unsure.push({ edit, reason: `Could not locate template literal in ${relFile}` });
      }
      continue;
    }

    const planned = [];
    for (const edit of slugEdits) {
      const slice = tpl.runtime.slice(edit.start, edit.end);
      if (slice === edit.value || tpl.runtime.startsWith(edit.value, edit.start)) {
        alreadyApplied.push({ edit, file: relFile });
        continue;
      }
      let start = edit.start;
      let end = edit.end;
      if (slice !== edit.original) {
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
      const escaped = escapeForTemplateLiteral(item.edit.value);
      nextSource = nextSource.slice(0, item.rawStart) + escaped + nextSource.slice(item.rawEnd);
    }

    const validation = writeAndValidateTs(filePath, fileSource, nextSource, check);
    if (!validation.ok) {
      for (const item of nonOverlapping) {
        unsure.push({
          edit: item.edit,
          reason: `TypeScript syntax error after editing ${relFile} (errors ${validation.origErrors} -> ${validation.nextErrors}); restored file`,
        });
      }
      continue;
    }

    for (const item of nonOverlapping) {
      applied.push({
        edit: item.edit,
        file: relFile,
        detail: `case-study markdown ${item.start}:${item.end}`,
      });
    }
  }

  // 2. Apply generic TSX/TS edits using TypeScript AST context detection and encoding.
  if (genericEdits.length > 0) {
    const candidateFiles = collectCandidateFiles(rootDir);
    const originalContents = new Map(candidateFiles.map((f) => [f, fs.readFileSync(f, "utf8")]));
    const fileContents = new Map(originalContents);
    const fileSlots = new Map(candidateFiles.map((f) => [f, extractAstTextSlots(f, originalContents.get(f))]));
    const appliedByFile = new Map();

    for (const edit of genericEdits) {
      const exactHits = [];
      for (const [filePath, slots] of fileSlots.entries()) {
        for (const slot of slots) {
          if (slot.decoded === edit.original) {
            exactHits.push({ filePath, slot, mode: "exact" });
          }
        }
      }

      let chosen = null;
      if (exactHits.length === 1) {
        chosen = exactHits[0];
      } else if (exactHits.length > 1) {
        const where = [...new Set(exactHits.map((m) => path.relative(rootDir, m.filePath)))].join(", ");
        unsure.push({
          edit,
          reason: `Matched ${exactHits.length} times (across ${where}); refusing ambiguous edit`,
        });
        continue;
      } else {
        // Check if value is already uniquely present as an exact slot match.
        const valueHits = [];
        for (const [filePath, slots] of fileSlots.entries()) {
          for (const slot of slots) {
            if (slot.decoded === edit.value) valueHits.push(filePath);
          }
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
      const encoded = slot.encode(nextDecoded);
      const updated =
        currentSrc.slice(0, slot.contentStart) +
        encoded +
        currentSrc.slice(slot.contentEnd);

      fileContents.set(filePath, updated);
      fileSlots.set(filePath, extractAstTextSlots(filePath, updated));

      const rel = path.relative(rootDir, filePath);
      const entry = { edit, file: rel, detail: slot.context };
      const list = appliedByFile.get(filePath) ?? [];
      list.push(entry);
      appliedByFile.set(filePath, list);
    }

    for (const [filePath, entries] of appliedByFile.entries()) {
      const orig = originalContents.get(filePath);
      const next = fileContents.get(filePath);
      const validation = writeAndValidateTs(filePath, orig, next, check);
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
      applied.push(...entries);
    }
  }

  return { applied, alreadyApplied, unsure };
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
