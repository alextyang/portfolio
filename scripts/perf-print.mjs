#!/usr/bin/env node
// Measure plain, live hardware shader (?print=on), and zero-WebGL baked (?print=baked)
// modes against openspec/changes/print-toggle/design.md section 5 budgets.
// Run from the project root after npm run build.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({
    options: {
        help: { type: "boolean", short: "h" },
        url: { type: "string" },
        out: { type: "string", default: "out/print-budget/results" },
        modes: { type: "string", default: "plain,on,baked" },
        engines: { type: "string", default: "chromium,webkit" },
        devices: { type: "string", default: "desktop,phone" },
        pages: { type: "string", default: "home,emails,cache" },
        "cpu-throttle": { type: "string", default: "1" },
        distance: { type: "string", default: "0" },
        "trial-timeout": { type: "string", default: "60000" },
        "no-switch": { type: "boolean", default: false },
        "no-screenshots": { type: "boolean", default: false },
    },
});

if (options.help) {
    console.log(
        "Usage: node scripts/perf-print.mjs [options]\n" +
        "  --url URL              Existing server URL (default: starts/stops private next start on a free port >= 4350)\n" +
        "  --out DIR              Output directory for JSON and screenshots (default: out/print-budget/results)\n" +
        "  --modes LIST           plain,on,baked (default: plain,on,baked)\n" +
        "  --engines LIST         chromium,webkit (default: chromium,webkit)\n" +
        "  --devices LIST         desktop,phone (default: desktop,phone)\n" +
        "  --pages LIST           home,emails,cache (default: home,emails,cache)\n" +
        "  --cpu-throttle N       Chromium CDP CPU throttling rate (e.g. 4 for mid-range phone stand-in; default: 1)\n" +
        "  --distance PX          0 = full document; >0 caps scroll distance per direction (default: 0)\n" +
        "  --trial-timeout MS     Per-trial timeout in ms (default: 60000)\n" +
        "  --no-switch            Skip the footer switch-press transition trials\n" +
        "  --no-screenshots       Skip PNG captures\n\n" +
        "Uses the local hardware GPU (Chrome Metal for Chromium, native WebKit GPU); never software GL for live mode.\n" +
        "Note: --cpu-throttle applies only via Chromium CDP. No physical phone is measured by this script.\n" +
        "Records: plain-default checks, switch press to first printed screen (animated and reduced-motion),\n" +
        "scroll unprinted strips & main-thread print tasks (1500 px/s and 5000 px/s), printed video frame rate\n" +
        "while visible, and idle draw counts."
    );
    process.exit(0);
}

const { chromium, webkit } = await import("playwright-core");

const allModes = new Set(["plain", "on", "baked"]);
const allEngines = {
    chromium: {
        launch: () => chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] }),
    },
    webkit: {
        launch: () => webkit.launch(),
    },
};
const devices = {
    desktop: { width: 1440, height: 900, dpr: 2, isMobile: false, hasTouch: false },
    phone: { width: 390, height: 844, dpr: 3, isMobile: true, hasTouch: true },
};
const pages = { home: "/", emails: "/case/emails", cache: "/case/cache" };

const selectList = (key, valid) =>
    options[key].split(",").map((name) => name.trim()).filter(Boolean).map((name) => {
        if (valid instanceof Set ? !valid.has(name) : !Object.hasOwn(valid, name)) {
            throw Error(`Invalid --${key}: ${name}`);
        }
        return name;
    });

const modes = selectList("modes", allModes);
const engines = selectList("engines", allEngines);
const sizes = selectList("devices", devices);
const routes = selectList("pages", pages);
const cpuThrottle = Number(options["cpu-throttle"]);
const distance = Number(options.distance);
const trialTimeout = Number(options["trial-timeout"]);
if (!(Number.isFinite(cpuThrottle) && cpuThrottle >= 1)) throw Error("Invalid --cpu-throttle");
if (!(Number.isFinite(distance) && distance >= 0)) throw Error("Invalid --distance");
if (!(Number.isFinite(trialTimeout) && trialTimeout >= 5000)) throw Error("Invalid --trial-timeout");

const output = (file) => path.join(options.out, file);
await mkdir(options.out, { recursive: true });
const save = (name, data) => writeFile(output(name + ".json"), JSON.stringify(data, null, 2) + "\n");

function findFreePort(start = 4350) {
    return new Promise((resolve, reject) => {
        const tryPort = (port) => {
            if (port > start + 200) return reject(Error("No free port found from " + start));
            const srv = net.createServer();
            srv.once("error", () => tryPort(port + 1));
            srv.listen(port, "127.0.0.1", () => {
                srv.close(() => resolve(port));
            });
        };
        tryPort(start);
    });
}

let server;
let base = options.url;
async function serve() {
    if (base) return;
    const port = await findFreePort(4350);
    base = `http://127.0.0.1:${port}`;
    const require = createRequire(import.meta.url);
    const nextBin = require.resolve("next/dist/bin/next");
    server = spawn(
        process.execPath,
        [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)],
        { stdio: "inherit" },
    );
    for (let i = 0; i < 100 && server.exitCode == null; i++) {
        await sleep(150);
        if ((await fetch(base).then((r) => r.ok, () => false)) && server.exitCode == null) return;
    }
    throw Error("Production server did not start");
}

function instrument() {
    const rawRaf = window.requestAnimationFrame.bind(window);
    const q = (window.__perf = {
        rawRaf,
        glDrawArrays: 0,
        glDrawElements: 0,
        contexts: [],
        rAfCalls: 0,
        rVfcReg: 0,
        rVfcFire: 0,
        tasks: [],
        loafs: [],
        measures: [],
        fcp: null,
    });

    const origRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = function (cb) {
        q.rAfCalls++;
        return origRaf.call(window, cb);
    };

    for (const proto of new Set([window.WebGLRenderingContext?.prototype, window.WebGL2RenderingContext?.prototype])) {
        if (!proto) continue;
        const da = proto.drawArrays;
        proto.drawArrays = function (...args) {
            q.glDrawArrays++;
            return da.apply(this, args);
        };
        const de = proto.drawElements;
        if (de) {
            proto.drawElements = function (...args) {
                q.glDrawElements++;
                return de.apply(this, args);
            };
        }
    }

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (id, attrs) {
        const ctx = origGetContext.call(this, id, attrs);
        if (typeof id === "string" && id.startsWith("webgl")) {
            q.contexts.push([id, !!attrs?.failIfMajorPerformanceCaveat, !!ctx]);
        }
        return ctx;
    };

    const rawRvfc = HTMLVideoElement.prototype.requestVideoFrameCallback;
    if (rawRvfc) {
        q.rawRvfc = rawRvfc;
        HTMLVideoElement.prototype.requestVideoFrameCallback = function (fn) {
            q.rVfcReg++;
            return rawRvfc.call(this, (...args) => {
                q.rVfcFire++;
                return fn(...args);
            });
        };
    }

    for (const type of ["longtask", "long-animation-frame", "measure", "paint"]) {
        if (!PerformanceObserver.supportedEntryTypes?.includes(type)) continue;
        try {
            new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                    if (e.name === "first-contentful-paint") q.fcp = +e.startTime.toFixed(2);
                    else if (type === "longtask") q.tasks.push([+e.startTime.toFixed(2), +e.duration.toFixed(2)]);
                    else if (type === "long-animation-frame") {
                        q.loafs.push([
                            +e.startTime.toFixed(2),
                            +e.duration.toFixed(2),
                            (e.scripts || []).map((s) => [s.invoker || "", s.sourceFunctionName || "", +s.duration.toFixed(2)]),
                        ]);
                    } else if (type === "measure" && e.name.startsWith("print:")) {
                        q.measures.push([+e.startTime.toFixed(2), +e.duration.toFixed(2), e.name]);
                    }
                }
            }).observe({ type, buffered: true });
        } catch {
            // Unsupported observer options on older engines.
        }
    }

    q.stats = () => {
        const raw = document.querySelector("[data-page-print-overlay]")?.dataset.printStats;
        try {
            return raw ? JSON.parse(raw) : {};
        } catch {
            return {};
        }
    };

    q.visibleInk = () =>
        [...document.querySelectorAll("[data-ink], [data-live-ink]")].filter((el) => {
            if (el.getAttribute("data-ink") === "video-playhead") return false;
            const r = el.getBoundingClientRect();
            return (
                r.width > 0 &&
                r.height > 0 &&
                r.bottom > 0 &&
                r.top < innerHeight &&
                r.right > 0 &&
                r.left < innerWidth &&
                !el.closest(".is-inactive,.ink-parked,[inert]") &&
                getComputedStyle(el).visibility === "visible" &&
                Number(getComputedStyle(el).opacity) > 0
            );
        });

    q.allVisiblePrinted = (mode) => {
        const vis = q.visibleInk();
        const inkOk = vis.every((el) => !!el.dataset.inkReady);
        const home = document.querySelector("[data-home-page]");
        const hasVideo = home && [...document.querySelectorAll("[data-home-page] video")].length > 0;
        const videoOk =
            mode !== "on" ||
            !hasVideo ||
            !!document.querySelector("[data-page-print-overlay][data-video-ready]");
        return { ok: vis.length > 0 && inkOk && videoOk, vis: vis.length, inkOk, videoOk };
    };

    q.snapshot = () => ({
        at: performance.now(),
        glDrawArrays: q.glDrawArrays,
        glDrawElements: q.glDrawElements,
        rAfCalls: q.rAfCalls,
        rVfcReg: q.rVfcReg,
        rVfcFire: q.rVfcFire,
        tasksLen: q.tasks.length,
        loafsLen: q.loafs.length,
        measuresLen: q.measures.length,
        stats: q.stats(),
    });

    q.summarizeWindow = (startAt, endAt, before) => {
        const tasks = q.tasks.filter(([s, d]) => s + d >= startAt && s <= endAt);
        const loafs = q.loafs.filter(([s, d]) => s + d >= startAt && s <= endAt);
        const measures = q.measures.filter(([s, d]) => s + d >= startAt && s <= endAt);
        const byName = {};
        for (const [, d, name] of measures) {
            const cur = (byName[name] ??= { count: 0, maxMs: 0, totalMs: 0 });
            cur.count++;
            cur.maxMs = Math.max(cur.maxMs, d);
            cur.totalMs += d;
        }
        for (const v of Object.values(byName)) {
            v.maxMs = +v.maxMs.toFixed(2);
            v.totalMs = +v.totalMs.toFixed(2);
        }
        const maxPrintMs = Math.max(0, ...measures.map((m) => m[1]));
        const printOver16 = measures.filter((m) => m[1] > 16).length;
        const s = q.stats();
        return {
            durationMs: +(endAt - startAt).toFixed(1),
            glDrawArraysDelta: q.glDrawArrays - before.glDrawArrays,
            glDrawElementsDelta: q.glDrawElements - before.glDrawElements,
            rAfCallsDelta: q.rAfCalls - before.rAfCalls,
            rVfcRegDelta: q.rVfcReg - before.rVfcReg,
            rVfcFireDelta: q.rVfcFire - before.rVfcFire,
            longTaskCount: tasks.length,
            longTaskMaxMs: +Math.max(0, ...tasks.map((t) => t[1])).toFixed(2),
            loafCount: loafs.length,
            loafMaxMs: +Math.max(0, ...loafs.map((l) => l[1])).toFixed(2),
            maxPrintMeasureMs: +maxPrintMs.toFixed(2),
            printOver16Count: printOver16,
            measures: byName,
            statsDelta: {
                frames: (s.frames ?? 0) - (before.stats.frames ?? 0),
                staticPrinted: (s.staticPrinted ?? 0) - (before.stats.staticPrinted ?? 0),
                stillsPrinted: (s.stillsPrinted ?? 0) - (before.stats.stillsPrinted ?? 0),
                videoFrames: (s.videoFrames ?? 0) - (before.stats.videoFrames ?? 0),
            },
            statsNow: s,
        };
    };
}

function isPrintAssetUrl(url) {
    return (
        url.includes("assets.alexya.ng/print") ||
        /paper(?:-tile|-specks)?\.webp|halftone-(?:dodge|burn)\.webp|ink-film\.webp|hover-tile\.webp|clock-glyphs\.webp|\.riso-\d+\.png|about-loop-print-|case-print-/.test(url)
    );
}

async function runScroll({ speed, limit, mode }) {
    const q = window.__perf;
    const end = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const start = scrollY;
    const target = speed > 0 ? Math.min(end, start + (limit || end)) : 0;
    const samples = [];
    const inkGapYs = [];
    const missingInk = new Set();
    const stillProofYs = [];

    const boxes = [...document.querySelectorAll("[data-ink], [data-live-ink]")].flatMap((el) => {
        if (el.getAttribute("data-ink") === "video-playhead") return [];
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || el.closest(".is-inactive,.ink-parked,[inert]") ||
            getComputedStyle(el).visibility !== "visible" || Number(getComputedStyle(el).opacity) <= 0) {
            return [];
        }
        return [{ el, top: r.top + start, bottom: r.bottom + start }];
    });
    const stillBoxes = [...document.querySelectorAll(".case-image:not(.case-carousel *) img[data-print-figure]")].flatMap((el) => {
        const r = el.getBoundingClientRect();
        return r.width && r.height ? [{ el, top: r.top + start, bottom: r.bottom + start }] : [];
    });

    const before = q.snapshot();
    const startAt = performance.now();
    let first;
    let prev;
    await new Promise((resolve) => {
        function tick(now) {
            first ??= now;
            if (prev != null) samples.push(+(now - prev).toFixed(2));
            prev = now;
            const y =
                start +
                Math.sign(speed) * Math.min(Math.abs(target - start), (Math.abs(speed) * (now - first)) / 1000);
            if (mode !== "plain") {
                let inkGap = false;
                for (const { el, top, bottom } of boxes) {
                    if (top >= y + innerHeight || bottom <= y) continue;
                    const label = el.dataset.ink || el.tagName.toLowerCase();
                    if (!el.dataset.inkReady) {
                        missingInk.add(label);
                        inkGap = true;
                    } else if (el.matches(".case-video-time-plain") && el.hasAttribute("data-ink-canvas")) {
                        const canvas = el.querySelector(":scope > canvas.case-video-time-live");
                        const cs = canvas ? getComputedStyle(canvas) : null;
                        const cr = canvas ? canvas.getBoundingClientRect() : null;
                        if (
                            el.dataset.inkReady !== "live" ||
                            !canvas ||
                            canvas.width <= 0 ||
                            canvas.height <= 0 ||
                            !cr ||
                            cr.width <= 0 ||
                            cr.height <= 0 ||
                            !cs ||
                            cs.display === "none" ||
                            cs.visibility !== "visible" ||
                            !(Number(cs.opacity) > 0)
                        ) {
                            missingInk.add(label + ":no-canvas");
                            inkGap = true;
                        }
                    } else if (getComputedStyle(el, "::before").backgroundImage === "none") {
                        missingInk.add(label + ":no-bg");
                        inkGap = true;
                    }
                }
                if (inkGap) inkGapYs.push(Math.round(y));

                for (const { el, top, bottom } of stillBoxes) {
                    if (top >= y + innerHeight || bottom <= y) continue;
                    if (el.hasAttribute("data-figure-proof")) {
                        stillProofYs.push(Math.round(y));
                        break;
                    }
                }
            }
            scrollTo(0, y);
            if (Math.abs(target - y) < 0.5) resolve();
            else q.rawRaf(tick);
        }
        q.rawRaf(tick);
    });
    const endAt = performance.now();
    const sorted = [...samples].sort((a, b) => a - b);
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null;
    return {
        speed,
        start: Math.round(start),
        target: Math.round(target),
        scrollHeight: document.documentElement.scrollHeight,
        frameCount: samples.length,
        p95Ms: p95,
        maxFrameMs: +(sorted[sorted.length - 1] ?? 0).toFixed(2),
        over16: samples.filter((t) => t > 16.7).length,
        over50: samples.filter((t) => t > 50).length,
        inkGapFrames: inkGapYs.length,
        inkGapSampleYs: inkGapYs.slice(0, 8),
        missingInk: [...missingInk],
        stillProofFrames: stillProofYs.length,
        window: q.summarizeWindow(startAt, endAt, before),
    };
}

async function sampleVideo(page, { home, mode, durationMs = 3000 }) {
    if (home) {
        const ready = await page
            .waitForFunction(
                () =>
                    [...document.querySelectorAll("video")].some(
                        (v) => v.readyState >= 2 && !v.paused && v.currentSrc,
                    ),
                null,
                { timeout: 12000 },
            )
            .then(() => true, () => false);
        if (!ready) return { error: "Home video did not start playing" };
        if (mode === "on") {
            await page
                .waitForFunction(() => !!document.querySelector("[data-page-print-overlay][data-video-ready]"), null, {
                    timeout: 8000,
                })
                .catch(() => {});
        }
        await sleep(1000);
    } else {
        const found = await page.evaluate(async () => {
            const videos = [...document.querySelectorAll(".case-video video")];
            const el = videos[0];
            if (!el) return null;
            el.scrollIntoView({ block: "center" });
            el.muted = true;
            try {
                await el.play();
            } catch {
                // Report paused state below.
            }
            return { count: videos.length, src: el.currentSrc, inkOnly: !!el.closest("[data-ink-only]") };
        });
        if (!found) return null;
        await page
            .waitForFunction(
                () => {
                    const v = document.querySelector(".case-video video");
                    return v && v.readyState >= 2 && !v.paused;
                },
                null,
                { timeout: 8000 },
            )
            .catch(() => {});
        await sleep(600);
    }

    return page.evaluate(
        async ({ home, mode, durationMs }) => {
            const q = window.__perf;
            const candidates = home
                ? [...document.querySelectorAll("video")]
                : [...document.querySelectorAll(".case-video video")];
            const player =
                candidates.find((v) => !v.paused && v.currentSrc && Number(getComputedStyle(v).opacity) > 0) ||
                candidates.find((v) => !v.paused && v.currentSrc) ||
                candidates[0];
            if (!player) return { error: "No video element found" };

            let rvfcCount = 0;
            let active = true;
            let handle = 0;
            const rvfcFn = q.rawRvfc;
            const schedule = () => {
                if (!active || !rvfcFn) return;
                handle = rvfcFn.call(player, () => {
                    if (!active) return;
                    rvfcCount++;
                    schedule();
                });
            };

            let rafCount = 0;
            const tick = () => {
                if (!active) return;
                rafCount++;
                q.rawRaf(tick);
            };

            const qualA = player.getVideoPlaybackQuality?.();
            const timeA = player.currentTime;
            const before = q.snapshot();
            const startAt = performance.now();
            schedule();
            q.rawRaf(tick);
            await new Promise((r) => setTimeout(r, durationMs));
            active = false;
            if (handle && player.cancelVideoFrameCallback) player.cancelVideoFrameCallback(handle);
            const endAt = performance.now();
            const qualB = player.getVideoPlaybackQuality?.();
            const timeB = player.currentTime;
            const sec = (endAt - startAt) / 1000;
            const decodedDelta = qualA && qualB ? qualB.totalVideoFrames - qualA.totalVideoFrames : null;
            const droppedDelta = qualA && qualB ? qualB.droppedVideoFrames - qualA.droppedVideoFrames : null;
            const win = q.summarizeWindow(startAt, endAt, before);
            const printedFrames = win.statsDelta.videoFrames;
            const usingPreprinted = !!document.querySelector("[data-home-page] [data-print-movie]");
            return {
                url: player.currentSrc,
                width: player.videoWidth,
                height: player.videoHeight,
                paused: player.paused,
                inkOnly: !!player.closest("[data-ink-only]"),
                hasDataVideoInk: player.hasAttribute("data-video-ink"),
                hasPrintMovieOverlay: usingPreprinted,
                elapsedSec: +sec.toFixed(3),
                mediaTimeDeltaSec: +(timeB - timeA).toFixed(3),
                decodedFps: decodedDelta != null ? +(decodedDelta / sec).toFixed(2) : null,
                displayedQualityFps:
                    decodedDelta != null && droppedDelta != null
                        ? +((decodedDelta - droppedDelta) / sec).toFixed(2)
                        : null,
                droppedDelta,
                rVfcFps: rvfcFn ? +(rvfcCount / sec).toFixed(2) : null,
                rAfFps: +(rafCount / sec).toFixed(2),
                printedFps: mode === "on" ? +(printedFrames / sec).toFixed(2) : null,
                printedFrames,
                maxDrawMs: win.statsNow.maxDrawMs ?? null,
                window: win,
            };
        },
        { home, mode, durationMs },
    );
}

async function sampleIdle(page, { pauseVideos = false, durationMs = 2000 } = {}) {
    if (pauseVideos) {
        await page.evaluate(() => {
            for (const v of document.querySelectorAll("video")) v.pause();
        });
    } else {
        await page.evaluate(() => scrollTo(0, 0));
    }
    await page
        .waitForFunction(
            () => {
                const s = window.__perf.stats();
                if (!document.documentElement.hasAttribute("data-print")) return true;
                if (document.documentElement.dataset.printGl !== "hardware") return true;
                return (s.pendingInk ?? 0) === 0 && (s.pendingStills ?? 0) === 0 && (s.pendingExtras ?? 0) === 0 && (s.svgPending ?? 0) === 0;
            },
            null,
            { timeout: 12000 },
        )
        .catch(() => {});
    await sleep(1000);
    return page.evaluate(async (durationMs) => {
        const q = window.__perf;
        const playingVideos = [...document.querySelectorAll("video")].filter((v) => !v.paused && v.currentSrc).length;
        const before = q.snapshot();
        const startAt = performance.now();
        await new Promise((r) => setTimeout(r, durationMs));
        const endAt = performance.now();
        const win = q.summarizeWindow(startAt, endAt, before);
        const sec = (endAt - startAt) / 1000;
        return {
            playingVideos,
            glDrawsPerSec: +((win.glDrawArraysDelta + win.glDrawElementsDelta) / sec).toFixed(2),
            glDrawArraysDelta: win.glDrawArraysDelta,
            printFramesPerSec: +(win.statsDelta.frames / sec).toFixed(2),
            videoFramesPerSec: +(win.statsDelta.videoFrames / sec).toFixed(2),
            staticPrintedPerSec: +(win.statsDelta.staticPrinted / sec).toFixed(2),
            stillsPrintedPerSec: +(win.statsDelta.stillsPrinted / sec).toFixed(2),
            rAfPerSec: +(win.rAfCallsDelta / sec).toFixed(2),
            rVfcPerSec: +(win.rVfcFireDelta / sec).toFixed(2),
            window: win,
        };
    }, durationMs);
}

async function measureSwitchPress(browser, device, route, mode, { reducedMotion = false } = {}) {
    const context = await browser.newContext({
        viewport: { width: device.width, height: device.height },
        deviceScaleFactor: device.dpr,
        isMobile: device.isMobile,
        hasTouch: device.hasTouch,
        reducedMotion: reducedMotion ? "reduce" : "no-preference",
    });
    const page = await context.newPage();
    try {
        if (cpuThrottle > 1 && device.isMobile !== undefined) {
            const cdp = await page.context().newCDPSession(page).catch(() => null);
            if (cdp) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle }).catch(() => {});
        }
        await page.addInitScript(instrument);
        await page.goto(base + pages[route] + "?stats=1", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForSelector(".printer-switch", { timeout: 10000 });
        await page.locator(".printer-switch").scrollIntoViewIfNeeded();
        await page.waitForFunction(() => {
            const btn = document.querySelector(".printer-switch");
            return btn && !btn.disabled;
        }, null, { timeout: 10000 });
        await sleep(300);

        const timing = await page.evaluate(async (targetMode) => {
            const q = window.__perf;
            const btn = document.querySelector(".printer-switch");
            let toggleAt = null;
            const obs = new MutationObserver(() => {
                if (toggleAt === null && document.documentElement.hasAttribute("data-print")) {
                    toggleAt = performance.now();
                }
            });
            obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-print"] });

            const pressAt = performance.now();
            btn.click();

            const deadline = pressAt + 12000;
            let readyAt = null;
            let inkReadyAt = null;
            while (performance.now() < deadline) {
                const printed = document.documentElement.hasAttribute("data-print");
                const gl = document.documentElement.dataset.printGl;
                const check = q.allVisiblePrinted(targetMode);
                if (printed && gl && check.inkOk && check.vis > 0 && inkReadyAt === null) {
                    inkReadyAt = performance.now();
                }
                if (printed && gl && check.ok) {
                    readyAt = performance.now();
                    break;
                }
                await new Promise((r) => q.rawRaf(r));
            }
            obs.disconnect();
            return {
                pressAt: +pressAt.toFixed(2),
                toggleAt: toggleAt != null ? +toggleAt.toFixed(2) : null,
                inkReadyAt: inkReadyAt != null ? +inkReadyAt.toFixed(2) : null,
                readyAt: readyAt != null ? +readyAt.toFixed(2) : null,
                switchTotalMs: readyAt != null ? +(readyAt - pressAt).toFixed(1) : null,
                switchAfterAnimMs: readyAt != null && toggleAt != null ? +(readyAt - toggleAt).toFixed(1) : null,
                switchInkAfterAnimMs: inkReadyAt != null && toggleAt != null ? +(inkReadyAt - toggleAt).toFixed(1) : null,
                firstPrintStatMs: q.stats().firstPrintMs != null ? +(q.stats().firstPrintMs - (toggleAt ?? pressAt)).toFixed(1) : null,
                printGl: document.documentElement.dataset.printGl ?? null,
                ariaPressed: btn.getAttribute("aria-pressed"),
                disabled: btn.disabled,
                check: q.allVisiblePrinted(targetMode),
            };
        }, mode);
        return timing;
    } catch (e) {
        return { error: String(e) };
    } finally {
        await context.close().catch(() => {});
    }
}

async function measureTrial(browser, engineName, mode, size, route) {
    const device = devices[size];
    const name = `${engineName}-${mode}-${size}-${route}`;
    const result = {
        name,
        engine: engineName,
        mode,
        device: size,
        route,
        url: base + pages[route],
        version: browser.version(),
        cpuThrottle: {
            requested: cpuThrottle,
            applied: engineName === "chromium" && cpuThrottle > 1,
            note: engineName === "webkit" && cpuThrottle > 1 ? "CDP throttling unavailable in WebKit" : undefined,
        },
        errors: [],
        printAssetRequests: [],
    };

    const html = await fetch(base + pages[route]).then((r) => r.text());
    const htmlTag = html.match(/<html[^>]*>/)?.[0] ?? "";
    result.ssr = {
        hasDataPrint: /\bdata-print(?:=|\s|>)/.test(htmlTag),
        hasDataAtoms: /\bdata-atoms(?:=|\s|>)/.test(htmlTag),
    };

    const context = await browser.newContext({
        viewport: { width: device.width, height: device.height },
        deviceScaleFactor: device.dpr,
        isMobile: device.isMobile,
        hasTouch: device.hasTouch,
    });
    const page = await context.newPage();
    page.on("pageerror", (e) => result.errors.push(String(e)));
    page.on("console", (m) => {
        if (m.type() === "error") result.errors.push(m.text().slice(0, 300));
    });
    page.on("request", (req) => {
        if (isPrintAssetUrl(req.url())) result.printAssetRequests.push(req.url());
    });

    const watchdog = setTimeout(() => {
        result.error = `Trial exceeded ${trialTimeout} ms`;
        void page.close().catch(() => {});
    }, trialTimeout);

    const shot = (suffix) =>
        options["no-screenshots"]
            ? Promise.resolve()
            : page.screenshot({ path: output(`${name}-${suffix}.png`), timeout: 12000 }).catch((e) => {
                  result.errors.push("screenshot " + suffix + ": " + String(e));
              });

    const query = mode === "plain" ? "" : `?print=${mode}&stats=1`;
    try {
        if (engineName === "chromium" && cpuThrottle > 1) {
            const cdp = await page.context().newCDPSession(page);
            await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
        }
        await page.addInitScript(instrument);
        await page.goto(base + pages[route] + query, { waitUntil: "domcontentloaded", timeout: 30000 });

        if (mode === "plain") {
            await sleep(1500);
            result.plain = await page.evaluate(() => {
                const q = window.__perf;
                return {
                    hasDataPrint: document.documentElement.hasAttribute("data-print"),
                    hasDataAtoms: document.documentElement.hasAttribute("data-atoms"),
                    printGl: document.documentElement.dataset.printGl ?? null,
                    videoCount: document.querySelectorAll("video").length,
                    glyphHost: !!document.querySelector("[data-glyph-host]"),
                    webglContexts: q.contexts,
                    canvasCount: document.querySelectorAll("canvas").length,
                };
            });
            result.idle = await sampleIdle(page, { durationMs: 2000 });
            await shot("top");
        } else {
            await page
                .waitForFunction((m) => window.__perf.allVisiblePrinted(m).ok, mode, { timeout: 12000 })
                .catch(() => {});
            result.load = await page.evaluate((m) => {
                const q = window.__perf;
                const s = q.stats();
                return {
                    fcp: q.fcp,
                    firstPrintMs: s.firstPrintMs != null ? +s.firstPrintMs.toFixed(1) : null,
                    printGl: document.documentElement.dataset.printGl ?? null,
                    hasDataAtoms: document.documentElement.hasAttribute("data-atoms"),
                    check: q.allVisiblePrinted(m),
                    contexts: q.contexts,
                    stats: s,
                };
            }, mode);

            const home = route === "home";
            if (home) {
                result.video = await sampleVideo(page, { home: true, mode, durationMs: 3000 });
            }
            await shot("top");

            result.idle = await sampleIdle(page, { pauseVideos: true, durationMs: 2000 });
            if (home) {
                await page.evaluate(() => {
                    for (const v of document.querySelectorAll("video")) {
                        if (v.currentSrc) void v.play().catch(() => {});
                    }
                });
                await sleep(300);
            }

            result.down = await page.evaluate(runScroll, { speed: 1500, limit: distance, mode });
            await shot("end");
            result.up = await page.evaluate(runScroll, { speed: -5000, limit: distance, mode });

            if (!home) {
                result.video = await sampleVideo(page, { home: false, mode, durationMs: 2500 });
                if (result.video && !result.video.error) await shot("case-video");
            }

            result.final = await page.evaluate(() => {
                const q = window.__perf;
                return {
                    glDrawArrays: q.glDrawArrays,
                    glDrawElements: q.glDrawElements,
                    contexts: q.contexts,
                    longTasks: q.tasks,
                    loafs: q.loafs.slice(0, 30),
                    measureCount: q.measures.length,
                    stats: q.stats(),
                };
            });
        }
    } catch (e) {
        result.error ??= String(e);
    } finally {
        clearTimeout(watchdog);
        await context.close().catch(() => {});
    }

    if (mode === "on" && !options["no-switch"]) {
        result.switchPress = await measureSwitchPress(browser, device, route, mode, { reducedMotion: false });
        result.switchPressReduced = await measureSwitchPress(browser, device, route, mode, { reducedMotion: true });
    }

    await save(name, result);
    if (result.error) process.exitCode = 1;
    const vFps =
        result.video?.printedFps != null
            ? `printed=${result.video.printedFps}/decoded=${result.video.decodedFps}`
            : result.video?.displayedQualityFps != null
              ? `disp=${result.video.displayedQualityFps}/decoded=${result.video.decodedFps}`
              : "-";
    const sw = result.switchPress?.switchAfterAnimMs != null ? `${result.switchPress.switchAfterAnimMs}ms(tot=${result.switchPress.switchTotalMs}ms)` : "-";
    const swR = result.switchPressReduced?.switchTotalMs != null ? `${result.switchPressReduced.switchTotalMs}ms` : "-";
    console.log(
        `${name} | sw=${sw} swR=${swR} | down=${result.down?.inkGapFrames ?? "-"}gap/${result.down?.stillProofFrames ?? "-"}pr/${result.down?.window?.maxPrintMeasureMs ?? "-"}ms/lt=${result.down?.window?.longTaskMaxMs ?? "-"}ms | ` +
        `up=${result.up?.inkGapFrames ?? "-"}gap/${result.up?.window?.maxPrintMeasureMs ?? "-"}ms | ` +
        `sliceMax=${result.final?.stats?.maxSliceMs ?? "-"}ms | vid=${vFps} | ` +
        `idle=${result.idle?.printFramesPerSec ?? "-"}pf/${result.idle?.glDrawsPerSec ?? "-"}gl ${result.error || ""}`
    );
}

let activeBrowser;
let cleaning = false;
async function cleanup() {
    if (cleaning) return;
    cleaning = true;
    try {
        await activeBrowser?.close();
    } catch {
        // ignore
    }
    activeBrowser = undefined;
    if (server && server.exitCode == null) {
        const stopped = once(server, "exit");
        server.kill("SIGTERM");
        await Promise.race([stopped, new Promise((r) => setTimeout(r, 3000))]);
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
    for (const engineName of engines) {
        let browser;
        try {
            browser = await allEngines[engineName].launch();
            activeBrowser = browser;
            let capability = null;
            for (let attempt = 0; attempt < 3 && (!capability || capability.lost || capability.error); attempt++) {
                const probePage = await browser.newPage();
                if (attempt > 0) await probePage.goto(base + "/case/emails", { waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => {});
                capability = await probePage.evaluate(() => {
                    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
                    if (!gl) return null;
                    const ext = gl.getExtension("WEBGL_debug_renderer_info");
                    const res = {
                        vendor: gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR),
                        renderer: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
                        version: gl.getParameter(gl.VERSION),
                        lost: gl.isContextLost(),
                        error: gl.getError(),
                    };
                    gl.getExtension("WEBGL_lose_context")?.loseContext();
                    return res;
                });
                await probePage.close();
                if (!capability || capability.lost || capability.error) await sleep(500);
            }
            await save(`capability-${engineName}`, { engine: engineName, version: browser.version(), capability });
            console.log(`GPU [${engineName} ${browser.version()}]:`, capability?.renderer ?? "UNAVAILABLE");
            if (!capability || capability.lost || capability.error) {
                console.error(`Hardware WebGL unavailable for ${engineName}; refusing software GL for live mode.`);
                process.exitCode = 1;
                continue;
            }
            for (const mode of modes) {
                for (const size of sizes) {
                    for (const route of routes) {
                        await measureTrial(browser, engineName, mode, size, route);
                    }
                }
            }
        } catch (e) {
            console.error(engineName, String(e));
            await save(`error-${engineName}`, { error: String(e) });
            process.exitCode = 1;
        } finally {
            await browser?.close();
            if (activeBrowser === browser) activeBrowser = undefined;
        }
    }
} finally {
    await cleanup();
}
