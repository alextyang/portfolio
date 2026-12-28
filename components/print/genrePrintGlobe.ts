import type { GenreGlobeFrameController } from "../content/genreGlobe";
import { snapDoc } from "./liveExtras";
import type { Printer } from "./livePrinter";
import { RASTER } from "./printBands";

const GUTTER = 4;
const HALFTONE_SIZE = 256; // halftone-dodge.webp / halftone-burn.webp (128 CSS px @2x)
const FILM_SIZE = 512; // ink-film.webp (256 CSS px @2x)
const POSTER_W = 1200;
const POSTER_H = 630;
const GLOBE_X0 = 390;
const GLOBE_Y0 = 105;
const GLOBE_X1 = 810;
const GLOBE_Y1 = 525;

export type GenrePrintGlobeHandle = {
    owns: (el: HTMLElement, canvas: HTMLCanvasElement) => boolean;
    isReady: (el: HTMLElement) => boolean;
    sync: () => void;
    dispose: () => void;
};

// One registry for the globe and experiment posters, including every still-render guard.
export class MovingPrintPosters {
    private handles = new Map<HTMLElement, GenrePrintGlobeHandle>();

    constructor(
        private host: HTMLElement,
        private create: (el: HTMLElement, canvas: HTMLCanvasElement) => GenrePrintGlobeHandle,
    ) {}

    isReady(el: HTMLElement) { return this.handles.get(el)?.isReady(el) ?? false; }

    sync() {
        const live = new Set<HTMLElement>();
        for (const canvas of document.querySelectorAll<HTMLCanvasElement>("[data-genre-print-canvas]")) {
            const el = canvas.closest<HTMLElement>("[data-print-poster]");
            if (!el || this.host.contains(el)) continue;
            live.add(el);
            let handle = this.handles.get(el);
            if (handle && !handle.owns(el, canvas)) {
                handle.dispose();
                handle = undefined;
            }
            if (!handle) {
                handle = this.create(el, canvas);
                this.handles.set(el, handle);
            }
            handle.sync();
        }
        for (const [el, handle] of this.handles) {
            if (live.has(el)) continue;
            handle.dispose();
            this.handles.delete(el);
        }
    }

    dispose() {
        for (const handle of this.handles.values()) handle.dispose();
        this.handles.clear();
    }
}

// The existing video controllers own visibility, autoplay retry, frame pacing and GL cleanup.
// Subscribe without THREE textures; print only needs their plain canvas output.
function createPosterFrames(
    el: HTMLElement,
    software: boolean,
    onFrame: (canvas: HTMLCanvasElement, meta: { version: number }) => void,
    onLost: () => void,
): GenreGlobeFrameController {
    let disposed = false;
    let started = false;
    let controller: GenreGlobeFrameController | null = null;
    let unsubscribe: (() => void) | undefined;
    let trailingTimer = 0;
    let frameVisibility: IntersectionObserver | null = null;
    let visibilityChange: (() => void) | undefined;
    const kind = el.dataset.expPoster;
    const converted = document.createElement("canvas");
    const ctx = converted.getContext("2d", { willReadFrequently: true });

    const start = async () => {
        if (started || disposed || (kind && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
        started = true;
        if (!kind) {
            const { createGenreGlobeFrameController } = await import("../content/genreGlobe");
            if (disposed) return;
            controller = createGenreGlobeFrameController(onFrame, { tone: software ? "plate-gray" : "color" });
            controller?.attachElement(el);
            return;
        }
        if (software && (kind === "campfire" || kind === "emotion")) {
            const { createSoftwarePosterLoop } = await import("./softwarePosterLoop");
            if (disposed) return;
            controller = createSoftwarePosterLoop(el, kind, onFrame, onLost);
            return;
        }
        const created = kind === "emotion"
            ? (await import("../content/emotionShader")).createEmotionController({ onContextLost: onLost })
            : kind === "party-game"
                ? (await import("../content/asteriskPoster")).createAsteriskController()
                : (await import("../content/campfireShader")).createCampfireController({ onContextLost: onLost });
        if (!created) return;
        if (disposed) { created.dispose(); return; }
        controller = created;
        const source = "lightSource" in created ? created.lightSource : created.darkSource;
        const raw = created.frameCanvas;
        // Emotion's transparent print still is a denser monochrome plate than its idle glyph.
        // Fit to the original dark/print PNG pair: alpha ~= 2 * luminance^0.9 (RMS 4/255).
        // Read the dark canvas for that conversion, keeping black outside the orb bare paper.
        let version = -1;
        let lastDraw = -Infinity;
        const wake = () => {
            if (disposed || !el.isConnected || document.hidden) {
                window.clearTimeout(trailingTimer);
                trailingTimer = 0;
                return;
            }
            const box = el.getBoundingClientRect();
            if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) {
                window.clearTimeout(trailingTimer);
                trailingTimer = 0;
                return;
            }
            const now = performance.now();
            source.onFrameConsumed?.(now);
            const next = source.getVersion();
            if (!next || next === version) return;
            const remaining = (software ? 125 : 0) - (now - lastDraw);
            if (remaining > 0) {
                if (!trailingTimer) trailingTimer = window.setTimeout(() => {
                    trailingTimer = 0;
                    wake();
                }, remaining);
                return;
            }
            window.clearTimeout(trailingTimer);
            trailingTimer = 0;
            if (!ctx) return;
            if (converted.width !== raw.width) converted.width = raw.width;
            if (converted.height !== raw.height) converted.height = raw.height;
            ctx.clearRect(0, 0, converted.width, converted.height);
            if (kind !== "party-game") {
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, converted.width, converted.height);
            }
            ctx.drawImage(raw, 0, 0);
            if (kind === "emotion") {
                const image = ctx.getImageData(0, 0, converted.width, converted.height);
                const data = image.data;
                for (let i = 0; i < data.length; i += 4) {
                    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
                    const lum = .299 * r + .587 * g + .114 * b;
                    const v = 1 - Math.min(1, 2 * Math.pow(lum, .9));
                    data[i] = data[i + 1] = data[i + 2] = Math.round(v * 255);
                }
                ctx.putImageData(image, 0, 0);
            }
            version = next;
            lastDraw = now;
            onFrame(converted, { version });
        };
        visibilityChange = wake;
        document.addEventListener("visibilitychange", visibilityChange);
        frameVisibility = new IntersectionObserver(() => wake());
        frameVisibility.observe(el);
        created.attachElement(el);
        unsubscribe = source.subscribeWake(wake);
    };
    // Leave the globe's eager initialization unchanged; experiments start only near the viewport.
    const observer = kind ? new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
            observer?.disconnect();
            void start().catch(onLost);
        }
    }, { rootMargin: "160px" }) : null;
    if (observer) observer.observe(el);
    else void start().catch(onLost);
    return {
        attachElement: () => {},
        dispose: () => {
            disposed = true;
            observer?.disconnect();
            unsubscribe?.();
            window.clearTimeout(trailingTimer);
            frameVisibility?.disconnect();
            if (visibilityChange) document.removeEventListener("visibilitychange", visibilityChange);
            controller?.dispose();
            converted.width = converted.height = 0;
        },
    };
}

type Origin = { x: number; y: number };

function docOriginOf(box: DOMRect): Origin {
    return {
        x: snapDoc(box.left + scrollX - GUTTER),
        y: snapDoc(box.top + scrollY - GUTTER),
    };
}

function sameGeometry(
    origin: Origin | null,
    width: number,
    height: number,
    nextOrigin: Origin,
    nextWidth: number,
    nextHeight: number,
) {
    return !!origin &&
        Math.abs(origin.x - nextOrigin.x) <= 0.25 &&
        Math.abs(origin.y - nextOrigin.y) <= 0.25 &&
        Math.abs(width - nextWidth) <= 0.25 &&
        Math.abs(height - nextHeight) <= 0.25;
}

export function createHardwareGenrePrintGlobe(
    gpu: Printer,
    el: HTMLElement,
    canvas: HTMLCanvasElement,
    onReady: (el: HTMLElement, meta: { origin: Origin; width: number; height: number }) => void,
    getLockedOrigin?: (el: HTMLElement) => Origin | null,
): GenrePrintGlobeHandle {
    let disposed = false;
    let ready = false;
    let controller: GenreGlobeFrameController | null = null;
    let latestFrame: HTMLCanvasElement | null = null;
    let latestVersion = 0;
    let origin: Origin | null = null;
    let width = 0;
    let height = 0;
    let uploadKey = "";
    const slot = el.dataset.expPoster ? `experiment-${el.dataset.expPoster}` : "genre-globe";

    const drawFrame = (source: HTMLCanvasElement, version: number, force = false) => {
        if (disposed || !el.isConnected || !canvas.isConnected) return false;
        const box = el.getBoundingClientRect();
        if (box.width <= 0 || box.height <= 0) return false;
        if (el.dataset.expPoster && (box.bottom <= 0 || box.top >= innerHeight ||
            box.right <= 0 || box.left >= innerWidth)) return false;

        // Avoid competing with View Transition snapshot preparation; resumeAfterTransition() calls sync().
        if (document.documentElement.hasAttribute("data-vt-preparing")) return false;

        const measuredOrigin = docOriginOf(box);
        const locked = !ready ? getLockedOrigin?.(el) ?? null : null;
        const nextOrigin = locked ?? measuredOrigin;
        const moved = !sameGeometry(origin, width, height, nextOrigin, box.width, box.height);
        if (moved || force || !ready) {
            origin = nextOrigin;
            width = box.width;
            height = box.height;
        }
        if (!origin) return false;

        const outW = Math.round((width + GUTTER * 2) * RASTER);
        const outH = Math.round((height + GUTTER * 2) * RASTER);
        if (outW <= 0 || outH <= 0) return false;
        if (canvas.width !== outW) canvas.width = outW;
        if (canvas.height !== outH) canvas.height = outH;

        const outRect = new DOMRect(origin.x, origin.y, outW / RASTER, outH / RASTER);
        const posterRect = new DOMRect(origin.x + GUTTER, origin.y + GUTTER, width, height);
        const nextUploadKey = `${slot}:${version}`;
        const ok = gpu.draw(
            {
                rect: outRect,
                dpr: RASTER,
                layers: [{
                    rect: posterRect,
                    source,
                    slot,
                    uploadKey: nextUploadKey,
                }],
                atom: true,
                pool: true,
            },
            canvas,
        );
        if (!ok || disposed) return false;
        uploadKey = nextUploadKey;

        const wasReady = ready;
        ready = true;
        if (el.dataset.inkCanvas !== "1") el.dataset.inkCanvas = "1";
        if (el.dataset.inkReady !== "live") el.dataset.inkReady = "live";
        if (el.dataset.genrePrintReady !== "live") el.dataset.genrePrintReady = "live";
        if (!wasReady || moved) {
            onReady(el, { origin, width, height });
        }
        return true;
    };

    controller = createPosterFrames(el, false, (frameCanvas, meta) => {
        if (disposed) return;
        latestFrame = frameCanvas;
        latestVersion = meta.version;
        drawFrame(frameCanvas, meta.version, false);
    }, () => {
        ready = false;
        latestFrame = null;
        delete el.dataset.genrePrintReady;
        delete el.dataset.inkReady;
        delete el.dataset.inkCanvas;
    });

    return {
        owns: (targetEl, targetCanvas) => targetEl === el && targetCanvas === canvas,
        isReady: (targetEl) => ready && targetEl === el,
        sync: () => {
            if (disposed || !latestFrame) return;
            const box = el.getBoundingClientRect();
            if (box.width <= 0 || box.height <= 0) return;
            const nextOrigin = docOriginOf(box);
            if (!ready || !sameGeometry(origin, width, height, nextOrigin, box.width, box.height) ||
                uploadKey !== `${slot}:${latestVersion}`) {
                drawFrame(latestFrame, latestVersion, true);
            }
        },
        dispose: () => {
            if (disposed) return;
            disposed = true;
            controller?.dispose();
            controller = null;
            latestFrame = null;
            ready = false;
            canvas.width = 0;
            canvas.height = 0;
            delete el.dataset.genrePrintReady;
            if (el.dataset.inkCanvas === "1") delete el.dataset.inkCanvas;
            if (el.dataset.inkReady === "live") delete el.dataset.inkReady;
        },
    };
}

type SoftwareTiles = {
    dodge: Uint8Array;
    burn: Uint8Array;
    film: Uint8Array;
};

let cachedTilesPromise: Promise<SoftwareTiles | null> | null = null;

async function decodeImageData(src: string, size: number): Promise<Uint8ClampedArray | null> {
    const img = new Image();
    img.src = src;
    try {
        await img.decode();
    } catch {
        return null;
    }
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    c.width = 0;
    c.height = 0;
    return data;
}

function loadSoftwareTiles(): Promise<SoftwareTiles | null> {
    if (cachedTilesPromise) return cachedTilesPromise;
    const promise = (async (): Promise<SoftwareTiles | null> => {
        try {
            const [dodgeMod, burnMod, filmMod] = await Promise.all([
                import("./halftone-dodge.webp"),
                import("./halftone-burn.webp"),
                import("./ink-film.webp"),
            ]);
            const [dodgeRgba, burnRgba, filmRgba] = await Promise.all([
                decodeImageData(dodgeMod.default.src, HALFTONE_SIZE),
                decodeImageData(burnMod.default.src, HALFTONE_SIZE),
                decodeImageData(filmMod.default.src, FILM_SIZE),
            ]);
            if (!dodgeRgba || !burnRgba || !filmRgba) return null;

            const dodge = new Uint8Array(HALFTONE_SIZE * HALFTONE_SIZE);
            const burn = new Uint8Array(HALFTONE_SIZE * HALFTONE_SIZE);
            for (let i = 0; i < dodge.length; i++) {
                dodge[i] = dodgeRgba[i * 4];
                burn[i] = burnRgba[i * 4];
            }
            const film = new Uint8Array(FILM_SIZE * FILM_SIZE * 3);
            for (let i = 0; i < FILM_SIZE * FILM_SIZE; i++) {
                film[i * 3] = filmRgba[i * 4];
                film[i * 3 + 1] = filmRgba[i * 4 + 1];
                film[i * 3 + 2] = filmRgba[i * 4 + 2];
            }
            return { dodge, burn, film };
        } catch {
            return null;
        }
    })();
    cachedTilesPromise = promise;
    void promise.then((res) => {
        if (!res && cachedTilesPromise === promise) cachedTilesPromise = null;
    });
    return promise;
}

// Screen the plate-gray frame using the exact shipped halftone-dodge, halftone-burn,
// and ink-film tiles in document raster coordinates, writing transparent alpha for
// pure paper so the poster works without mix-blend-mode across stacking contexts.
function screenRegion(
    data: Uint8ClampedArray,
    width: number,
    tiles: SoftwareTiles,
    docX: number,
    docY: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
) {
    const { dodge, burn, film } = tiles;
    const hMask = HALFTONE_SIZE - 1;
    const fMask = FILM_SIZE - 1;
    for (let y = y0; y < y1; y++) {
        const hy = (docY + y) & hMask;
        const fy = (docY + y) & fMask;
        const hRow = hy * HALFTONE_SIZE;
        const fRow = fy * FILM_SIZE;
        const pRow = y * width;
        for (let x = x0; x < x1; x++) {
            const p = (pRow + x) * 4;
            const v = data[p];
            if (v >= 254) {
                data[p] = 0;
                data[p + 1] = 0;
                data[p + 2] = 0;
                data[p + 3] = 0;
                continue;
            }
            const hIdx = hRow + ((docX + x) & hMask);
            const sDodge = dodge[hIdx];
            const aDodge = v >= 255 - sDodge || sDodge >= 255 ? 255 : Math.min(255, (v * 255) / (255 - sDodge));
            let inkAlpha = 0;
            if (aDodge < 254.5) {
                const sBurn = burn[hIdx];
                const bBurn = sBurn <= 0 ? 0 : Math.max(0, 255 - ((255 - aDodge) * 255) / sBurn);
                inkAlpha = Math.round(255 - bBurn);
            }
            if (inkAlpha <= 0) {
                data[p] = 0;
                data[p + 1] = 0;
                data[p + 2] = 0;
                data[p + 3] = 0;
                continue;
            }
            const fIdx = (fRow + ((docX + x) & fMask)) * 3;
            data[p] = film[fIdx];
            data[p + 1] = film[fIdx + 1];
            data[p + 2] = film[fIdx + 2];
            data[p + 3] = inkAlpha;
        }
    }
}

export function createSoftwareGenrePrintGlobe(
    el: HTMLElement,
    canvas: HTMLCanvasElement,
): GenrePrintGlobeHandle {
    let disposed = false;
    let ready = false;
    let controller: GenreGlobeFrameController | null = null;
    let latestFrame: HTMLCanvasElement | null = null;
    let tiles: SoftwareTiles | null = null;
    let origin: Origin | null = null;
    let width = 0;
    let height = 0;
    let outW = 0;
    let outH = 0;
    let docRasterX = 0;
    let docRasterY = 0;
    let hasFullStatic = false;
    const ctx = canvas.getContext("2d");
    const workCanvas = document.createElement("canvas");
    const workCtx = workCanvas.getContext("2d", { willReadFrequently: true });

    const drawFrame = (source: HTMLCanvasElement, force = false) => {
        if (disposed || !ctx || !workCtx || !tiles || !el.isConnected || !canvas.isConnected) return false;
        const box = el.getBoundingClientRect();
        if (box.width <= 0 || box.height <= 0) return false;
        if (el.dataset.expPoster && (box.bottom <= 0 || box.top >= innerHeight ||
            box.right <= 0 || box.left >= innerWidth)) return false;

        if (el.dataset.expPoster && document.documentElement.hasAttribute("data-vt-preparing")) return false;
        const nextOrigin = docOriginOf(box);
        const moved = !sameGeometry(origin, width, height, nextOrigin, box.width, box.height);
        const fullPass = !!el.dataset.expPoster || !hasFullStatic || moved || force || !ready;
        if (fullPass) {
            origin = nextOrigin;
            width = box.width;
            height = box.height;
            outW = Math.max(1, Math.round(width * RASTER));
            outH = Math.max(1, Math.round(height * RASTER));
            docRasterX = Math.round((box.left + scrollX) * RASTER);
            docRasterY = Math.round((box.top + scrollY) * RASTER);
            if (canvas.width !== outW) canvas.width = outW;
            if (canvas.height !== outH) canvas.height = outH;
            if (workCanvas.width !== outW) workCanvas.width = outW;
            if (workCanvas.height !== outH) workCanvas.height = outH;
        }

        const x0 = fullPass ? 0 : Math.max(0, Math.floor((GLOBE_X0 / POSTER_W) * outW));
        const y0 = fullPass ? 0 : Math.max(0, Math.floor((GLOBE_Y0 / POSTER_H) * outH));
        const x1 = fullPass ? outW : Math.min(outW, Math.ceil((GLOBE_X1 / POSTER_W) * outW));
        const y1 = fullPass ? outH : Math.min(outH, Math.ceil((GLOBE_Y1 / POSTER_H) * outH));
        const rw = x1 - x0;
        const rh = y1 - y0;
        if (rw <= 0 || rh <= 0) return false;

        if (fullPass) {
            workCtx.clearRect(0, 0, outW, outH);
            workCtx.drawImage(source, 0, 0, outW, outH);
        } else {
            workCtx.save();
            workCtx.beginPath();
            workCtx.rect(x0, y0, rw, rh);
            workCtx.clip();
            workCtx.drawImage(source, 0, 0, outW, outH);
            workCtx.restore();
        }
        const region = workCtx.getImageData(x0, y0, rw, rh);
        if (el.dataset.expPoster) {
            // Match experiment stills' transparent proof and leave the paper visible.
            canvas.style.filter = "grayscale(1) url(#case-print-ink)";
            canvas.style.mixBlendMode = "multiply";
        } else {
            screenRegion(region.data, rw, tiles, docRasterX + x0, docRasterY + y0, 0, 0, rw, rh);
        }
        ctx.putImageData(region, x0, y0);

        hasFullStatic = true;
        ready = true;
        if (el.dataset.genrePrintReady !== "software") {
            el.dataset.genrePrintReady = "software";
        }
        return true;
    };

    if (ctx && workCtx) {
        void loadSoftwareTiles().then(loadedTiles => {
            if (disposed || !loadedTiles || !el.isConnected || !canvas.isConnected) return;
            tiles = loadedTiles;
            controller = createPosterFrames(el, true, frameCanvas => {
                if (disposed) return;
                latestFrame = frameCanvas;
                drawFrame(frameCanvas, false);
            }, () => {
                ready = false;
                latestFrame = null;
                delete el.dataset.genrePrintReady;
            });
        }).catch(() => { /* Retain the static print fallback. */ });
    }

    return {
        owns: (targetEl, targetCanvas) => targetEl === el && targetCanvas === canvas,
        isReady: (targetEl) => ready && targetEl === el,
        sync: () => {
            if (disposed || !latestFrame || !tiles) return;
            const box = el.getBoundingClientRect();
            if (box.width <= 0 || box.height <= 0) return;
            const nextOrigin = docOriginOf(box);
            if (!ready || !sameGeometry(origin, width, height, nextOrigin, box.width, box.height)) {
                drawFrame(latestFrame, true);
            }
        },
        dispose: () => {
            if (disposed) return;
            disposed = true;
            controller?.dispose();
            controller = null;
            latestFrame = null;
            tiles = null;
            ready = false;
            hasFullStatic = false;
            canvas.width = 0;
            canvas.height = 0;
            workCanvas.width = 0;
            workCanvas.height = 0;
            delete el.dataset.genrePrintReady;
        },
    };
}
