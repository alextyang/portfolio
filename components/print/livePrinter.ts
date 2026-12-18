import { LiveFrame, type Frame } from "./liveFrame";
import { PrintGL, probe } from "./printGL";
import { printOverride } from "./printMode";
import paper from "./paper.webp";

type Completion = (ms: number, isolated: boolean) => void;
export type Printer = {
    kind: "worker" | "main";
    renderer: string;
    draw(frame: Frame, target: HTMLCanvasElement): Promise<boolean>;
    bake?: PrintGL;
};

// The engine owns one abort signal for the lifetime of hardware printing.
// Losing it (including during initialization) closes every pending surface.
// Default to the unified zero-WebGL primary path; opt-in GPU shaders
// (?print=gpu or ?print=gpu-main, or during offline ink baking) run on the
// faster main-thread WebGL path (the OffscreenCanvas worker is retired).
export async function openPrinter(canvas: HTMLCanvasElement, signal: AbortSignal,
    completed: Completion, demote: () => void): Promise<Printer | undefined> {
    const baking = process.env.NEXT_PUBLIC_BAKE_PRINT === "1";
    const override = baking ? null : printOverride();
    if (!baking && override !== "gpu" && override !== "gpu-main") return;
    const adapter = probe(canvas);
    if (!adapter?.gl) return;
    const { gl, renderer } = adapter;
    canvas.addEventListener("webglcontextlost", demote, { signal });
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
    while (!signal.aborted && !gpu.ready()) await new Promise(requestAnimationFrame);
    if (signal.aborted) return;
    const printer = new LiveFrame(gpu);
    return {
        kind: "main", renderer, bake: baking ? gpu : undefined,
        async draw(frame, target) {
            if (signal.aborted) return false;
            const start = performance.now();
            try { printer.draw(frame, target); }
            catch { queueMicrotask(demote); return false; }
            completed(performance.now() - start, !!(frame.atom || frame.figures));
            return !signal.aborted;
        },
    };
}
