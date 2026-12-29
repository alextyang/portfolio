import assert from "node:assert/strict";
import test from "node:test";
import type * as DiffMod from "./diff";

const { buildReadableDiff, diffWords, shortenDiffSegments, sourceToReadableText } = (await import(
  new URL("./diff.ts", import.meta.url).href,
)) as typeof DiffMod;

test("sourceToReadableText strips markdown and HTML markup as the reader sees it", () => {
  const src =
    '## Build the schedule\n\nNeeded **15–25** emails with *live* `{Session Date}`, [docs](https://example.com), and <abbr title="Quality assurance">QA</abbr>.';
  assert.equal(
    sourceToReadableText(src),
    "Build the schedule\nNeeded 15–25 emails with live {Session Date}, docs, and QA.",
  );
});

test("diffWords produces word-level deletions and additions", () => {
  const segs = diffWords("I built shared React systems quickly.", "I built shared TypeScript systems reliably.");
  assert.deepEqual(segs, [
    { kind: "same", text: "I built shared " },
    { kind: "del", text: "React" },
    { kind: "add", text: "TypeScript" },
    { kind: "same", text: " systems " },
    { kind: "del", text: "quickly" },
    { kind: "add", text: "reliably" },
    { kind: "same", text: "." },
  ]);
});

test("diffWords handles identical, empty before, and empty after passages", () => {
  assert.deepEqual(diffWords("Same text", "Same text"), [{ kind: "same", text: "Same text" }]);
  assert.deepEqual(diffWords("", "Brand new"), [{ kind: "add", text: "Brand new" }]);
  assert.deepEqual(diffWords("Removed", ""), [{ kind: "del", text: "Removed" }]);
});

test("shortenDiffSegments trims long unchanged context around edits while keeping edits intact", () => {
  const prefix =
    "This is a very long introductory passage that sets up the background context for the entire case study and explains how the team originally ran its publishing process across many weeks of effort before ";
  const suffix =
    " and afterwards the whole organization adopted the workflow for every single course cohort and kept extending it for years to come without needing extra engineering support.";
  const segs = buildReadableDiff(`${prefix}old **system**${suffix}`, `${prefix}new **platform**${suffix}`, {
    contextChars: 40,
    shortenThreshold: 120,
  });

  const joined = segs.map((s) => s.text).join("");
  assert.ok(joined.startsWith("… "), `expected leading ellipsis, got: ${joined}`);
  assert.ok(joined.endsWith(" …"), `expected trailing ellipsis, got: ${joined}`);
  assert.ok(joined.length < (prefix + suffix).length / 2);

  const dels = segs.filter((s) => s.kind === "del").map((s) => s.text).join("");
  const adds = segs.filter((s) => s.kind === "add").map((s) => s.text).join("");
  assert.equal(dels, "old system");
  assert.equal(adds, "new platform");
});

test("shortenDiffSegments collapses long unchanged middle spans between two edits", () => {
  const middle =
    " and then there is a long stretch of completely unchanged text sitting right between the first edit and the second edit in this paragraph so we should collapse the middle cleanly ";
  const segs = shortenDiffSegments(
    diffWords(`Alpha${middle}Beta`, `Alpha2${middle}Beta2`),
    { contextChars: 30, shortenThreshold: 100 },
  );
  const middleSeg = segs.find((s) => s.kind === "same");
  assert.ok(middleSeg && middleSeg.text.includes("…"));
});
