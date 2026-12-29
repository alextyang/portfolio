import assert from "node:assert/strict";
import test from "node:test";
import {
  EDITOR_ORIGIN,
  buildEditorUrl,
  isAllowedPanelUrl,
  parseSitePanelResponse,
  queryLocalNetworkPermissions,
} from "./panelConfig.ts";

test("buildEditorUrl joins https://portfolio.lan with path only", () => {
  assert.equal(EDITOR_ORIGIN, "https://portfolio.lan");
  assert.equal(buildEditorUrl("/"), "https://portfolio.lan/");
  assert.equal(buildEditorUrl("/case/emails"), "https://portfolio.lan/case/emails");
  assert.equal(buildEditorUrl("/case/emails?track=off#results"), "https://portfolio.lan/case/emails");
  assert.equal(buildEditorUrl("/?dev=on&track=off#top"), "https://portfolio.lan/");
  assert.equal(buildEditorUrl(""), "https://portfolio.lan/");
  assert.equal(buildEditorUrl("?foo=1"), "https://portfolio.lan/");
  assert.equal(buildEditorUrl("#hash"), "https://portfolio.lan/");
  assert.equal(buildEditorUrl("case/cache"), "https://portfolio.lan/case/cache");
  assert.equal(buildEditorUrl("//case/cache"), "https://portfolio.lan/case/cache");
});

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

test("queryLocalNetworkPermissions handles prompt, fallback name, unknown errors, and granted change", async () => {
  class FakeStatus extends EventTarget {
    state;
    constructor(state) {
      super();
      this.state = state;
    }
  }

  // Fallback to older "local-network" name when "local-network-access" throws
  const legacyStatus = new FakeStatus("prompt");
  const handle = await queryLocalNetworkPermissions({
    async query({ name }) {
      if (name === "local-network-access") throw new TypeError("unknown permission");
      if (name === "local-network") return legacyStatus;
      throw new TypeError("unexpected");
    },
  });
  assert.equal(handle.state, "prompt");

  let grantedCalls = 0;
  const stop = handle.watchGranted(() => {
    grantedCalls += 1;
  });
  legacyStatus.state = "denied";
  legacyStatus.dispatchEvent(new Event("change"));
  assert.equal(grantedCalls, 0);

  legacyStatus.state = "granted";
  legacyStatus.dispatchEvent(new Event("change"));
  assert.equal(grantedCalls, 1);

  stop();
  legacyStatus.dispatchEvent(new Event("change"));
  assert.equal(grantedCalls, 1);

  // Browser throwing on all unknown names falls back to "unknown"
  const unknown = await queryLocalNetworkPermissions({
    async query() {
      throw new TypeError("unsupported");
    },
  });
  assert.equal(unknown.state, "unknown");
});


test("Edit button opens the same home page for every portfolio alias", () => {
  for (const page of ["/", "/portfolio", "/Portfolio", "/portfolio/k", "/Portfolio/Q0/", "/portfolio/a?p=resume#top"]) {
    assert.equal(buildEditorUrl(page), "https://portfolio.lan/");
  }
  assert.equal(buildEditorUrl("/portfolio/abc"), "https://portfolio.lan/portfolio/abc");
});
