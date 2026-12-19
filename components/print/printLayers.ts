import { MediaColour } from "./mediaColour";
import { PageMirror } from "./pageMirror";
import { mirrorAtom } from "./atomPrinter";
import { getGlyphPosters, subscribeGlyphChange } from "./glyphBridge";
import { intersect, pad, place, RASTER, type Stats } from "./printBands";
import type { MediaBox } from "./printGL";
import type { Input, Frost } from "./liveFrame";
import type { Printer } from "./livePrinter";
import { positionRect, VideoPlane, type Position } from "./videoPlane";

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
    printing: boolean;
    skipped: boolean;
    blankRetries: number;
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

function snapDoc(n: number) {
    return Math.round(n * RASTER) / RASTER;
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
    private readonly waitingImages = new WeakSet<HTMLImageElement>();
    private readonly stills = new Map<HTMLImageElement, StillEntry>();
    private readonly stillQueue = new Set<HTMLImageElement>();
    private readonly resizeObserver: ResizeObserver;
    private readonly visibility: IntersectionObserver;
    private readonly glyphStates = new Map<string, {
        canvas: HTMLCanvasElement;
        poster: HTMLElement;
        sourceCanvas: HTMLCanvasElement;
        version: number;
        key: string;
    }>();
    private readonly unsubscribeGlyph: () => void;
    private readonly initialWaiting = new Set<HTMLElement>();
    private readonly initialApply: Array<() => void> = [];
    private initialDone = false;
    private initialTimer = 0;
    private sliceHandle = 0;
    private sliceIsIdle = false;
    private rescan = true;
    private colour?: MediaColour;
    private disposed = false;
    private maxSliceMs = 0;
    private staticPrinted = 0;
    private stillsPrinted = 0;
    private videoFrames = 0;
    private glyphFrames = 0;
    private glyphMaxMs = 0;

    constructor(private gpu: Printer, private wake: () => void, private host: HTMLElement) {
        this.mirror = new PageMirror(this.invalidate, undefined, true);
        this.unsubscribeGlyph = subscribeGlyphChange(() => this.wake());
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
            glyphFrames: this.glyphFrames,
            glyphMaxMs: +this.glyphMaxMs.toFixed(2),
            pendingInk: this.inkQueue.size,
            pendingStills: this.stillQueue.size,
        };
    }

    scroll() {
        this.colour?.scroll();
        if (this.inkQueue.size || this.stillQueue.size) this.scheduleSlice();
        // Wake if a glyph poster updated while offscreen and may now be in view.
        for (const entry of getGlyphPosters()) {
            const state = this.glyphStates.get(entry.id);
            if (!state || state.version !== entry.version) {
                this.wake();
                break;
            }
        }
        // Keep the home frosted panel locked to scrollY while mounted;
        // on case pages with no visible playing videos, scrolling prints nothing.
        if (this.hasFixedHomeVideo()) this.wake();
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
            if (entry && !entry.states.has("rest") && !entry.printing) {
                entry.skipped = false;
                this.inkQueue.add(ink);
                this.scheduleSlice();
            }
        }
    };

    invalidateInk(el: HTMLElement) {
        if (this.disposed || !el.isConnected || this.host.contains(el)) return;
        const entry = this.inkEntries.get(el);
        if (!entry) {
            this.rescan = true;
            this.wake();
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
            if (!entry.states.has("rest") && !entry.printing) {
                entry.skipped = false;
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
            if (!state.shared) URL.revokeObjectURL(state.url);
        }
        entry.states.clear();
    }

    private resetInkEntry(el: HTMLElement, entry: InkEntry, clearOrigin: boolean) {
        entry.generation++;
        this.revokeStates(entry);
        if (clearOrigin) entry.origin = null;
        entry.width = 0;
        entry.height = 0;
        entry.content = "";
        entry.activeState = "rest";
        entry.printing = false;
        entry.skipped = false;
        entry.blankRetries = 0;
        delete el.dataset.inkReady;
        delete el.dataset.inkState;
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
        // 1. Static [data-ink] elements.
        const currentInk = new Set<HTMLElement>();
        for (const el of document.querySelectorAll<HTMLElement>("[data-ink]")) {
            if (this.host.contains(el) || el.hasAttribute("data-glyph-poster")) continue;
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
                    printing: false,
                    skipped: false,
                    blankRetries: 0,
                };
                this.inkEntries.set(el, entry);
                this.resizeObserver.observe(el);
                if (inView) this.initialWaiting.add(el);
                this.inkQueue.add(el);
            } else if (!entry.states.has("rest") && !entry.printing && !entry.skipped && !this.inkQueue.has(el)) {
                this.inkQueue.add(el);
            }
        }
        for (const [el, entry] of this.inkEntries) {
            if (!currentInk.has(el) || !el.isConnected) {
                this.resetInkEntry(el, entry, true);
                this.resizeObserver.unobserve(el);
                this.inkQueue.delete(el);
                this.initialWaiting.delete(el);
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

        if (!this.colour && document.querySelector(".case-body")) this.colour = new MediaColour(this.host);
        this.colour?.index(this.bounds);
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

    private pickNextInk(): HTMLElement | undefined {
        let best: HTMLElement | undefined;
        let bestDist = Infinity;
        let bestTop = Infinity;
        for (const el of this.inkQueue) {
            if (!el.isConnected) {
                this.inkQueue.delete(el);
                this.settleInitial(el);
                continue;
            }
            const rect = el.getBoundingClientRect();
            const dist = this.distanceFromViewport(rect, false);
            if (dist < bestDist || (dist === bestDist && rect.top < bestTop)) {
                best = el;
                bestDist = dist;
                bestTop = rect.top;
            }
        }
        return best;
    }

    private pickNextStill(): HTMLImageElement | undefined {
        let best: HTMLImageElement | undefined;
        let bestDist = Infinity;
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
            if (dist < bestDist) {
                best = source;
                bestDist = dist;
            }
        }
        return best;
    }

    private cancelSlice() {
        if (!this.sliceHandle) return;
        if (this.sliceIsIdle && hasIdle) window.cancelIdleCallback(this.sliceHandle);
        else cancelAnimationFrame(this.sliceHandle);
        this.sliceHandle = 0;
    }

    private scheduleSlice() {
        if (this.disposed || this.sliceHandle) return;
        if (!this.inkQueue.size && !this.stillQueue.size) return;
        if (!this.initialDone || !hasIdle) {
            this.sliceIsIdle = false;
            this.sliceHandle = requestAnimationFrame(() => this.runSlice());
        } else {
            this.sliceIsIdle = true;
            this.sliceHandle = window.requestIdleCallback(deadline => this.runSlice(deadline), { timeout: 60 });
        }
    }

    private runSlice(deadline?: IdleDeadline) {
        this.sliceHandle = 0;
        if (this.disposed) return;
        const start = performance.now();
        const budget = deadline ? Math.min(IDLE_BUDGET_MS, Math.max(0, deadline.timeRemaining() - 1)) : IDLE_BUDGET_MS;
        let count = 0;

        while (this.inkQueue.size || this.stillQueue.size) {
            const elapsed = performance.now() - start;
            if (count > 0 && elapsed >= budget) break;

            const nextInk = this.pickNextInk();
            const nextStill = this.pickNextStill();
            const inkDist = nextInk ? this.distanceFromViewport(nextInk.getBoundingClientRect(), false) : Infinity;
            const stillDist = nextStill ? this.distanceFromViewport(this.stills.get(nextStill)!.rect, true) : Infinity;

            if (nextInk && inkDist <= stillDist) {
                this.inkQueue.delete(nextInk);
                this.printInkElement(nextInk, this.inkEntries.get(nextInk)?.activeState || "rest");
            } else if (nextStill) {
                this.stillQueue.delete(nextStill);
                this.printStill(nextStill);
            } else {
                break;
            }
            count++;
        }

        const total = performance.now() - start;
        if (count > 0) this.maxSliceMs = Math.max(this.maxSliceMs, total);
        if (this.inkQueue.size || this.stillQueue.size) this.scheduleSlice();
    }

    private applyInkState(el: HTMLElement, entry: InkEntry, state: string, url: string) {
        el.style.setProperty("--live-ink", "url(" + url + ")");
        el.dataset.inkReady = "live";
        if (state === "rest") delete el.dataset.inkState;
        else el.dataset.inkState = state;
        entry.activeState = state;
    }

    private printInkElement(el: HTMLElement, state: string) {
        const entry = this.inkEntries.get(el);
        if (!entry || !el.isConnected || (state === "rest" && (entry.printing || entry.states.has("rest")))) {
            this.settleInitial(el);
            return;
        }
        const edge = el.parentElement?.matches(".edge-label") ? el.parentElement : null;
        const prevTransform = edge ? edge.style.transform : "";
        if (edge) edge.style.transform = "none";

        const hadReady = el.dataset.inkReady;
        const hadState = el.dataset.inkState;
        const restore = () => {
            if (hadReady) el.dataset.inkReady = hadReady;
            if (hadState) el.dataset.inkState = hadState;
            delete el.dataset.inkSampling;
            if (edge) edge.style.transform = prevTransform;
        };

        let box: DOMRect;
        let printable: boolean;
        try {
            box = el.getBoundingClientRect();
            printable = this.isPrintable(el, box);
        } catch {
            restore();
            this.settleInitial(el);
            return;
        }
        if (!printable) {
            restore();
            entry.skipped = true;
            this.settleInitial(el);
            return;
        }
        entry.skipped = false;

        // Wait for poster images to finish loading and decoding before printing.
        if (el.matches("[data-print-poster]")) {
            const img = el.querySelector("img");
            if (img && (!img.complete || !img.naturalWidth)) {
                restore();
                entry.skipped = true;
                if (!this.waitingImages.has(img)) {
                    this.waitingImages.add(img);
                    waitImage(img, () => {
                        if (this.disposed || !el.isConnected || entry.states.has("rest") || entry.printing) return;
                        entry.skipped = false;
                        this.inkQueue.add(el);
                        this.scheduleSlice();
                    });
                }
                this.settleInitial(el);
                return;
            }
        }

        const content = elementSignature(el);
        const gutter = el.matches("ul,ol") ? 28 : 4;
        const w = Math.round((box.width + gutter + 4) * RASTER);
        const h = Math.round((box.height + 8) * RASTER);
        if (w <= 0 || h <= 0) {
            restore();
            this.settleInitial(el);
            return;
        }

        // Reuse one print for repeated carousel marquee edge labels.
        const edgeKey = edge ? `${el.dataset.ink}|${w}|${h}|${content}` : null;
        if (edgeKey && this.edgeCache.has(edgeKey)) {
            const url = this.edgeCache.get(edgeKey)!;
            restore();
            entry.width = box.width;
            entry.height = box.height;
            entry.content = content;
            entry.states.set(state, { url, shared: true });
            const apply = () => {
                if (this.disposed || !el.isConnected) return;
                this.applyInkState(el, entry, state, url);
            };
            if (!this.initialDone && entry.initial && state === "rest") {
                this.initialApply.push(apply);
                this.settleInitial(el);
            } else {
                apply();
            }
            return;
        }

        // Lock document-space origin from resting print so hover/active states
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
        const expectsInk = el.matches("[data-print-poster]") || !!el.querySelector("img") || content.trim().length > 0;
        let loadingImage = false;
        let blankOutput = false;
        try {
            // Temporarily unmask the source DOM without CSS transitions so
            // getComputedStyle reads final ink/underline/opacity synchronously.
            el.dataset.inkSampling = "";
            if (hadReady) delete el.dataset.inkReady;
            if (hadState) delete el.dataset.inkState;
            const capture = mirrorAtom(el, this.mirror, box, origin);
            if (this.mirror.loading && el.querySelector("img, iframe")) {
                loadingImage = true;
            } else {
                inkCanvas.width = capture.w;
                inkCanvas.height = capture.h;
                drawn = this.gpu.draw(
                    { rect: capture.rect, dpr: RASTER, layers: [{ rect: capture.rect, source: capture.src }], atom: true },
                    inkCanvas,
                );
                if (drawn && expectsInk && !hasInkPixels(inkCanvas)) {
                    blankOutput = true;
                    drawn = false;
                }
                if (drawn) this.staticPrinted++;
            }
        } catch {
            drawn = false;
        } finally {
            restore();
        }

        if (loadingImage) {
            inkCanvas.width = 0;
            inkCanvas.height = 0;
            entry.skipped = true;
            void this.mirror.imagesReady().catch(() => {}).finally(() => {
                if (this.disposed || !el.isConnected || entry.generation !== token) return;
                if (state === "rest" && (entry.states.has("rest") || entry.printing)) return;
                entry.skipped = false;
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
                entry.skipped = true;
                window.setTimeout(() => {
                    if (this.disposed || !el.isConnected || entry.generation !== token) return;
                    if (state === "rest" && (entry.states.has("rest") || entry.printing)) return;
                    entry.skipped = false;
                    this.inkQueue.add(el);
                    this.scheduleSlice();
                }, BLANK_RETRY_MS);
            }
            this.settleInitial(el);
            return;
        }
        entry.blankRetries = 0;

        if (!drawn) {
            inkCanvas.width = 0;
            inkCanvas.height = 0;
            this.settleInitial(el);
            return;
        }

        entry.printing = true;
        if (state === "rest") {
            entry.width = box.width;
            entry.height = box.height;
            entry.content = content;
        }

        inkCanvas.toBlob(blob => {
            inkCanvas.width = 0;
            inkCanvas.height = 0;
            if (!blob || this.disposed || entry.generation !== token || !el.isConnected) {
                if (entry.generation === token) entry.printing = false;
                this.settleInitial(el);
                return;
            }
            const url = URL.createObjectURL(blob);
            const img = new Image();
            img.src = url;
            void img.decode().then(() => {
                if (entry.generation === token) entry.printing = false;
                if (this.disposed || entry.generation !== token || !el.isConnected) {
                    URL.revokeObjectURL(url);
                    this.settleInitial(el);
                    return;
                }
                const shared = !!edgeKey;
                let prevToRevoke: string | undefined;
                if (edgeKey) {
                    const existing = this.edgeCache.get(edgeKey);
                    if (existing) {
                        URL.revokeObjectURL(url);
                        entry.states.set(state, { url: existing, shared: true });
                        if (entry.activeState === state || state === "rest") {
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
                entry.states.set(state, { url, shared });
                const apply = () => {
                    if (this.disposed || entry.generation !== token || !el.isConnected) return;
                    if (entry.states.get(state)?.url !== url) return;
                    if (entry.activeState === state) this.applyInkState(el, entry, state, url);
                };
                if (!this.initialDone && entry.initial && state === "rest") {
                    this.initialApply.push(apply);
                    this.settleInitial(el);
                } else {
                    apply();
                }
                // Wait until after the next paint before revoking a replaced URL
                // so a stale batched callback or compositor frame never reads it.
                if (prevToRevoke) {
                    const stale = prevToRevoke;
                    requestAnimationFrame(() => URL.revokeObjectURL(stale));
                }
            }, () => {
                if (entry.generation === token) entry.printing = false;
                URL.revokeObjectURL(url);
                this.settleInitial(el);
            });
        });
    }

    private resolveState(el: HTMLElement): string {
        if (el.hasAttribute("data-print-poster") || el.hasAttribute("data-glyph-poster") || el.closest("a[data-print-src]")) return "rest";
        const owner = el.closest<HTMLElement>(INTERACTIVE_OWNER);
        if (owner) {
            if (owner.matches(":active")) return "active";
            if (owner.matches(":focus-visible, :has(:focus-visible)")) return "focus";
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
        const candidates = new Set<HTMLElement>();
        const direct = target.closest<HTMLElement>("[data-ink]");
        if (direct) candidates.add(direct);
        const owner = target.closest<HTMLElement>(INTERACTIVE_OWNER);
        if (owner) {
            for (const el of owner.querySelectorAll<HTMLElement>("[data-ink]")) candidates.add(el);
        }
        for (const el of candidates) {
            const entry = this.inkEntries.get(el);
            if (!entry || !entry.states.has("rest")) continue;
            const nextState = this.resolveState(el);
            if (nextState === entry.activeState) continue;
            const cached = entry.states.get(nextState);
            if (cached) {
                this.applyInkState(el, entry, nextState, cached.url);
            } else {
                entry.activeState = nextState;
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
        entry.src = src;
        entry.rect = rect;
        entry.printing = false;
        entry.done = false;
        entry.canvas?.remove();
        entry.canvas = null;
        if (entry.fittedUrl) {
            URL.revokeObjectURL(entry.fittedUrl);
            entry.fittedUrl = undefined;
            const frame = source.parentElement;
            if (frame?.dataset.fitted === "live") {
                frame.style.removeProperty("--fitted");
                delete frame.dataset.fitted;
            }
        }
        if (!entry.carousel && rect.width && rect.height) this.setProof(source);
    }

    private dropStillEntry(source: HTMLImageElement, entry: StillEntry) {
        entry.generation++;
        entry.canvas?.remove();
        entry.canvas = null;
        if (entry.fittedUrl) {
            URL.revokeObjectURL(entry.fittedUrl);
            entry.fittedUrl = undefined;
            const frame = source.parentElement;
            if (frame?.dataset.fitted === "live") {
                frame.style.removeProperty("--fitted");
                delete frame.dataset.fitted;
            }
        }
        this.clearProof(source);
    }

    private printStill(source: HTMLImageElement) {
        const entry = this.stills.get(source);
        if (!entry || entry.printing || entry.done || !source.isConnected) return;
        const rect = positionRect(source, "document");
        if (!rect.width || !rect.height) return;
        entry.rect = rect;
        const figures: MediaBox[] = [];
        const image = this.mirror.paint({
            left: rect.x - scrollX, top: rect.y - scrollY,
            width: rect.width, height: rect.height, dpr: RASTER,
        }, source, figures);
        if (!figures.length) {
            // Original screenshot is still loading; invalidate() re-queues on load.
            return;
        }
        entry.printing = true;
        const token = entry.generation;

        if (entry.carousel) {
            const box = figures[0].rect;
            const scratch = document.createElement("canvas");
            scratch.width = Math.max(1, Math.round(box.width * RASTER));
            scratch.height = Math.max(1, Math.round(box.height * RASTER));
            const ok = this.gpu.draw({ layers: [{ source: image, rect }], rect: box, dpr: RASTER, figures }, scratch);
            this.stillsPrinted++;
            if (!ok) {
                scratch.width = 0;
                scratch.height = 0;
                entry.printing = false;
                return;
            }
            scratch.toBlob(blob => {
                scratch.width = 0;
                scratch.height = 0;
                if (!blob || this.disposed || entry.generation !== token || !source.isConnected) {
                    entry.printing = false;
                    return;
                }
                const url = URL.createObjectURL(blob);
                const img = new Image();
                img.src = url;
                void img.decode().then(() => {
                    if (this.disposed || entry.generation !== token || !source.isConnected) {
                        URL.revokeObjectURL(url);
                        return;
                    }
                    const frame = source.parentElement;
                    if (!frame) {
                        URL.revokeObjectURL(url);
                        return;
                    }
                    if (entry.fittedUrl) URL.revokeObjectURL(entry.fittedUrl);
                    entry.fittedUrl = url;
                    entry.printing = false;
                    entry.done = true;
                    frame.style.setProperty("--fitted", "url(" + url + ")");
                    frame.dataset.fitted = "live";
                }, () => {
                    URL.revokeObjectURL(url);
                    entry.printing = false;
                });
            });
            return;
        }

        const canvas = document.createElement("canvas");
        canvas.dataset.printStill = "";
        canvas.style.borderRadius = getComputedStyle(source).borderTopLeftRadius;
        place(canvas, rect, RASTER);
        const ok = this.gpu.draw({ layers: [{ source: image, rect }], rect, dpr: RASTER, figures }, canvas);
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
    }

    private renderGlyphPosters(stats: Stats) {
        const entries = getGlyphPosters();
        const activeIds = new Set<string>();
        let allPrinted = entries.length > 0;
        const hosts = new Set<Element>();

        for (const entry of entries) {
            activeIds.add(entry.id);
            const host = entry.poster.closest("[data-glyph-host]");
            if (host) hosts.add(host);
            if (!entry.anchor.isConnected || !entry.poster.isConnected ||
                !entry.canvas.width || !entry.canvas.height || entry.version === 0) {
                allPrinted = false;
                continue;
            }
            const anchorRect = entry.anchor.getBoundingClientRect();
            const canvasRect = entry.canvas.getBoundingClientRect();
            if (anchorRect.width <= 0 || anchorRect.height <= 0 ||
                canvasRect.width <= 0 || canvasRect.height <= 0) {
                allPrinted = false;
                continue;
            }

            let state = this.glyphStates.get(entry.id);
            const inView = anchorRect.bottom > -64 && anchorRect.top < innerHeight + 64 &&
                anchorRect.right > -64 && anchorRect.left < innerWidth + 64;
            // Print unconditionally once so the raw glyph canvas can hide cleanly
            // even if a poster starts below the fold on mobile; only reprint visible ones.
            if (state && state.sourceCanvas === entry.canvas && !inView) continue;

            const x = snapDoc(anchorRect.left + scrollX);
            const y = snapDoc(anchorRect.top + scrollY);
            const w = snapDoc(anchorRect.width);
            const h = snapDoc(anchorRect.height);
            const key = `${entry.version}|${x}|${y}|${w}|${h}|${Math.round(canvasRect.width * 10)}|${Math.round(canvasRect.height * 10)}|${entry.canvas.width}|${entry.canvas.height}`;
            if (state && state.sourceCanvas === entry.canvas && state.poster === entry.poster && state.key === key) {
                continue;
            }

            if (!state || state.poster !== entry.poster) {
                state?.canvas.remove();
                const canvas = document.createElement("canvas");
                canvas.dataset.printGlyph = "";
                canvas.setAttribute("aria-hidden", "true");
                entry.poster.append(canvas);
                state = { canvas, poster: entry.poster, sourceCanvas: entry.canvas, version: 0, key: "" };
                this.glyphStates.set(entry.id, state);
            }

            const outRect = new DOMRect(x - 4, y - 4, w + 8, h + 8);
            const anchorDoc = new DOMRect(x, y, w, h);
            const pxW = Math.max(1, Math.round(outRect.width * RASTER));
            const pxH = Math.max(1, Math.round(outRect.height * RASTER));
            if (state.canvas.width !== pxW) state.canvas.width = pxW;
            if (state.canvas.height !== pxH) state.canvas.height = pxH;
            const left = `${outRect.x - (anchorRect.left + scrollX)}px`;
            const top = `${outRect.y - (anchorRect.top + scrollY)}px`;
            const cssW = `${outRect.width}px`;
            const cssH = `${outRect.height}px`;
            if (state.canvas.style.left !== left) state.canvas.style.left = left;
            if (state.canvas.style.top !== top) state.canvas.style.top = top;
            if (state.canvas.style.width !== cssW) state.canvas.style.width = cssW;
            if (state.canvas.style.height !== cssH) state.canvas.style.height = cssH;

            const crop: [number, number, number, number] = [
                (anchorRect.left - canvasRect.left) / canvasRect.width,
                (anchorRect.top - canvasRect.top) / canvasRect.height,
                anchorRect.width / canvasRect.width,
                anchorRect.height / canvasRect.height,
            ];
            const t0 = performance.now();
            const ok = this.gpu.draw({
                layers: [{ source: entry.canvas, rect: anchorDoc, crop }],
                rect: outRect,
                dpr: RASTER,
                atom: true,
            }, state.canvas);
            this.glyphMaxMs = Math.max(this.glyphMaxMs, performance.now() - t0);
            if (!ok) {
                allPrinted = false;
                continue;
            }
            state.sourceCanvas = entry.canvas;
            state.version = entry.version;
            state.key = key;
            if (entry.poster.dataset.glyphPrinted !== "1") entry.poster.dataset.glyphPrinted = "1";
            stats.livePrinted++;
            this.glyphFrames++;
        }

        for (const [id, state] of this.glyphStates) {
            if (!activeIds.has(id) || !state.poster.isConnected) {
                state.canvas.remove();
                delete state.poster.dataset.glyphPrinted;
                this.glyphStates.delete(id);
            }
        }
        for (const host of document.querySelectorAll<HTMLElement>("[data-glyph-host]")) {
            const printed = allPrinted && hosts.has(host);
            if (printed) {
                if (host.dataset.glyphPrinted !== "1") host.dataset.glyphPrinted = "1";
            } else if (host.hasAttribute("data-glyph-printed")) {
                delete host.dataset.glyphPrinted;
            }
        }
    }

    render(stats: Stats) {
        const measuring = this.rescan;
        if (measuring) this.inspect();
        this.renderGlyphPosters(stats);
        for (const [source, video] of this.videos) {
            const home = !source.matches(".case-video video");
            if (home || measuring) video.measure(home ? "fixed" : "document", home ? -20 : 0);
        }
        if (!this.videos.size && !this.live.length) return;
        this.renderLive(stats);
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
        canvas.style.borderRadius = (layer.radius ?? 0) + "px";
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
            const canvas = this.live[count] ?? document.createElement("canvas");
            if (!this.live[count]) {
                this.live.push(canvas);
                canvas.dataset.printLive = "";
                this.host.append(canvas);
            }
            const position = fixed ? new DOMRect(rect.x - scrollX, rect.y - scrollY, rect.width, rect.height) : rect;
            place(canvas, position, d, fixed);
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
        if (!this.disposed) this.host.toggleAttribute("data-video-ready", fullVideo >= 0 && allOk);
    }

    dispose() {
        this.disposed = true;
        this.cancelSlice();
        clearTimeout(this.initialTimer);
        this.initialTimer = 0;
        this.initialWaiting.clear();
        this.initialApply.length = 0;
        this.resizeObserver.disconnect();
        this.visibility.disconnect();
        this.unsubscribeGlyph();
        for (const state of this.glyphStates.values()) {
            state.canvas.remove();
            delete state.poster.dataset.glyphPrinted;
        }
        this.glyphStates.clear();
        for (const host of document.querySelectorAll<HTMLElement>("[data-glyph-host][data-glyph-printed]")) {
            delete host.dataset.glyphPrinted;
        }
        this.colour?.dispose();
        this.host.removeAttribute("data-video-ready");

        for (const [el, entry] of this.inkEntries) {
            this.resetInkEntry(el, entry, true);
        }
        this.inkEntries.clear();
        this.inkQueue.clear();
        for (const url of this.edgeCache.values()) URL.revokeObjectURL(url);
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
