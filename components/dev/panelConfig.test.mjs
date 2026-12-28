import assert from "node:assert/strict";
import test from "node:test";
import { isAllowedPanelUrl, parseSitePanelResponse } from "./panelConfig.ts";

test("isAllowedPanelUrl accepts only https://visits.lan URLs", () => {
  assert.equal(isAllowedPanelUrl("https://visits.lan/"), true);
  assert.equal(isAllowedPanelUrl("https://visits.lan/applications?range=7d#top"), true);
  assert.equal(isAllowedPanelUrl("https://visits.lan:443/visits"), true);

  assert.equal(isAllowedPanelUrl("http://visits.lan/visits"), false);
  assert.equal(isAllowedPanelUrl("https://visits.lan:8443/visits"), false);
  assert.equal(isAllowedPanelUrl("https://sub.visits.lan/visits"), false);
  assert.equal(isAllowedPanelUrl("https://visits.lan.evil.test/"), false);
  assert.equal(isAllowedPanelUrl("https://alexya.ng/"), false);
  assert.equal(isAllowedPanelUrl("https://user:pass@visits.lan/"), false);
  assert.equal(isAllowedPanelUrl("javascript:alert(1)"), false);
  assert.equal(isAllowedPanelUrl("/relative"), false);
  assert.equal(isAllowedPanelUrl(""), false);
});

test("parseSitePanelResponse filters invalid entries and deduplicates by id", () => {
  const result = parseSitePanelResponse({
    pages: [
      { id: "applications", label: "Applications", url: "https://visits.lan/applications" },
      { id: "bad-host", label: "Bad", url: "https://evil.test/steal" },
      { id: "bad-proto", label: "HTTP", url: "http://visits.lan/visits" },
      { id: "applications", label: "Duplicate", url: "https://visits.lan/dup" },
      { id: "visits", label: "Visits", url: "https://visits.lan/visits" },
      { id: "", label: "Empty id", url: "https://visits.lan/empty" },
      { id: "no-label", label: "   ", url: "https://visits.lan/nolabel" },
      null,
      42,
    ],
  });

  assert.deepEqual(result, [
    { id: "applications", label: "Applications", url: "https://visits.lan/applications" },
    { id: "visits", label: "Visits", url: "https://visits.lan/visits" },
  ]);
});

test("parseSitePanelResponse handles malformed payloads", () => {
  assert.deepEqual(parseSitePanelResponse(null), []);
  assert.deepEqual(parseSitePanelResponse({}), []);
  assert.deepEqual(parseSitePanelResponse({ pages: "nope" }), []);
});
