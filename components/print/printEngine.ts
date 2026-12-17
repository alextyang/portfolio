import { addLiningDigits } from "./liningDigits";
import { setPrintMode, setPrintRenderer } from "./printMode";
import { rasterScale } from "./printBands";
import { getGL, PrintGL } from "./printGL";
import { PrintLayers } from "./printLayers";
import paper from "./paper.webp";

// Next fingerprints the import under /_next/static/media, already allowed
// by the edge rule. Missing or corrupt paper must not prevent startup.
const atlas = new Image();
atlas.src = paper.src;
const decoded = atlas.decode().then(() =>
    atlas.naturalWidth === 512 && atlas.naturalHeight === 1024 ? atlas : undefined
).catch(() => undefined);

const counters = () => ({ mirrorMs: 0, tilesPainted: 0, bytesUploaded: 0, bandsPrinted: 0, livePrinted: 0 });
const debug = () => new URLSearchParams(location.search).get("stats") === "1";

// Static ink and proof are independent of the renderer. This loop only
// owns moving planes, media that lack a plate and individual geometry misses.
export function startPrint(canvas: HTMLCanvasElement) {
    const events = new AbortController();
    const { signal } = events;
    const host = canvas.parentElement!;
    const gl = getGL(canvas);
    let gpu: PrintGL | undefined;
    let layers: PrintLayers | undefined;
    let frameId = 0, frames = 0, first = 0;
    let width = 0, height = 0;
    let shaders = false, fonts = false, lost = false, stopped = false;
    let hardware = false;
    let stats = debug();
    let locationKey = location.href;

    function wake() {
        if (!frameId && !signal.aborted && !lost && !stopped) frameId = requestAnimationFrame(frame);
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

    function release() {
        cancelAnimationFrame(frameId);
        frameId = 0;
        layers?.dispose();
        gpu?.dispose();
        layers = gpu = undefined;
        shaders = false;
        host.style.visibility = "hidden";
    }

    function startupFailure(error: unknown) {
        if (gl?.isContextLost()) return;
        stopped = true;
        release();
        if (gl) console.warn("Live media unavailable; keeping native print.", error);
        setPrintMode(false);
    }

    let tile: HTMLImageElement | undefined;
    function compile() {
        if (!gl) return startupFailure("No WebGL context");
        try {
            // Software GL can stall even a tiny print for several frames.
            const info = gl.getExtension("WEBGL_debug_renderer_info");
            const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
            hardware = !/swiftshader|llvmpipe|warp|basic render|software/i.test(renderer);
            gpu = new PrintGL(gl, tile);
            wake();
        } catch (error) {
            startupFailure(error);
        }
    }

    function frame() {
        frameId = 0;
        if (!gpu || !gl || gl.isContextLost()) return;
        if (!shaders) {
            try {
                if (!gpu.ready()) return wake();
                shaders = true;
                // Publish only after successful link. Give React a chance to
                // mount the chosen player before indexing its media.
                setPrintRenderer(hardware ? "hardware" : "software");
                return wake();
            } catch (error) {
                return startupFailure(error);
            }
        }
        if (!fonts || !innerWidth || !innerHeight) return;
        if (process.env.NEXT_PUBLIC_BAKE_PRINT === "1") {
            if (!tile || !hardware) throw Error("Ink bake requires WebKit GPU and paper atlas");
            if (!("bakeAtoms" in window)) {
                const linked = gpu;
                void import("./bakeAtoms").then(m => m.installBaker(linked));
            }
            return;
        }
        const cost = counters();
        try {
            if (!layers || width !== innerWidth || height !== innerHeight) {
                width = innerWidth;
                height = innerHeight;
                layers?.dispose();
                layers = new PrintLayers(gpu, wake, host, rasterScale(width, height));
            }
            layers.render(cost);
            if (gl.isContextLost()) return;
            if (!first) first = performance.now();
            if (host.style.visibility !== "visible") host.style.visibility = "visible";
            if (stats) host.dataset.printStats = JSON.stringify({ firstPrintMs: first, ...cost, frames: ++frames });
        } catch (error) {
            console.warn("Skipped a live media frame.", error);
        }
    }

    const observer = new MutationObserver(records => {
        for (const record of records) {
            const target = record.target instanceof Element ? record.target : record.target.parentElement;
            if (!target?.isConnected || host.contains(target) || target.closest("[data-print-movie]")) continue;
            if (locationKey !== location.href) return navigate();
            if (record.attributeName === "data-ink-mismatch") wake();
            if (target.closest(".case-video-controls, .rf-flip")) continue;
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
    window.addEventListener("scroll", () => layers?.scroll(), { passive: true, signal });
    window.addEventListener("resize", wake, { signal });
    document.fonts.addEventListener("loadingdone", reset, { signal });
    document.addEventListener("animationend", event => {
        if (event.target instanceof Element && event.target.matches(".case-carousel-slide")) {
            layers?.layout();
            for (const image of event.target.querySelectorAll("img")) layers?.invalidate(image);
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
            if (event.target instanceof HTMLVideoElement && !host.contains(event.target)) wake();
        }, { capture: true, signal });
    }
    canvas.addEventListener("webglcontextlost", event => {
        event.preventDefault();
        lost = true;
        release();
    }, { signal });
    canvas.addEventListener("webglcontextrestored", () => {
        lost = false;
        compile();
    }, { signal });

    const ready = () => {
        if (fonts || signal.aborted) return;
        fonts = true;
        wake();
    };
    const deadline = window.setTimeout(ready, 1500);
    // The canvas-only lining faces are not selected by DOM text.
    void Promise.all([addLiningDigits(), document.fonts.ready]).then(ready);
    if (!gl || gl.isContextLost()) setPrintMode(false);
    else {
        const timeout = window.setTimeout(() => { if (!signal.aborted && !lost && !stopped && !gpu) compile(); }, 1500);
        void decoded.then(image => {
            clearTimeout(timeout);
            if (signal.aborted || lost || gpu || stopped) return;
            tile = image;
            compile();
        });
    }

    return {
        navigate,
        dispose() {
            events.abort();
            clearTimeout(deadline);
            observer.disconnect();
            resize.disconnect();
            release();
        },
    };
}
