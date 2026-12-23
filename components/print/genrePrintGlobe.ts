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

    const drawFrame = (source: HTMLCanvasElement, version: number, force = false) => {
        if (disposed || !el.isConnected || !canvas.isConnected) return false;
        const box = el.getBoundingClientRect();
        if (box.width <= 0 || box.height <= 0) return false;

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
        const nextUploadKey = `genre-globe:${version}`;
        const ok = gpu.draw(
            {
                rect: outRect,
                dpr: RASTER,
                layers: [{
                    rect: posterRect,
                    source,
                    slot: "genre-globe",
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

    void import("../content/genreGlobe")
        .then(({ createGenreGlobeFrameController }) => {
            if (disposed || !el.isConnected || !canvas.isConnected) return;
            const created = createGenreGlobeFrameController(
                (frameCanvas, meta) => {
                    if (disposed) return;
                    latestFrame = frameCanvas;
                    latestVersion = meta.version;
                    drawFrame(frameCanvas, meta.version, false);
                },
                { tone: "color" },
            );
            if (!created) return;
            controller = created;
            controller.attachElement(el);
        })
        .catch(() => {
            // Retain static print fallback if the globe module fails to load.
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
                uploadKey !== `genre-globe:${latestVersion}`) {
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

        const nextOrigin = docOriginOf(box);
        const moved = !sameGeometry(origin, width, height, nextOrigin, box.width, box.height);
        const fullPass = !hasFullStatic || moved || force || !ready;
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
        screenRegion(region.data, rw, tiles, docRasterX + x0, docRasterY + y0, 0, 0, rw, rh);
        ctx.putImageData(region, x0, y0);

        hasFullStatic = true;
        ready = true;
        if (el.dataset.genrePrintReady !== "software") {
            el.dataset.genrePrintReady = "software";
        }
        return true;
    };

    if (ctx && workCtx) {
        void Promise.all([import("../content/genreGlobe"), loadSoftwareTiles()])
            .then(([{ createGenreGlobeFrameController }, loadedTiles]) => {
                if (disposed || !loadedTiles || !el.isConnected || !canvas.isConnected) return;
                tiles = loadedTiles;
                const created = createGenreGlobeFrameController(
                    (frameCanvas) => {
                        if (disposed) return;
                        latestFrame = frameCanvas;
                        drawFrame(frameCanvas, false);
                    },
                    { tone: "plate-gray" },
                );
                if (!created) return;
                controller = created;
                controller.attachElement(el);
            })
            .catch(() => {
                // Retain static print fallback if the globe module or tiles fail to load.
            });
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
