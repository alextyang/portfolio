import assert from "node:assert/strict";
import test from "node:test";
import type * as Policy from "./phraseRotation";
const { mayTurn, splitPhrase, revealDuration, HOLD_MS, FADE_OUT_MS, PICK_HOLD_MS } =
  await import(new URL("./phraseRotation.ts", import.meta.url).href) as typeof Policy;

test("every work condition independently holds rotation, including the pick cooldown", () => {
  const idle = { hidden: false, panel: false, hovered: false, focused: false,
    selected: false, busy: false, dragging: false, now: 20000, pickedUntil: 15000 };
  assert.equal(mayTurn(idle), true);
  for (const key of ["hidden", "panel", "hovered", "focused", "selected", "busy", "dragging"] as const) {
    assert.equal(mayTurn({ ...idle, [key]: true }), false, key);
  }
  assert.equal(mayTurn({ ...idle, now: 14999 }), false);
  assert.equal(mayTurn({ ...idle, now: 15000 }), true);
  assert.equal(PICK_HOLD_MS, 15000);
});

test("word indices run across soft breaks without losing edited whitespace or blank lines", () => {
  const text = "Pending  copy\n\nwith\tchanges\n";
  const tokens = splitPhrase(text);
  assert.equal(tokens.map(t => t.value).join(""), text);
  assert.deepEqual(tokens.filter(t => t.word !== null), [
    { value: "Pending", word: 0 }, { value: "copy", word: 1 },
    { value: "with", word: 2 }, { value: "changes", word: 3 },
  ]);
  assert.equal(tokens.filter(t => t.value === "\n").length, 3);
  assert.deepEqual(splitPhrase(""), []);
});

test("reveal, hold, and fade match live timing", () => {
  assert.equal(revealDuration("one"), 2000);
  assert.equal(revealDuration("one two\nthree"), 2500);
  assert.equal(HOLD_MS, 3000);
  assert.equal(FADE_OUT_MS, 450);
});
