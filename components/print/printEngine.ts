import { setPrintMode } from "./printMode";
import { rasterScale, REACH } from "./printBands";
import { getGL, PrintGL } from "./printGL";
import { PrintLayers } from "./printLayers";

const counters = () => ({ mirrorMs: 0, tilesPainted: 0, bytesUploaded: 0, bandsPrinted: 0, livePrinted: 0 });
const debug = () => new URLSearchParams(location.search).get("stats") === "1";

// Touch browsers resize the viewport by a toolbar's height on every collapse
// or expand while scrolling. Rebuilding every band for that would blank the
// page mid-flick; the printed window already reaches REACH past each edge.
// Desktop windows keep exact-size rebuilds.
const sameHeight = (a: number, b: number) =>
    a === b || (matchMedia("(pointer: coarse)").matches && Math.abs(a - b) <= REACH);

export function startPrint(canvas: HTMLCanvasElement) {
    const events = new AbortController();
    const { signal } = events;
    const host = canvas.parentElement!;
    const hasIdle = typeof window.requestIdleCallback === "function" && typeof window.cancelIdleCallback === "function";
    const gl = getGL(canvas);
    let gpu: PrintGL | undefined;
    let layers: PrintLayers | undefined;
    let frameId = 0, idleId = 0, scrollTimer = 0;
    let first = 0, frames = 0, lastLog = 0;
    let width = 0, height = 0, dpr = 0;
    let shaders = false, fonts = false, lost = false, stopped = false;
    let stats = debug(), checkAnimations = true;
    const animated = new Set<Element>();

    function wake() {
        if (!frameId && !signal.aborted && !lost && !stopped) frameId = requestAnimationFrame(frame);
    }

    function cancelWarm() {
        if (!idleId) return;
        if (hasIdle) window.cancelIdleCallback(idleId);
        else cancelAnimationFrame(idleId);
        idleId = 0;
    }

    function release() {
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

    function compile() {
        if (!gl) return startupFailure("No WebGL context");
        try {
            gpu = new PrintGL(gl);
            wake();
        } catch (error) {
            startupFailure(error);
        }
    }

    function prefetch() {
        if (idleId || scrollTimer || !layers || lost || signal.aborted) return;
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

    function scroll() {
        cancelWarm();
        clearTimeout(scrollTimer);
        scrollTimer = window.setTimeout(() => {
            scrollTimer = 0;
            prefetch();
        }, 150);
        // No frame, layout scan or GL work for scrolling a static page.
        layers?.scroll();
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
            if (animation.playState === "running" && effect instanceof KeyframeEffect && effect.target instanceof Element) {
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
        if (!shaders) {
            try {
                if (!gpu.ready()) return wake();
                shaders = true;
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
            layers.render(cost, updateAnimations());
            if (gl.isContextLost()) return;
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
            if (record.type === "childList" || record.type === "characterData" || record.attributeName === "class" ||
                target.getAttribute("role") === "tooltip") layers?.layout();
            if (target !== document.body || record.type !== "childList") layers?.invalidate(target);
            animate();
        }
    });
    observer.observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true });
    const resize = new ResizeObserver(() => layers?.layout());
    resize.observe(document.body);

    window.addEventListener("scroll", scroll, { passive: true, signal });
    window.addEventListener("resize", viewportResized, { signal });
    document.addEventListener("selectionchange", () => layers?.selection(), { signal });
    document.fonts.addEventListener("loadingdone", reset, { signal });
    for (const type of ["transitionrun", "animationstart", "animationend", "transitionend"]) {
        document.addEventListener(type, animate, { capture: true, signal });
    }
    for (const type of ["pointerover", "pointerout", "focusin", "focusout", "load", "loadeddata", "play", "pause", "seeked"]) {
        document.addEventListener(type, event => {
            const target = event.target;
            if (!(target instanceof Element) || host.contains(target)) return;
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
    void document.fonts.ready.then(ready);
    compile();

    return {
        navigate() {
            stats = debug() || stats;
            host.style.visibility = "hidden";
            // Drop old route image and decoder references as well as its tiles.
            layers?.dispose();
            layers = undefined;
            animate();
        },
        dispose() {
            events.abort();
            clearTimeout(deadline);
            observer.disconnect();
            resize.disconnect();
            release();
        },
    };
}
