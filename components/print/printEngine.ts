import { timed } from "./printTiming";
import { addLiningDigits } from "./liningDigits";
import { disablePrintMode } from "./printMode";
import type { Printer } from "./livePrinter";
import { PrintLayers } from "./printLayers";
import { BakedLayers } from "./bakedLayers";

const counters = () => ({ mirrorMs: 0, tilesPainted: 0, bytesUploaded: 0, bandsPrinted: 0, livePrinted: 0 });
const debug = () => new URLSearchParams(location.search).get("stats") === "1";

// One live hardware WebGL engine (or the untouched zero-WebGL baked runtime
// for ?print=baked|cpu|proof). No worker, no bands, no tiers.
export function startPrint(canvas: HTMLCanvasElement) {
    const events = new AbortController();
    const { signal } = events;
    const host = canvas.parentElement!;
    const hardware = new AbortController();
    const baking = process.env.NEXT_PUBLIC_BAKE_PRINT === "1";
    const useHardware = baking || document.documentElement.dataset.printGl === "hardware";

    let gpu: Printer | undefined;
    let liveLayers: PrintLayers | undefined;
    let bakedLayers: BakedLayers | undefined;
    let started = false, fonts = false;
    let draws = 0, slowStreak = 0, maxDrawMs = 0, maxMainMs = 0;
    let resizeUntil = 0;
    let frameId = 0, frames = 0, first = 0;
    let width = 0, height = 0;
    let stats = debug();
    let locationKey = location.href;

    function wake() {
        if (!frameId && !signal.aborted && started) frameId = requestAnimationFrame(frame);
    }

    function reset() {
        liveLayers?.dispose();
        liveLayers = undefined;
        bakedLayers?.dispose();
        bakedLayers = undefined;
        wake();
    }

    function navigate() {
        if (locationKey === location.href) return;
        locationKey = location.href;
        stats = debug();
        reset();
    }

    function fail(why: string) {
        if (signal.aborted || hardware.signal.aborted) return;
        hardware.abort();
        gpu = undefined;
        disablePrintMode(why);
    }

    // Minimal safety valve: if the device cannot sustain live printing after
    // warm-up (ignoring window resize bursts), turn print mode off cleanly.
    function complete(ms: number, single: boolean) {
        if (hardware.signal.aborted || baking) return;
        draws++;
        maxDrawMs = Math.max(maxDrawMs, ms);
        if (single || draws <= 5 || performance.now() < resizeUntil) return;
        if (ms > 50) {
            slowStreak++;
            if (slowStreak >= 10) queueMicrotask(() => fail("Print mode turned off (device too slow)"));
        } else {
            slowStreak = 0;
        }
    }

    function frame() {
        frameId = 0;
        if (!fonts || !innerWidth || !innerHeight) return;
        if (baking) {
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
            if (useHardware && gpu) {
                if (!liveLayers || width !== innerWidth || height !== innerHeight) {
                    const widthChanged = width !== innerWidth;
                    width = innerWidth;
                    height = innerHeight;
                    if (!liveLayers) {
                        liveLayers = new PrintLayers(gpu, wake, host);
                    } else if (widthChanged) {
                        liveLayers.invalidateAllInk();
                        liveLayers.layout();
                    } else {
                        liveLayers.layout();
                    }
                }
                liveLayers.render(cost);
            } else if (!useHardware) {
                if (!bakedLayers || width !== innerWidth || height !== innerHeight) {
                    width = innerWidth;
                    height = innerHeight;
                    bakedLayers?.dispose();
                    bakedLayers = new BakedLayers(wake, host);
                }
                bakedLayers.render();
            } else {
                return;
            }
            if (!first) first = performance.now();
            if (host.style.visibility !== "visible") host.style.visibility = "visible";
            if (stats) {
                const duration = performance.now() - start;
                maxMainMs = Math.max(maxMainMs, duration);
                performance.measure("print:frame", { start, duration });
                host.dataset.printStats = JSON.stringify({
                    firstPrintMs: first,
                    ...cost,
                    ...(liveLayers?.metrics() ?? {}),
                    frames: ++frames,
                    engine: gpu ? "live-main" : "baked",
                    adapter: gpu?.renderer,
                    draws,
                    maxDrawMs: +maxDrawMs.toFixed(2),
                    maxMainMs: +maxMainMs.toFixed(2),
                });
            }
        } catch (error) {
            console.warn("Skipped a print frame.", error);
        }
    }

    const observer = new MutationObserver(records => {
        for (const record of records) {
            const target = record.target instanceof Element ? record.target : record.target.parentElement;
            if (!target?.isConnected || host.contains(target) ||
                target.closest("[data-print-movie], [data-glyph-canvas], [data-print-glyph]")) continue;
            if (locationKey !== location.href) return navigate();
            if (liveLayers) {
                if (record.attributeName === "data-ink-ready" || record.attributeName === "data-ink-state" ||
                    record.attributeName === "data-ink-sampling" || record.attributeName === "data-glyph-printed") continue;
                if (record.attributeName === "style") {
                    if (target.closest("[data-print-glass], [data-home-page] > .fixed")) wake();
                    continue;
                }
                if (record.attributeName === "data-ink" || record.attributeName === "data-glyph-poster" ||
                    record.type === "childList" ||
                    record.attributeName === "data-show" || record.attributeName === "data-enter" ||
                    record.attributeName === "aria-hidden" || record.attributeName === "aria-pressed" ||
                    record.attributeName === "data-figure-src" || record.attributeName === "class") {
                    liveLayers.layout();
                }
                if (record.type === "characterData" || record.attributeName === "data-show") {
                    const ink = target.closest<HTMLElement>("[data-ink]");
                    if (ink) liveLayers.invalidateInk(ink);
                } else if (record.attributeName === "data-enter" || record.attributeName === "aria-hidden" ||
                    record.attributeName === "class") {
                    liveLayers.invalidateInkSubtree(target);
                }
                if (target.matches("img[data-print-figure]")) liveLayers.invalidate(target);
                if (target.closest("[data-print-glass], [data-home-page] > .fixed")) wake();
                continue;
            }
            if (target.closest(".case-video-controls, .rf-flip, .ink-phrases, .ink-window")) continue;
            if (record.type === "childList" || record.attributeName === "class" ||
                record.attributeName === "aria-pressed" || record.attributeName === "data-figure-src") bakedLayers?.layout();
            if (target.matches("img[data-print-figure]")) bakedLayers?.invalidate(target);
        }
    });
    observer.observe(document.body, {
        subtree: true,
        attributes: true,
        childList: true,
        characterData: true,
        attributeFilter: ["class", "style", "aria-pressed", "aria-hidden", "data-show", "data-enter", "data-ink", "data-figure-src", "data-glyph-poster"],
    });

    const resize = new ResizeObserver(() => {
        liveLayers?.layout();
        bakedLayers?.layout();
    });
    resize.observe(document.body);

    window.addEventListener("scroll", timed("scroll", () => {
        liveLayers?.scroll();
        bakedLayers?.scroll();
    }), { passive: true, signal });
    window.addEventListener("resize", () => {
        resizeUntil = performance.now() + 750;
        slowStreak = 0;
        wake();
    }, { signal });
    document.fonts.addEventListener("loadingdone", () => {
        if (liveLayers) {
            liveLayers.invalidateAllInk();
            liveLayers.layout();
        } else {
            reset();
        }
    }, { signal });
    document.addEventListener("animationend", event => {
        if (event.target instanceof Element && event.target.matches(".case-carousel-slide")) {
            liveLayers?.layout();
            bakedLayers?.layout();
        }
    }, { signal });
    document.addEventListener("animationstart", event => {
        if (!liveLayers || !(event.target instanceof Element)) return;
        if (event.animationName === "ink-fade") return;
        const ink = event.target.closest<HTMLElement>("[data-ink]");
        if (ink) requestAnimationFrame(() => liveLayers?.invalidate(ink));
    }, { capture: true, signal });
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
    for (const type of ["pointerover", "pointerdown", "focusin"]) {
        document.addEventListener(type, event => liveLayers?.interact(event.target), { capture: true, signal });
    }
    for (const type of ["pointerout", "pointerup", "pointercancel", "focusout"]) {
        document.addEventListener(type, event => {
            const target = event.target;
            queueMicrotask(() => liveLayers?.interact(target));
        }, { capture: true, signal });
    }

    const ready = () => {
        if (fonts || signal.aborted) return;
        fonts = true;
        wake();
    };
    const deadline = window.setTimeout(ready, 1500);
    void Promise.all([addLiningDigits(), document.fonts.ready]).then(ready);

    if (useHardware) {
        void import("./livePrinter").then(({ openPrinter }) =>
            openPrinter(canvas, hardware.signal, complete, fail)
        ).then(printer => {
            if (hardware.signal.aborted || signal.aborted) return;
            if (!printer) return fail("Print mode needs hardware graphics");
            gpu = printer;
            started = true;
            wake();
        }).catch(() => fail("Print mode needs hardware graphics"));
    } else {
        started = true;
        wake();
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
            liveLayers?.dispose();
            bakedLayers?.dispose();
            liveLayers = undefined;
            bakedLayers = undefined;
            gpu = undefined;
            host.style.visibility = "hidden";
        },
    };
}
