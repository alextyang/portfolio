// Readable markdown/HTML stripping, word-level diff, and context shortening for the Publish review dialog.
// Pure functions with zero browser globals so they run identically in Node tests and browser.

export interface DiffSegment {
  kind: "same" | "del" | "add";
  text: string;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

// Convert source text containing light markdown and HTML into clean readable text as a visitor sees it.
export function sourceToReadableText(source: string): string {
  if (!source) return "";
  let text = source.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");

  // Unwrap fenced code blocks while keeping inner lines.
  text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, "$1");

  // Unwrap <abbr title="...">inner</abbr> and other inline HTML tags.
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/?[a-z][a-z0-9-]*(?:\s+[^>]*)?>/gi, "");

  // Markdown links [label](href) -> label.
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

  // Inline code `text` -> text.
  text = text.replace(/`([^`]+)`/g, "$1");

  // Bold **text** / __text__ -> text.
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  text = text.replace(/(^|[^\w])__([^_]+)__(?=[^\w]|$)/g, "$1$2");

  // Italic *text* / _text_ -> text.
  text = text.replace(/\*([^*\n]+)\*/g, "$1");
  text = text.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, "$1$2");

  // Block-level markdown prefixes per line.
  const lines = text.split("\n").map((line) => {
    const trimmed = line.trim();
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(trimmed)) return "—";
    return line
      .replace(/^\s*#{1,6}\s+/, "")
      .replace(/^\s*>\s?/, "")
      .replace(/^\s*[-*+]\s+/, "")
      .replace(/^\s*\d+\.\s+/, "")
      .replace(/[ \t]+/g, " ")
      .trim();
  });

  // Collapse consecutive blank lines to a single newline.
  const out: string[] = [];
  for (const line of lines) {
    if (!line) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
    } else {
      out.push(line);
    }
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();

  return decodeHtmlEntities(out.filter(Boolean).join("\n")).trim();
}

function tokenizeWords(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/\s+|[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu);
  return matches ?? [text];
}

function mergeSegments(segments: DiffSegment[]): DiffSegment[] {
  const merged: DiffSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === seg.kind) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

// Coalesce adjacent changes separated only by a single space so "old system" -> "new platform"
// renders as one clean deletion + addition instead of interleaved word pairs.
function coalesceSpaceBridges(segments: DiffSegment[]): DiffSegment[] {
  const merged = mergeSegments(segments);
  const out: DiffSegment[] = [];
  let i = 0;
  while (i < merged.length) {
    if (merged[i].kind === "same") {
      out.push(merged[i]);
      i++;
      continue;
    }
    // Collect a contiguous run of changes bridged only by single spaces (not newlines).
    let delText = "";
    let addText = "";
    while (i < merged.length) {
      const seg = merged[i];
      if (seg.kind === "del") {
        delText += seg.text;
        i++;
      } else if (seg.kind === "add") {
        addText += seg.text;
        i++;
      } else if (
        seg.kind === "same" &&
        /^[ \t]+$/.test(seg.text) &&
        i + 1 < merged.length &&
        merged[i + 1].kind !== "same"
      ) {
        delText += seg.text;
        addText += seg.text;
        i++;
      } else {
        break;
      }
    }
    if (delText) out.push({ kind: "del", text: delText });
    if (addText) out.push({ kind: "add", text: addText });
  }
  return mergeSegments(out);
}

// Compute a word-level diff between two plain readable passages.
export function diffWords(before: string, after: string): DiffSegment[] {
  if (before === after) {
    return before ? [{ kind: "same", text: before }] : [];
  }
  if (!before) return [{ kind: "add", text: after }];
  if (!after) return [{ kind: "del", text: before }];

  const a = tokenizeWords(before);
  const b = tokenizeWords(after);

  // Trim identical prefix and suffix first for speed and cleaner diffs.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const out: DiffSegment[] = [];
  if (prefix > 0) out.push({ kind: "same", text: a.slice(0, prefix).join("") });

  if (midA.length === 0) {
    if (midB.length > 0) out.push({ kind: "add", text: midB.join("") });
  } else if (midB.length === 0) {
    out.push({ kind: "del", text: midA.join("") });
  } else if (midA.length * midB.length > 250_000) {
    // Guard against quadratic blowup on extremely long divergent inputs.
    out.push({ kind: "del", text: midA.join("") });
    out.push({ kind: "add", text: midB.join("") });
  } else {
    const m = midA.length;
    const n = midB.length;
    const cols = n + 1;
    const dp = new Uint32Array((m + 1) * cols);

    for (let i = m - 1; i >= 0; i--) {
      const row = i * cols;
      const nextRow = (i + 1) * cols;
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[row + j] = dp[nextRow + j + 1] + 1;
        } else {
          const down = dp[nextRow + j];
          const right = dp[row + j + 1];
          dp[row + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({ kind: "same", text: midA[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        out.push({ kind: "del", text: midA[i] });
        i++;
      } else {
        out.push({ kind: "add", text: midB[j] });
        j++;
      }
    }
    while (i < m) out.push({ kind: "del", text: midA[i++] });
    while (j < n) out.push({ kind: "add", text: midB[j++] });
  }

  if (suffix > 0) out.push({ kind: "same", text: a.slice(a.length - suffix).join("") });

  return coalesceSpaceBridges(out);
}

function trimFromStart(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const raw = text.slice(text.length - maxChars);
  const space = raw.indexOf(" ");
  const clean = space > 0 && space < raw.length - 8 ? raw.slice(space + 1) : raw.trimStart();
  return `… ${clean}`;
}

function trimFromEnd(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const raw = text.slice(0, maxChars);
  const space = raw.lastIndexOf(" ");
  const clean = space > 8 ? raw.slice(0, space) : raw.trimEnd();
  return `${clean} …`;
}

// Shorten long unchanged spans around changes while keeping all deleted/added text intact.
export function shortenDiffSegments(
  segments: DiffSegment[],
  opts?: { contextChars?: number; shortenThreshold?: number },
): DiffSegment[] {
  const contextChars = opts?.contextChars ?? 55;
  const threshold = opts?.shortenThreshold ?? 180;
  const totalLen = segments.reduce((sum, s) => sum + s.text.length, 0);
  if (totalLen <= threshold) return segments;

  const hasChange = segments.some((s) => s.kind !== "same");
  if (!hasChange) {
    return [{ kind: "same", text: trimFromEnd(segments.map((s) => s.text).join(""), threshold) }];
  }

  const out: DiffSegment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.kind !== "same") {
      out.push(seg);
      continue;
    }

    const isFirst = i === 0;
    const isLast = i === segments.length - 1;
    if (isFirst) {
      out.push({ kind: "same", text: trimFromStart(seg.text, contextChars) });
    } else if (isLast) {
      out.push({ kind: "same", text: trimFromEnd(seg.text, contextChars) });
    } else if (seg.text.length > contextChars * 2 + 12) {
      const left = trimFromEnd(seg.text, contextChars);
      const right = trimFromStart(seg.text, contextChars);
      // Avoid double ellipsis when joining left ("... …") and right ("… ...").
      const joined = `${left} ${right.replace(/^…\s*/, "")}`;
      out.push({ kind: "same", text: joined });
    } else {
      out.push(seg);
    }
  }
  return mergeSegments(out);
}

// Convenience helper: source markdown/HTML -> readable passage -> word diff -> shortened around changes.
export function buildReadableDiff(
  beforeSource: string,
  afterSource: string,
  opts?: { contextChars?: number; shortenThreshold?: number },
): DiffSegment[] {
  const before = sourceToReadableText(beforeSource);
  const after = sourceToReadableText(afterSource);
  return shortenDiffSegments(diffWords(before, after), opts);
}
