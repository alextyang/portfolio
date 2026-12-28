import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
// @ts-expect-error Node strip-types requires explicit source extensions.
import { createTransport, BUFFER_BYTES, BUFFER_EVENTS, RETRY_MS } from "./transport.ts";
// @ts-expect-error Node strip-types requires explicit source extensions.
import { canCollect } from "./helpers.ts";

const settle = async () => { await setImmediate(); await setImmediate(); };
const response = (status = 200) => ({ ok: status < 400, status, json: async () => ({ cache: "new-cache" }) }) as Response;
function setup(fetcher: typeof fetch, initialCache = "cache") {
    let enabled = true, hidden = false, cache = initialCache;
    let fatal = 0, dropped = 0, successes = 0;
    const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
    const transport = createTransport({
        base: "https://collector.test/", fetch: fetcher, enabled: () => enabled, hidden: () => hidden,
        cache: () => cache, saveCache: value => { cache = value; },
        schedule(run, ms) {
            const timer = { run, ms, cancelled: false }; timers.push(timer);
            return () => { timer.cancelled = true; };
        },
        onFatal() { fatal++; }, onDrop() { dropped++; }, onSuccess() { successes++; },
    });
    return { transport, timers, hidden(value: boolean) { hidden = value; }, enabled(value: boolean) { enabled = value; },
        state: () => ({ fatal, dropped, successes, cache }),
        async retry() {
            const timer = timers.find(item => !item.cancelled);
            assert.ok(timer); assert.equal(timer.ms, RETRY_MS);
            timer.cancelled = true; timer.run(); await settle();
        },
    };
}

test("GPC and DNT browsers still send replay through fake fetch", async () => {
    const browser = { webdriver: false, globalPrivacyControl: true, doNotTrack: "1" };
    const calls: string[] = [];
    const h = setup(async (_url, init) => { calls.push(String(init?.body)); return response(); });
    assert.equal(canCollect("alex.garden", browser, false), true);
    if (canCollect("alex.garden", browser, false)) h.transport.enqueue("record", '{"type":"record"}');
    await settle(); assert.deepEqual(calls, ['{"type":"record"}']);
    assert.equal(canCollect("alex.garden", { ...browser, webdriver: true }, false), false);
    assert.equal(canCollect("alex.garden", browser, true), false);
});

for (const first of ["network", 429, 503] as const) {
    test(`retries ${first} after 12 seconds, in order, with refreshed cache`, async () => {
        const calls: { body: string; cache: string | undefined }[] = [];
        const h = setup(async (_url, init) => {
            calls.push({ body: String(init?.body), cache: (init?.headers as Record<string, string>)["x-umami-cache"] });
            if (calls.length === 1) { if (first === "network") throw Error("offline"); return response(first); }
            return response();
        }, "old-cache");
        h.transport.enqueue("send", "first"); h.transport.enqueue("send", "second"); await settle();
        assert.deepEqual(calls.map(item => item.body), ["first"]);
        assert.equal(h.state().fatal, 0); assert.ok(h.transport.stats().waiting);
        await h.retry();
        assert.deepEqual(calls.map(item => item.body), ["first", "first", "second"]);
        assert.equal(calls[2].cache, "new-cache"); assert.equal(h.state().fatal, 0);
        assert.equal(h.transport.stats().bytes, 0);
    });
}

test("an ad blocker gets only three attempts across the whole page load", async () => {
    let calls = 0;
    const h = setup(async () => { calls++; throw Error("blocked"); });
    h.transport.enqueue("send", "first"); h.transport.enqueue("send", "second"); await settle();
    await h.retry(); await h.retry();
    assert.equal(calls, 3); assert.equal(h.state().fatal, 1);
    assert.equal(h.transport.enqueue("send", "later"), false); assert.equal(calls, 3);
});

test("a working visit gives up only after both retries; permanent 4xx stops immediately", async () => {
    let calls = 0;
    const h = setup(async () => response(++calls === 1 ? 200 : 500));
    h.transport.enqueue("send", "success"); await settle();
    h.transport.enqueue("record", "failure"); await settle(); await h.retry(); await h.retry();
    assert.equal(calls, 4); assert.equal(h.state().fatal, 1);
    for (const status of [400, 401, 403, 413]) {
        const permanent = setup(async () => response(status));
        permanent.transport.enqueue("send", "bad"); await settle();
        assert.equal(permanent.state().fatal, 1); assert.equal(permanent.timers.length, 0);
    }
});

test("queue bytes and event counts stay bounded during backoff, and drops request a fresh snapshot", async () => {
    const h = setup(async () => { throw Error("offline"); });
    h.transport.enqueue("send", "first"); await settle();
    assert.ok(h.transport.stats().waiting);
    for (let i = 0; i < 30; i++) h.transport.enqueue("record", "x".repeat(300000), 200);
    assert.ok(h.transport.stats().bytes <= BUFFER_BYTES);
    assert.ok(h.transport.stats().events <= BUFFER_EVENTS);
    assert.ok(h.state().dropped > 0);
    // The request being retried is retained despite purging replay mutations.
    await h.retry(); assert.equal(h.state().fatal, 0);
    h.transport.stop(); assert.equal(h.transport.stats().bytes, 0);
});

test("the 60 KB keepalive budget includes send bodies and releases on success or rejection", async () => {
    const calls: { keepalive: boolean; resolve: (value: Response) => void; reject: (reason: Error) => void }[] = [];
    const h = setup((_url, init) => new Promise((resolve, reject) => { calls.push({ keepalive: !!init?.keepalive, resolve, reject }); }));
    h.transport.enqueue("send", "handshake"); calls.shift()!.resolve(response()); await settle();
    h.hidden(true);
    h.transport.enqueue("send", "a".repeat(20000), 1, true);
    h.transport.enqueue("record", "b".repeat(35000), 1, true);
    h.transport.enqueue("record", "c".repeat(10000), 1, true);
    h.transport.enqueue("record", "d".repeat(60001), 1, true);
    assert.deepEqual(calls.map(item => item.keepalive), [true, true, false, false]);
    assert.equal(h.transport.stats().keepaliveBytes, 55000);
    calls[0].resolve(response()); calls[1].reject(Error("keepalive quota")); calls[2].resolve(response()); calls[3].resolve(response());
    await settle(); assert.equal(h.transport.stats().keepaliveBytes, 0); assert.equal(h.state().fatal, 0);
    await h.retry(); assert.equal(calls.at(-1)?.keepalive, true);
    calls.at(-1)!.resolve(response()); await settle();
    assert.equal(h.transport.stats().keepaliveBytes, 0); assert.equal(h.state().fatal, 0);
});

test("hidden rejections never end a working visit, even when it becomes visible before rejection", async () => {
    let calls = 0;
    const h = setup(async () => { if (++calls === 1) return response(); throw Error("offline"); });
    h.transport.enqueue("send", "success"); await settle();
    h.hidden(true); h.transport.enqueue("record", "hidden", 1, true); h.hidden(false); await settle();
    // Lifecycle provenance stays attached to the request through its retries.
    await h.retry(); await h.retry();
    assert.equal(h.state().fatal, 0); assert.ok(h.state().dropped > 0);
    h.transport.enqueue("send", "later"); await settle(); assert.equal(calls, 5);
    h.transport.stop();
});

test("hidden startup failures are quiet, bounded, and never exceed three attempts", async () => {
    let calls = 0;
    const h = setup(async () => { calls++; throw Error("blocked"); });
    h.hidden(true); h.transport.enqueue("send", "first", 1, true); await settle(); await h.retry(); await h.retry();
    h.hidden(false); h.transport.enqueue("send", "later"); await settle();
    assert.equal(calls, 3); assert.equal(h.state().fatal, 0); assert.equal(h.transport.stats().bytes, 0);
});

test("opting out cancels the delayed retry without another fetch", async () => {
    let calls = 0;
    const h = setup(async () => { calls++; throw Error("offline"); });
    h.transport.enqueue("send", "first"); await settle(); h.enabled(false); h.transport.stop();
    assert.ok(h.timers.every(timer => timer.cancelled)); assert.equal(calls, 1);
});

test("in-flight startup requests use only three calls and queued work resumes after success", async () => {
    const calls: { body: string; resolve: (value: Response) => void }[] = [];
    const h = setup((_url, init) => new Promise(resolve => { calls.push({ body: String(init?.body), resolve }); }));
    h.hidden(true);
    for (const body of ["one", "two", "three", "four"]) h.transport.enqueue("send", body, 1, true);
    assert.equal(calls.length, 3); assert.equal(h.state().fatal, 0);
    calls[0].resolve(response()); calls[1].resolve(response()); calls[2].resolve(response()); await settle();
    assert.deepEqual(calls.map(item => item.body), ["one", "two", "three", "four"]);
    calls[3].resolve(response()); await settle(); assert.equal(h.transport.stats().bytes, 0);
});

test("event-count backpressure applies even to tiny chunks", async () => {
    const h = setup(async () => { throw Error("offline"); });
    h.transport.enqueue("send", "first"); await settle();
    for (let i = 0; i < 30; i++) h.transport.enqueue("record", "tiny", 200);
    assert.ok(h.state().dropped > 0);
    assert.ok(h.transport.stats().events <= BUFFER_EVENTS);
    assert.ok(h.transport.stats().bytes < 1000);
    h.transport.stop();
});

test("exhausted hidden flush leaves no backpressure and a later replay can be sent", async () => {
    let calls = 0;
    const h = setup(async () => { calls++; return response(calls >= 2 && calls <= 4 ? 503 : 200); });
    h.transport.enqueue("send", "handshake"); await settle();
    h.hidden(true); h.transport.enqueue("record", "old", 1, true); await settle(); await h.retry(); await h.retry();
    assert.equal(h.state().fatal, 0);
    assert.equal(h.transport.stats().events, 0); assert.equal(h.transport.stats().waiting, false);
    h.hidden(false); h.transport.enqueue("record", "fresh full snapshot"); await settle();
    assert.equal(calls, 5); assert.equal(h.state().successes, 2);
});
