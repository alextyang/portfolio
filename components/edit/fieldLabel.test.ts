import assert from "node:assert/strict";
import test from "node:test";
import type * as LabelMod from "./fieldLabel";
const { fieldLabel } = (await import(new URL("./fieldLabel.ts", import.meta.url).href)) as typeof LabelMod;

function field(text: string, headings: string[] = [], posterTitle?: string): HTMLElement {
  const body = {};
  const scope = {
    parentElement: body,
    querySelectorAll: () => headings.map(textContent => ({ textContent, compareDocumentPosition: () => 4 })),
  };
  return {
    textContent: text,
    ownerDocument: { body },
    parentElement: scope,
    closest: () => posterTitle ? { querySelector: () => ({ textContent: posterTitle }) } : null,
  } as unknown as HTMLElement;
}

test("field labels identify intro lines, poster owners, and local section headings", () => {
  assert.equal(fieldLabel(field("Rotating text"), "home:phrase:0"), "Intro line 1");
  assert.equal(fieldLabel(field("Rotating text"), "home:phrase:2"), "Intro line 3");
  assert.equal(fieldLabel(field("Caption", [], "The Genre Project"), "poster:genre-caption:sub"), "The Genre Project, subtitle");
  assert.equal(fieldLabel(field("The Genre Project", [], "The Genre Project"), "poster:genre-caption:title"), "The Genre Project, title");
  assert.equal(fieldLabel(field("Work paragraph", ["Developer @ Center Centre"]), "home:work"), "Developer @ Center Centre");
  assert.equal(fieldLabel(field("Resume paragraph", ["Resume", "Education"]), "header:paragraph"), "Education");
  assert.equal(fieldLabel(field("List item", ["Selected Work"]), "header:item"), "Selected Work");
  assert.equal(fieldLabel(field("Caption", [], "x".repeat(150)), "poster:genre-caption:sub").length, 120);
});
