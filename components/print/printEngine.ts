import { timed } from "./printTiming";
import { addLiningDigits } from "./liningDigits";
import { disablePrintMode } from "./printMode";
import type { Printer } from "./livePrinter";
import { RASTER } from "./printBands";
import { PrintLayers } from "./printLayers";
import { BakedLayers } from "./bakedLayers";

const counters = () => ({ mirrorMs: 0, tilesPainted: 0, bytesUploaded: 0, bandsPrinted: 0, livePrinted: 0 });
const debug = () => new URLSearchParams(location.search).get("stats") === "1";
const routeKey = () => {
    const params = new URLSearchParams(location.search);
    params.delete("print");
    const query = params.toString();
    return location.origin + location.pathname + (query ? "?" + query : "") + location.hash;
};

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
    let frameId = 0, frameIsTimer = false, frames = 0, first = 0;
    let width = 0, height = 0;
    let stats = debug();
    let locationKey = routeKey();
    let importFailed = false;
    let navGeneration = 0;
    let lastRenderGen = -1;
    const readyWaiters = new Set<() => void>();

    function notifyReady() {
        for (const waiter of readyWaiters) waiter();
    }

    function wake() {
        if (frameId || signal.aborted || !started) return;
        if (document.documentElement.hasAttribute("data-vt-preparing")) {
            frameIsTimer = true;
            frameId = window.setTimeout(frame, 16);
        } else {
            frameIsTimer = false;
            frameId = requestAnimationFrame(frame);
        }
    }

    function reset() {
        navGeneration++;
        liveLayers?.dispose();
        liveLayers = undefined;
        gpu?.trim();
        bakedLayers?.dispose();
        bakedLayers = undefined;
        wake();
    }

    function navigate() {
        const next = routeKey();
        if (locationKey === next) return;
        locationKey = next;
        stats = debug();
        reset();
    }

    function fail(why: string) {
        if (signal.aborted || hardware.signal.aborted) return;
        hardware.abort();
        gpu = undefined;
        notifyReady();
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

    function updateStats(cost = counters()) {
        if (!stats) return;
        host.dataset.printStats = JSON.stringify({
            firstPrintMs: first,
            ...cost,
            ...(liveLayers?.metrics() ?? {}),
            frames,
            engine: gpu ? "live-main" : "baked",
            adapter: gpu?.renderer,
            draws,
            maxDrawMs: +maxDrawMs.toFixed(2),
            maxMainMs: +maxMainMs.toFixed(2),
        });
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
                        liveLayers.onScreenReady(notifyReady);
                        if (stats) liveLayers.onMetricsChange(updateStats);
                    } else if (widthChanged) {
                        gpu.trimViewport(Math.round(width * RASTER), Math.round(height * RASTER));
                        liveLayers.invalidateAllInk();
                        liveLayers.layout();
                    } else {
                        gpu.trimViewport(Math.round(width * RASTER), Math.round(height * RASTER));
                        liveLayers.layout();
                    }
                }
                liveLayers.render(cost);
                lastRenderGen = navGeneration;
            } else if (!useHardware) {
                if (!bakedLayers || width !== innerWidth || height !== innerHeight) {
                    const widthChanged = width !== innerWidth;
                    width = innerWidth;
                    height = innerHeight;
                    if (!bakedLayers) {
                        bakedLayers = new BakedLayers(wake, host);
                    } else if (widthChanged) {
                        bakedLayers.dispose();
                        bakedLayers = new BakedLayers(wake, host);
                    } else {
                        bakedLayers.layout();
                    }
                }
                bakedLayers.render();
                lastRenderGen = navGeneration;
            } else {
                return;
            }
            if (!first) first = performance.now();
            if (host.style.visibility !== "visible") host.style.visibility = "visible";
            notifyReady();
            if (stats) {
                const duration = performance.now() - start;
                maxMainMs = Math.max(maxMainMs, duration);
                performance.measure("print:frame", { start, duration });
                ++frames;
                updateStats(cost);
            }
        } catch (error) {
            console.warn("Skipped a print frame.", error);
        }
    }

    const observer = new MutationObserver(records => {
        let needsLayout = false;
        let needsFlips = false;
        let needsHomeWake = false;
        const dirtyRails = new Set<HTMLElement>();
        const inkToInvalidate = new Set<HTMLElement>();
        const inkSubtrees = new Set<Element>();
        const figuresToInvalidate = new Set<Element>();
        for (const record of records) {
            const target = record.target instanceof Element ? record.target : record.target.parentElement;
            if (!target?.isConnected || host.contains(target) || target.closest("[data-print-movie]")) continue;
            if (locationKey !== routeKey()) return navigate();
            if (liveLayers) {
                if (target.closest(".case-video-time-ink")) continue;
                if (record.attributeName === "data-ink-ready" || record.attributeName === "data-ink-state" ||
                    record.attributeName === "data-ink-sampling" || record.attributeName === "data-ink-sampling-tone" ||
                    record.attributeName === "data-live-ink" ||
                    record.attributeName === "data-live-frame" || record.attributeName === "data-live-frame-ready" ||
                    record.attributeName === "data-live-border-hidden" || record.attributeName === "data-live-svg-ready" ||
                    record.attributeName === "data-live-rail-ready" || record.attributeName === "data-live-flip-ready" ||
                    record.attributeName === "data-ink-instant") continue;
                if (record.attributeName === "style") {
                    if (target.matches(".case-video-rail")) dirtyRails.add(target as HTMLElement);
                    else if (target.closest("[data-print-glass], [data-home-page] > .fixed")) needsHomeWake = true;
                    continue;
                }
                if (record.attributeName === "data-flip-from" || record.attributeName === "data-flip-shown" ||
                    record.attributeName === "data-flip-started" || target.closest(".rf-flip")) {
                    needsFlips = true;
                    continue;
                }
                const inPhrases = (record.attributeName === "data-enter" || record.attributeName === "aria-hidden") &&
                    !!target.closest(".ink-phrases");
                if (record.attributeName === "data-ink" || record.type === "childList" ||
                    record.attributeName === "aria-pressed" || record.attributeName === "inert" ||
                    record.attributeName === "data-figure-src" || record.attributeName === "class" ||
                    ((record.attributeName === "data-enter" || record.attributeName === "aria-hidden") && !inPhrases)) {
                    needsLayout = true;
                }
                if (record.type === "characterData") {
                    const ink = target.closest<HTMLElement>("[data-ink], [data-live-ink]");
                    if (ink) inkToInvalidate.add(ink);
                } else if (record.attributeName === "data-show" || record.attributeName === "data-enter" ||
                    record.attributeName === "aria-hidden" || record.attributeName === "class") {
                    inkSubtrees.add(target);
                }
                if (target.matches("img[data-print-figure]")) figuresToInvalidate.add(target);
                if (target.closest("[data-print-glass], [data-home-page] > .fixed")) needsHomeWake = true;
                continue;
            }
            if (record.attributeName === "data-ink-ready") {
                notifyReady();
                continue;
            }
            if (target.closest(".case-video-controls, .rf-flip, .ink-phrases, .ink-window")) continue;
            if (record.type === "childList" || record.attributeName === "class" ||
                record.attributeName === "aria-pressed" || record.attributeName === "data-figure-src") bakedLayers?.layout();
            if (target.matches("img[data-print-figure]")) bakedLayers?.invalidate(target);
        }
        if (liveLayers) {
            if (needsLayout) liveLayers.layout();
            if (dirtyRails.size) liveLayers.updateRails(dirtyRails);
            if (needsFlips) liveLayers.updateFlips();
            for (const ink of inkToInvalidate) liveLayers.invalidateInk(ink);
            for (const sub of inkSubtrees) liveLayers.invalidateInkSubtree(sub);
            for (const fig of figuresToInvalidate) liveLayers.invalidate(fig);
            if (needsHomeWake) wake();
        }
    });
    observer.observe(document.body, {
        subtree: true,
        attributes: true,
        childList: true,
        characterData: true,
        attributeFilter: ["class", "style", "aria-pressed", "aria-hidden", "inert", "data-show", "data-enter", "data-ink", "data-figure-src", "data-ink-ready", "data-flip-from", "data-flip-shown", "data-flip-started"],
    });

    const vtObserver = new MutationObserver(() => {
        if (!document.documentElement.hasAttribute("data-vt-preparing")) {
            liveLayers?.resumeAfterTransition();
        }
    });
    vtObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-vt-preparing"],
    });

    let lastBodyW = -1;
    let lastBodyH = -1;
    const resize = new ResizeObserver(entries => {
        const box = entries[0]?.contentRect;
        if (box) {
            if (lastBodyW >= 0 && Math.abs(box.width - lastBodyW) <= 0.25 && Math.abs(box.height - lastBodyH) <= 0.25) return;
            lastBodyW = box.width;
            lastBodyH = box.height;
        }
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
        if (event.target.matches(".case-carousel-slide")) {
            liveLayers.layout();
            liveLayers.pulseTransitions(420);
            return;
        }
        const ink = event.target.closest<HTMLElement>("[data-ink], [data-live-ink]");
        if (ink) requestAnimationFrame(() => liveLayers?.invalidate(ink));
    }, { capture: true, signal });
    for (const type of ["transitionstart", "transitionend"]) {
        document.addEventListener(type, event => {
            if (!(event.target instanceof Element)) return;
            if (event.target.closest("[data-home-page] > .fixed")) wake();
            if (liveLayers && (event.target.closest("[data-ink-action]") || event.target.matches(".mantine-SegmentedControl-indicator"))) {
                liveLayers.pulseTransitions(360);
            }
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
        void import("./livePrinter").then(
            ({ openPrinter }) => openPrinter(canvas, hardware.signal, complete, fail).then(printer => {
                if (hardware.signal.aborted || signal.aborted) return;
                if (!printer) return fail("Print mode needs hardware graphics");
                gpu = printer;
                started = true;
                wake();
            }).catch(() => fail("Print mode needs hardware graphics")),
            error => {
                if (hardware.signal.aborted || signal.aborted) return;
                importFailed = true;
                console.warn("Live printer module failed to load; keeping monochrome proof active for retry.", error);
                notifyReady();
            },
        );
    } else {
        started = true;
        wake();
    }

    function whenScreenReady(waitSignal?: AbortSignal): Promise<void> {
        if (baking || importFailed || signal.aborted || hardware.signal.aborted || waitSignal?.aborted) {
            return Promise.resolve();
        }
        const targetGen = navGeneration;
        let inkReadyAt = 0;
        let bakedReadyAt = 0;

        const isReady = () => {
            if (importFailed || signal.aborted || hardware.signal.aborted || waitSignal?.aborted) return true;
            if (useHardware) {
                if (!gpu || !liveLayers || lastRenderGen < targetGen) return false;
                if (!liveLayers.isFirstScreenReady()) return false;
                const subPage = new URLSearchParams(location.search).get("p");
                const homeVideoActive = !!document.querySelector("[data-home-page] video") &&
                    subPage !== "resume" && subPage !== "contact";
                if (homeVideoActive && !host.hasAttribute("data-video-ready")) {
                    if (!inkReadyAt) inkReadyAt = performance.now();
                    return performance.now() - inkReadyAt >= 900;
                }
                return true;
            }
            if (!bakedLayers || lastRenderGen < targetGen || !fonts) return false;
            if (document.documentElement.hasAttribute("data-atoms")) {
                if (!bakedReadyAt) bakedReadyAt = performance.now();
                const inViewMissing = Array.from(document.querySelectorAll<HTMLElement>("[data-ink]")).some((el) => {
                    if (host.contains(el) || el.hasAttribute("data-ink-ready")) return false;
                    const rect = el.getBoundingClientRect();
                    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight;
                });
                if (inViewMissing && performance.now() - bakedReadyAt < 450) return false;
            }
            return true;
        };

        if (isReady()) return Promise.resolve();
        return new Promise((resolve) => {
            let settled = false;
            let subTimer = 0;
            const finish = () => {
                if (settled) return;
                settled = true;
                clearTimeout(maxTimer);
                clearTimeout(subTimer);
                readyWaiters.delete(check);
                waitSignal?.removeEventListener("abort", finish);
                resolve();
            };
            const check = () => {
                if (isReady()) {
                    finish();
                    return;
                }
                if (inkReadyAt && !subTimer) {
                    subTimer = window.setTimeout(() => {
                        subTimer = 0;
                        check();
                    }, Math.max(0, 910 - (performance.now() - inkReadyAt)));
                } else if (bakedReadyAt && !subTimer) {
                    subTimer = window.setTimeout(() => {
                        subTimer = 0;
                        check();
                    }, Math.max(0, 460 - (performance.now() - bakedReadyAt)));
                }
            };
            const maxTimer = window.setTimeout(finish, 3000);
            readyWaiters.add(check);
            waitSignal?.addEventListener("abort", finish, { once: true });
            wake();
            check();
        });
    }

    return {
        navigate,
        whenScreenReady,
        dispose() {
            events.abort();
            clearTimeout(deadline);
            observer.disconnect();
            vtObserver.disconnect();
            resize.disconnect();
            hardware.abort();
            if (frameIsTimer) clearTimeout(frameId);
            else cancelAnimationFrame(frameId);
            frameId = 0;
            liveLayers?.dispose();
            bakedLayers?.dispose();
            liveLayers = undefined;
            bakedLayers = undefined;
            gpu = undefined;
            host.style.visibility = "hidden";
            notifyReady();
            readyWaiters.clear();
        },
    };
}
