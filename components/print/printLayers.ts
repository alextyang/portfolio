import { MediaColour } from "./mediaColour";
import { PageMirror } from "./pageMirror";
import { mirrorAtom } from "./atomPrinter";
import { createHardwareGenrePrintGlobe, type GenrePrintGlobeHandle } from "./genrePrintGlobe";
import { afterImageReady, autoTagLiveInk, encodeCanvas, LiveExtras, revokeIfBlob, snapDoc } from "./liveExtras";
import { intersect, pad, place, RASTER, type Stats } from "./printBands";
import type { MediaBox } from "./printGL";
import type { Input, Frost } from "./liveFrame";
import type { Printer } from "./livePrinter";
import risoSizes from "./risoSizes.json";
import { positionRect, VideoPlane, type Position, type ViewportSnapshot } from "./videoPlane";

function snapRegion(rect: DOMRect, d: number) {
    const x = Math.floor(rect.x * d), y = Math.floor(rect.y * d);
    const right = Math.ceil(rect.right * d), bottom = Math.ceil(rect.bottom * d);
    return new DOMRect(x / d, y / d, (right - x) / d, (bottom - y) / d);
}

function mediaColourMix(source: HTMLVideoElement): number {
    if (source.closest("[data-ink-only]")) return 0;
    const raw = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--media-colour"));
    return Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0.8;
}

function snapBufferSize(canvas: HTMLCanvasElement, rect: DOMRect, dpr: number) {
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
}

const bakedRisoPlates: Record<string, { tone: string; widths: number[]; wide: boolean }> = risoSizes;

type Region = { rect: DOMRect; fixed: boolean; video?: MediaBox; source?: HTMLVideoElement };

type InkStateValue =
    | { kind: "url"; url: string; shared?: boolean }
    | { kind: "canvas" };

type InkEntry = {
    generation: number;
    states: Map<string, InkStateValue>;
    origin: { x: number; y: number } | null;
    width: number;
    height: number;
    content: string;
    activeState: string;
    initial: boolean;
    printing: Set<string>;
    skip: null | "hidden" | "deferred" | "hover";
    staleDisplayed?: { url: string; shared?: boolean };
    pendingReplace?: boolean;
    blankRetries: number;
    failed?: boolean;
};

function directClockCanvas(el: HTMLElement): HTMLCanvasElement | null {
    if (!el.matches(".case-video-time-plain")) return null;
    return el.querySelector<HTMLCanvasElement>(":scope > canvas.case-video-time-live");
}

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
    private readonly liveCanvasByVideo = new Map<HTMLVideoElement, { canvas: HTMLCanvasElement; key: string; placeSig: string; radius: number; fastAlpha: boolean }>();
    private readonly liveVideos = new Set<HTMLVideoElement>();
    private readonly dirtyVideos = new Set<HTMLVideoElement>();
    private readonly homeVideos = new Set<HTMLVideoElement>();
    private readonly caseVideoBounds = new Map<HTMLVideoElement, DOMRect>();
    private readonly posters = new Map<HTMLVideoElement, { canvas: HTMLCanvasElement; src: string; time: number; placeSig: string }>();
    private readonly videos = new Map<HTMLVideoElement, VideoPlane>();
    private readonly bounds = new WeakMap<Element, DOMRect>();
    private readonly inkEntries = new Map<HTMLElement, InkEntry>();
    private readonly inkQueue = new Set<HTMLElement>();
    private readonly edgeCache = new Map<string, string>();
    private readonly bakedPlateImages = new Map<string, HTMLImageElement | "loading" | "error">();
    private readonly bakedPlateWaiters = new Map<string, Set<HTMLImageElement>>();
    private readonly waitingImages = new WeakSet<HTMLImageElement>();
    private readonly stills = new Map<HTMLImageElement, StillEntry>();
    private readonly stillQueue = new Set<HTMLImageElement>();
    private lastHomeDrawKey = "";
    private lastHomeGlassKey = "";
    private lastScrollX = typeof scrollX === "number" ? scrollX : 0;
    private lastScrollY = typeof scrollY === "number" ? scrollY : 0;
    private readonly resizeObserver: ResizeObserver;
    private readonly visibility: IntersectionObserver;
    private readonly extras: LiveExtras;
    private genreGlobe: GenrePrintGlobeHandle | null = null;
    private readonly initialWaiting = new Set<HTMLElement>();
    private readonly initialTargets = new Set<HTMLElement>();
    private readonly readyListeners = new Set<() => void>();
    private readonly initialApply: Array<() => void> = [];
    private readonly initialPending: Array<() => void> = [];
    private initialApplyRaf = 0;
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
        this.extras = new LiveExtras(gpu, host, () => {
            if (this.readyListeners.size) this.notifyReady();
        });
        this.resizeObserver = new ResizeObserver(changes => {
            const targets: Array<{ el: HTMLElement; entry: InkEntry }> = [];
            for (const { target } of changes) {
                if (!(target instanceof HTMLElement) || !target.hasAttribute("data-ink")) continue;
                const entry = this.inkEntries.get(target);
                if (!entry || (entry.width === 0 && entry.height === 0)) continue;
                targets.push({ el: target, entry });
            }
            if (!targets.length) return;
            const boxes = this.measureInkBoxesBatch(targets.map(t => t.el));
            let queued = 0;
            for (let i = 0; i < targets.length; i++) {
                const { el, entry } = targets[i];
                if (this.genreGlobe?.isReady(el)) {
                    this.genreGlobe.sync();
                    continue;
                }
                const box = boxes[i];
                if (box.width > 0 && box.height > 0 &&
                    (Math.abs(box.width - entry.width) > 0.25 || Math.abs(box.height - entry.height) > 0.25)) {
                    this.resetInkEntry(el, entry, true);
                    this.inkQueue.add(el);
                    queued++;
                }
            }
            if (queued > 0) this.scheduleSlice();
        });
        this.visibility = new IntersectionObserver(changes => {
            let needWake = false;
            for (const { target, isIntersecting } of changes) {
                if (!(target instanceof HTMLVideoElement)) continue;
                if (isIntersecting) {
                    this.dirtyVideos.add(target);
                    needWake = true;
                } else {
                    this.dirtyVideos.delete(target);
                    const plane = this.videos.get(target);
                    plane?.suspend();
                    if (!this.homeVideos.has(target)) {
                        this.gpu.releaseVideo(plane?.decoderElement ?? target);
                    }
                    if (this.liveCanvasByVideo.has(target) || this.posters.has(target) || this.liveVideos.has(target)) {
                        needWake = true;
                    }
                }
            }
            if (needWake) this.wake();
        }, { rootMargin: "0px" });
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

    updateRails(rails: Iterable<HTMLElement>) {
        if (this.disposed) return;
        this.extras.updateRails(rails);
    }

    updateFlips() {
        if (this.disposed) return;
        this.extras.updateFlips();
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
        const moved = scrollX !== this.lastScrollX || scrollY !== this.lastScrollY;
        this.lastScrollX = scrollX;
        this.lastScrollY = scrollY;
        this.colour?.scroll();
        this.extras.scroll();
        if (this.inkQueue.size || this.stillQueue.size || this.extras.pendingCount) this.scheduleSlice();
        // Keep the home frosted panel and document-anchored grain locked to scrollY;
        // skip waking when neither scroll position nor glass geometry changed.
        if (this.homeVideos.size) {
            let playing = false;
            for (const v of this.homeVideos) {
                if (!v.paused) { playing = true; break; }
            }
            const el = document.querySelector("[data-print-glass]");
            const r = el?.getBoundingClientRect();
            const key = r ? `${r.left.toFixed(1)}|${r.top.toFixed(1)}|${r.width.toFixed(1)}|${r.height.toFixed(1)}` : "";
            const glassChanged = key !== this.lastHomeGlassKey;
            this.lastHomeGlassKey = key;
            if ((playing && moved) || glassChanged) this.wake();
            return;
        }
        // Wake case videos on exact viewport entry/exit using cached document rects
        // (zero DOM reads), so revisiting a playing video never stalls unprinted.
        if (this.caseVideoBounds.size) {
            for (const [source, rect] of this.caseVideoBounds) {
                const inView = rect.width > 0 && rect.height > 0 &&
                    rect.bottom > scrollY && rect.top < scrollY + innerHeight &&
                    rect.right > scrollX && rect.left < scrollX + innerWidth;
                if (inView) {
                    if (source.readyState >= 2 && (source.paused
                        ? !this.posters.has(source)
                        : (!this.liveCanvasByVideo.has(source) || !this.videos.get(source)?.hasPendingFrame))) {
                        this.dirtyVideos.add(source);
                        this.wake();
                        break;
                    }
                } else if (this.liveCanvasByVideo.has(source) || this.posters.has(source)) {
                    this.wake();
                    break;
                }
            }
        }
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

    private queueInkReplace(el: HTMLElement, entry: InkEntry) {
        // Bump generation immediately so any in-flight encode for older content
        // cannot overwrite states or staleDisplayed before the replacement runs.
        entry.generation++;
        entry.printing.clear();
        entry.pendingReplace = true;
        entry.skip = null;
        this.inkQueue.add(el);
        this.scheduleSlice();
    }

    private stashDisplayedForReplace(entry: InkEntry) {
        const displayed = entry.states.get(entry.activeState);
        if (displayed?.kind === "url") {
            if (entry.staleDisplayed && !entry.staleDisplayed.shared && entry.staleDisplayed.url !== displayed.url) {
                revokeIfBlob(entry.staleDisplayed.url);
            }
            entry.staleDisplayed = { url: displayed.url, shared: displayed.shared };
        }
        for (const value of entry.states.values()) {
            if (value.kind === "url" && value !== displayed && value.url !== entry.staleDisplayed?.url && !value.shared) {
                revokeIfBlob(value.url);
            }
        }
        entry.states.clear();
        entry.generation++;
        entry.printing.clear();
        entry.skip = null;
        entry.content = "";
    }

    invalidateInk(el: HTMLElement) {
        if (this.disposed || !el.isConnected || this.host.contains(el)) return;
        if (this.genreGlobe?.isReady(el)) {
            this.genreGlobe.sync();
            return;
        }
        const entry = this.inkEntries.get(el);
        if (!entry) {
            this.rescan = true;
            this.wake();
            return;
        }
        // Keep the currently displayed ink visible until the replacement swaps
        // in inside a budgeted slice instead of blocking MutationObserver.
        if (entry.states.size || entry.staleDisplayed) {
            this.queueInkReplace(el, entry);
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
            if (el.closest(".case-carousel-slide.is-inactive, .ink-parked")) continue;
            const entry = this.inkEntries.get(el);
            if (!entry) {
                this.rescan = true;
                this.wake();
                continue;
            }
            if (entry.pendingReplace || entry.states.has("rest") || entry.printing.size || entry.skip === "deferred") continue;
            if (entry.skip === "hover" && this.resolveState(el) !== "rest") continue;
            entry.skip = null;
            const state = this.resolveState(el);
            if (el.matches("[data-show='true']") && entry.states.has(state)) {
                this.inkQueue.delete(el);
                this.printInkElement(el, state);
            } else {
                this.inkQueue.add(el);
            }
        }
        this.scheduleSlice();
    }

    invalidateAllInk() {
        for (const [el, entry] of this.inkEntries) {
            if (this.genreGlobe?.isReady(el)) continue;
            this.resetInkEntry(el, entry, true);
            this.inkQueue.add(el);
        }
        this.genreGlobe?.sync();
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

    // Batch .edge-label transform clears so measuring many ink boxes triggers
    // at most one layout pass instead of N interleaved write-read reflows.
    private measureInkBoxesBatch(els: HTMLElement[]): DOMRect[] {
        const saved = new Map<HTMLElement, string>();
        for (const el of els) {
            const edge = el.parentElement?.matches(".edge-label") ? el.parentElement : null;
            if (edge && !saved.has(edge)) {
                saved.set(edge, edge.style.transform);
                edge.style.transform = "none";
            }
        }
        const boxes = els.map(el => el.getBoundingClientRect());
        for (const [edge, prev] of saved) edge.style.transform = prev;
        return boxes;
    }

    private revokeStates(entry: InkEntry) {
        for (const state of entry.states.values()) {
            if (state.kind === "url" && !state.shared) revokeIfBlob(state.url);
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
        const directCanvas = directClockCanvas(el);
        if (directCanvas) {
            directCanvas.width = 0;
            directCanvas.height = 0;
        }
        if (clearOrigin) entry.origin = null;
        entry.width = 0;
        entry.height = 0;
        entry.content = "";
        entry.activeState = "rest";
        entry.printing.clear();
        entry.skip = null;
        entry.pendingReplace = false;
        entry.blankRetries = 0;
        entry.failed = false;
        delete el.dataset.inkReady;
        delete el.dataset.inkCanvas;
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
        this.initialPending.push(...batch);
        if (this.initialApplyRaf) return;
        this.initialApplyRaf = requestAnimationFrame(() => {
            this.initialApplyRaf = 0;
            if (this.disposed) {
                this.initialPending.length = 0;
                return;
            }
            const pending = this.initialPending.splice(0);
            for (const apply of pending) apply();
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
        this.syncGenreGlobe();

        // 1. Static [data-ink] and auto-tagged [data-live-ink] elements.
        const currentInk = new Set<HTMLElement>();
        const toMeasure: HTMLElement[] = [];
        const newEls: HTMLElement[] = [];
        const hiddenRetryEls: HTMLElement[] = [];
        for (const el of document.querySelectorAll<HTMLElement>("[data-ink], [data-live-ink]")) {
            if (this.host.contains(el)) continue;
            // RailPrinter draws the playhead together with the rail and filled bar.
            if (el.getAttribute("data-ink") === "video-playhead") continue;
            currentInk.add(el);
            const entry = this.inkEntries.get(el);
            if (!entry) {
                newEls.push(el);
                toMeasure.push(el);
            } else if (el.hasAttribute("data-live-ink") && (entry.states.size || entry.staleDisplayed) &&
                entry.content !== elementSignature(el)) {
                this.queueInkReplace(el, entry);
            } else if (!entry.states.has("rest") && !entry.printing.size && !this.inkQueue.has(el)) {
                if (this.genreGlobe?.isReady(el)) {
                    this.genreGlobe.sync();
                    continue;
                }
                if (entry.skip === "hidden") {
                    hiddenRetryEls.push(el);
                    toMeasure.push(el);
                } else if (entry.skip === "hover" && this.resolveState(el) === "rest") {
                    entry.skip = null;
                    this.inkQueue.add(el);
                } else if (entry.skip === null) {
                    this.inkQueue.add(el);
                }
            }
        }
        const measuredBoxes = toMeasure.length ? this.measureInkBoxesBatch(toMeasure) : [];
        const boxByEl = new Map<HTMLElement, DOMRect>();
        for (let i = 0; i < toMeasure.length; i++) boxByEl.set(toMeasure[i], measuredBoxes[i]);
        for (const el of newEls) {
            const box = boxByEl.get(el)!;
            const visible = this.isPrintable(el, box);
            const inView = !this.initialDone && visible &&
                box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
            const entry: InkEntry = {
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
        }
        for (const el of hiddenRetryEls) {
            const entry = this.inkEntries.get(el)!;
            if (this.isPrintable(el, boxByEl.get(el)!)) {
                entry.skip = null;
                this.inkQueue.add(el);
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
        const activeHome = new Set<HTMLVideoElement>();
        const activeCaseBounds = new Map<HTMLVideoElement, DOMRect>();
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
                if (el.matches(".case-video video")) {
                    if (rect.width && rect.height) {
                        activeCaseBounds.set(el, rect);
                        const wrapper = el.closest<HTMLElement>(".case-video-colour");
                        if (wrapper) {
                            const px = -rect.x + "px";
                            const py = -rect.y + "px";
                            if (wrapper.style.getPropertyValue("--paper-x") !== px) wrapper.style.setProperty("--paper-x", px);
                            if (wrapper.style.getPropertyValue("--paper-y") !== py) wrapper.style.setProperty("--paper-y", py);
                        }
                    }
                } else {
                    activeHome.add(el);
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
        this.homeVideos.clear();
        for (const v of activeHome) this.homeVideos.add(v);
        this.caseVideoBounds.clear();
        for (const [v, r] of activeCaseBounds) this.caseVideoBounds.set(v, r);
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
                this.dropLiveCaseCanvas(source);
                this.clearVideoInk(source);
                this.dirtyVideos.delete(source);
                this.visibility.unobserve(source);
                this.gpu.releaseVideo(plane.decoderElement ?? source);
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

    private syncGenreGlobe() {
        const el = document.querySelector<HTMLElement>('[data-ink="genre-poster"]');
        const canvas = el && !this.host.contains(el)
            ? el.querySelector<HTMLCanvasElement>("[data-genre-print-canvas]")
            : null;
        if (!el || !canvas) {
            this.genreGlobe?.dispose();
            this.genreGlobe = null;
            return;
        }
        if (this.genreGlobe?.owns(el, canvas)) {
            this.genreGlobe.sync();
            return;
        }
        this.genreGlobe?.dispose();
        this.genreGlobe = createHardwareGenrePrintGlobe(
            this.gpu,
            el,
            canvas,
            (posterEl, meta) => {
                if (this.disposed) return;
                const entry = this.inkEntries.get(posterEl);
                if (entry) {
                    entry.generation++;
                    entry.printing.clear();
                    entry.pendingReplace = false;
                    entry.skip = null;
                    entry.failed = false;
                    entry.origin = meta.origin;
                    entry.width = meta.width;
                    entry.height = meta.height;
                    const urlsToRevoke = new Set<string>();
                    for (const state of entry.states.values()) {
                        if (state.kind === "url" && !state.shared) urlsToRevoke.add(state.url);
                    }
                    entry.states.clear();
                    if (entry.staleDisplayed) {
                        if (!entry.staleDisplayed.shared) urlsToRevoke.add(entry.staleDisplayed.url);
                        entry.staleDisplayed = undefined;
                    }
                    entry.activeState = "rest";
                    entry.states.set("rest", { kind: "canvas" });
                    posterEl.style.removeProperty("--live-ink");
                    if (urlsToRevoke.size) {
                        requestAnimationFrame(() => {
                            for (const url of urlsToRevoke) revokeIfBlob(url);
                        });
                    }
                    this.inkQueue.delete(posterEl);
                    this.settleInitial(posterEl);
                }
                this.notifyReady();
            },
            (posterEl) => this.inkEntries.get(posterEl)?.origin ?? null,
        );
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

    private hasInViewStillQueued() {
        for (const source of this.stillQueue) {
            if (!source.isConnected) continue;
            const entry = this.stills.get(source);
            if (!entry || entry.done || entry.printing) continue;
            if (this.distanceFromViewport(entry.rect, true) < 0) return true;
        }
        return false;
    }

    prepareForTransition() {
        if (this.disposed) return;
        if (this.initialApplyRaf) {
            cancelAnimationFrame(this.initialApplyRaf);
            this.initialApplyRaf = 0;
            const pending = this.initialPending.splice(0);
            for (const apply of pending) apply();
        }
        if (this.sliceHandle && this.sliceMode !== "timer") {
            this.cancelSlice();
            this.scheduleSlice();
        }
    }

    resumeAfterTransition() {
        if (this.disposed) return;
        this.genreGlobe?.sync();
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
        const inViewExtras = !preparing && this.extras.hasInViewQueued();
        while (ii < inkCandidates.length || si < stillCandidates.length) {
            const elapsed = performance.now() - start;
            if (!preparing && count > 0 && elapsed >= budget) break;

            const nextInk = inkCandidates[ii];
            const nextStill = stillCandidates[si];
            if (inViewExtras && (!nextInk || nextInk.dist >= 0) && (!nextStill || nextStill.dist >= 0)) break;
            if (nextInk && (!nextStill || nextInk.dist <= nextStill.dist)) {
                ii++;
                if (this.inkQueue.delete(nextInk.el)) {
                    const entry = this.inkEntries.get(nextInk.el);
                    const replace = !!entry?.pendingReplace;
                    if (entry) entry.pendingReplace = false;
                    this.printInkElement(nextInk.el, this.resolveState(nextInk.el), replace);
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

        if (this.extras.pendingCount && (preparing || count === 0 || performance.now() - start < budget)) {
            if (preparing) {
                while (this.extras.hasInViewQueued() && this.extras.step(Infinity, true)) count++;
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
            ? (this.hasInViewInkPending() || this.hasInViewStillQueued() || this.extras.hasInViewQueued())
            : !!(this.inkQueue.size || this.stillQueue.size || this.extras.pendingCount);
        if (stillHasWork) this.scheduleSlice();
    }

    private applyDirectCanvasState(el: HTMLElement, entry: InkEntry, state: string, instant = false) {
        if ((instant || document.documentElement.hasAttribute("data-vt-preparing")) && !el.hasAttribute("data-ink-instant")) {
            el.dataset.inkInstant = "1";
        }
        el.style.removeProperty("--live-ink");
        el.dataset.inkCanvas = "1";
        el.dataset.inkReady = "live";
        if (state === "rest") delete el.dataset.inkState;
        else el.dataset.inkState = state;
        entry.activeState = state;
        if (entry.staleDisplayed) {
            const stale = entry.staleDisplayed;
            entry.staleDisplayed = undefined;
            if (!stale.shared) requestAnimationFrame(() => revokeIfBlob(stale.url));
        }
        this.notifyReady();
    }

    private applyInkState(el: HTMLElement, entry: InkEntry, state: string, url: string) {
        if (document.documentElement.hasAttribute("data-vt-preparing") && !el.hasAttribute("data-ink-ready")) {
            el.dataset.inkInstant = "1";
        }
        delete el.dataset.inkCanvas;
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
        if (this.genreGlobe?.isReady(el)) {
            this.genreGlobe.sync();
            this.settleInitial(el);
            return;
        }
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
            if (replace) {
                entry.pendingReplace = false;
                if (entry.states.size || entry.staleDisplayed) {
                    this.stashDisplayedForReplace(entry);
                } else {
                    entry.content = "";
                }
                entry.skip = "hidden";
            } else {
                entry.skip = entry.states.has("rest") ? null : "hidden";
            }
            this.settleInitial(el);
            return;
        }
        if (replace) {
            entry.pendingReplace = false;
            if (entry.states.size || entry.staleDisplayed) {
                this.stashDisplayedForReplace(entry);
            }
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
                    if (cached.kind === "canvas") this.applyDirectCanvasState(el, entry, state);
                    else this.applyInkState(el, entry, state, cached.url);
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
            entry.states.set(state, { kind: "url", url, shared: true });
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
        const directCanvas = directClockCanvas(el);
        const inkCanvas = directCanvas ?? document.createElement("canvas");
        let drawn = false;
        const expectsImageInk = !directCanvas && (el.matches("[data-print-poster]") || !!el.querySelector("img"));
        let loadingImage = false;
        let blankOutput = false;
        const hadReady = el.dataset.inkReady;
        const hadState = el.dataset.inkState;
        const hadCanvas = el.dataset.inkCanvas;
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
                if (inkCanvas.width !== capture.w) inkCanvas.width = capture.w;
                if (inkCanvas.height !== capture.h) inkCanvas.height = capture.h;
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
            if (hadCanvas) el.dataset.inkCanvas = hadCanvas;
            delete el.dataset.inkSampling;
            restoreEdge();
        }

        if (loadingImage) {
            inkCanvas.width = 0;
            inkCanvas.height = 0;
            if (directCanvas) delete el.dataset.inkCanvas;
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
            if (directCanvas) {
                delete el.dataset.inkCanvas;
                delete el.dataset.inkReady;
            }
            entry.failed = true;
            this.settleInitial(el);
            this.notifyReady();
            return;
        }

        if (state === "rest" || !entry.width || !entry.height || !entry.content) {
            entry.width = box.width;
            entry.height = box.height;
            entry.content = content;
        }

        // Direct-canvas path for live .case-video-time-plain clock atoms: skip
        // toBlob/toDataURL and image decoding completely so ticks never stall on GPU readback.
        if (directCanvas) {
            const isInitialApply = !this.initialDone && entry.initial && !entry.states.size && !hadReady;
            entry.states.set(state, { kind: "canvas" });
            const apply = () => {
                if (this.disposed || entry.generation !== token || entry.pendingReplace || !el.isConnected) return;
                if (entry.states.get(state)?.kind !== "canvas") return;
                if (entry.activeState === state) this.applyDirectCanvasState(el, entry, state, !!hadReady);
            };
            if (isInitialApply) {
                this.initialApply.push(apply);
                this.settleInitial(el);
            } else {
                apply();
            }
            return;
        }

        entry.printing.add(state);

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
                        entry.states.set(state, { kind: "url", url: existing, shared: true });
                        if (entry.activeState === state) {
                            this.applyInkState(el, entry, state, existing);
                        }
                        this.settleInitial(el);
                        return;
                    }
                    this.edgeCache.set(edgeKey, url);
                } else {
                    const prev = entry.states.get(state);
                    if (prev?.kind === "url" && prev.url !== url && !prev.shared) prevToRevoke = prev.url;
                }
                const isInitialApply = !this.initialDone && entry.initial && !entry.states.size;
                entry.states.set(state, { kind: "url", url, shared });
                const apply = () => {
                    if (this.disposed || entry.generation !== token || entry.pendingReplace || !el.isConnected) return;
                    const current = entry.states.get(state);
                    if (current?.kind !== "url" || current.url !== url) return;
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
            if (!entry || (!entry.states.size && !entry.printing.size && !entry.staleDisplayed)) continue;
            const nextState = this.resolveState(el);
            if (entry.pendingReplace) {
                this.inkQueue.delete(el);
                entry.pendingReplace = false;
                this.printInkElement(el, nextState, true);
                continue;
            }
            if (nextState === entry.activeState) continue;
            const cached = entry.states.get(nextState);
            if (cached) {
                entry.skip = (nextState !== "rest" && !entry.states.has("rest")) ? "hover" : null;
                if (cached.kind === "canvas") this.applyDirectCanvasState(el, entry, nextState);
                else this.applyInkState(el, entry, nextState, cached.url);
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
        if (existing === "loading") {
            let waiters = this.bakedPlateWaiters.get(url);
            if (!waiters) {
                waiters = new Set();
                this.bakedPlateWaiters.set(url, waiters);
            }
            waiters.add(source);
            return "pending";
        }
        if (existing === "error") return null;
        if (existing) {
            const aspectDelta = area.height > 0 && existing.naturalHeight > 0
                ? Math.abs((existing.naturalWidth / existing.naturalHeight) - (area.width / area.height))
                : 1;
            return aspectDelta <= 0.05 ? existing : null;
        }
        if (this.bakedPlateImages.size > 24) {
            const activeSrcs = new Set<string>();
            for (const entry of this.stills.values()) activeSrcs.add(entry.src.replace(".png", ".riso-"));
            for (const key of this.bakedPlateImages.keys()) {
                if (this.bakedPlateImages.get(key) === "loading") continue;
                let keep = false;
                for (const prefix of activeSrcs) {
                    if (key.startsWith(prefix)) { keep = true; break; }
                }
                if (!keep) this.bakedPlateImages.delete(key);
                if (this.bakedPlateImages.size <= 24) break;
            }
        }
        this.bakedPlateImages.set(url, "loading");
        const waiters = new Set<HTMLImageElement>([source]);
        this.bakedPlateWaiters.set(url, waiters);
        const img = new Image();
        img.crossOrigin = "anonymous";
        let settled = false;
        const finish = (result: HTMLImageElement | "error") => {
            if (settled) return;
            settled = true;
            img.onload = null;
            img.onerror = null;
            this.bakedPlateImages.set(url, result);
            const consumers = this.bakedPlateWaiters.get(url);
            this.bakedPlateWaiters.delete(url);
            if (this.disposed || !consumers) return;
            let queued = 0;
            for (const el of consumers) {
                if (!el.isConnected) continue;
                const entry = this.stills.get(el);
                if (entry && !entry.done && !entry.printing) {
                    this.stillQueue.add(el);
                    queued++;
                }
            }
            if (queued > 0) this.scheduleSlice();
            this.notifyReady();
        };
        // Install load/error listeners before src so View Transitions (where
        // img.decode() can stall while rendering is suppressed) settle promptly.
        img.onload = () => {
            if (this.disposed) { finish("error"); return; }
            if (document.documentElement.hasAttribute("data-vt-preparing")) {
                finish(img.naturalWidth && img.naturalHeight ? img : "error");
                return;
            }
            void img.decode().then(
                () => finish(img.naturalWidth && img.naturalHeight ? img : "error"),
                () => finish(img.complete && img.naturalWidth && img.naturalHeight ? img : "error"),
            );
        };
        img.onerror = () => finish("error");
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
            const home = this.homeVideos.has(source);
            if (home || measuring || this.dirtyVideos.has(source)) {
                video.measure(home ? "fixed" : "document", home ? -20 : 0);
                if (!home && video.documentRect.width && video.documentRect.height) {
                    this.caseVideoBounds.set(source, video.documentRect);
                }
                this.dirtyVideos.delete(source);
            }
        }
        if (!this.videos.size && !this.live.length && !this.liveCanvasByVideo.size) return;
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

    private removeCanvas(canvas: HTMLCanvasElement) {
        canvas.width = 0;
        canvas.height = 0;
        canvas.remove();
    }

    private dropLiveCaseCanvas(source: HTMLVideoElement) {
        const existing = this.liveCanvasByVideo.get(source);
        if (!existing) return;
        this.removeCanvas(existing.canvas);
        this.liveCanvasByVideo.delete(source);
    }

    private dropPoster(source: HTMLVideoElement) {
        const existing = this.posters.get(source);
        if (!existing) return;
        this.removeCanvas(existing.canvas);
        this.posters.delete(source);
    }

    private drawPosterDetached(
        source: HTMLVideoElement,
        plane: VideoPlane,
        stats: Stats,
        view: ViewportSnapshot,
        rect?: DOMRect,
    ): {
        action: "drop" | "keep" | "replace";
        canvas?: HTMLCanvasElement;
        oldCanvas?: HTMLCanvasElement;
        placeSig?: string;
    } {
        if (!rect || rect.bottom <= view.scrollY || rect.top >= view.scrollY + view.innerHeight ||
            rect.right <= view.scrollX || rect.left >= view.scrollX + view.innerWidth) {
            return { action: "drop" };
        }
        const snapped = snapRegion(rect, RASTER);
        const placeSig = `${snapped.x},${snapped.y},${snapped.width},${snapped.height}`;
        const colourMix = mediaColourMix(source);
        const current = this.posters.get(source);
        if (current && current.src === source.currentSrc &&
            current.placeSig === placeSig &&
            (!source.paused || source.seeking || current.time === source.currentTime) &&
            current.canvas.width === Math.round(snapped.width * RASTER) &&
            current.canvas.height === Math.round(snapped.height * RASTER)) {
            return { action: "keep", canvas: current.canvas, placeSig };
        }
        // Never stamp a new poster with source.currentTime while seeking; the
        // buffered texture can still hold the previous frame until seeked fires.
        if (source.seeking) return { action: "drop" };
        const layer = plane.draw(stats, true, view);
        if (!layer) return { action: "drop" };
        const canvas = document.createElement("canvas");
        canvas.dataset.printLive = "poster";
        canvas.dataset.inkInstant = "1";
        const r = layer.radius ?? 0;
        canvas.style.borderRadius = r ? r + "px" : "";
        canvas.style.clipPath = r ? `inset(0 round ${r}px)` : "";
        place(canvas, snapped, RASTER);
        const ok = this.gpu.draw({
            layers: [{ ...layer, rect }], rect: snapped, dpr: RASTER,
            video: { rect, radius: layer.radius ?? 0 }, colourMix,
        }, canvas);
        plane.suspend();
        if (!ok || this.disposed) {
            canvas.width = 0;
            canvas.height = 0;
            return { action: "drop" };
        }
        return { action: "replace", canvas, oldCanvas: current?.canvas, placeSig };
    }

    private frost(stats: Stats, view: ViewportSnapshot): (Frost & { maskKey: string; relX: number; relY: number }) | undefined {
        const t = performance.now();
        const element = document.querySelector("[data-print-glass]");
        if (!element) return;
        const style = getComputedStyle(element);
        const sigma = parseFloat(/blur\(([\d.]+)px\)/.exec(style.backdropFilter || "")?.[1] ?? "");
        if (!(sigma > 0)) return;
        const box = element.getBoundingClientRect();
        let { left, top, right, bottom } = new DOMRect(0, 0, view.innerWidth, view.innerHeight);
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
        const radius = parseFloat(style.borderTopLeftRadius) || 0;
        const area = new DOMRect(left + view.scrollX, top + view.scrollY, right - left, bottom - top);
        const hKey = radius <= 0 || (left - box.left >= radius && box.right - right >= radius)
            ? "hf"
            : `${(left - box.left).toFixed(2)},${(box.right - right).toFixed(2)}`;
        const vKey = radius <= 0 || (top - box.top >= radius && box.bottom - bottom >= radius)
            ? "vf"
            : `${(top - box.top).toFixed(2)},${(box.bottom - bottom).toFixed(2)}`;
        const maskKey = radius <= 0 ? "none" : `${radius}|${hKey}|${vKey}`;
        stats.mirrorMs += performance.now() - t;
        return {
            sigma, rect: area, opacity, radius, maskKey, relX: left, relY: top,
            size: [box.width, box.height] as [number, number],
            window: [(box.left - left) / area.width, (box.top - top) / area.height,
                box.width / area.width, box.height / area.height] as [number, number, number, number],
        };
    }

    private renderLive(stats: Stats) {
        // Snapshot scroll/viewport once before any DOM writes or draws so
        // mutations never interleave with layout/viewport reads inside this frame.
        const view: ViewportSnapshot = {
            scrollX,
            scrollY,
            innerWidth,
            innerHeight,
        };
        const preparing = document.documentElement.hasAttribute("data-vt-preparing");
        const d = RASTER;
        const regions: Region[] = [];
        const inputs: (Input & { z: number })[] = [];
        const playingCaseVideos = new Set<HTMLVideoElement>();
        const toRemove: HTMLCanvasElement[] = [];
        const toAppend: HTMLCanvasElement[] = [];
        const toMarkInk: HTMLVideoElement[] = [];
        const toClearInk: HTMLVideoElement[] = [];
        const toReleaseVideo: HTMLVideoElement[] = [];
        const toPlace: Array<{ canvas: HTMLCanvasElement; rect: DOMRect; fixed: boolean; radius?: number }> = [];
        const nextPosters = new Set<HTMLVideoElement>();
        const posterCommits: Array<{ source: HTMLVideoElement; canvas: HTMLCanvasElement; placeSig: string; src: string; time: number }> = [];
        const posterKeepPlaces: Array<{ source: HTMLVideoElement; canvas: HTMLCanvasElement; rect: DOMRect; placeSig: string }> = [];
        const caseCanvasCommits: Array<{ source: HTMLVideoElement; canvas: HTMLCanvasElement; key: string; placeSig: string; radius: number; fastAlpha: boolean; isNew: boolean }> = [];
        const dropPosterSources: HTMLVideoElement[] = [];
        const dropCaseSources: HTMLVideoElement[] = [];
        let fullVideo = -1;

        const add = (layer: Input, z: number, mode: Position, video?: HTMLVideoElement) => {
            const box = layer.rect;
            const rect = new DOMRect(box.x + view.scrollX, box.y + view.scrollY, box.width, box.height);
            inputs.push({ ...layer, rect, z });
            const fixed = mode !== "document";
            const region = snapRegion(rect, d);
            if (regions.some(({ rect: a }) => a.x === region.x && a.y === region.y &&
                a.width === region.width && a.height === region.height)) return;
            if (video && mode === "fixed" && box.left <= 0 && box.top <= 0 &&
                box.right >= view.innerWidth && box.bottom >= view.innerHeight) {
                fullVideo = regions.length;
            }
            const isCaseVideo = !!video && !this.homeVideos.has(video);
            if (isCaseVideo && video) playingCaseVideos.add(video);
            regions.push({
                fixed, rect: region, source: isCaseVideo ? video : undefined,
                video: isCaseVideo ? { rect, radius: layer.radius ?? 0 } : undefined,
            });
        };

        // Pass 1: Read geometry, classify videos, and render detached posters.
        for (const [source, video] of this.videos) {
            const isHome = this.homeVideos.has(source);
            const bounds = isHome ? this.bounds.get(source) : (video.documentRect.width ? video.documentRect : this.bounds.get(source));
            if (source.closest(".case-carousel-slide")?.getAnimations().some(a => a.playState === "running")) {
                dropPosterSources.push(source);
                dropCaseSources.push(source);
                toClearInk.push(source);
                video.suspend();
                if (!isHome) toReleaseVideo.push(video.decoderElement ?? source);
                continue;
            }
            if (source.paused && !isHome) {
                const res = this.drawPosterDetached(source, video, stats, view, bounds);
                if (res.action === "drop") {
                    const inViewTransient = !!bounds && bounds.width > 0 && bounds.height > 0 &&
                        bounds.bottom > view.scrollY && bounds.top < view.scrollY + view.innerHeight &&
                        bounds.right > view.scrollX && bounds.left < view.scrollX + view.innerWidth &&
                        !!source.currentSrc && (source.seeking || source.readyState < 2);
                    const prevPoster = this.posters.get(source);
                    const keepLive = inViewTransient && this.liveCanvasByVideo.has(source);
                    const keepPoster = !keepLive && inViewTransient && !!prevPoster && prevPoster.src === source.currentSrc;
                    if (keepLive) {
                        playingCaseVideos.add(source);
                        toMarkInk.push(source);
                    } else if (keepPoster) {
                        dropCaseSources.push(source);
                        nextPosters.add(source);
                        toMarkInk.push(source);
                    } else {
                        dropCaseSources.push(source);
                        dropPosterSources.push(source);
                        toClearInk.push(source);
                        toReleaseVideo.push(video.decoderElement ?? source);
                    }
                } else if (res.action === "keep" && res.canvas && res.placeSig && bounds) {
                    dropCaseSources.push(source);
                    nextPosters.add(source);
                    toMarkInk.push(source);
                    const current = this.posters.get(source);
                    if (current && current.placeSig !== res.placeSig) {
                        posterKeepPlaces.push({ source, canvas: res.canvas, rect: snapRegion(bounds, RASTER), placeSig: res.placeSig });
                    }
                } else if (res.action === "replace" && res.canvas && res.placeSig) {
                    dropCaseSources.push(source);
                    if (res.oldCanvas) toRemove.push(res.oldCanvas);
                    nextPosters.add(source);
                    toAppend.push(res.canvas);
                    toMarkInk.push(source);
                    posterCommits.push({
                        source,
                        canvas: res.canvas,
                        placeSig: res.placeSig,
                        src: source.currentSrc,
                        time: source.currentTime,
                    });
                    stats.livePrinted++;
                }
                continue;
            }
            const layer = video.draw(stats, false, view);
            if (!layer) {
                if (!isHome) {
                    const inView = !!bounds && bounds.width > 0 && bounds.height > 0 &&
                        bounds.bottom > view.scrollY && bounds.top < view.scrollY + view.innerHeight &&
                        bounds.right > view.scrollX && bounds.left < view.scrollX + view.innerWidth &&
                        !!source.currentSrc && (source.seeking || source.readyState < 2);
                    const prevPoster = this.posters.get(source);
                    const keepLive = inView && this.liveCanvasByVideo.has(source);
                    const keepPoster = !keepLive && inView && !!prevPoster && prevPoster.src === source.currentSrc;
                    if (keepLive) {
                        playingCaseVideos.add(source);
                        toMarkInk.push(source);
                    } else if (keepPoster) {
                        dropCaseSources.push(source);
                        nextPosters.add(source);
                        toMarkInk.push(source);
                    } else {
                        if (this.posters.has(source)) dropPosterSources.push(source);
                        dropCaseSources.push(source);
                        toClearInk.push(source);
                        toReleaseVideo.push(video.decoderElement ?? source);
                    }
                }
                continue;
            }
            if (this.posters.has(source)) dropPosterSources.push(source);
            add(layer, video.z, isHome ? "fixed" : "document", source);
        }

        const glassMeta = fullVideo >= 0 ? this.frost(stats, view) : undefined;
        const glass: Frost | undefined = glassMeta ? {
            sigma: glassMeta.sigma,
            rect: glassMeta.rect,
            opacity: glassMeta.opacity,
            radius: glassMeta.radius,
            size: glassMeta.size,
            window: glassMeta.window,
        } : undefined;
        inputs.sort((a, b) => a.z - b.z);
        let homeCount = 0;
        let allOk = true;

        // Pass 2: Draw all updated live video frames (new canvases stay detached until commit).
        for (let i = Math.max(0, fullVideo); i < regions.length; i++) {
            const { fixed, rect, video, source } = regions[i];
            const sample = pad(rect, 12 / d);
            const regionInputs = inputs.filter(input => intersect(input.rect, sample));

            if (!fixed && source && video) {
                const layer = regionInputs[0];
                const colourMix = mediaColourMix(source);
                const fastAlpha = regionInputs.length === 1 &&
                    (layer.opacity ?? 1) >= 1 &&
                    (!layer.crop || (layer.crop[0] === 0 && layer.crop[1] === 0 && layer.crop[2] === 1 && layer.crop[3] === 1)) &&
                    Math.abs(layer.rect.x - video.rect.x) < 0.5 && Math.abs(layer.rect.y - video.rect.y) < 0.5 &&
                    Math.abs(layer.rect.width - video.rect.width) < 0.5 && Math.abs(layer.rect.height - video.rect.height) < 0.5;
                const uploadKey = layer?.uploadKey;
                const drawKey = uploadKey !== undefined && regionInputs.length === 1
                    ? `${uploadKey}|${rect.x},${rect.y},${rect.width},${rect.height}|${layer.opacity ?? 1}|${video.radius}|${colourMix}|${layer.crop?.join(",") ?? ""}`
                    : "";
                let existing = this.liveCanvasByVideo.get(source);
                if (existing && existing.fastAlpha !== fastAlpha) {
                    toRemove.push(existing.canvas);
                    existing = undefined;
                }
                if (existing && drawKey && existing.key === drawKey) {
                    toMarkInk.push(source);
                    continue;
                }
                const isNew = !existing;
                const canvas = existing?.canvas ?? document.createElement("canvas");
                const placeSig = `${rect.x},${rect.y},${rect.width},${rect.height}`;
                const r = video.radius;
                if (isNew) {
                    canvas.dataset.printLive = "";
                    canvas.dataset.inkInstant = "1";
                    place(canvas, rect, d, false);
                    canvas.style.borderRadius = r ? `${r}px` : "";
                    canvas.style.clipPath = r ? `inset(0 round ${r}px)` : "";
                } else {
                    // Resize the backing store before gpu.draw so Pass 3's place() never wipes fresh pixels.
                    snapBufferSize(canvas, rect, d);
                }
                const ok = this.gpu.draw({ layers: regionInputs, rect, dpr: d, video, colourMix }, canvas);
                allOk = allOk && ok;
                if (ok) {
                    if (isNew) toAppend.push(canvas);
                    else if (existing!.placeSig !== placeSig || existing!.radius !== r) {
                        toPlace.push({ canvas, rect, fixed: false, radius: r });
                    }
                    caseCanvasCommits.push({ source, canvas, key: drawKey, placeSig, radius: r, fastAlpha, isNew });
                    toMarkInk.push(source);
                } else if (isNew) {
                    canvas.width = 0;
                    canvas.height = 0;
                }
                stats.livePrinted++;
                this.videoFrames++;
                continue;
            }

            let mirrorKey: string | undefined;
            let backdropKey: string | undefined;
            if (fixed && i === fullVideo) {
                const ox = Math.round(rect.x * d);
                const oy = Math.round(rect.y * d);
                const allKeyed = regionInputs.length > 0 && regionInputs.every(inp => inp.uploadKey !== undefined);
                const layerSig = allKeyed
                    ? regionInputs.map(inp => `${inp.uploadKey}|${(inp.rect.x - rect.x).toFixed(2)},${(inp.rect.y - rect.y).toFixed(2)},${inp.rect.width.toFixed(2)},${inp.rect.height.toFixed(2)}|${inp.opacity ?? 1}|${inp.crop?.join(",") ?? ""}`).join(";")
                    : "";
                const glassRectKey = glassMeta
                    ? `${(glassMeta.relX - (rect.x - view.scrollX)).toFixed(2)},${(glassMeta.relY - (rect.y - view.scrollY)).toFixed(2)},${glassMeta.rect.width.toFixed(2)},${glassMeta.rect.height.toFixed(2)}|s${glassMeta.sigma}|o${glassMeta.opacity.toFixed(4)}`
                    : "none";
                const glassMaskKey = !glassMeta ? "none" : glassMeta.maskKey;
                if (allKeyed) {
                    backdropKey = glassMeta ? `${layerSig}|${glassRectKey}` : undefined;
                    mirrorKey = `${layerSig}|${glassRectKey}|${glassMaskKey}|${rect.width.toFixed(2)}x${rect.height.toFixed(2)}`;
                    const drawKey = `${mirrorKey}|${ox},${oy}`;
                    if (this.live[homeCount] && drawKey === this.lastHomeDrawKey && this.host.hasAttribute("data-video-ready")) {
                        homeCount++;
                        continue;
                    }
                    this.lastHomeDrawKey = drawKey;
                } else {
                    this.lastHomeDrawKey = "";
                }
            }
            const existingHome = this.live[homeCount];
            const isNewHome = !existingHome;
            const canvas = existingHome ?? document.createElement("canvas");
            const position = fixed ? new DOMRect(rect.x - view.scrollX, rect.y - view.scrollY, rect.width, rect.height) : rect;
            const r = video?.radius ?? 0;
            if (isNewHome) {
                canvas.dataset.printLive = "";
                if (preparing) canvas.dataset.inkInstant = "1";
                place(canvas, position, d, fixed);
                canvas.style.borderRadius = r ? `${r}px` : "";
                canvas.style.clipPath = r ? `inset(0 round ${r}px)` : "";
            } else {
                // Resize the backing store before gpu.draw so Pass 3's place() never wipes fresh pixels.
                snapBufferSize(canvas, position, d);
            }
            const ok = this.gpu.draw({
                layers: regionInputs,
                rect, dpr: d, video, glass: fixed ? glass : undefined,
                mirrorKey: fixed && i === fullVideo ? mirrorKey : undefined,
                backdropKey: fixed && i === fullVideo ? backdropKey : undefined,
            }, canvas);
            allOk = allOk && ok;
            if (isNewHome) {
                if (ok) {
                    this.live.push(canvas);
                    toAppend.push(canvas);
                } else {
                    canvas.width = 0;
                    canvas.height = 0;
                    continue;
                }
            } else {
                toPlace.push({ canvas, rect: position, fixed, radius: r });
            }
            stats.livePrinted++;
            this.videoFrames++;
            homeCount++;
        }

        // Pass 3: Single batched DOM commit after all reads and WebGL draws.
        for (const source of dropPosterSources) this.dropPoster(source);
        for (const source of dropCaseSources) {
            if (!playingCaseVideos.has(source)) this.dropLiveCaseCanvas(source);
        }
        for (const canvas of toRemove) this.removeCanvas(canvas);
        for (const p of posterKeepPlaces) {
            place(p.canvas, p.rect, RASTER);
            const current = this.posters.get(p.source);
            if (current) current.placeSig = p.placeSig;
        }
        for (const p of posterCommits) {
            this.posters.set(p.source, { canvas: p.canvas, src: p.src, time: p.time, placeSig: p.placeSig });
        }
        for (const c of caseCanvasCommits) {
            this.liveCanvasByVideo.set(c.source, {
                canvas: c.canvas,
                key: c.key,
                placeSig: c.placeSig,
                radius: c.radius,
                fastAlpha: c.fastAlpha,
            });
        }
        for (const p of toPlace) {
            place(p.canvas, p.rect, d, p.fixed);
            const r = p.radius ?? 0;
            p.canvas.style.borderRadius = r ? `${r}px` : "";
            p.canvas.style.clipPath = r ? `inset(0 round ${r}px)` : "";
        }
        if (toAppend.length) this.host.append(...toAppend);
        if (fullVideo < 0) this.lastHomeDrawKey = "";
        while (this.live.length > homeCount) this.removeCanvas(this.live.pop()!);
        for (const source of Array.from(this.liveCanvasByVideo.keys())) {
            if (!playingCaseVideos.has(source)) this.dropLiveCaseCanvas(source);
        }
        for (const source of toMarkInk) {
            if (!source.hasAttribute("data-video-ink")) source.toggleAttribute("data-video-ink", true);
            this.liveVideos.add(source);
        }
        for (const source of toClearInk) this.clearVideoInk(source);
        for (const source of this.liveVideos) {
            if (!playingCaseVideos.has(source) && !this.posters.has(source) && !nextPosters.has(source)) {
                this.clearVideoInk(source);
            }
        }
        for (const decoder of toReleaseVideo) this.gpu.releaseVideo(decoder);
        if (!this.disposed) {
            const videoReady = fullVideo >= 0 && allOk;
            if (this.host.hasAttribute("data-video-ready") !== videoReady) {
                this.host.toggleAttribute("data-video-ready", videoReady);
            }
            if (videoReady) this.notifyReady();
        }
    }

    dispose() {
        this.disposed = true;
        this.cancelSlice();
        clearTimeout(this.initialTimer);
        this.initialTimer = 0;
        if (this.initialApplyRaf) {
            cancelAnimationFrame(this.initialApplyRaf);
            this.initialApplyRaf = 0;
        }
        this.initialPending.length = 0;
        this.initialWaiting.clear();
        this.initialTargets.clear();
        this.readyListeners.clear();
        this.initialApply.length = 0;
        this.resizeObserver.disconnect();
        this.visibility.disconnect();
        this.genreGlobe?.dispose();
        this.genreGlobe = null;
        this.extras.dispose();
        for (const el of document.querySelectorAll<HTMLElement>("[data-live-ink]")) {
            delete el.dataset.liveInk;
        }
        this.colour?.dispose();
        this.host.removeAttribute("data-video-ready");
        this.lastHomeDrawKey = "";
        this.lastHomeGlassKey = "";
        this.bakedPlateImages.clear();
        this.bakedPlateWaiters.clear();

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

        for (const canvas of this.live) {
            canvas.width = 0;
            canvas.height = 0;
            canvas.remove();
        }
        this.live.length = 0;
        for (const source of Array.from(this.liveCanvasByVideo.keys())) this.dropLiveCaseCanvas(source);
        for (const source of this.liveVideos) source.removeAttribute("data-video-ink");
        this.liveVideos.clear();
        for (const wrapper of document.querySelectorAll<HTMLElement>(".case-video-colour")) {
            wrapper.style.removeProperty("--paper-x");
            wrapper.style.removeProperty("--paper-y");
        }
        for (const source of Array.from(this.posters.keys())) this.dropPoster(source);
        for (const plane of this.videos.values()) plane.dispose();
        this.videos.clear();
        this.dirtyVideos.clear();
        this.homeVideos.clear();
        this.caseVideoBounds.clear();
        this.mirror.dispose();
    }
}
