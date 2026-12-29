import assert from "node:assert/strict";
import test from "node:test";
import type * as AnchorsMod from "./anchors";

const { doesCandidateBlockMatchAnchor, extractContext, findQuoteInText, layoutMarginCards } = (await import(
  new URL("./anchors.ts", import.meta.url).href,
)) as typeof AnchorsMod;

test("extractContext slices quote and 60-char prefix/suffix bounds", () => {
  const full = "A".repeat(80) + "target phrase" + "B".repeat(80);
  const ctx = extractContext(full, 80, 93);
  assert.equal(ctx.quote, "target phrase");
  assert.equal(ctx.prefix.length, 60);
  assert.equal(ctx.suffix.length, 60);
});

test("findQuoteInText disambiguates duplicate quotes using prefix and suffix", () => {
  const text = "First apple pie tastes great. Second apple pie tastes warm. Third apple pie tastes sweet.";
  const match = findQuoteInText(text, "apple pie", "Second ", " tastes warm");
  assert.ok(match);
  assert.equal(text.slice(match.start, match.end), "apple pie");
  assert.equal(match.start, text.indexOf("Second apple pie") + "Second ".length);
});

test("findQuoteInText falls back to whitespace-normalized matching", () => {
  const text = "Hello   world\nfrom   the   page";
  const match = findQuoteInText(text, "world from the");
  assert.ok(match);
  assert.equal(text.slice(match.start, match.end).replace(/\s+/g, " "), "world from the");
});

test("layoutMarginCards pushes overlapping cards down in order without overlap", () => {
  const pos = layoutMarginCards(
    [
      { id: "c1", desiredTop: 100, height: 120 },
      { id: "c2", desiredTop: 140, height: 100 },
      { id: "c3", desiredTop: 200, height: 80 },
    ],
    { gap: 10, minTop: 16 },
  );
  assert.equal(pos.get("c1"), 100);
  assert.equal(pos.get("c2"), 230); // 100 + 120 + 10
  assert.equal(pos.get("c3"), 340); // 230 + 100 + 10
});

test("layoutMarginCards keeps the focused card in place and pushes neighbors away", () => {
  const pos = layoutMarginCards(
    [
      { id: "c1", desiredTop: 200, height: 100 },
      { id: "c2", desiredTop: 240, height: 100 },
      { id: "c3", desiredTop: 260, height: 90 },
    ],
    { gap: 10, minTop: 16, focusedId: "c2" },
  );
  assert.equal(pos.get("c2"), 240);
  assert.equal(pos.get("c1"), 130); // 240 - 100 - 10
  assert.equal(pos.get("c3"), 350); // 240 + 100 + 10
});

test("layoutMarginCards prevents overlap even when focused card is near top edge", () => {
  const pos = layoutMarginCards(
    [
      { id: "c1", desiredTop: 20, height: 100 },
      { id: "c2", desiredTop: 40, height: 100 },
    ],
    { gap: 10, minTop: 16, focusedId: "c2" },
  );
  const top1 = pos.get("c1")!;
  const top2 = pos.get("c2")!;
  assert.ok(top1 >= 16);
  assert.ok(top2 >= top1 + 100 + 10, `cards must never overlap: ${top1}, ${top2}`);
});

test("Fix 5: doesCandidateBlockMatchAnchor rejects shifted blocks that lack the stored quote or element text", () => {
  const textAnchor = {
    kind: "text" as const,
    quote: "email publishing app",
    prefix: "Built an ",
    suffix: " supporting",
    path: "main > p:nth-of-type(2)",
  };
  // Shifted paragraph inserted above does NOT contain the quote -> must reject so quote search runs.
  assert.equal(
    doesCandidateBlockMatchAnchor(textAnchor, "Brand new paragraph inserted at the top of the case study.", "P"),
    false,
  );
  assert.equal(
    doesCandidateBlockMatchAnchor(textAnchor, "Built an email publishing app supporting 100 designs.", "P"),
    true,
  );

  const elemAnchor = {
    kind: "element" as const,
    tag: "h3",
    label: "Heading",
    text: "The Genre Project",
    path: "main h3",
  };
  assert.equal(doesCandidateBlockMatchAnchor(elemAnchor, "Some Other Heading", "H3"), false);
  assert.equal(doesCandidateBlockMatchAnchor(elemAnchor, "The Genre Project", "H3"), true);
});
