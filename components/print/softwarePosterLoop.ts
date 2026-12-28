import type { GenreGlobeFrameController } from "../content/genreGlobe";
import campfireLoop from "./campfire-print-loop.webp";
import emotionLoop from "./emotion-print-loop.webp";

const SIZE = 300;
const COLUMNS = 6;
const FRAMES = 24;
const INTERVAL = 125;

// The atlas is already the transparent print proof: playback is one 2D draw per frame.
export function createSoftwarePosterLoop(
    el: HTMLElement,
    kind: "campfire" | "emotion",
    onFrame: (canvas: HTMLCanvasElement, meta: { version: number }) => void,
    onLost: () => void,
): GenreGlobeFrameController {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext("2d");
    let image: HTMLImageElement | null = new Image();
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let disposed = false, loaded = false, visible = false;
    let timer = 0, elapsed = 0, lastTick = 0, version = 0, drawn = -1;
    const active = () => !disposed && loaded && visible && !document.hidden && !motion.matches;
    const draw = () => {
        if (!active() || !ctx || !image) return;
        const frame = Math.floor(elapsed / INTERVAL) % FRAMES;
        if (frame === drawn) return;
        ctx.clearRect(0, 0, SIZE, SIZE);
        ctx.drawImage(image, (frame % COLUMNS) * SIZE, Math.floor(frame / COLUMNS) * SIZE, SIZE, SIZE, 0, 0, SIZE, SIZE);
        drawn = frame;
        onFrame(canvas, { version: ++version });
    };
    const tick = () => {
        timer = 0;
        if (!active()) return;
        const now = performance.now();
        elapsed += now - lastTick;
        lastTick = now;
        draw();
        timer = window.setTimeout(tick, INTERVAL);
    };
    const sync = () => {
        window.clearTimeout(timer);
        timer = 0;
        if (!active()) return;
        draw();
        lastTick = performance.now();
        timer = window.setTimeout(tick, INTERVAL);
    };
    const observer = new IntersectionObserver(entries => {
        visible = entries[entries.length - 1].isIntersecting;
        sync();
    });
    observer.observe(el);
    document.addEventListener("visibilitychange", sync);
    motion.addEventListener("change", sync);
    image.onload = () => { loaded = true; sync(); };
    image.onerror = () => { if (!disposed) onLost(); };
    image.src = (kind === "campfire" ? campfireLoop : emotionLoop).src;
    return {
        attachElement: () => {},
        dispose: () => {
            disposed = true;
            window.clearTimeout(timer);
            observer.disconnect();
            document.removeEventListener("visibilitychange", sync);
            motion.removeEventListener("change", sync);
            if (image) {
                image.onload = image.onerror = null;
                image.removeAttribute("src");
                image = null;
            }
            canvas.width = canvas.height = 0;
        },
    };
}
