import assert from "node:assert/strict";
import test from "node:test";
import type * as SelectionMod from "./selection";

const {
  computeAutoScrollDelta,
  hitTestBoxes,
  mergeSelectionIds,
  normalizeRect,
  rectsIntersect,
  toggleSelectionId,
} = (await import(new URL("./selection.ts", import.meta.url).href)) as typeof SelectionMod;

test("normalizeRect handles drags in any direction", () => {
  assert.deepEqual(normalizeRect(300, 400, 120, 80), {
    left: 120,
    top: 80,
    right: 300,
    bottom: 400,
  });
});

test("hitTestBoxes matches every touched box and skips non-overlapping boxes", () => {
  const items = [
    { id: "above", rect: { left: 100, top: 10, right: 300, bottom: 50 } },
    { id: "poster1", rect: { left: 100, top: 100, right: 250, bottom: 300 } },
    { id: "poster2", rect: { left: 270, top: 100, right: 420, bottom: 300 } },
    { id: "para", rect: { left: 100, top: 320, right: 500, bottom: 380 } },
    { id: "below", rect: { left: 100, top: 450, right: 500, bottom: 500 } },
  ];

  const marquee = normalizeRect(80, 150, 350, 340);
  const hits = hitTestBoxes(marquee, items).map((x) => x.id);
  assert.deepEqual(hits, ["poster1", "poster2", "para"]);
  assert.equal(rectsIntersect(marquee, items[0].rect), false);
  assert.equal(rectsIntersect(marquee, items[4].rect), false);
});

test("mergeSelectionIds and toggleSelectionId implement Shift-drag and Shift-click", () => {
  assert.deepEqual(mergeSelectionIds(["a", "b"], ["b", "c"], true), ["a", "b", "c"]);
  assert.deepEqual(mergeSelectionIds(["a", "b"], ["c"], false), ["c"]);
  assert.deepEqual(toggleSelectionId(["a", "b"], "b"), ["a"]);
  assert.deepEqual(toggleSelectionId(["a", "b"], "c"), ["a", "b", "c"]);
});

test("computeAutoScrollDelta scrolls near top and bottom edges only", () => {
  assert.equal(computeAutoScrollDelta(400, 800), 0);
  assert.ok(computeAutoScrollDelta(10, 800) < 0);
  assert.ok(computeAutoScrollDelta(790, 800) > 0);
});
