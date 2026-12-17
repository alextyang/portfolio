#!/usr/bin/env node
// Run from the project root after npm run build. No external profiles or write access to the CDN.
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";
import path from "node:path";

const { values: options } = parseArgs({ options: {
    help: { type: "boolean", short: "h" },
    url: { type: "string" },
    out: { type: "string", default: "out/phase5/results" },
    modes: { type: "string", default: "metal,swift,swift4,off,webkit" },
    devices: { type: "string", default: "desktop,phone" },
    pages: { type: "string", default: "home,emails,cache" },
    distance: { type: "string", default: "0" },
} });
if (options.help) {
    console.log("Usage: node scripts/perf-print.mjs [--url http://127.0.0.1:3000] [--out out/phase5/results]\n" +
        "  [--modes metal,swift,swift4,off,webkit] [--devices desktop,phone] [--pages home,emails,cache]\n" +
        "  [--distance 0]  0 = full document; positive = cap CSS px per direction for a smoke test.\n" +
        "Build production first. Without --url starts/stops a private Next server. Requires installed Google Chrome,\n" +
        "playwright-core and matching WebKit. Uses the configured asset host. Cold contexts; serial trials.\n" +
        "Records FCP/DOM proof + exact ink, ink payloads, 1500/5000 px/s scroll, gaps, main work, inputs,\n" +
        "movie playback, route navigation and edge captures. Physical Safari rubber-band/toolbars need device QA.");
    process.exit(0);
}

const { chromium, webkit } = await import("playwright-core");

const args = { metal: ["--use-angle=metal"], swift: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    off: ["--disable-gpu", "--disable-webgl"], webkit: [] };
args.swift4 = args.swift;
const devices = { desktop: { width: 1440, height: 900, dpr: 2 }, phone: { width: 390, height: 844, dpr: 3 } };
const pages = { home: "/", emails: "/case/emails", cache: "/case/cache" };
const select = (key, all) => options[key].split(",").map(name => {
    if (!Object.hasOwn(all, name)) throw Error("Invalid --" + key + ": " + name);
    return name;
});
const modes = select("modes", args), sizes = select("devices", devices), routes = select("pages", pages);
const distance = Number(options.distance);
if (!(Number.isFinite(distance) && distance >= 0)) throw Error("Invalid --distance");
const output = file => path.join(options.out, file);
await mkdir(options.out, { recursive: true });
const save = (name, data) => writeFile(output(name + ".json"), JSON.stringify(data, null, 2) + "\n");
let server, base = options.url;
async function serve() {
    if (base) return;
    const port = 48000 + process.pid % 10000;
    base = "http://127.0.0.1:" + port;
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)],
        { stdio: "inherit" });
    for (let i = 0; i < 100 && server.exitCode == null; i++) {
        await sleep(150);
        if (await fetch(base).then(r => r.ok, () => false) && server.exitCode == null) return;
    }
    throw Error("Production server did not start");
}

// Inject before the application. Count actual main GL submissions, not renderer labels.
// Worker submissions and synchronous print slices come from the opt-in stats surface.
function instrument() {
    const q = window.probe = { gl: 0, contexts: [], callbacks: 0, worker: [], tasks: [], frames: [], slices: [], fcp: null };
    for (const proto of new Set([window.WebGLRenderingContext?.prototype, window.WebGL2RenderingContext?.prototype])) {
        if (!proto) continue;
        const draw = proto.drawArrays;
        proto.drawArrays = function (...args) { q.gl++; return draw.apply(this, args); };
    }
    const WorkerClass = window.Worker;
    window.Worker = class extends WorkerClass {
        constructor(...args) {
            super(...args);
            this.addEventListener("message", ({ data }) => {
                if (data.bitmap) q.worker.push([performance.now(), data.ms, data.bitmap.width, data.bitmap.height]);
            });
        }
    };
    const context = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (id, attrs) {
        const result = context.call(this, id, attrs);
        if (id.startsWith("webgl")) q.contexts.push([id, !!attrs?.failIfMajorPerformanceCaveat, !!result]);
        return result;
    };
    const video = HTMLVideoElement.prototype, callback = video.requestVideoFrameCallback;
    if (callback) video.requestVideoFrameCallback = function (fn) { q.callbacks++; return callback.call(this, fn); };
    for (const type of ["longtask", "long-animation-frame", "measure", "paint"]) {
        if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
        new PerformanceObserver(list => {
            for (const e of list.getEntries()) {
                if (e.name === "first-contentful-paint") q.fcp = e.startTime;
                if (type === "longtask") q.tasks.push([e.startTime, e.duration]);
                if (type === "long-animation-frame") q.frames.push([e.startTime, e.duration, e.scripts.map(s =>
                    [s.invoker, s.sourceFunctionName, s.duration, s.sourceURL])]);
                if (type === "measure" && e.name.startsWith("print:")) q.slices.push([e.startTime, e.duration, e.name]);
            }
        }).observe({ type, buffered: true });
    }
    q.stats = () => JSON.parse(document.querySelector("[data-page-print-overlay]")?.dataset.printStats || "{}");
    q.counts = () => [q.gl, q.worker.length, q.stats().isolated || 0, q.callbacks];
    q.visible = () => [...document.querySelectorAll("[data-ink]")].filter(el => {
        const r = el.getBoundingClientRect();
        return r.width && r.height && r.bottom > 0 && r.top < innerHeight && r.left < innerWidth && r.right > 0 &&
            !el.closest(".is-inactive,.ink-parked,[inert]") && getComputedStyle(el).visibility === "visible";
    });
    q.cover = () => !["none", "normal"].includes(getComputedStyle(document.documentElement, "::after").content);
    function paint() {
        const visible = q.visible(), now = performance.now();
        if (!q.proof && visible.length) q.proof = { at: now, cover: q.cover(), text: visible.some(e =>
            e.textContent.trim() && (e.dataset.inkReady || !/rgba\(.*?, 0\)/.test(getComputedStyle(e).color))),
            keys: visible.map(e => e.dataset.ink) };
        if (visible.length && visible.every(e => e.dataset.inkReady)) q.exact = now;
        else if (now < 12000) requestAnimationFrame(paint);
    }
    requestAnimationFrame(paint);
}

async function scroll({ speed, limit }) {
    const end = document.documentElement.scrollHeight - innerHeight;
    const start = scrollY;
    const target = speed > 0 ? Math.min(end, start + (limit || end)) : 0;
    const samples = [], gaps = [], proof = new Set();
    let first, previous, proofFrames = 0;
    // Cache document-space boxes outside the hot loop. Proof is readable; not exact baked ink.
    const boxes = [...document.querySelectorAll("[data-ink]")].flatMap(e => {
        const r = e.getBoundingClientRect();
        return !r.width || !r.height || e.closest(".is-inactive,.ink-parked,[inert]") ||
            getComputedStyle(e).visibility === "hidden" ? [] : [{ e, top: r.top + start, bottom: r.bottom + start }];
    });
    const before = probe.counts(), cover = probe.cover();
    await new Promise(resolve => {
        function tick(now) {
            first ??= now;
            if (previous) samples.push(+(now - previous).toFixed(2));
            previous = now;
            const y = start + Math.sign(speed) * Math.min(Math.abs(target - start), Math.abs(speed) * (now - first) / 1000);
            let gap = cover, fallback = false;
            for (const { e, top, bottom } of boxes) {
                if (top >= y + innerHeight || bottom <= y) continue;
                if (!e.dataset.inkReady) {
                    proof.add(e.dataset.ink);
                    fallback = true;
                    if (/rgba\(.*?, 0\)/.test(getComputedStyle(e).color) && e.textContent.trim()) gap = true;
                } else if (getComputedStyle(e, "::before").backgroundImage === "none") gap = true;
            }
            if (gap) gaps.push(y);
            if (fallback) proofFrames++;
            scrollTo(0, y);
            if (Math.abs(target - y) < 0.5) resolve();
            else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
    });
    const p95 = [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * .95) - 1] ?? null;
    return { speed, start, target, end, first, previous, p95, max: Math.max(0, ...samples), over50: samples.filter(t => t > 50).length,
        gaps, proofFrames, proof: [...proof], before, after: probe.counts(), samples };
}

async function inputs(page, home) {
    const results = {};
    const over = home ? "[data-print-src] [data-over]" : "a[data-ink-action] [data-over]";
    const hover = page.locator(over).first();
    if (await hover.count()) {
        await hover.scrollIntoViewIfNeeded();
        await page.evaluate(sel => {
            const el = document.querySelector(sel);
            el.closest("[data-ink-action]").addEventListener("pointerenter", () => {
                const at = performance.now(), before = probe.counts();
                probe.hover = new Promise(resolve => requestAnimationFrame(() => resolve({
                    ms: performance.now() - at, ok: getComputedStyle(el, "::after").opacity === "1",
                    before, after: probe.counts(),
                })));
            }, { once: true });
        }, over);
        await hover.hover({ timeout: 2500 });
        results.hover = await page.evaluate(() => probe.hover ?? null);
    }
    if (home) return results;
    return { ...results, ...await page.evaluate(async () => {
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
        const frame = () => new Promise(requestAnimationFrame);
        const test = async (act, ok) => {
            const before = probe.counts(), t = performance.now();
            act();
            do { await frame(); } while (!ok() && performance.now() - t < 1000);
            return { ms: performance.now() - t, ok: !!ok(), before, after: probe.counts() };
        };
        const answers = {};
        const image = document.querySelector(".case-image:not(.case-carousel *)");
        if (image) {
            image.scrollIntoView({ block: "center" });
            await wait(850);
            const colour = () => document.querySelector("[data-print-colour]");
            const pos = scrollY;
            scrollTo(0, Math.max(0, pos - innerHeight * 1.2));
            await wait(750);
            answers.fade = await test(() => scrollTo(0, pos), () => colour() && Number(getComputedStyle(colour()).opacity) > 0);
            await wait(700);
            answers.fade.end = colour() && getComputedStyle(colour()).opacity;
            const inspector = image.querySelector(".ink-inspector");
            answers.inspect = await test(() => image.click(), () => getComputedStyle(inspector).opacity === "1");
            answers.inspect.baked = image.dataset.inspector === "baked";
            const old = getComputedStyle(inspector).transform;
            answers.pan = await test(() => image.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })),
                () => getComputedStyle(inspector).transform !== old);
            image.click();
        }
        const carousel = document.querySelector(".case-carousel");
        if (carousel) {
            carousel.scrollIntoView({ block: "start" });
            await wait(500);
            const button = carousel.querySelector(".is-right:not([inert]) button");
            const incoming = carousel.querySelector('[data-slide="1"]');
            if (button && incoming) {
                answers.slide = await test(() => button.click(), () => !incoming.inert &&
                    getComputedStyle(incoming).transform !== "none");
                answers.slide.missing = incoming.querySelectorAll("[data-ink]:not([data-ink-ready])").length;
            }
        }
        return answers;
    }) };
}

async function measure(browser, mode, size, route) {
    const { width, height, dpr } = devices[size];
    const name = [mode, size, route].join("-");
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr,
        isMobile: size === "phone", hasTouch: size === "phone" });
    const result = { name, errors: [], version: browser.version() };
    page.on("pageerror", e => result.errors.push(String(e)));
    page.on("console", m => { if (m.type() === "error" || m.type() === "warning") result.errors.push(m.text().slice(0, 300)); });
    const files = new Map();
    page.on("response", r => {
        if (/\/[a-f0-9]{64}\.webp$/.test(r.url())) files.set(r.url(), Number(r.headers()["content-length"] || 0));
    });
    // A suspended display or stalled renderer can stop rAF entirely.
    // Keep later trials independent and retain the failed cell as evidence.
    const watchdog = setTimeout(() => {
        result.error = "Trial exceeded 90 seconds";
        void page.close().catch(() => {});
    }, 90000);
    const capture = suffix => page.screenshot({ path: output(name + "-" + suffix + ".png"), timeout: 6000 });
    try {
        if (mode === "swift4") {
            const session = await page.context().newCDPSession(page);
            await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        }
        await page.addInitScript(instrument);
        await page.goto(base + pages[route] + "?stats=1", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForFunction(() => probe.exact && (document.documentElement.dataset.printGl ||
            !document.documentElement.dataset.print), null, { timeout: 5000 }).catch(() => {});
        result.entry = await page.evaluate(() => {
            const keys = new Set(), missing = [];
            for (const el of probe.visible()) {
                const image = getComputedStyle(el).getPropertyValue("--ink-image").match(/https?:[^"')\s]+/)?.[0];
                if (image) keys.add(image);
                if (!el.dataset.inkReady) missing.push(el.dataset.ink);
            }
            const root = document.documentElement;
            return { proof: probe.proof, fcp: probe.fcp, exact: probe.exact ?? null, missing, urls: [...keys],
                delay: probe.fcp && probe.exact ? Math.max(0, probe.exact - probe.fcp) : null,
                print: root.dataset.print, renderer: root.dataset.printGl, tile: getComputedStyle(root).backgroundImage,
                stats: probe.stats() };
        });
        const root = route === "home";
        if (root) {
            await page.waitForFunction(() => [...document.querySelectorAll("video")].some(v => v.readyState >= 2 && !v.paused),
                null, { timeout: 8000 }).catch(() => {});
            await sleep(1250);
            result.movie = await page.evaluate(async () => {
                const sample = () => {
                    const player = [...document.querySelectorAll("video")].find(v => !v.paused && v.currentSrc);
                    const quality = player?.getVideoPlaybackQuality();
                    return { at: performance.now(), url: player?.currentSrc, decoded: quality?.totalVideoFrames,
                        dropped: quality?.droppedVideoFrames, time: player?.currentTime, counts: probe.counts(),
                        stats: probe.stats(), tier: document.documentElement.dataset.printGl,
                        glass: getComputedStyle(document.querySelector("[data-print-glass]")).backdropFilter };
                };
                const a = sample();
                await new Promise(resolve => setTimeout(resolve, 2200));
                const b = sample();
                return { a, b, fps: a.url === b.url ? (b.decoded - a.decoded - b.dropped + a.dropped) * 1000 / (b.at - a.at) : null };
            });
        }
        await capture("top");
        result.down = await page.evaluate(scroll, { speed: 1500, limit: distance });
        await capture("end");
        result.up = await page.evaluate(scroll, { speed: -5000, limit: distance });
        result.inputs = await inputs(page, root).catch(e => ({ error: String(e) }));
        if (!root) {
            result.case = await page.evaluate(async () => {
                const el = document.querySelector(".case-video video");
                if (!el) return null;
                el.scrollIntoView({ block: "center" });
                await new Promise(resolve => setTimeout(resolve, 1600));
                return { url: el.currentSrc, live: document.querySelectorAll("[data-print-live]").length,
                    plates: document.querySelectorAll("[data-print-plate] img").length,
                    videos: [...document.querySelectorAll("[data-print-plate] video")].map(v => ({
                        url: v.currentSrc, state: v.readyState, time: v.currentTime, visible: getComputedStyle(v).visibility
                    })) };
            });
            if (result.case) await capture("case");
        }
        result.final = await page.evaluate(() => {
            const { gl, contexts, callbacks, tasks, frames, slices, worker } = probe;
            return { gl, contexts, callbacks, tasks, frames, slices, worker, stats: probe.stats(),
                renderer: document.documentElement.dataset.printGl,
                bands: document.querySelectorAll("[data-print-band]").length };
        });
        if (root) {
            const anchor = page.locator('a[data-print-src][href="/case/cache"]');
            await anchor.click({ timeout: 5000 });
            await page.waitForSelector("[data-case-page]", { timeout: 6000 });
            result.nav = await page.evaluate(() => ({ path: location.pathname, type: performance.getEntriesByType("navigation")[0].name,
                print: document.documentElement.dataset.print, renderer: document.documentElement.dataset.printGl }));
        }
    } catch (e) { result.error ??= String(e); }
    finally { clearTimeout(watchdog); await page.close().catch(() => {}); }
    const urls = result.entry?.urls || [];
    // Worker fetches may not be page events. Only count successful response bodies for the visible set.
    const sizes = await Promise.all(urls.map(async url => files.get(url) || await fetch(url, { method: "HEAD" })
        .then(r => r.ok && Number(r.headers.get("content-length")) || null).catch(() => null)));
    result.ink = sizes.length && sizes.every(Boolean) ? sizes.reduce((sum, n) => sum + n, 0) : null;
    await save(name, result);
    if (result.error || result.inputs?.error) process.exitCode = 1;
    console.log(name, "ink", result.ink, "exact", result.entry?.delay, "p95", result.down?.p95, result.up?.p95,
        "fps", result.movie?.fps, "tier", result.final?.renderer, result.error || "");
}

let activeBrowser;
let cleaning = false;
async function cleanup() {
    if (cleaning) return;
    cleaning = true;
    try { await activeBrowser?.close(); } catch { /* ignore */ }
    activeBrowser = undefined;
    if (server && server.exitCode == null) {
        const stopped = once(server, "exit");
        server.kill("SIGTERM");
        await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 3000))]);
        if (server.exitCode == null) server.kill("SIGKILL");
    }
}
for (const sig of ["SIGINT", "SIGTERM"]) {
    process.once(sig, () => {
        void cleanup().finally(() => process.exit(sig === "SIGINT" ? 130 : 143));
    });
}

try {
    await serve();
    for (const mode of modes) {
        const wk = mode === "webkit";
        let browser;
        try {
            browser = await (wk ? webkit : chromium).launch({ channel: wk ? undefined : "chrome", args: args[mode] });
            activeBrowser = browser;
            const page = await browser.newPage();
            const capability = await page.evaluate(() => {
                const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
                return gl && { renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
                    lost: gl.isContextLost(), error: gl.getError() };
            });
            await page.close();
            await save(mode, { capability, args: args[mode], version: browser.version() });
            if (wk && (!capability || capability.lost || capability.error)) {
                console.log("WebKit GPU unavailable", capability);
                continue;
            }
            for (const size of sizes) for (const route of routes) await measure(browser, mode, size, route);
        } catch (e) {
            console.error(mode, String(e));
            await save(mode + "-error", String(e));
            process.exitCode = 1;
        } finally {
            await browser?.close();
            if (activeBrowser === browser) activeBrowser = undefined;
        }
    }
} finally {
    await cleanup();
}
