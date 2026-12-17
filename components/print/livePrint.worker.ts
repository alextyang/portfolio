import { LiveFrame, type Request, type Reply } from "./liveFrame";
import { PrintGL, probe } from "./printGL";

function send(message: Reply) {
    self.postMessage(message, { transfer: "bitmap" in message ? [message.bitmap] : [] });
}

async function atlas(url: string) {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) return;
    const image = await createImageBitmap(await response.blob());
    if (image.width === 512 && image.height === 1024) return image;
    image.close();
}

// A comparison has two differently sized visible surfaces. Alternating the
// GL drawing buffer size every draw forces a synchronous GPU drain on Metal.
// Allocate the second lane lazily, and never retain a context per video.
let paper: Promise<ImageBitmap | undefined> | undefined;
async function open(url?: string) {
    const surface = new OffscreenCanvas(1, 1);
    if (!surface.transferToImageBitmap) throw Error("Bitmap transfer unavailable");
    const adapter = probe(surface);
    if (!adapter) throw Error("Offscreen WebGL unavailable");
    const { renderer, gl } = adapter;
    if (!gl) {
        send({ status: url ? "software" : "lost", renderer });
        return;
    }
    surface.addEventListener("webglcontextlost", () => send({ status: "lost" }));
    if (url) paper = atlas(url).catch(() => undefined);
    const gpu = new PrintGL(gl, await paper);
    while (!gl.isContextLost() && !gpu.ready()) await new Promise(resolve => setTimeout(resolve, 8));
    if (gl.isContextLost()) { send({ status: "lost" }); return; }
    if (url) send({ status: "ready", renderer });
    return { surface, printer: new LiveFrame(gpu) };
}

const lanes: ReturnType<typeof open>[] = [];
self.onmessage = async ({ data }: MessageEvent<Request>) => {
    if ("init" in data) {
        try { await (lanes[0] = open(data.url)); }
        catch { send({ status: "unavailable" }); }
        return;
    }
    const { id, frame } = data;
    try {
        const lane = await (lanes[frame.lane === 1 ? 1 : 0] ??= open());
        if (!lane) return;
        const start = performance.now();
        lane.printer.draw(frame, null);
        const bitmap = lane.surface.transferToImageBitmap();
        send({ id, bitmap, ms: performance.now() - start });
    } catch {
        send({ status: "lost" });
    } finally {
        for (const layer of frame.layers) layer.source.close();
    }
};
