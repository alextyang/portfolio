import { addLiningDigits } from "./liningDigits";
import { setPrintMode, setPrintRenderer } from "./printMode";
import { place, rasterScale, REACH, SCROLL_BUDGET } from "./printBands";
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

// Touch browsers resize the viewport by a toolbar's height on every collapse
// or expand while scrolling. Rebuilding every band for that would blank the
// page mid-flick; the printed window already reaches REACH past each edge.
// Desktop windows keep exact-size rebuilds.
const sameHeight = (a: number, b: number) =>
    a === b || (matchMedia("(pointer: coarse)").matches && Math.abs(a - b) <= REACH);

// Copy the published 2D outputs in stacking order. The DOM may already
// have shrunk (clamping scrollY), so use the last displayed scroll offset,
// not client rects from the incoming document. No GPU readback or encoding.
function snapshotPrint(host: HTMLElement, x: number, y: number, dpr: number, layers?: PrintLayers) {
    const copy = document.createElement("canvas");
    copy.dataset.printSnapshot = "";
    place(copy, new DOMRect(0, 0, innerWidth, innerHeight), dpr, true);
    const ctx = copy.getContext("2d");
    if (!ctx) return;
    const movie = document.querySelector<HTMLVideoElement>('[data-print-movie="visible"] video[src]');
    if (movie && movie.readyState >= 2) {
        const box = movie.getBoundingClientRect();
        ctx.drawImage(movie, box.x * dpr, box.y * dpr, box.width * dpr, box.height * dpr);
    }
    for (const selector of ["canvas[data-print-band]", "canvas[data-print-intro]", "canvas[data-print-live]"]) {
        for (const source of host.querySelectorAll<HTMLCanvasElement>(selector)) {
            const fixed = source.style.position === "fixed";
            const left = Math.round((parseFloat(source.style.left) - (fixed ? 0 : x)) * dpr);
            const top = Math.round((parseFloat(source.style.top) - (fixed ? 0 : y)) * dpr);
            if (top < copy.height && top + source.height > 0) ctx.drawImage(source, left, top);
        }
    }
    layers?.snapshot(ctx, x, y);
    // Stills fade on the compositor, outside the published print canvases.
    for (const surface of host.querySelectorAll<HTMLElement>("[data-print-colour]")) {
        const style = surface.style;
        const child = surface.firstElementChild as HTMLImageElement | HTMLCanvasElement | null;
        const left = (parseFloat(style.left) - x) * dpr, top = (parseFloat(style.top) - y) * dpr;
        const w = parseFloat(style.width) * dpr, h = parseFloat(style.height) * dpr;
        if (!child || !(w > 0) || !(h > 0)) continue;
        // Original x paper in its own layer, as the compositor group does.
        const layer = document.createElement("canvas");
        layer.width = Math.ceil(w);
        layer.height = Math.ceil(h);
        const lc = layer.getContext("2d")!;
        lc.fillStyle = "white";
        lc.fillRect(0, 0, layer.width, layer.height);
        lc.drawImage(child, 0, 0, w, h);
        lc.globalCompositeOperation = "multiply";
        lc.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--print-paper");
        lc.fillRect(0, 0, layer.width, layer.height);
        ctx.save();
        ctx.globalAlpha = Number(getComputedStyle(surface).opacity);
        ctx.beginPath();
        ctx.roundRect(left, top, w, h, parseFloat(style.borderRadius) * dpr);
        ctx.clip();
        ctx.drawImage(layer, left, top, w, h);
        ctx.restore();
    }
    host.append(copy);
    return copy;
}

export function startPrint(canvas: HTMLCanvasElement) {
    const events = new AbortController();
    const { signal } = events;
    const host = canvas.parentElement!;
    const hasIdle = typeof window.requestIdleCallback === "function" && typeof window.cancelIdleCallback === "function";
    const gl = getGL(canvas);
    let gpu: PrintGL | undefined;
    let layers: PrintLayers | undefined;
    let frameId = 0, idleId = 0, scrollTimer = 0;
    let scrollId = 0, direction = 1, lastY = scrollY, printOnScroll = false;
    let first = 0, frames = 0, lastLog = 0;
    let width = 0, height = 0, dpr = 0;
    let shaders = false, fonts = false, lost = false, stopped = false;
    let stats = debug(), checkAnimations = true;
    const animated = new Set<Element>();
    let path = location.pathname, search = location.search;
    let viewX = scrollX, viewY = scrollY;
    let snapshot: HTMLCanvasElement | undefined;
    let expiry = 0;

    function uncover() {
        clearTimeout(expiry);
        if (!snapshot) return;
        snapshot.remove();
        snapshot.width = 0;
        snapshot = undefined;
    }

    function holdPrint() {
        // An interrupted transition keeps the original, never a partial print.
        if (!snapshot && host.style.visibility === "visible") {
            try {
                snapshot = snapshotPrint(host, viewX, viewY, dpr, layers);
            } catch (error) {
                console.warn("Could not copy the previous print.", error);
            }
        }
        if (!snapshot) return;
        clearTimeout(expiry);
        expiry = window.setTimeout(() => {
            uncover();
            prefetch();
        }, 2500);
    }

    function navigate() {
        if (path === location.pathname && search === location.search) return;
        holdPrint();
        path = location.pathname;
        search = location.search;
        stats = debug() || stats;
        cancelWarm();
        layers?.dispose();
        layers = undefined;
        // Requeue even a pending video frame behind the other layout effects,
        // including MobileVideoEntry's rAF after Next's scroll reset.
        cancelAnimationFrame(frameId);
        frameId = 0;
        queueMicrotask(animate);
    }

    function wake() {
        if (!frameId && !signal.aborted && !lost && !stopped) frameId = requestAnimationFrame(frame);
    }

    function cancelWarm() {
        cancelAnimationFrame(scrollId);
        scrollId = 0;
        cancelIdle();
    }

    function cancelIdle() {
        if (!idleId) return;
        if (hasIdle) window.cancelIdleCallback(idleId);
        else cancelAnimationFrame(idleId);
        idleId = 0;
    }

    function release() {
        uncover();
        cancelAnimationFrame(frameId);
        clearTimeout(scrollTimer);
        cancelWarm();
        frameId = scrollTimer = 0;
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
        console.warn("Page print WebGL unavailable; showing the normal page.", error);
        setPrintMode(false);
    }

    let tile: HTMLImageElement | undefined;
    function compile() {
        if (!gl) return startupFailure("No WebGL context");
        try {
            // Software GL can stall even a tiny print for several frames.
            const info = gl.getExtension("WEBGL_debug_renderer_info");
            const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
            printOnScroll = !/swiftshader|llvmpipe|warp|basic render|software/i.test(renderer);
            gpu = new PrintGL(gl, tile);
            wake();
        } catch (error) {
            startupFailure(error);
        }
    }

    function prefetch() {
        if (snapshot || idleId || scrollTimer || !layers || lost || signal.aborted) return;
        const next = (deadline?: IdleDeadline) => {
            idleId = 0;
            if (scrollTimer || !layers || lost || signal.aborted) return;
            const cost = counters();
            const start = performance.now();
            // Safari: yield after each short strip. Keep the strip size
            // stable to reuse GL targets instead of reallocating each frame.
            const sliced = !deadline || deadline.timeRemaining() < 4;
            try {
                if (!layers.warm(cost, sliced ? start + 4 : Infinity)) return;
            } catch (error) {
                console.warn("Page print could not warm a strip; retaining paper.", error);
                return;
            }
            const elapsed = performance.now() - start;
            if (stats) host.dataset.printPreload = JSON.stringify({ ...cost, elapsed, sliced });
            prefetch();
        };
        idleId = hasIdle
            ? window.requestIdleCallback(next, { timeout: 150 })
            : requestAnimationFrame(() => next());
    }

    // Do not wake a full layout/live-layer render to fill a static gap.
    // Leave time for composition and count work already done in this frame.
    function printScroll(time: number) {
        scrollId = 0;
        if (snapshot || !layers || lost || signal.aborted) return;
        const until = Math.min(time + 12, performance.now() + SCROLL_BUDGET);
        try {
            if (layers.warm(counters(), until, direction)) scrollId = requestAnimationFrame(printScroll);
        } catch (error) {
            console.warn("Page print could not warm a strip; retaining paper.", error);
        }
    }

    function scroll() {
        viewX = scrollX;
        viewY = scrollY;
        if (viewY !== lastY) direction = viewY > lastY ? 1 : -1;
        lastY = viewY;
        cancelIdle();
        clearTimeout(scrollTimer);
        scrollTimer = window.setTimeout(() => {
            scrollTimer = 0;
            cancelWarm();
            prefetch();
        }, 150);
        layers?.scroll();
        if (printOnScroll && !snapshot && layers && !scrollId) scrollId = requestAnimationFrame(printScroll);
    }

    function animate() {
        checkAnimations = true;
        wake();
    }

    function updateAnimations() {
        if (!checkAnimations && !animated.size) return animated;
        checkAnimations = false;
        const previous = new Set(animated);
        animated.clear();
        for (const animation of document.getAnimations()) {
            const effect = animation.effect;
            if (animation.playState === "running" && effect instanceof KeyframeEffect && effect.target instanceof Element &&
                !host.contains(effect.target) && !effect.target.closest("[data-print-movie], .case-video video")) {
                animated.add(effect.target);
                previous.add(effect.target);
            }
        }
        // Include the last frame after an animation ends.
        if (animated.size) wake();
        return previous;
    }

    function frame() {
        frameId = 0;
        if (!gpu || !gl || gl.isContextLost()) return;
        if (snapshot && (location.pathname !== path || location.search !== search)) return;
        if (!shaders) {
            try {
                if (!gpu.ready()) return wake();
                shaders = true;
                // Publish only after successful link. Give React a chance to
                // mount the chosen player before we index the first bands.
                setPrintRenderer(printOnScroll ? "hardware" : "software");
                return wake();
            } catch (error) {
                return startupFailure(error);
            }
        }
        if (!fonts || !innerWidth || !innerHeight) return;
        const cost = counters();
        try {
            const ratio = rasterScale(innerWidth, innerHeight);
            if (!layers || width !== innerWidth || !sameHeight(height, innerHeight) || dpr !== ratio) {
                width = innerWidth;
                height = innerHeight;
                dpr = ratio;
                layers?.dispose();
                layers = new PrintLayers(gpu, wake, host, width, height, dpr);
            }
            const fullVideoPrinted = layers.render(cost, updateAnimations(), !!snapshot);
            if (gl.isContextLost()) return;
            viewX = scrollX;
            viewY = scrollY;
            if (snapshot) {
                const panel = new URLSearchParams(search).get("p");
                const movie = document.querySelector<HTMLVideoElement>('[data-print-movie="visible"] video[src]');
                // Native playback can start after the foreground is printed.
                // For a live movie, wait for the first composite containing it:
                // the animated intro alone must not release the snapshot.
                if (movie) {
                    if (!movie.paused && !movie.seeking && movie.readyState >= 2) uncover();
                } else if ((cost.bandsPrinted || cost.livePrinted) &&
                    (path !== "/" || panel === "resume" || panel === "contact" || fullVideoPrinted)) uncover();
            }
            prefetch();
            if (!cost.bandsPrinted && !cost.livePrinted) return;
            if (!first) first = performance.now();
            if (host.style.visibility !== "visible") host.style.visibility = "visible";
            frames++;
            if (stats) {
                const data = { firstPrintMs: first, ...cost, frames };
                host.dataset.printStats = JSON.stringify(data);
                const now = performance.now();
                if (frames === 1 || now - lastLog > 1000) {
                    console.info("[page-print]", data);
                    lastLog = now;
                }
            }
        } catch (error) {
            // A transient page/media error must not expose the underlying DOM.
            host.style.visibility = "hidden";
            console.warn("Page print skipped a frame; retaining paper.", error);
        }
    }

    function viewportResized() {
        if (!layers || width !== innerWidth || !sameHeight(height, innerHeight)) reset();
        else layers.scroll();
    }

    function reset() {
        layers?.dispose();
        layers = undefined;
        animate();
    }

    const observer = new MutationObserver(records => {
        for (const record of records) {
            const target = record.target instanceof Element ? record.target : record.target.parentElement;
            if (!target || !target.isConnected || host.contains(target)) continue;
            // Home panels can replace history.state directly, bypassing
            // useSearchParams. Detect that URL change on their DOM commit.
            if (path === location.pathname && search !== location.search) return navigate();
            // A late portal mount (e.g. streamed home content) needs a new
            // set of transparent bands even if the viewport didn't change.
            if (target === document.body && record.type === "childList" &&
                [...record.addedNodes, ...record.removedNodes].some(node =>
                    node instanceof Element && node.hasAttribute("data-print-movie"))) reset();
            if (target.closest("[data-print-movie]")) continue;
            if (record.type === "childList" || record.type === "characterData" || record.attributeName === "class" ||
                record.attributeName === "aria-pressed" || record.attributeName === "data-figure-src" ||
                target.getAttribute("role") === "tooltip") layers?.layout();
            if (target !== document.body || record.type !== "childList") layers?.invalidate(target);
            animate();
        }
    });
    observer.observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true });
    const resize = new ResizeObserver(() => layers?.layout());
    resize.observe(document.body);

    // History can restore scroll before React commits the destination.
    window.addEventListener("popstate", () => {
        if (path !== location.pathname || search !== location.search) holdPrint();
    }, { signal });
    window.addEventListener("scroll", scroll, { passive: true, signal });
    window.addEventListener("resize", viewportResized, { signal });
    document.addEventListener("selectionchange", () => layers?.selection(), { signal });
    document.fonts.addEventListener("loadingdone", reset, { signal });
    document.addEventListener("animationend", event => {
        if (event.target instanceof Element && event.target.matches(".case-carousel-slide")) layers?.layout();
    }, { signal });
    for (const type of ["transitionrun", "animationstart", "animationend", "transitionend"]) {
        document.addEventListener(type, animate, { capture: true, signal });
    }
    for (const type of ["pointerover", "pointerout", "focusin", "focusout", "load", "loadeddata", "play", "playing", "pause", "seeked"]) {
        document.addEventListener(type, event => {
            const target = event.target;
            if (!(target instanceof Element) || host.contains(target)) return;
            if (target.closest("[data-print-movie]")) {
                if (snapshot && (type === "playing" || type === "seeked")) wake();
                return;
            }
            if (type.startsWith("pointer") || type.startsWith("focus")) {
                const interactive = target.closest('a, button, label, input, [role=button], [tabindex], .cursor-pointer, [class*="hover:"]');
                if (interactive) layers?.invalidate(interactive);
                else if (type.startsWith("focus")) layers?.invalidate(target);
            } else if (target instanceof HTMLVideoElement) wake();
            else if (target instanceof HTMLImageElement) layers?.invalidate(target);
        }, { capture: true, signal });
    }
    canvas.addEventListener("webglcontextlost", event => {
        event.preventDefault();
        lost = true;
        release();
    }, { signal });
    canvas.addEventListener("webglcontextrestored", () => {
        lost = false;
        checkAnimations = true;
        compile();
    }, { signal });

    const ready = () => {
        if (fonts || signal.aborted) return;
        fonts = true;
        wake();
    };
    const deadline = window.setTimeout(ready, 1500);
    // The canvas-only lining digits load from memory, so wait for them as well.
    void Promise.all([addLiningDigits(), document.fonts.ready]).then(ready);
    if (!gl) compile();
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
