import { LiveFrame, type Frame } from "./liveFrame";
import { PrintGL, probe } from "./printGL";
import paper from "./paper.webp";

type Completion = (ms: number, isolated: boolean) => void;
export type Printer = {
    kind: "main";
    renderer: string;
    draw(frame: Frame, target: HTMLCanvasElement): boolean;
    releaseVideo(video: HTMLVideoElement): void;
    trimViewport(vw: number, vh: number): void;
    trim(): void;
    bake?: PrintGL;
};

// One hardware-only main-thread WebGL context for live printing (and offline
// atom baking). Closing the abort signal releases GL resources immediately.
export async function openPrinter(_canvas: HTMLCanvasElement, signal: AbortSignal,
    completed: Completion, demote: (why: string) => void): Promise<Printer | undefined> {
    if (signal.aborted) return;
    const baking = process.env.NEXT_PUBLIC_BAKE_PRINT === "1";
    // Allocate a fresh detached canvas so StrictMode/remount cleanup losing an
    // earlier context never permanently poisons the overlay's DOM <canvas>.
    const glCanvas = document.createElement("canvas");
    const adapter = probe(glCanvas);
    if (!adapter?.gl) return;
    const { gl, renderer } = adapter;
    const onLost = (event: Event) => {
        if (signal.aborted) return;
        event.preventDefault();
        demote("Print mode turned off (graphics context lost)");
    };
    glCanvas.addEventListener("webglcontextlost", onLost, { signal });
    const lose = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
    signal.addEventListener("abort", lose, { once: true });
    const image = new Image();
    image.src = paper.src;
    const tile = await Promise.race([
        image.decode().then(() => image.naturalWidth === 512 && image.naturalHeight === 1024 ? image : undefined)
            .catch(() => undefined),
        new Promise<undefined>(resolve => setTimeout(resolve, 1500)),
    ]);
    if (signal.aborted) return;
    const gpu = new PrintGL(gl, tile);
    signal.removeEventListener("abort", lose);
    signal.addEventListener("abort", () => { gpu.dispose(); lose(); }, { once: true });
    const waitTick = () => new Promise<void>(resolve => {
        if (document.documentElement.hasAttribute("data-vt-preparing")) {
            window.setTimeout(resolve, 8);
            return;
        }
        let settled = false;
        const done = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            cancelAnimationFrame(raf);
            resolve();
        };
        const raf = requestAnimationFrame(done);
        const timer = window.setTimeout(done, 24);
    });
    while (!signal.aborted && !gpu.ready()) await waitTick();
    if (signal.aborted) return;
    const printer = new LiveFrame(gpu);
    return {
        kind: "main", renderer, bake: baking ? gpu : undefined,
        draw(frame, target) {
            if (signal.aborted || gl.isContextLost()) return false;
            const start = performance.now();
            try {
                printer.draw(frame, target);
            } catch {
                queueMicrotask(() => demote("Print mode turned off (graphics error)"));
                return false;
            }
            completed(performance.now() - start, !!(frame.atom || frame.figures));
            return !signal.aborted && !gl.isContextLost();
        },
        releaseVideo(video) {
            if (signal.aborted || gl.isContextLost()) return;
            printer.releaseVideo(video);
        },
        trimViewport(vw, vh) {
            if (signal.aborted || gl.isContextLost()) return;
            printer.trimViewport(vw, vh);
        },
        trim() {
            if (signal.aborted || gl.isContextLost()) return;
            printer.trim();
        },
    };
}
