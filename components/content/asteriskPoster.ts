import type * as THREE from "three";
import type { PosterGlyphTextureSource } from "./posterGlyphCanvasHost";

const SIZE = 510;
const ROWS = [[], [6, 10], [6, 10], [1, 4, 6, 10, 12, 15], [1, 5, 6, 10, 11, 15], [2, 14], [4, 12], [5, 11], [5, 11], [4, 12], [2, 14], [1, 5, 6, 10, 11, 15], [1, 4, 6, 10, 12, 15], [6, 10], [6, 10], []];
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
type Tone = "light" | "dark" | "print";

export function drawAsteriskPoster(ctx: CanvasRenderingContext2D, seam = 8, tone: Tone = "light") {
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.imageSmoothingEnabled = false;
    if (tone !== "print") {
        ctx.fillStyle = tone === "dark" ? "#000000" : "#ffffff";
        ctx.fillRect(0, 0, SIZE, SIZE);
    }
    for (let row = 0; row < 16; row++) {
        const ranges = ROWS[row];
        for (let range = 0; range < ranges.length; range += 2) {
            for (let y = 34 + row * 7; y < 34 + (row + 1) * 7; y++) {
                for (let x = 29 + ranges[range] * 7; x < 29 + ranges[range + 1] * 7; x++) {
                    const right = ((x - 29) / 7 - seam) / 3 + .5 > (BAYER4[(y & 3) * 4 + (x & 3)] + .5) / 16;
                    ctx.fillStyle = tone === "print" ? (right ? "#969696" : "#151514") : (right ? "#6fb7ff" : "#ff7a59");
                    ctx.fillRect(x * 3, y * 3, 3, 3);
                }
            }
        }
    }
}

export function createAsteriskController(options?: { three?: typeof THREE }) {
    if (typeof document === "undefined") return null;
    const tones: Tone[] = ["light", "dark", "print"];
    const canvases = tones.map(() => Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE }));
    const contexts = canvases.map(canvas => canvas.getContext("2d"));
    if (contexts.some(ctx => !ctx)) return null;
    const textures = canvases.map(canvas => {
        if (!options?.three) return null;
        const three = options.three;
        const texture = new three.CanvasTexture(canvas);
        texture.colorSpace = three.SRGBColorSpace;
        texture.minFilter = texture.magFilter = three.NearestFilter;
        texture.generateMipmaps = false;
        return texture;
    });
    const listeners = new Set<() => void>();
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let disposed = false, visible = false;
    let version = 0, timer = 0, elapsed = 0, lastTick = 0;
    let from = 8, target = 8, seam = 8, nextMove = 2400, moveStart = -Infinity;
    let observer: IntersectionObserver | null = null;
    const draw = () => {
        contexts.forEach((ctx, i) => drawAsteriskPoster(ctx!, seam, tones[i]));
        textures.forEach(texture => { if (texture) texture.needsUpdate = true; });
        version++;
        listeners.forEach(wake => wake());
    };
    const active = () => !disposed && visible && !document.hidden && !motion.matches && listeners.size > 0;
    const tick = () => {
        timer = 0;
        if (!active()) return;
        const now = performance.now();
        elapsed += now - lastTick;
        lastTick = now;
        if (elapsed >= nextMove) {
            from = seam;
            // Uniformly choose from the legal intervals without a retry loop.
            const low = Math.max(0, from - 1.5 - 5), high = Math.max(0, 11 - from - 1.5);
            const pick = Math.random() * (low + high);
            target = pick < low ? 5 + pick : from + 1.5 + pick - low;
            moveStart = elapsed;
            nextMove = elapsed + 2400;
        }
        const t = Math.min(1, (elapsed - moveStart) / 1100);
        const next = from + (target - from) * (t * t * (3 - 2 * t));
        if (next !== seam) { seam = next; draw(); }
        timer = window.setTimeout(tick, elapsed < moveStart + 1100 ? 1000 / 16 : Math.max(1, nextMove - elapsed));
    };
    const sync = () => {
        window.clearTimeout(timer);
        timer = 0;
        if (motion.matches && seam !== 8) { seam = from = target = 8; elapsed = 0; nextMove = 2400; moveStart = -Infinity; draw(); }
        if (active()) { lastTick = performance.now(); timer = window.setTimeout(tick, 1000 / 16); }
    };
    draw();
    document.addEventListener("visibilitychange", sync);
    motion.addEventListener("change", sync);
    const source = (index: number): PosterGlyphTextureSource => ({
        getTexture: () => disposed ? null : textures[index],
        getVersion: () => version,
        subscribeWake: wake => { listeners.add(wake); wake(); sync(); return () => { listeners.delete(wake); sync(); }; },
        onFrameConsumed: () => {},
    });
    return {
        lightSource: source(0), darkSource: source(1), printSource: source(2),
        frameCanvas: canvases[2],
        attachElement: (el: Element | null) => {
            observer?.disconnect();
            visible = false;
            if (el) {
                const box = el.getBoundingClientRect();
                visible = box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
                observer = new IntersectionObserver(entries => { visible = entries[entries.length - 1].isIntersecting; sync(); });
                observer.observe(el);
            }
            sync();
        },
        dispose: () => {
            disposed = true;
            window.clearTimeout(timer);
            observer?.disconnect();
            document.removeEventListener("visibilitychange", sync);
            motion.removeEventListener("change", sync);
            listeners.clear();
            textures.forEach(texture => texture?.dispose());
            canvases.forEach(canvas => { canvas.width = canvas.height = 0; });
        },
    };
}
