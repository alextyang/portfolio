import { MediaColour } from "./mediaColour";
import { PageMirror } from "./pageMirror";
import { mirrorAtom } from "./atomPrinter";
import { afterImageReady, autoTagLiveInk, encodeCanvas, LiveExtras, revokeIfBlob, snapDoc } from "./liveExtras";
import { intersect, pad, place, RASTER, type Stats } from "./printBands";
import type { MediaBox } from "./printGL";
import type { Input, Frost } from "./liveFrame";
import type { Printer } from "./livePrinter";
import risoSizes from "./risoSizes.json";
import { positionRect, VideoPlane, type Position } from "./videoPlane";

const bakedRisoPlates: Record<string, { tone: string; widths: number[]; wide: boolean }> = risoSizes;

type Region = { rect: DOMRect; fixed: boolean; video?: MediaBox; source?: HTMLVideoElement };

type InkEntry = {
    generation: number;
    states: Map<string, { url: string; shared?: boolean }>;
    origin: { x: number; y: number } | null;
    width: number;
    height: number;
    content: string;
    activeState: string;
    initial: boolean;
    printing: Set<string>;
    skip: null | "hidden" | "deferred" | "hover";
    staleDisplayed?: { url: string; shared?: boolean };
    blankRetries: number;
    failed?: boolean;
};

type StillEntry = {
    canvas: HTMLCanvasElement | null;
    src: string;
    rect: DOMRect;
    carousel: boolean;
    fittedUrl?: string;
    generation: number;
    printing: boolean;
    done: boolean;
};

const IDLE_BUDGET_MS = 8;
const INITIAL_FLUSH_MS = 350;
const INTERACTIVE_OWNER = "[data-ink-action], .mantine-SegmentedControl-label";
const hasIdle = typeof window !== "undefined" &&
    typeof window.requestIdleCallback === "function" &&
    typeof window.cancelIdleCallback === "function";

const statsEnabled = () => typeof location !== "undefined" && new URLSearchParams(location.search).get("stats") === "1";

function measurePerf(name: string, start: number) {
    if (statsEnabled()) performance.measure("print:" + name, { start });
}

function elementSignature(el: HTMLElement) {
    const img = el.matches("[data-print-poster]") ? el.querySelector("img") : null;
    return img ? (img.currentSrc || img.getAttribute("src") || "") : (el.textContent ?? "");
}

const MAX_BLANK_RETRIES = 5;
const BLANK_RETRY_MS = 250;

function hasInkPixels(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx || !canvas.width || !canvas.height) return false;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    // Fast strided pass first, then exact scan before declaring blank.
    for (let i = 3; i < data.length; i += 64) {
        if (data[i] > 0) return true;
    }
    for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) return true;
    }
    return false;
}

function waitImage(img: HTMLImageElement, done: () => void) {
    const finish = () => {
        img.removeEventListener("load", finish);
        img.removeEventListener("error", finish);
        done();
    };
    img.addEventListener("load", finish, { once: true });
    img.addEventListener("error", finish, { once: true });
}

// Simple live shader renderer:
//   - Static ink ([data-ink]): mirrorAtom -> PrintGL.draw(..., { atom: true }) -> --live-ink blob URL.
//     Printed once in <= 8 ms idle slices (in-view first, then by distance). Hover/focus/active states
//     print on first use with the exact same document origin so grain never moves, and are cached.
//   - Still media (case screenshots): printed once from the original image via riso.ts into a canvas
//     (or --fitted blob URL inside carousel slides), never fetching prebaked .riso-W.png plates.
//   - Moving media (home video & case videos): printed every frame from <video> via VideoPlane while
//     visible and playing, with the home frosted glass panel blurred underneath in the same pass.
export class PrintLayers {
    private readonly mirror: PageMirror;
    private readonly live: HTMLCanvasElement[] = [];
    private readonly liveVideos = new Set<HTMLVideoElement>();
    private readonly posters = new Map<HTMLVideoElement, { canvas: HTMLCanvasElement; src: string; time: number }>();
    private readonly videos = new Map<HTMLVideoElement, VideoPlane>();
    private readonly bounds = new WeakMap<Element, DOMRect>();
    private readonly inkEntries = new Map<HTMLElement, InkEntry>();
    private readonly inkQueue = new Set<HTMLElement>();
    private readonly edgeCache = new Map<string, string>();
    private readonly bakedPlateImages = new Map<string, HTMLImageElement | "loading" | "error">();
    private readonly waitingImages = new WeakSet<HTMLImageElement>();
    private readonly stills = new Map<HTMLImageElement, StillEntry>();
    private readonly stillQueue = new Set<HTMLImageElement>();
    private lastHomeDrawKey = "";
    private lastHomeGlassKey = "";
    private readonly resizeObserver: ResizeObserver;
    private readonly visibility: IntersectionObserver;
    private readonly extras: LiveExtras;
    private readonly initialWaiting = new Set<HTMLElement>();
    private readonly initialTargets = new Set<HTMLElement>();
    private readonly readyListeners = new Set<() => void>();
    private readonly initialApply: Array<() => void> = [];
    private metricsListener?: () => void;
    private initialDone = false;
    private initialTimer = 0;
    private blankSource?: HTMLCanvasElement;
    private sliceHandle = 0;
    private sliceMode: "raf" | "idle" | "timer" = "raf";
    private rescan = true;
    private colour?: MediaColour;
    private disposed = false;
    private maxSliceMs = 0;
    private staticPrinted = 0;
    private stillsPrinted = 0;
    private videoFrames = 0;

    constructor(private gpu: Printer, private wake: () => void, private host: HTMLElement) {
        this.mirror = new PageMirror(this.invalidate, undefined, true);
        this.extras = new LiveExtras(gpu, host);
        this.resizeObserver = new ResizeObserver(changes => {
            for (const { target } of changes) {
                if (!(target instanceof HTMLElement) || !target.hasAttribute("data-ink")) continue;
                const entry = this.inkEntries.get(target);
                if (!entry) continue;
                const box = this.measureInkBox(target);
                if (box.width > 0 && box.height > 0 &&
                    (Math.abs(box.width - entry.width) > 0.25 || Math.abs(box.height - entry.height) > 0.25)) {
                    this.resetInkEntry(target, entry, true);
                    this.inkQueue.add(target);
                }
            }
            this.scheduleSlice();
        });
        this.visibility = new IntersectionObserver(changes => {
            for (const { target, isIntersecting } of changes) {
                if (target instanceof HTMLVideoElement && isIntersecting) this.wake();
            }
        }, { rootMargin: "100% 0px" });
    }

    metrics() {
        return {
            maxSliceMs: +this.maxSliceMs.toFixed(2),
            staticPrinted: this.staticPrinted,
            stillsPrinted: this.stillsPrinted,
            videoFrames: this.videoFrames,
            pendingInk: this.inkQueue.size,
            pendingStills: this.stillQueue.size,
            ...this.extras.metrics(),
        };
    }

    updateDynamic() {
        if (this.disposed) return;
        this.extras.updateDynamic();
    }

    pulseTransitions(ms = 360) {
        if (this.disposed) return;
        this.extras.pulseSync(ms);
    }

    onScreenReady(listener: () => void) {
        this.readyListeners.add(listener);
        return () => {
            this.readyListeners.delete(listener);
        };
    }

    onMetricsChange(listener: () => void) {
        this.metricsListener = listener;
    }

    private notifyReady() {
        for (const listener of this.readyListeners) listener();
    }

    isFirstScreenReady() {
        if (this.rescan) return false;
        for (const el of this.initialTargets) {
            if (!el.isConnected) continue;
            const entry = this.inkEntries.get(el);
            if (!entry || entry.failed) continue;
            const box = this.measureInkBox(el);
            if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) continue;
            if (!this.isPrintable(el, box)) continue;
            if (el.dataset.inkReady !== "live") return false;
        }
        for (const [source, entry] of this.stills) {
            if (!source.isConnected || entry.carousel || entry.done) continue;
            if (entry.rect.bottom > scrollY && entry.rect.top < scrollY + innerHeight &&
                entry.rect.right > scrollX && entry.rect.left < scrollX + innerWidth) {
                return false;
            }
        }
        if (this.extras.hasInViewPending()) return false;
        return true;
    }

    scroll() {
        this.colour?.scroll();
        this.extras.scroll();
        if (this.inkQueue.size || this.stillQueue.size || this.extras.pendingCount) this.scheduleSlice();
        // Keep the home frosted panel locked to scrollY while moving or changing;
        // if paused and glass geometry is unchanged, do zero draws.
        if (this.hasFixedHomeVideo()) {
            const playing = Array.from(this.videos.keys()).some(v => !v.matches(".case-video video") && !v.paused);
            if (playing) {
                this.wake();
            } else {
                const el = document.querySelector("[data-print-glass]");
                const r = el?.getBoundingClientRect();
                const key = r ? `${Math.round(r.left)}|${Math.round(r.top)}|${Math.round(r.width)}|${Math.round(r.height)}` : "";
                if (key !== this.lastHomeGlassKey) {
                    this.lastHomeGlassKey = key;
                    this.wake();
                }
            }
        }
    }

    private hasFixedHomeVideo() {
        for (const source of this.videos.keys()) {
            if (!source.matches(".case-video video")) return true;
        }
        return false;
    }

    invalidate = (element: Element) => {
        if (this.disposed || !element.isConnected || this.host.contains(element)) return;
        if (element instanceof HTMLImageElement && element.hasAttribute("data-print-figure")) {
            const entry = this.stills.get(element);
            if (entry && !entry.done && !entry.printing) {
                this.stillQueue.add(element);
                this.scheduleSlice();
            }
            return;
        }
        const ink = element.closest<HTMLElement>("[data-ink]");
        if (ink) {
            const entry = this.inkEntries.get(ink);
            if (entry && !entry.states.has("rest") && !entry.printing.size && entry.skip !== "deferred") {
                if (entry.skip === "hover" && this.resolveState(ink) !== "rest") return;
                entry.skip = null;
                this.inkQueue.add(ink);
                this.scheduleSlice();
            }
        }
    };

    private replaceInkForContentChange(el: HTMLElement, entry: InkEntry) {
        const displayed = entry.states.get(entry.activeState);
        if (entry.staleDisplayed && !entry.staleDisplayed.shared && entry.staleDisplayed.url !== displayed?.url) {
            revokeIfBlob(entry.staleDisplayed.url);
        }
        entry.staleDisplayed = displayed;
        for (const value of entry.states.values()) {
            if (value !== displayed && !value.shared) revokeIfBlob(value.url);
        }
        entry.states.clear();
        entry.generation++;
        entry.printing.clear();
        entry.skip = null;
        entry.content = "";
        this.printInkElement(el, this.resolveState(el), true);
    }

    invalidateInk(el: HTMLElement) {
        if (this.disposed || !el.isConnected || this.host.contains(el)) return;
        const entry = this.inkEntries.get(el);
        if (!entry) {
            this.rescan = true;
            this.wake();
            return;
        }
        // Keep the currently displayed ink visible until the replacement swaps
        // in, while dropping every other cached state so no stale text remains.
        if (entry.states.size || entry.staleDisplayed) {
            this.replaceInkForContentChange(el, entry);
            return;
        }
        this.resetInkEntry(el, entry, true);
        this.inkQueue.add(el);
        this.scheduleSlice();
    }

    invalidateInkSubtree(root: Element) {
        if (this.disposed || !root.isConnected || this.host.contains(root)) return;
        const nodes = root.matches("[data-ink]") ? [root as HTMLElement] : [];
        for (const child of root.querySelectorAll<HTMLElement>("[data-ink]")) nodes.push(child);
        for (const el of nodes) {
            const entry = this.inkEntries.get(el);
            if (!entry) {
                this.rescan = true;
                this.wake();
                continue;
            }
            if (entry.states.has("rest") || entry.printing.size || entry.skip === "deferred") continue;
            if (entry.skip === "hover" && this.resolveState(el) !== "rest") continue;
            entry.skip = null;
            if (el.matches("[data-show='true']")) {
                this.inkQueue.delete(el);
                this.printInkElement(el, this.resolveState(el));
            } else {
                this.inkQueue.add(el);
            }
        }
        this.scheduleSlice();
    }

    invalidateAllInk() {
        for (const [el, entry] of this.inkEntries) {
            this.resetInkEntry(el, entry, true);
            this.inkQueue.add(el);
        }
        this.edgeCache.clear();
        this.scheduleSlice();
    }

    layout = () => {
        this.rescan = true;
        this.wake();
    };

    private measureInkBox(el: HTMLElement) {
        const edge = el.parentElement?.matches(".edge-label") ? el.parentElement : null;
        if (!edge) return el.getBoundingClientRect();
        const prev = edge.style.transform;
        edge.style.transform = "none";
        const box = el.getBoundingClientRect();
        edge.style.transform = prev;
        return box;
    }

    private revokeStates(entry: InkEntry) {
        for (const state of entry.states.values()) {
            if (!state.shared) revokeIfBlob(state.url);
        }
        entry.states.clear();
    }

    private resetInkEntry(el: HTMLElement, entry: InkEntry, clearOrigin: boolean) {
        entry.generation++;
        this.revokeStates(entry);
        if (entry.staleDisplayed) {
            if (!entry.staleDisplayed.shared) revokeIfBlob(entry.staleDisplayed.url);
            entry.staleDisplayed = undefined;
        }
        if (clearOrigin) entry.origin = null;
        entry.width = 0;
        entry.height = 0;
        entry.content = "";
        entry.activeState = "rest";
        entry.printing.clear();
        entry.skip = null;
        entry.blankRetries = 0;
        entry.failed = false;
        delete el.dataset.inkReady;
        delete el.dataset.inkState;
        delete el.dataset.inkInstant;
        el.style.removeProperty("--live-ink");
    }

    private flushInitial = () => {
        if (this.initialDone || this.disposed) return;
        this.initialDone = true;
        clearTimeout(this.initialTimer);
        this.initialTimer = 0;
        this.initialWaiting.clear();
        const batch = this.initialApply.splice(0);
        if (!batch.length) return;
        if (document.documentElement.hasAttribute("data-vt-preparing")) {
            for (const apply of batch) apply();
            return;
        }
        requestAnimationFrame(() => {
            if (this.disposed) return;
            for (const apply of batch) apply();
        });
    };

    private settleInitial(el: HTMLElement) {
        if (this.initialDone) return;
        this.initialWaiting.delete(el);
        if (!this.initialWaiting.size) this.flushInitial();
    }

    private inspect() {
        // 0. Automatically discover untagged visible non-media text nodes in live mode.
        autoTagLiveInk(this.host);

        // 1. Static [data-ink] and auto-tagged [data-live-ink] elements.
        const currentInk = new Set<HTMLElement>();
        for (const el of document.querySelectorAll<HTMLElement>("[data-ink], [data-live-ink]")) {
            if (this.host.contains(el)) continue;
            // RailPrinter draws the playhead together with the rail and filled bar.
            if (el.getAttribute("data-ink") === "video-playhead") continue;
            currentInk.add(el);
            let entry = this.inkEntries.get(el);
            if (!entry) {
                const box = this.measureInkBox(el);
                const visible = this.isPrintable(el, box);
                const inView = !this.initialDone && visible &&
                    box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
                entry = {
                    generation: 0,
                    states: new Map(),
                    origin: null,
                    width: 0,
                    height: 0,
                    content: "",
                    activeState: "rest",
                    initial: inView,
                    printing: new Set(),
                    skip: null,
                    blankRetries: 0,
                };
                this.inkEntries.set(el, entry);
                this.resizeObserver.observe(el);
                if (inView) {
                    this.initialWaiting.add(el);
                    this.initialTargets.add(el);
                }
                this.inkQueue.add(el);
            } else if (el.hasAttribute("data-live-ink") && (entry.states.size || entry.staleDisplayed) &&
                entry.content !== elementSignature(el)) {
                this.replaceInkForContentChange(el, entry);
            } else if (!entry.states.has("rest") && !entry.printing.size && !this.inkQueue.has(el)) {
                if (entry.skip === "hidden" && this.isPrintable(el, this.measureInkBox(el))) {
                    entry.skip = null;
                    this.inkQueue.add(el);
                } else if (entry.skip === "hover" && this.resolveState(el) === "rest") {
                    entry.skip = null;
                    this.inkQueue.add(el);
                } else if (entry.skip === null) {
                    this.inkQueue.add(el);
                }
            }
        }
        for (const [el, entry] of this.inkEntries) {
            if (!currentInk.has(el) || !el.isConnected) {
                this.resetInkEntry(el, entry, true);
                this.resizeObserver.unobserve(el);
                this.inkQueue.delete(el);
                this.initialWaiting.delete(el);
                this.initialTargets.delete(el);
                this.inkEntries.delete(el);
            }
        }
        if (!this.initialDone) {
            if (!this.initialWaiting.size) this.flushInitial();
            else if (!this.initialTimer) this.initialTimer = window.setTimeout(this.flushInitial, INITIAL_FLUSH_MS);
        }

        // 2. Stills and videos.
        for (const el of document.querySelectorAll<HTMLImageElement | HTMLVideoElement>(
            ".case-image img[data-print-figure], .case-video video, [data-home-page] video")) {
            if (this.host.contains(el)) continue;
            if (el.closest(".case-carousel-slide.is-inactive, .ink-parked")) {
                this.bounds.delete(el);
                continue;
            }
            const rect = positionRect(el, "document");
            const old = this.bounds.get(el);
            if (rect.width && rect.height) this.bounds.set(el, rect);
            else this.bounds.delete(el);

            if (el instanceof HTMLVideoElement) {
                if (!this.videos.has(el)) {
                    this.visibility.observe(el);
                    this.videos.set(el, new VideoPlane(el, this.wake));
                }
            } else {
                const carousel = !!el.closest(".case-carousel-slide");
                const src = el.dataset.figureSrc ?? "";
                let entry = this.stills.get(el);
                const movedOrResized = !old ||
                    Math.abs(old.width - rect.width) > 0.25 ||
                    Math.abs(old.height - rect.height) > 0.25 ||
                    (!carousel && (Math.abs(old.x - rect.x) > 0.25 || Math.abs(old.y - rect.y) > 0.25));
                if (!entry) {
                    entry = {
                        canvas: null, src, rect, carousel,
                        generation: 0, printing: false, done: false,
                    };
                    this.stills.set(el, entry);
                    if (!carousel && rect.width && rect.height) this.setProof(el);
                    this.stillQueue.add(el);
                } else if (entry.src !== src || movedOrResized) {
                    this.resetStillEntry(el, entry, src, rect);
                    this.stillQueue.add(el);
                } else {
                    entry.rect = rect;
                }
            }
        }
        for (const [source, entry] of this.stills) {
            if (!source.isConnected || !this.bounds.has(source)) {
                this.dropStillEntry(source, entry);
                this.stills.delete(source);
                this.stillQueue.delete(source);
            }
        }
        for (const [source, plane] of this.videos) {
            if (!source.isConnected || !this.bounds.has(source)) {
                this.dropPoster(source);
                this.clearVideoInk(source);
                this.visibility.unobserve(source);
                plane.dispose();
                this.videos.delete(source);
            }
        }

        if (!this.colour && document.querySelector(".case-body")) {
            this.colour = new MediaColour(this.host, source => this.stills.get(source)?.canvas);
        }
        this.colour?.index(this.bounds);
        this.extras.scan();
        this.rescan = false;
        this.scheduleSlice();
    }

    private isPrintable(el: HTMLElement, box: DOMRect) {
        if (box.width <= 0 || box.height <= 0) return false;
        if (el.closest(".case-carousel-slide.is-inactive, .ink-parked")) return false;
        const style = getComputedStyle(el);
        return style.display !== "none" && style.visibility === "visible" && Number(style.opacity) > 0;
    }

    private distanceFromViewport(rect: { top: number; bottom: number; left: number; right: number }, docCoords: boolean) {
        const top = docCoords ? rect.top - scrollY : rect.top;
        const bottom = docCoords ? rect.bottom - scrollY : rect.bottom;
        const left = docCoords ? rect.left - scrollX : rect.left;
        const right = docCoords ? rect.right - scrollX : rect.right;
        if (bottom > 0 && top < innerHeight && right > 0 && left < innerWidth) return -1;
        if (bottom <= 0) return -bottom;
        if (top >= innerHeight) return top - innerHeight;
        return Math.max(0, Math.abs((top + bottom) / 2 - innerHeight / 2));
    }

    private cancelSlice() {
        if (!this.sliceHandle) return;
        if (this.sliceMode === "idle" && hasIdle) window.cancelIdleCallback(this.sliceHandle);
        else if (this.sliceMode === "timer") clearTimeout(this.sliceHandle);
        else cancelAnimationFrame(this.sliceHandle);
        this.sliceHandle = 0;
    }

    private scheduleSlice() {
        if (this.disposed || this.sliceHandle) return;
        if (!this.inkQueue.size && !this.stillQueue.size && !this.extras.pendingCount) return;
        if (document.documentElement.hasAttribute("data-vt-preparing")) {
            this.sliceMode = "timer";
            this.sliceHandle = window.setTimeout(() => this.runSlice(), 0);
        } else if (!this.initialDone || !hasIdle) {
            this.sliceMode = "raf";
            this.sliceHandle = requestAnimationFrame(() => this.runSlice());
        } else {
            this.sliceMode = "idle";
            this.sliceHandle = window.requestIdleCallback(deadline => this.runSlice(deadline), { timeout: 60 });
        }
    }

    private hasInViewStillPending() {
        for (const [source, entry] of this.stills) {
            if (!source.isConnected || entry.done || entry.printing) continue;
            if (this.distanceFromViewport(entry.rect, true) < 0) return true;
        }
        return false;
    }

    resumeAfterTransition() {
        if (this.disposed) return;
        if (this.inkQueue.size || this.stillQueue.size || this.extras.pendingCount) {
            this.scheduleSlice();
        }
        this.notifyReady();
    }

    private runSlice(deadline?: IdleDeadline) {
        this.sliceHandle = 0;
        if (this.disposed) return;
        const start = performance.now();
        const preparing = document.documentElement.hasAttribute("data-vt-preparing");
        const budget = preparing
            ? Infinity
            : deadline
                ? Math.min(IDLE_BUDGET_MS, Math.max(0, deadline.timeRemaining() - 1))
                : IDLE_BUDGET_MS;
        let count = 0;

        // Sort queued items once per slice instead of re-measuring every element on every iteration.
        const inkCandidates: Array<{ el: HTMLElement; dist: number; top: number }> = [];
        for (const el of this.inkQueue) {
            if (!el.isConnected) {
                this.inkQueue.delete(el);
                this.settleInitial(el);
                continue;
            }
            const rect = el.getBoundingClientRect();
            const dist = this.distanceFromViewport(rect, false);
            if (!preparing || dist < 0) inkCandidates.push({ el, dist, top: rect.top });
        }
        inkCandidates.sort((a, b) => a.dist - b.dist || a.top - b.top);

        const stillCandidates: Array<{ source: HTMLImageElement; dist: number }> = [];
        for (const source of this.stillQueue) {
            if (!source.isConnected) {
                this.stillQueue.delete(source);
                continue;
            }
            const entry = this.stills.get(source);
            if (!entry || entry.printing || entry.done) {
                this.stillQueue.delete(source);
                continue;
            }
            const dist = this.distanceFromViewport(entry.rect, true);
            if (!preparing || dist < 0) stillCandidates.push({ source, dist });
        }
        stillCandidates.sort((a, b) => a.dist - b.dist);

        // During View Transition snapshot preparation, only print in-view items
        // synchronously so switch-press latency never pays for 70-150 off-screen elements.
        let ii = 0;
        let si = 0;
        while (ii < inkCandidates.length || si < stillCandidates.length) {
            const elapsed = performance.now() - start;
            if (!preparing && count > 0 && elapsed >= budget) break;

            const nextInk = inkCandidates[ii];
            const nextStill = stillCandidates[si];
            if (nextInk && (!nextStill || nextInk.dist <= nextStill.dist)) {
                ii++;
                if (this.inkQueue.delete(nextInk.el)) {
                    this.printInkElement(nextInk.el, this.resolveState(nextInk.el));
                    count++;
                }
            } else if (nextStill) {
                si++;
                if (this.stillQueue.delete(nextStill.source)) {
                    this.printStill(nextStill.source);
                    count++;
                    // Yield after printing a still so slices never stack heavy media draws.
                    if (!preparing) break;
                }
            } else {
                break;
            }
        }

        if (this.extras.pendingCount && (this.extras.hasInViewPending() || count === 0 || performance.now() - start < budget)) {
            if (preparing) {
                while (this.extras.hasInViewPending() && this.extras.step(Infinity, true)) count++;
            } else if (this.extras.step(start + budget, false)) {
                count++;
            }
        }

        const total = performance.now() - start;
        if (count > 0) {
            this.maxSliceMs = Math.max(this.maxSliceMs, total);
            measurePerf("slice", start);
            this.notifyReady();
            if (statsEnabled()) this.metricsListener?.();
        } else if (preparing) {
            this.notifyReady();
        }
        const stillHasWork = preparing
            ? (this.hasInViewInkPending() || this.hasInViewStillPending() || this.extras.hasInViewPending())
            : !!(this.inkQueue.size || this.stillQueue.size || this.extras.pendingCount);
        if (stillHasWork) this.scheduleSlice();
    }

    private applyInkState(el: HTMLElement, entry: InkEntry, state: string, url: string) {
        if (document.documentElement.hasAttribute("data-vt-preparing") && !el.hasAttribute("data-ink-ready")) {
            el.dataset.inkInstant = "1";
        }
        el.style.setProperty("--live-ink", "url(" + url + ")");
        el.dataset.inkReady = "live";
        if (state === "rest") delete el.dataset.inkState;
        else el.dataset.inkState = state;
        entry.activeState = state;
        if (entry.staleDisplayed) {
            const stale = entry.staleDisplayed;
            entry.staleDisplayed = undefined;
            if (!stale.shared && stale.url !== url) {
                requestAnimationFrame(() => revokeIfBlob(stale.url));
            }
        }
        this.notifyReady();
    }

    private printInkElement(el: HTMLElement, requestedState: string, replace = false) {
        const entry = this.inkEntries.get(el);
        if (!entry || !el.isConnected) {
            this.settleInitial(el);
            return;
        }
        const edge = el.parentElement?.matches(".edge-label") ? el.parentElement : null;
        const prevTransform = edge ? edge.style.transform : "";
        if (edge) edge.style.transform = "none";

        let box: DOMRect;
        let printable: boolean;
        let state: string;
        try {
            box = el.getBoundingClientRect();
            printable = this.isPrintable(el, box);
            state = this.resolveState(el);
        } catch {
            if (edge) edge.style.transform = prevTransform;
            this.settleInitial(el);
            return;
        }
        const restoreEdge = () => {
            if (edge) edge.style.transform = prevTransform;
        };
        if (!printable) {
            restoreEdge();
            entry.skip = entry.states.has("rest") ? null : "hidden";
            this.settleInitial(el);
            return;
        }
        if (!replace) {
            if (entry.printing.has(state)) {
                restoreEdge();
                if (state !== "rest" && !entry.states.has("rest")) entry.skip = "hover";
                this.settleInitial(el);
                return;
            }
            const cached = entry.states.get(state);
            if (cached) {
                restoreEdge();
                entry.skip = (state !== "rest" && !entry.states.has("rest")) ? "hover" : null;
                if (entry.activeState !== state || !el.hasAttribute("data-ink-ready")) {
                    this.applyInkState(el, entry, state, cached.url);
                }
                this.settleInitial(el);
                return;
            }
        }
        entry.skip = (state !== "rest" && !entry.states.has("rest")) ? "hover" : null;
        if (!entry.states.size || requestedState === entry.activeState || state === requestedState) {
            entry.activeState = state;
        }

        // Wait for poster images to finish loading and decoding before printing.
        if (el.matches("[data-print-poster]")) {
            const img = el.querySelector("img");
            if (img && (!img.complete || !img.naturalWidth)) {
                restoreEdge();
                if (img.complete && !img.naturalWidth) {
                    entry.failed = true;
                    this.settleInitial(el);
                    this.notifyReady();
                    return;
                }
                entry.skip = "deferred";
                if (!this.waitingImages.has(img)) {
                    this.waitingImages.add(img);
                    waitImage(img, () => {
                        if (this.disposed || !el.isConnected || entry.states.has("rest") || entry.printing.size) return;
                        entry.skip = null;
                        this.inkQueue.add(el);
                        this.scheduleSlice();
                    });
                }
                if (!document.documentElement.hasAttribute("data-vt-preparing")) this.settleInitial(el);
                return;
            }
        }

        const content = elementSignature(el);
        const gutter = el.matches("ul,ol") ? 28 : 4;
        const w = Math.round((box.width + gutter + 4) * RASTER);
        const h = Math.round((box.height + 8) * RASTER);
        if (w <= 0 || h <= 0) {
            restoreEdge();
            this.settleInitial(el);
            return;
        }

        // Reuse one print for repeated carousel marquee edge labels and video Play/Pause toggles
        // sharing the same interaction state, dimensions, and content.
        const isVideoToggleLabel = el.dataset.ink === "video-Play" || el.dataset.ink === "video-Pause" ||
            el.dataset.ink === "video-Play-pair" || el.dataset.ink === "video-Pause-pair";
        const edgeKey = (edge || isVideoToggleLabel) ? `${el.dataset.ink}|${state}|${w}|${h}|${content}` : null;
        if (!replace && edgeKey && this.edgeCache.has(edgeKey)) {
            const url = this.edgeCache.get(edgeKey)!;
            restoreEdge();
            if (state === "rest" || !entry.width || !entry.height || !entry.content) {
                entry.width = box.width;
                entry.height = box.height;
                entry.content = content;
            }
            const isInitialApply = !this.initialDone && entry.initial && !entry.states.size;
            entry.states.set(state, { url, shared: true });
            const apply = () => {
                if (this.disposed || !el.isConnected) return;
                if (entry.activeState === state) this.applyInkState(el, entry, state, url);
            };
            if (isInitialApply) {
                this.initialApply.push(apply);
                this.settleInitial(el);
            } else {
                apply();
            }
            return;
        }

        // Lock document-space origin from first capture so hover/focus/rest states
        // never shift or resample halftone screen phase or ink film mottle.
        if (!entry.origin || (state === "rest" && (Math.abs(box.width - entry.width) > 0.25 ||
            Math.abs(box.height - entry.height) > 0.25 || content !== entry.content))) {
            entry.origin = {
                x: snapDoc(box.left + scrollX - gutter),
                y: snapDoc(box.top + scrollY - 4),
            };
        }

        const origin = entry.origin;
        const token = entry.generation;
        const inkCanvas = document.createElement("canvas");
        let drawn = false;
        const expectsImageInk = el.matches("[data-print-poster]") || !!el.querySelector("img");
        let loadingImage = false;
        let blankOutput = false;
        const hadReady = el.dataset.inkReady;
        const hadState = el.dataset.inkState;
        try {
            // Only remove ready/state directly around mirror capture so cache
            // hits and skips never replay ink-fade or drop printed state.
            el.dataset.inkSampling = "";
            if (hadReady) delete el.dataset.inkReady;
            if (hadState) delete el.dataset.inkState;
            const capture = mirrorAtom(el, this.mirror, box, origin);
            // Inline SVG also reaches the mirror as an image that loads asynchronously.
            if (this.mirror.loading && el.querySelector("img, iframe, svg")) {
                loadingImage = true;
            } else {
                inkCanvas.width = capture.w;
                inkCanvas.height = capture.h;
                drawn = this.gpu.draw(
                    { rect: capture.rect, dpr: RASTER, layers: [{ rect: capture.rect, source: capture.src }], atom: true },
                    inkCanvas,
                );
                // Keep the synchronous pixel readback only for poster/image elements
                // (guards the WebKit blank poster race from c405782 without stalling text).
                if (drawn && expectsImageInk && !hasInkPixels(inkCanvas)) {
                    blankOutput = true;
                    drawn = false;
                }
                if (drawn) this.staticPrinted++;
            }
        } catch {
            drawn = false;
        } finally {
            if (hadReady) el.dataset.inkReady = hadReady;
            if (hadState) el.dataset.inkState = hadState;
            delete el.dataset.inkSampling;
            restoreEdge();
        }

        if (loadingImage) {
            inkCanvas.width = 0;
            inkCanvas.height = 0;
            entry.skip = "deferred";
            void this.mirror.imagesReady().catch(() => {}).finally(() => {
                if (this.disposed || !el.isConnected || entry.generation !== token) return;
                if (entry.states.has(state) || entry.printing.has(state)) return;
                entry.skip = null;
                this.inkQueue.add(el);
                this.scheduleSlice();
            });
            return;
        }

        if (blankOutput) {
            inkCanvas.width = 0;
            inkCanvas.height = 0;
            if (entry.blankRetries < MAX_BLANK_RETRIES) {
                entry.blankRetries++;
                entry.skip = "deferred";
                window.setTimeout(() => {
                    if (this.disposed || !el.isConnected || entry.generation !== token) return;
                    if (entry.states.has(state) || entry.printing.has(state)) return;
                    entry.skip = null;
                    this.inkQueue.add(el);
                    this.scheduleSlice();
                }, BLANK_RETRY_MS);
            } else {
                entry.failed = true;
                this.notifyReady();
            }
            this.settleInitial(el);
            return;
        }
        entry.blankRetries = 0;

        if (!drawn) {
            inkCanvas.width = 0;
            inkCanvas.height = 0;
            entry.failed = true;
            this.settleInitial(el);
            this.notifyReady();
            return;
        }

        entry.printing.add(state);
        if (state === "rest" || !entry.width || !entry.height || !entry.content) {
            entry.width = box.width;
            entry.height = box.height;
            entry.content = content;
        }

        encodeCanvas(inkCanvas, url => {
            if (!url || this.disposed || entry.generation !== token || !el.isConnected) {
                if (url) revokeIfBlob(url);
                if (entry.generation === token) entry.printing.delete(state);
                this.settleInitial(el);
                return;
            }
            afterImageReady(url, () => {
                if (entry.generation === token) entry.printing.delete(state);
                if (this.disposed || entry.generation !== token || !el.isConnected) {
                    revokeIfBlob(url);
                    this.settleInitial(el);
                    return;
                }
                const shared = !!edgeKey;
                let prevToRevoke: string | undefined;
                if (edgeKey) {
                    const existing = this.edgeCache.get(edgeKey);
                    if (existing) {
                        revokeIfBlob(url);
                        entry.states.set(state, { url: existing, shared: true });
                        if (entry.activeState === state) {
                            this.applyInkState(el, entry, state, existing);
                        }
                        this.settleInitial(el);
                        return;
                    }
                    this.edgeCache.set(edgeKey, url);
                } else {
                    const prev = entry.states.get(state);
                    if (prev && prev.url !== url && !prev.shared) prevToRevoke = prev.url;
                }
                const isInitialApply = !this.initialDone && entry.initial && !entry.states.size;
                entry.states.set(state, { url, shared });
                const apply = () => {
                    if (this.disposed || entry.generation !== token || !el.isConnected) return;
                    if (entry.states.get(state)?.url !== url) return;
                    if (entry.activeState === state) this.applyInkState(el, entry, state, url);
                };
                if (isInitialApply) {
                    this.initialApply.push(apply);
                    this.settleInitial(el);
                } else {
                    apply();
                }
                // Wait until after the next paint before revoking a replaced URL
                // so a stale batched callback or compositor frame never reads it.
                if (prevToRevoke && prevToRevoke.startsWith("blob:")) {
                    const stale = prevToRevoke;
                    requestAnimationFrame(() => URL.revokeObjectURL(stale));
                }
            }, () => {
                if (entry.generation === token) {
                    entry.printing.delete(state);
                    entry.failed = true;
                }
                revokeIfBlob(url);
                this.settleInitial(el);
                this.notifyReady();
            });
        });
    }

    private resolveState(el: HTMLElement): string {
        if (el.hasAttribute("data-print-poster") || el.closest("a[data-print-src]")) return "rest";
        const owner = el.closest<HTMLElement>(INTERACTIVE_OWNER);
        if (owner) {
            if (owner.matches(":active")) return "active";
            if (owner.matches(":focus-visible, :has(:focus-visible)") ||
                owner.closest(".mantine-SegmentedControl-control")?.matches(":has(input:focus-visible)")) return "focus";
            if (owner.matches(":hover")) return "hover";
        }
        const links = el.querySelectorAll<HTMLElement>("a, .cursor-pointer");
        for (let i = 0; i < links.length; i++) {
            const link = links[i];
            if (link.matches(":active")) return "active:" + i;
            if (link.matches(":focus-visible")) return "focus:" + i;
            if (link.matches(":hover")) return "hover:" + i;
        }
        return "rest";
    }

    interact(target: EventTarget | null) {
        if (this.disposed || !(target instanceof Element) || this.host.contains(target)) return;
        this.extras.interact(target);
        const candidates = new Set<HTMLElement>();
        const direct = target.closest<HTMLElement>("[data-ink], [data-live-ink]");
        if (direct) candidates.add(direct);
        const owner = target.closest<HTMLElement>(INTERACTIVE_OWNER);
        if (owner) {
            for (const el of owner.querySelectorAll<HTMLElement>("[data-ink], [data-live-ink]")) candidates.add(el);
        }
        const control = target.closest<HTMLElement>(".mantine-SegmentedControl-control");
        if (control) {
            for (const el of control.querySelectorAll<HTMLElement>("[data-ink], [data-live-ink]")) candidates.add(el);
        }
        for (const el of candidates) {
            const entry = this.inkEntries.get(el);
            if (!entry || (!entry.states.size && !entry.printing.size)) continue;
            const nextState = this.resolveState(el);
            if (nextState === entry.activeState) continue;
            const cached = entry.states.get(nextState);
            if (cached) {
                entry.skip = (nextState !== "rest" && !entry.states.has("rest")) ? "hover" : null;
                this.applyInkState(el, entry, nextState, cached.url);
            } else {
                this.printInkElement(el, nextState);
            }
        }
    }

    private setProof(source: HTMLImageElement) {
        const value = "url(" + JSON.stringify(source.dataset.figureSrc) + ")";
        if (source.style.getPropertyValue("--figure-proof") !== value) {
            source.style.setProperty("--figure-proof", value);
        }
        if (!source.hasAttribute("data-figure-proof")) source.dataset.figureProof = "";
    }

    private clearProof(source: HTMLImageElement) {
        if (!source.hasAttribute("data-figure-proof")) return;
        source.removeAttribute("data-figure-proof");
        source.style.removeProperty("--figure-proof");
    }

    private resetStillEntry(source: HTMLImageElement, entry: StillEntry, src: string, rect: DOMRect) {
        entry.generation++;
        if (entry.canvas && entry.src === src && rect.width && rect.height) {
            // Moved or resized: carry the old print along until its reprint
            // replaces it, so neither the ink nor the colour over it blinks.
            const radius = getComputedStyle(source).borderTopLeftRadius;
            Object.assign(entry.canvas.style, {
                left: rect.x + "px", top: rect.y + "px",
                width: rect.width + "px", height: rect.height + "px",
                borderRadius: radius, clipPath: `inset(0 round ${radius})`,
            });
        } else {
            entry.canvas?.remove();
            entry.canvas = null;
        }
        entry.src = src;
        entry.rect = rect;
        entry.printing = false;
        entry.done = false;
        if (entry.fittedUrl) {
            revokeIfBlob(entry.fittedUrl);
            entry.fittedUrl = undefined;
            const frame = source.parentElement;
            if (frame?.dataset.fitted === "live") {
                frame.style.removeProperty("--fitted");
                delete frame.dataset.fitted;
            }
        }
        if (!entry.canvas && !entry.carousel && rect.width && rect.height) this.setProof(source);
    }

    private dropStillEntry(source: HTMLImageElement, entry: StillEntry) {
        entry.generation++;
        entry.canvas?.remove();
        entry.canvas = null;
        if (entry.fittedUrl) {
            revokeIfBlob(entry.fittedUrl);
            entry.fittedUrl = undefined;
            const frame = source.parentElement;
            if (frame?.dataset.fitted === "live") {
                frame.style.removeProperty("--fitted");
                delete frame.dataset.fitted;
            }
        }
        this.clearProof(source);
    }

    private loadBakedPlate(source: HTMLImageElement, area: DOMRect): HTMLImageElement | "pending" | null {
        const src = source.dataset.figureSrc;
        const plate = src && bakedRisoPlates[src];
        if (!src || !plate || plate.tone !== source.dataset.printFigure) return null;
        if (getComputedStyle(source).objectFit !== "fill") return null;
        const targetWidth = Math.round(area.width * RASTER);
        const widths = [...plate.widths].sort((a, b) => a - b);
        const width = widths.find(w => w >= targetWidth) ?? widths[widths.length - 1];
        if (!width) return null;
        const url = src.replace(".png", ".riso-" + width + ".png");
        const existing = this.bakedPlateImages.get(url);
        if (existing === "loading") return "pending";
        if (existing === "error") return null;
        if (existing) {
            const aspectDelta = area.height > 0 && existing.naturalHeight > 0
                ? Math.abs((existing.naturalWidth / existing.naturalHeight) - (area.width / area.height))
                : 1;
            return aspectDelta <= 0.05 ? existing : null;
        }
        this.bakedPlateImages.set(url, "loading");
        const img = new Image();
        img.crossOrigin = "anonymous";
        const requeue = () => {
            if (this.disposed || !source.isConnected) return;
            const entry = this.stills.get(source);
            if (entry && !entry.done && !entry.printing) {
                this.stillQueue.add(source);
                this.scheduleSlice();
            }
        };
        img.onload = () => {
            this.bakedPlateImages.set(url, img.naturalWidth && img.naturalHeight ? img : "error");
            requeue();
        };
        img.onerror = () => {
            this.bakedPlateImages.set(url, "error");
            requeue();
        };
        img.src = url;
        return "pending";
    }

    private printStill(source: HTMLImageElement) {
        const entry = this.stills.get(source);
        if (!entry || entry.printing || entry.done || !source.isConnected) return;
        const rect = positionRect(source, "document");
        if (!rect.width || !rect.height) return;
        entry.rect = rect;

        // Reuse pre-baked .riso-W.png media plates when available and matching
        // (1 GPU pass + live paper.webp atlas + T-31 AA rounded corners), avoiding
        // multi-MB live uploads and ~1s main-thread stalls on large case screenshots.
        const baked = this.loadBakedPlate(source, rect);
        if (baked === "pending") return;

        let figures: MediaBox[] = [];
        let image: HTMLCanvasElement | null = null;
        if (baked) {
            const radius = parseFloat(getComputedStyle(source).borderTopLeftRadius) || 0;
            figures = [{ rect, radius, baked }];
        } else {
            image = this.mirror.paint({
                left: rect.x - scrollX, top: rect.y - scrollY,
                width: rect.width, height: rect.height, dpr: RASTER,
            }, source, figures);
            if (!figures.length) {
                // Original screenshot is still loading; invalidate() re-queues on load.
                return;
            }
        }
        entry.printing = true;
        const token = entry.generation;
        const layerSource = baked ? (this.blankSource ??= (() => {
            const c = document.createElement("canvas");
            c.width = 1;
            c.height = 1;
            return c;
        })()) : image!;

        if (entry.carousel) {
            const box = figures[0].rect;
            const scratch = document.createElement("canvas");
            scratch.width = Math.max(1, Math.round(box.width * RASTER));
            scratch.height = Math.max(1, Math.round(box.height * RASTER));
            const t0 = performance.now();
            const ok = this.gpu.draw({ layers: [{ source: layerSource, rect }], rect: box, dpr: RASTER, figures }, scratch);
            measurePerf("still", t0);
            this.stillsPrinted++;
            if (!ok) {
                scratch.width = 0;
                scratch.height = 0;
                entry.printing = false;
                return;
            }
            encodeCanvas(scratch, url => {
                if (!url || this.disposed || entry.generation !== token || !source.isConnected) {
                    if (url) revokeIfBlob(url);
                    entry.printing = false;
                    return;
                }
                const img = new Image();
                img.src = url;
                void img.decode().then(() => {
                    if (this.disposed || entry.generation !== token || !source.isConnected) {
                        revokeIfBlob(url);
                        return;
                    }
                    const frame = source.parentElement;
                    if (!frame) {
                        revokeIfBlob(url);
                        return;
                    }
                    if (entry.fittedUrl) revokeIfBlob(entry.fittedUrl);
                    entry.fittedUrl = url;
                    entry.printing = false;
                    entry.done = true;
                    frame.style.setProperty("--fitted", "url(" + url + ")");
                    frame.dataset.fitted = "live";
                }, () => {
                    revokeIfBlob(url);
                    entry.printing = false;
                });
            });
            return;
        }

        const canvas = document.createElement("canvas");
        canvas.dataset.printStill = "";
        // A reprint takes over from the same ink, so only a first print fades in.
        if (entry.canvas || document.documentElement.hasAttribute("data-vt-preparing")) canvas.dataset.inkInstant = "1";
        const radius = getComputedStyle(source).borderTopLeftRadius;
        canvas.style.borderRadius = radius;
        canvas.style.clipPath = `inset(0 round ${radius})`;
        place(canvas, rect, RASTER);
        const t0 = performance.now();
        const ok = this.gpu.draw({ layers: [{ source: layerSource, rect }], rect, dpr: RASTER, figures }, canvas);
        measurePerf("still", t0);
        entry.printing = false;
        this.stillsPrinted++;
        if (!ok || this.disposed || entry.generation !== token) {
            canvas.width = 0;
            canvas.height = 0;
            return;
        }
        entry.canvas?.remove();
        entry.canvas = canvas;
        entry.done = true;
        this.host.append(canvas);
        this.clearProof(source);
        this.colour?.update(source);
        this.notifyReady();
    }

    render(stats: Stats) {
        const measuring = this.rescan;
        if (measuring) this.inspect();
        for (const [source, video] of this.videos) {
            const home = !source.matches(".case-video video");
            if (home || measuring) video.measure(home ? "fixed" : "document", home ? -20 : 0);
        }
        if (!this.videos.size && !this.live.length) return;
        // During a View Transition snapshot prepare, finish queued in-view static ink
        // and posters before drawing the heavy home video frame so text/posters never wait.
        if (document.documentElement.hasAttribute("data-vt-preparing") && this.hasInViewInkPending()) {
            this.cancelSlice();
            this.runSlice();
            if (this.hasInViewInkPending() || this.host.hasAttribute("data-video-ready")) return;
        }
        this.renderLive(stats);
    }

    private hasInViewInkPending() {
        for (const el of this.inkQueue) {
            if (el.isConnected && this.distanceFromViewport(el.getBoundingClientRect(), false) < 0) return true;
        }
        return false;
    }

    private clearVideoInk(source: HTMLVideoElement) {
        if (this.liveVideos.delete(source)) source.removeAttribute("data-video-ink");
    }

    private dropPoster(source: HTMLVideoElement) {
        const existing = this.posters.get(source);
        if (!existing) return;
        existing.canvas.remove();
        this.posters.delete(source);
    }

    private poster(source: HTMLVideoElement, plane: VideoPlane, stats: Stats, rect?: DOMRect) {
        if (!rect || rect.bottom <= scrollY || rect.top >= scrollY + innerHeight) {
            this.dropPoster(source);
            this.clearVideoInk(source);
            return;
        }
        const current = this.posters.get(source);
        if (current && current.src === source.currentSrc &&
            (!source.paused || source.seeking || current.time === source.currentTime) &&
            current.canvas.width === Math.round(rect.width * RASTER) &&
            current.canvas.height === Math.round(rect.height * RASTER)) {
            place(current.canvas, rect, RASTER);
            return;
        }
        this.dropPoster(source);
        const layer = plane.draw(stats, true);
        if (!layer) return;
        const canvas = document.createElement("canvas");
        canvas.dataset.printLive = "poster";
        const r = layer.radius ?? 0;
        canvas.style.borderRadius = r ? r + "px" : "";
        canvas.style.clipPath = r ? `inset(0 round ${r}px)` : "";
        place(canvas, rect, RASTER);
        const ok = this.gpu.draw({
            layers: [{ ...layer, rect }], rect, dpr: RASTER,
            video: { rect, radius: layer.radius ?? 0 },
        }, canvas);
        plane.suspend();
        if (!ok || this.disposed) return;
        this.host.append(canvas);
        source.toggleAttribute("data-video-ink", true);
        this.liveVideos.add(source);
        this.posters.set(source, { canvas, src: source.currentSrc, time: source.currentTime });
        stats.livePrinted++;
    }

    private frost(stats: Stats): Frost | undefined {
        const t = performance.now();
        const element = document.querySelector("[data-print-glass]");
        if (!element) return;
        const style = getComputedStyle(element);
        const sigma = parseFloat(/blur\(([\d.]+)px\)/.exec(style.backdropFilter || "")?.[1] ?? "");
        if (!(sigma > 0)) return;
        const box = element.getBoundingClientRect();
        let { left, top, right, bottom } = new DOMRect(0, 0, innerWidth, innerHeight);
        let opacity = 1;
        for (let node: Element | null = element; node; node = node.parentElement) {
            const s = node === element ? style : getComputedStyle(node);
            opacity *= Number(s.opacity);
            if (node === element || s.display === "contents") continue;
            const rect = node.getBoundingClientRect();
            if (s.overflowX !== "visible") [left, right] = [Math.max(left, rect.left), Math.min(right, rect.right)];
            if (s.overflowY !== "visible") [top, bottom] = [Math.max(top, rect.top), Math.min(bottom, rect.bottom)];
        }
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
        if (opacity <= 0 || right <= left || bottom <= top) return;
        const area = new DOMRect(left + scrollX, top + scrollY, right - left, bottom - top);
        stats.mirrorMs += performance.now() - t;
        return {
            sigma, rect: area, opacity,
            radius: parseFloat(style.borderTopLeftRadius) || 0,
            size: [box.width, box.height] as [number, number],
            window: [(box.left - left) / area.width, (box.top - top) / area.height,
                box.width / area.width, box.height / area.height] as [number, number, number, number],
        };
    }

    private renderLive(stats: Stats) {
        const d = RASTER;
        const regions: Region[] = [];
        const inputs: (Input & { z: number })[] = [];
        const viewport = new DOMRect(0, 0, innerWidth, innerHeight);
        const playingCaseVideos = new Set<HTMLVideoElement>();
        let fullVideo = -1;

        const add = (layer: Input, z: number, mode: Position, video?: HTMLVideoElement) => {
            const box = layer.rect;
            const rect = new DOMRect(box.x + scrollX, box.y + scrollY, box.width, box.height);
            inputs.push({ ...layer, rect, z });
            const fixed = mode !== "document";
            const x = Math.floor(rect.x * d), y = Math.floor(rect.y * d);
            const right = Math.ceil(rect.right * d), bottom = Math.ceil(rect.bottom * d);
            const region = new DOMRect(x / d, y / d, (right - x) / d, (bottom - y) / d);
            if (regions.some(({ rect: a }) => a.x === region.x && a.y === region.y &&
                a.width === region.width && a.height === region.height)) return;
            if (video && mode === "fixed" && box.left <= 0 && box.top <= 0 &&
                box.right >= viewport.right && box.bottom >= viewport.bottom) {
                fullVideo = regions.length;
            }
            const isCaseVideo = !!video?.matches(".case-video video");
            if (isCaseVideo && video) playingCaseVideos.add(video);
            regions.push({
                fixed, rect: region, source: isCaseVideo ? video : undefined,
                video: isCaseVideo ? { rect, radius: layer.radius ?? 0 } : undefined,
            });
        };

        for (const [source, video] of this.videos) {
            const bounds = this.bounds.get(source);
            if (source.closest(".case-carousel-slide")?.getAnimations().some(a => a.playState === "running")) {
                this.dropPoster(source);
                this.clearVideoInk(source);
                video.suspend();
                continue;
            }
            if (source.paused && source.matches(".case-video video")) {
                this.poster(source, video, stats, bounds);
                continue;
            }
            this.dropPoster(source);
            const layer = video.draw(stats);
            if (!layer) {
                if (source.matches(".case-video video")) this.clearVideoInk(source);
                continue;
            }
            const mode = source.matches(".case-video video") ? "document" : "fixed";
            add(layer, video.z, mode, source);
        }

        const glass = fullVideo >= 0 ? this.frost(stats) : undefined;
        inputs.sort((a, b) => a.z - b.z);
        let count = 0;
        let allOk = true;
        for (let i = Math.max(0, fullVideo); i < regions.length; i++) {
            const { fixed, rect, video, source } = regions[i];
            if (fixed && i === fullVideo) {
                const homeLayer = inputs.find(input => input.source instanceof HTMLVideoElement);
                const homeVideo = homeLayer?.source as HTMLVideoElement | undefined;
                if (homeVideo?.paused) {
                    const key = `${homeVideo.currentSrc}|${homeVideo.currentTime}|${rect.x}|${rect.y}|${rect.width}|${rect.height}|${glass?.opacity ?? 0}|${glass?.rect.y ?? 0}|${glass?.rect.height ?? 0}`;
                    if (this.live[count] && key === this.lastHomeDrawKey && this.host.hasAttribute("data-video-ready")) {
                        count++;
                        continue;
                    }
                    this.lastHomeDrawKey = key;
                } else {
                    this.lastHomeDrawKey = "";
                }
            }
            const canvas = this.live[count] ?? document.createElement("canvas");
            if (!this.live[count]) {
                this.live.push(canvas);
                canvas.dataset.printLive = "";
                if (document.documentElement.hasAttribute("data-vt-preparing")) canvas.dataset.inkInstant = "1";
                this.host.append(canvas);
            }
            const position = fixed ? new DOMRect(rect.x - scrollX, rect.y - scrollY, rect.width, rect.height) : rect;
            place(canvas, position, d, fixed);
            const r = video?.radius ?? 0;
            canvas.style.borderRadius = r ? `${r}px` : "";
            canvas.style.clipPath = r ? `inset(0 round ${r}px)` : "";
            const sample = pad(rect, 12 / d);
            const ok = this.gpu.draw({
                layers: inputs.filter(input => intersect(input.rect, sample)),
                rect, dpr: d, video, glass: fixed ? glass : undefined,
            }, canvas);
            allOk = allOk && ok;
            if (ok && source) {
                source.toggleAttribute("data-video-ink", true);
                this.liveVideos.add(source);
            }
            stats.livePrinted++;
            this.videoFrames++;
            count++;
        }
        while (this.live.length > count) this.live.pop()!.remove();
        for (const source of this.liveVideos) {
            if (!playingCaseVideos.has(source) && !this.posters.has(source)) {
                this.clearVideoInk(source);
            }
        }
        if (!this.disposed) {
            const videoReady = fullVideo >= 0 && allOk;
            this.host.toggleAttribute("data-video-ready", videoReady);
            if (videoReady) this.notifyReady();
        }
    }

    dispose() {
        this.disposed = true;
        this.cancelSlice();
        clearTimeout(this.initialTimer);
        this.initialTimer = 0;
        this.initialWaiting.clear();
        this.initialTargets.clear();
        this.readyListeners.clear();
        this.initialApply.length = 0;
        this.resizeObserver.disconnect();
        this.visibility.disconnect();
        this.extras.dispose();
        for (const el of document.querySelectorAll<HTMLElement>("[data-live-ink]")) {
            delete el.dataset.liveInk;
        }
        this.colour?.dispose();
        this.host.removeAttribute("data-video-ready");
        this.lastHomeDrawKey = "";
        this.lastHomeGlassKey = "";
        this.bakedPlateImages.clear();

        for (const [el, entry] of this.inkEntries) {
            this.resetInkEntry(el, entry, true);
        }
        this.inkEntries.clear();
        this.inkQueue.clear();
        for (const url of this.edgeCache.values()) revokeIfBlob(url);
        this.edgeCache.clear();

        for (const [source, entry] of this.stills) {
            this.dropStillEntry(source, entry);
        }
        this.stills.clear();
        this.stillQueue.clear();

        for (const canvas of this.live) canvas.remove();
        this.live.length = 0;
        for (const source of this.liveVideos) source.removeAttribute("data-video-ink");
        this.liveVideos.clear();
        for (const { canvas } of this.posters.values()) canvas.remove();
        this.posters.clear();
        for (const plane of this.videos.values()) plane.dispose();
        this.videos.clear();
        this.mirror.dispose();
    }
}
