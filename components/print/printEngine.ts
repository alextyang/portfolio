import { timed } from "./printTiming";
import { addLiningDigits } from "./liningDigits";
import { printOverride, setPrintRenderer } from "./printMode";
import { rasterScale } from "./printBands";
import type { Printer } from "./livePrinter";
import { PrintLayers } from "./printLayers";

const counters = () => ({ mirrorMs: 0, tilesPainted: 0, bytesUploaded: 0, bandsPrinted: 0, livePrinted: 0 });
const debug = () => new URLSearchParams(location.search).get("stats") === "1";

// Static ink and proof are independent of the renderer. This loop only
// owns moving planes, media that lack a plate and individual geometry misses.
export function startPrint(canvas: HTMLCanvasElement) {
    const events = new AbortController();
    const { signal } = events;
    const host = canvas.parentElement!;
    const hardware = new AbortController();
    let gpu: Printer | undefined;
    let started = false, fonts = false;
    const recent: number[] = [];
    let draws = 0, isolated = 0, maxDrawMs = 0, maxMainMs = 0;
    let resizeUntil = 0;
    let reason = "";
    let layers: PrintLayers | undefined;
    let frameId = 0, frames = 0, first = 0;
    let width = 0, height = 0;
    let stats = debug();
    let locationKey = location.href;

    function wake() {
        if (!frameId && !signal.aborted && started) frameId = requestAnimationFrame(frame);
    }

    function reset() {
        layers?.dispose();
        layers = undefined;
        wake();
    }

    function navigate() {
        if (locationKey === location.href) return;
        locationKey = location.href;
        stats = debug();
        reset();
    }

    function native(why: string) {
        if (signal.aborted || hardware.signal.aborted) return;
        hardware.abort();
        gpu = undefined;
        reason = why;
        started = true;
        setPrintRenderer("software");
        reset();
    }

    // Measure upload + passes + handoff, not network, decode, or time a
    // message spent waiting for the main thread. Ignore cold allocations.
    function complete(ms: number, single: boolean) {
        if (hardware.signal.aborted) return;
        draws++;
        if (single) isolated++;
        maxDrawMs = Math.max(maxDrawMs, ms);
        // Shader warmup and paired-target resize bursts can span several
        // frames on Metal. Ignore samples during/shortly after window resize
        // so dragging the window never demotes a hardware GPU.
        if (draws <= 3 || performance.now() < resizeUntil) return;
        recent.push(ms);
        if (recent.length > 24) recent.shift();
        if (recent.length === 24 && recent.filter(t => t > 12).length >= 18) {
            // Do not dispose the main fallback in the middle of its own loop.
            queueMicrotask(() => native("sustained slow prints"));
        }
    }

    function frame() {
        frameId = 0;
        if (!fonts || !innerWidth || !innerHeight) return;
        if (process.env.NEXT_PUBLIC_BAKE_PRINT === "1") {
            if (!gpu?.bake?.atlas) return;
            if (!("bakeAtoms" in window)) {
                const linked = gpu.bake;
                void import("./bakeAtoms").then(m => m.installBaker(linked));
            }
            return;
        }
        const cost = counters();
        const start = performance.now();
        try {
            if (!layers || width !== innerWidth || height !== innerHeight) {
                width = innerWidth;
                height = innerHeight;
                layers?.dispose();
                layers = new PrintLayers(gpu, wake, host, gpu ? rasterScale(width, height) : 2);
            }
            layers.render(cost);
            if (!first) first = performance.now();
            if (host.style.visibility !== "visible") host.style.visibility = "visible";
            if (stats) {
                const duration = performance.now() - start;
                maxMainMs = Math.max(maxMainMs, duration);
                performance.measure("print:frame", { start, duration });
                host.dataset.printStats = JSON.stringify({ firstPrintMs: first, ...cost, frames: ++frames,
                    engine: gpu?.kind ?? "native", adapter: gpu?.renderer, reason, draws, isolated, maxDrawMs, maxMainMs });
            }
        } catch (error) {
            console.warn("Skipped a live media frame.", error);
        }
    }

    const observer = new MutationObserver(records => {
        for (const record of records) {
            const target = record.target instanceof Element ? record.target : record.target.parentElement;
            if (!target?.isConnected || host.contains(target) || target.closest("[data-print-movie]")) continue;
            if (locationKey !== location.href) return navigate();
            if (gpu && record.attributeName === "data-ink-mismatch") wake();
            if (target.closest(".case-video-controls, .rf-flip, .ink-phrases, .ink-window")) continue;
            if (record.type === "childList" || record.attributeName === "class" ||
                record.attributeName === "aria-pressed" || record.attributeName === "data-figure-src") layers?.layout();
            if (target.matches("img[data-print-figure]")) layers?.invalidate(target);
            if (target.closest("[data-print-glass], [data-home-page] > .fixed")) wake();
        }
    });
    observer.observe(document.body, { subtree: true, attributes: true, childList: true,
        attributeFilter: ["data-ink-mismatch", "class", "style", "aria-pressed", "data-figure-src"] });
    const resize = new ResizeObserver(() => layers?.layout());
    resize.observe(document.body);
    window.addEventListener("scroll", timed("scroll", () => layers?.scroll()), { passive: true, signal });
    window.addEventListener("resize", () => {
        resizeUntil = performance.now() + 750;
        recent.length = 0;
        wake();
    }, { signal });
    document.fonts.addEventListener("loadingdone", reset, { signal });
    document.addEventListener("animationend", event => {
        if (event.target instanceof Element && event.target.matches(".case-carousel-slide")) {
            layers?.layout();
        }
    }, { signal });
    // The player's parent fades in after canplay. An opacity of zero
    // suspends decoded-frame callbacks, so wake on the transition itself.
    for (const type of ["transitionstart", "transitionend"]) {
        document.addEventListener(type, event => {
            if (event.target instanceof Element && event.target.closest("[data-home-page] > .fixed")) wake();
        }, { capture: true, signal });
    }
    for (const type of ["loadeddata", "play", "playing", "pause", "seeked"]) {
        document.addEventListener(type, event => {
            if (gpu && event.target instanceof HTMLVideoElement && !host.contains(event.target)) wake();
        }, { capture: true, signal });
    }
    const ready = () => {
        if (fonts || signal.aborted) return;
        fonts = true;
        wake();
    };
    const deadline = window.setTimeout(ready, 1500);
    // The canvas-only lining faces are not selected by DOM text.
    void Promise.all([addLiningDigits(), document.fonts.ready]).then(ready);
    const baking = process.env.NEXT_PUBLIC_BAKE_PRINT === "1";
    const override = baking ? null : printOverride();
    if (baking || override === "gpu" || override === "gpu-main") {
        void import("./livePrinter").then(({ openPrinter }) =>
            openPrinter(canvas, hardware.signal, complete, () => native("lost renderer"))
        ).then(printer => {
            if (hardware.signal.aborted) return;
            if (!printer) return native("no hardware WebGL");
            gpu = printer;
            started = true;
            setPrintRenderer("hardware");
            wake();
        }).catch(() => native("startup failure"));
    } else {
        native("no hardware WebGL");
    }

    return {
        navigate,
        dispose() {
            events.abort();
            clearTimeout(deadline);
            observer.disconnect();
            resize.disconnect();
            hardware.abort();
            cancelAnimationFrame(frameId);
            layers?.dispose();
            host.style.visibility = "hidden";
        },
    };
}
