import { timed } from "./printTiming";
import { LiveFrame, type Frame, type Request, type Reply } from "./liveFrame";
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
export async function openPrinter(canvas: HTMLCanvasElement, signal: AbortSignal,
    completed: Completion, demote: () => void): Promise<Printer | undefined> {
    const baking = process.env.NEXT_PUBLIC_BAKE_PRINT === "1";
    const override = baking ? null : printOverride();
    if (override === "cpu" || override === "proof" || override === "off") return;
    if (!baking && override !== "gpu-main" && typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" &&
        typeof createImageBitmap === "function") {
        const result = await workerPrinter(signal, completed, demote).catch(() => null);
        // null = worker unavailable; undefined = software, never retry.
        if (result !== null || signal.aborted) return result ?? undefined;
    }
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

function workerPrinter(signal: AbortSignal, completed: Completion, demote: () => void) {
    return new Promise<Printer | null | undefined>(resolve => {
        const worker = new Worker(new URL("./livePrint.worker.ts", import.meta.url));
        const generation = new WeakMap<HTMLCanvasElement, number>();
        const pending = new Map<number, {
            target: HTMLCanvasElement; gen: number; isolated: boolean; finish: (ok: boolean) => void;
        }>();
        let next = 0, ready = false, stopped = false;
        const deadline = window.setTimeout(() => stop(null), 4000);
        function stop(result?: null) {
            if (stopped) return;
            stopped = true;
            clearTimeout(deadline);
            worker.terminate();
            for (const job of pending.values()) job.finish(false);
            pending.clear();
            resolve(result);
        }
        const fail = () => ready ? demote() : stop(null);
        signal.addEventListener("abort", () => stop(), { once: true });
        worker.onerror = worker.onmessageerror = fail;
        worker.onmessage = timed("handoff", ({ data }: MessageEvent<Reply>) => {
            if ("status" in data) {
                if (data.status === "software") return stop();
                if (data.status !== "ready") return fail();
                clearTimeout(deadline);
                ready = true;
                resolve({ kind: "worker", renderer: data.renderer ?? "", draw });
                return;
            }
            const { bitmap, id, ms } = data;
            const job = pending.get(id);
            pending.delete(id);
            let presented = false;
            try {
                if (!job || stopped) return;
                const { target, gen } = job;
                completed(ms, job.isolated);
                if (stopped || generation.get(target) !== gen ||
                    bitmap.width !== target.width || bitmap.height !== target.height) return;
                const output = target.getContext("bitmaprenderer");
                if (output) output.transferFromImageBitmap(bitmap);
                else {
                    const ctx = target.getContext("2d")!;
                    ctx.globalCompositeOperation = "copy";
                    ctx.drawImage(bitmap, 0, 0);
                }
                presented = true;
            } catch { fail(); }
            finally { bitmap.close(); job?.finish(presented); }
        });
        worker.postMessage({ init: true, url: paper.src } satisfies Request);

        async function draw(frame: Frame, target: HTMLCanvasElement) {
            if (stopped) return false;
            const gen = (generation.get(target) ?? 0) + 1;
            generation.set(target, gen);
            // Capture every source before yielding: PageMirror reuses its scratch canvas.
            const captures = await Promise.allSettled(frame.layers.map(layer =>
                createImageBitmap(layer.source, { premultiplyAlpha: "premultiply" })));
            const transfer: ImageBitmap[] = [];
            const layers = captures.flatMap((item, i) => {
                if (item.status === "rejected") return [];
                transfer.push(item.value);
                return [{ ...frame.layers[i], source: item.value }];
            });
            const superseded = generation.get(target) !== gen;
            if (stopped || superseded || layers.length !== frame.layers.length) {
                transfer.forEach(image => image.close());
                // A transient createImageBitmap failure (e.g. while a video
                // buffers, seeks, or resizes) must skip the frame, not demote
                // a healthy hardware GPU permanently to software mode.
                return false;
            }
            return new Promise<boolean>(finish => {
                const id = ++next;
                pending.set(id, { target, gen, isolated: !!(frame.atom || frame.figures), finish });
                try {
                    worker.postMessage({ id, frame: { ...frame, layers } } satisfies Request, transfer);
                } catch {
                    transfer.forEach(image => image.close());
                    fail();
                }
            });
        }
    });
}
