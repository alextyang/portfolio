import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node strip-types requires the source extension; the app uses bundler resolution.
import { normalizePath, referralPayload, currentRef, clickLabel, trackingOff, normalizeRef, normalizeUrl, rememberedRef, REF_LIFETIME, replayChunks, sanitizeReplay, type ReplayEvent } from "./helpers.ts";

test("application refs are normalized and limited", () => {
    assert.equal(normalizeRef("  ACME  Corp! "), "acme-corp");
    assert.equal(normalizeRef("---"), "");
    assert.equal(normalizeRef(null), "");
    assert.equal(normalizeRef("a".repeat(80)).length, 50);
});
test("recorded URLs preserve only page, p and normalized ref in stable order", () => {
    assert.equal(normalizeUrl("/case/cache?print=on&ref=ACME%20Corp&stats=1&track=on#x"), "/case/cache?ref=acme-corp");
    assert.equal(normalizeUrl("https://alex.garden/portfolio?ref=acme&p=resume&print=off"), "/portfolio?p=resume&ref=acme");
    assert.equal(normalizeUrl("/?p=contact"), "/?p=contact");
    assert.equal(normalizeUrl("/?print=on"), "/");
    assert.equal(normalizeUrl("/case/cache?ref=---"), "/case/cache");
});
test("remembered ref expires at 90 days and rejects invalid storage", () => {
    const raw = JSON.stringify({ ref: "ACME", date: 100 });
    assert.equal(rememberedRef(raw, 101), "acme");
    assert.equal(rememberedRef(raw, 100 + REF_LIFETIME), "");
    assert.equal(rememberedRef(raw, 99), "");
    assert.equal(rememberedRef("bad", 101), "");
});
test("replay removes rendering layers but retains print geometry and IDs", () => {
    const blocked = new Set<number>();
    const event: ReplayEvent = { type: 2, timestamp: 1, data: { node: { id: 1, type: 2, tagName: "html", attributes: { "data-print": "1", "data-print-gl": "hardware", "data-atoms": "" }, childNodes: [
        { id: 2, type: 2, attributes: { "data-ink-ready": "live" } },
        { id: 3, type: 2, attributes: { "data-page-print-overlay": "" }, childNodes: [{ id: 4, type: 2 }] },
    ] } } };
    const clean = sanitizeReplay(event, blocked)!;
    const node = clean.data.node as { attributes: object; childNodes: { attributes: object }[] };
    assert.deepEqual(node.attributes, { "data-print": "1", "data-replay": "" });
    assert.equal(node.childNodes.length, 1);
    assert.deepEqual(node.childNodes[0].attributes, {});
    assert.ok(blocked.has(4));
    assert.equal(sanitizeReplay({ type: 3, timestamp: 2, data: { source: 0, attributes: [{ id: 2, attributes: { "data-ink-ready": "live" } }], adds: [], texts: [], removes: [] } }, blocked), null);
});
test("large events fragment in Umami format, round trip, and respect byte/count limits", () => {
    const event: ReplayEvent = { type: 2, timestamp: 12, data: { text: '😀"\\'.repeat(180000) } };
    const chunks = replayChunks([event, ...Array.from({ length: 401 }, (_, i) => ({ type: 3, timestamp: 13 + i, data: {} }))], 500);
    const fragments: string[] = [];
    chunks.forEach((chunk, i) => {
        assert.equal(chunk.timestamp, 500 + i);
        assert.ok(Buffer.byteLength(chunk.body) <= 500000);
        const events = JSON.parse(chunk.body).payload.events;
        assert.ok(events.length <= 200);
        for (const item of events) if (item.type === "umami:rrweb-event-fragment") fragments.push(item.data.value);
    });
    assert.deepEqual(JSON.parse(fragments.join("")), event);
});
test("print figure spacers restore their source through later src mutations", () => {
    const blocked = new Set<number>(), sources = new Map<number, string>();
    const snapshot: ReplayEvent = { type: 2, timestamp: 1, data: { node: { id: 1, type: 2, tagName: "img", attributes: { src: "data:image/svg+xml,blank", "data-figure-src": "/case/cache/cohort-selector.png", "data-print-figure": "paper", style: '--live-ink: url("data:image/webp;base64,abc"); width: calc(100% - 8px); color: red' } } } };
    const clean = sanitizeReplay(snapshot, blocked, sources, "https://alex.garden")!;
    const node = clean.data.node as { attributes: Record<string, unknown> };
    assert.equal(node.attributes.src, "https://alex.garden/case/cache/cohort-selector.png");
    assert.equal(node.attributes["data-print-figure"], null);
    assert.equal(node.attributes.style, "width: calc(100% - 8px); color: red");
    const mutation = sanitizeReplay({ type: 3, timestamp: 2, data: { source: 0, attributes: [{ id: 1, attributes: { src: "data:image/svg+xml,another-blank" } }] } }, blocked, sources)!;
    assert.equal((mutation.data.attributes as { attributes: { src: string } }[])[0].attributes.src, "https://alex.garden/case/cache/cohort-selector.png");
});
test("blocked print roots are removed even when rrweb emits only size placeholders", () => {
    const clean = sanitizeReplay({ type: 2, timestamp: 1, data: { node: { id: 1, type: 0, childNodes: [
        { id: 2, type: 2, attributes: { rr_width: "1440px", rr_height: "2444px" } },
        { id: 3, type: 2, tagName: "main", attributes: {} },
    ] } } }, new Set(), new Map(), "https://alex.garden", new Set([2]))!;
    assert.equal((clean.data.node as { childNodes: { id: number }[] }).childNodes.length, 1);
    assert.equal((clean.data.node as { childNodes: { id: number }[] }).childNodes[0].id, 3);
});


test("tracking choice handles dev cookies, stripped parameters and explicit overrides", () => {
    assert.equal(trackingOff("?track=off", "", false), true);
    assert.equal(trackingOff("?track=on", "dev-panel=1", true), false);
    assert.equal(trackingOff("?dev=on", "", false), true);
    assert.equal(trackingOff("?dev=off", "dev-panel=1", true), false);
    assert.equal(trackingOff("", "other=1; dev-panel=1; theme=dark", false), true);
    assert.equal(trackingOff("", "not-dev-panel=1", false), false);
    assert.equal(trackingOff("?track=off", "dev-panel=1", true, false), false);
    assert.equal(trackingOff("?track=on", "dev-panel=1", false, true), true);
});
test("fitted render attributes and colour plates do not blank replay figures", () => {
    const clean = sanitizeReplay({ type: 2, timestamp: 1, data: { node: { id: 1, type: 2, attributes: {
        "data-fitted": "riso", style: '--fitted: url("/fitted.webp"); --colour: url("/colour.png"); width: 100%'
    } } } }, new Set())!;
    assert.deepEqual((clean.data.node as { attributes: object }).attributes, { style: "width: 100%" });
});
test("mutation anchors skip stripped siblings, with null as a safe fallback", () => {
    const event: ReplayEvent = { type: 3, timestamp: 1, data: { source: 0, adds: [{ parentId: 1, nextId: 2, node: { id: 4, type: 2, tagName: "p", attributes: {} } }] } };
    const fallback = sanitizeReplay(event, new Set([2]))!;
    assert.equal((fallback.data.adds as { nextId: number | null }[])[0].nextId, null);
    const resolved = sanitizeReplay(event, new Set([2]), undefined, undefined, undefined, id => id === 2 ? 3 : null)!;
    assert.equal((resolved.data.adds as { nextId: number | null }[])[0].nextId, 3);
});
test("snapshot and mutation resource URLs remain on the captured page origin", () => {
    const attrs = { src: "images/a.png", href: "/styles/main.css", poster: "../poster.png", srcset: "/one.png 1x, images/two.png 2x", style: 'background: url("../tile.png"); mask: url(#ink)' };
    const blocked = new Set<number>();
    const clean = sanitizeReplay({ type: 2, timestamp: 1, data: { node: { id: 1, type: 2, attributes: attrs } } }, blocked, undefined, "https://alex.garden/case/emails")!;
    const expected = { src: "https://alex.garden/case/images/a.png", href: "https://alex.garden/styles/main.css", poster: "https://alex.garden/poster.png", srcset: "https://alex.garden/one.png 1x, https://alex.garden/case/images/two.png 2x", style: 'background: url("https://alex.garden/tile.png"); mask: url("https://alex.garden/case/emails#ink")' };
    assert.deepEqual((clean.data.node as { attributes: object }).attributes, expected);
    const mutation = sanitizeReplay({ type: 3, timestamp: 2, data: { source: 0, attributes: [{ id: 1, attributes: attrs }] } }, blocked, undefined, "https://alex.garden/case/emails")!;
    assert.deepEqual((mutation.data.attributes as { attributes: object }[])[0].attributes, expected);
});


// A small DOM-shaped fixture keeps these checks runnable in node:test without
// adding a DOM package. querySelector implements the helper's heading selector.
function labelElement(tag: string, children: (string | Element)[], attrs: Record<string, string> = {}): Element {
    const childNodes = children.map(child => typeof child === "string"
        ? { nodeType: 3, textContent: child, childNodes: [] } : child);
    return {
        nodeType: 1, childNodes,
        textContent: childNodes.map(child => child.textContent).join(""),
        getAttribute: (name: string) => attrs[name] ?? null,
        querySelector: () => {
            for (const child of children) {
                if (typeof child === "string") continue;
                if (child.getAttribute("data-test-heading") === "yes") return child;
                const nested = child.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"]');
                if (nested) return nested;
            }
            return null;
        },
        // Mark heading fixtures without requiring a browser's selector engine.
        ...( /^h[1-6]$/.test(tag) || attrs.role === "heading" ? {
            getAttribute: (name: string) => name === "data-test-heading" ? "yes" : attrs[name] ?? null,
        } : {}),
    } as unknown as Element;
}

test("card click label uses its heading without the description", () => {
    const card = labelElement("a", [labelElement("h2", ["Automating Email Production"]), labelElement("p", ["Cut email production time by 75%"])]);
    assert.equal(clickLabel(card), "Automating Email Production");
    assert.equal(clickLabel(labelElement("a", [labelElement("div", ["Role heading"], { role: "heading" }), "Description"])), "Role heading");
});
test("click label separates adjacent spans and normalizes whitespace", () => {
    assert.equal(clickLabel(labelElement("button", [labelElement("span", ["  Open"]), labelElement("span", ["resume  "])])), "Open resume");
});
test("click label prefers aria-label and limits normalized text to 60 characters", () => {
    assert.equal(clickLabel(labelElement("a", [labelElement("h1", ["Heading"]), "Description"], { "aria-label": "  Read   this case  " })), "Read this case");
    assert.equal(clickLabel(labelElement("button", [], { "aria-label": "x".repeat(70) })), "x".repeat(60));
});
test("plain button click label is unchanged", () => {
    assert.equal(clickLabel(labelElement("button", ["Download resume"])), "Download resume");
});

// Experiment canvases share the globe's recording exclusion and readiness attributes.
test("moving experiment print layers leave the still poster in replays", () => {
    for (const kind of ["campfire", "party-game", "emotion"]) {
        const blocked = new Set<number>();
        const clean = sanitizeReplay({ type: 2, timestamp: 1, data: { node: {
            id: 1, type: 2, tagName: "div", attributes: {
                "data-ink": `${kind}-poster`, "data-genre-print-ready": "software",
            }, childNodes: [
                { id: 2, type: 2, tagName: "img", attributes: { src: `/${kind}-print-poster.png` } },
                { id: 3, type: 2, tagName: "div", attributes: { class: "genre-print-layer", "data-genre-print-mode": "software" },
                    childNodes: [{ id: 4, type: 2, tagName: "canvas", attributes: { "data-genre-print-canvas": "" } }] },
            ],
        } } }, blocked)!;
        const node = clean.data.node as { attributes: Record<string, unknown>; childNodes: { id: number }[] };
        assert.deepEqual(node.attributes, { "data-ink": `${kind}-poster` });
        assert.deepEqual(node.childNodes.map(child => child.id), [2]);
        assert.ok(blocked.has(3));
        assert.ok(blocked.has(4));
    }
});

test("short referral paths retain exact identity and normalize only the page", () => {
    for (const host of ["alexya.ng", "alex.garden", "www.alexya.ng", "www.alex.garden"]) {
        for (const path of ["/portfolio/k", "/Portfolio/K", "/Portfolio/a0/"]) {
            const code = host.replace(/^www\./, "") + path.replace(/\/$/, "");
            assert.equal(currentRef(host, path, "?ref=OTHER"), code);
            assert.equal(rememberedRef(JSON.stringify({ref: code, date: 10}), 11), code);
            assert.equal(normalizeUrl(`https://${host}${path}?p=resume`), "/portfolio?p=resume");
            // Both wire fields use the exact captured value, without normalization.
            assert.deepEqual(JSON.parse(JSON.stringify(referralPayload(currentRef(host, path, "")))), {tag: code, data: {application: code}});
        }
    }
    for (const path of ["/portfolio/abc", "/PORTFOLIO/k", "/Portfolio/!", "/portfolio/a/more"]) {
        assert.equal(currentRef("alexya.ng", path, "?ref=Acme%20Corp"), "acme-corp");
    }
    assert.equal(currentRef("evil.example", "/portfolio/k", ""), "");
    assert.equal(normalizeUrl("/Portfolio"), "/portfolio");
});


test("recorder path comparisons use the same page for aliases, commits and clicks", () => {
    for (const path of ["/portfolio", "/portfolio/k", "/Portfolio/k", "/Portfolio", "/Portfolio/k/?p=resume"]) {
        assert.equal(normalizePath(path), "/portfolio");
        assert.equal(normalizePath("https://alexya.ng" + path), normalizePath("/portfolio"));
    }
    assert.equal(normalizePath("/case/cache?p=resume"), "/case/cache");
    assert.equal(normalizePath("/portfolio/abc"), "/portfolio/abc");
});

test("live flow canvases and capture attributes never enter visit replays", () => {
    const blocked = new Set<number>();
    const snapshot: ReplayEvent = { type: 2, timestamp: 1, data: { node: {
        id: 1, type: 2, tagName: "div", attributes: { "data-run": "1a", "data-live-flow-ready": "1", "data-print-flow-source": "1-ahead" },
        childNodes: [{ id: 2, type: 2, tagName: "canvas", attributes: { "data-print-flow": "" } }],
    } } };
    const clean = sanitizeReplay(snapshot, blocked)!;
    const node = clean.data.node as { attributes: object; childNodes: unknown[] };
    assert.deepEqual(node.attributes, { "data-run": "1a" });
    assert.equal(node.childNodes.length, 0);
    assert.ok(blocked.has(2));
});
