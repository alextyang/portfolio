import { paper, linear, srgb } from "./inkTables";
import { presentationVideo } from "./presentationVideo";
import caseFiles from "./caseVideoSizes.json";

type Recording = { w: number; h: number; sha256: string; rgb?: boolean };
const files: Record<string, Record<string, Recording>> = caseFiles;
// A single, small lookup at startup, independent of the media rectangles.
// Match the GL decode and its 75% amplitude, not the blank page's speckle.
const decoded = new WeakMap<HTMLImageElement, HTMLCanvasElement>();
function paperTile(atlas: HTMLImageElement) {
    const cached = decoded.get(atlas);
    if (cached) return cached;
    const tile = document.createElement("canvas");
    tile.width = tile.height = atlas.naturalWidth;
    const ctx = tile.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(atlas, 0, 0);
    const pixels = ctx.getImageData(0, 0, tile.width, tile.height);
    const lut = Array.from({ length: 256 }, (_, byte) =>
        paper.map(c => srgb(linear(c) * (1 + 0.75 * (byte / 255 - 0.5) / 8))));
    for (let i = 0; i < pixels.data.length; i += 4) {
        const c = lut[pixels.data[i]];
        pixels.data[i] = c[0];
        pixels.data[i+1] = c[1];
        pixels.data[i+2] = c[2];
    }
    ctx.putImageData(pixels, 0, 0);
    decoded.set(atlas, tile);
    return tile;
}

function position(frame: HTMLElement, box: DOMRect, radius: number, grid = 2) {
    const x = Math.round(box.x * grid) / grid, y = Math.round(box.y * grid) / grid;
    Object.assign(frame.style, {
        left: Math.floor(x) + "px", top: Math.floor(y) + "px",
        transform: "translate(" + (x - Math.floor(x)) + "px," + (y - Math.floor(y)) + "px)",
        width: Math.round(box.width * 2) / 2 + "px",
        height: Math.round(box.height * 2) / 2 + "px", borderRadius: radius + "px",
        backgroundPosition: -x + "px " + -y + "px",
    });
}

type Still = { frame: HTMLElement; src: string; ink: HTMLImageElement };
type Motion = { frame: HTMLElement; file: Recording; player: ReturnType<typeof presentationVideo> };

export class NativeMedia {
    private readonly stills = new Map<HTMLImageElement, Still>();
    private readonly motion = new Map<HTMLVideoElement, Motion>();
    // One policy switch. Hardware retains source cadence and exact live ink.
    private readonly preprinted = document.documentElement.dataset.printGl === "software";
    private paperReady = false;

    constructor(private host: HTMLElement, private atlas: HTMLImageElement, private wake: () => void) {}

    private frame(src: string) {
        if (!this.paperReady) {
            this.host.style.setProperty("--media-paper", "url(" + paperTile(this.atlas).toDataURL() + ")");
            this.paperReady = true;
        }
        const frame = document.createElement("div");
        frame.dataset.printPlate = src;
        this.host.append(frame);
        return frame;
    }

    still(source: HTMLImageElement, ink: HTMLImageElement, box: DOMRect, radius: number) {
        if (source.closest(".case-carousel-slide")?.getAnimations().some(a => a.playState === "running")) return false;
        const src = source.dataset.figureSrc!;
        let item = this.stills.get(source);
        if (!item || item.ink !== ink) {
            item?.frame.remove();
            const frame = this.frame(src);
            const image = ink.cloneNode(false) as HTMLImageElement;
            image.style.width = ink.naturalWidth + "px";
            image.style.height = ink.naturalHeight + "px";
            frame.append(image);
            item = { frame, src, ink };
            this.stills.set(source, item);
        }
        position(item.frame, box, radius);
        return true;
    }

    // A carousel, segmented control or inspector can remove or repurpose a
    // source without ever repainting its old band. Retire that plate now.
    index(bounds: WeakMap<Element, DOMRect>) {
        for (const [source, item] of this.stills) {
            const rect = bounds.get(source);
            const style = getComputedStyle(source);
            const inset = parseFloat(style.borderLeftWidth);
            const w = rect ? rect.width - 2 * inset : 0;
            const h = rect ? rect.height - 2 * inset : 0;
            if (!source.isConnected || !rect || source.dataset.figureSrc !== item.src ||
                style.objectFit !== "fill" || Math.round(w * 2) !== item.ink.naturalWidth ||
                Math.abs(h * 2 - item.ink.naturalHeight) > 1) {
                item.frame.remove();
                this.stills.delete(source);
            } else {
                position(item.frame, new DOMRect(rect.x + inset, rect.y + inset, w, h), parseFloat(style.borderTopLeftRadius));
            }
        }
        for (const [source, item] of this.motion) {
            if (!source.isConnected || !bounds.has(source)) this.stop(source, item);
        }
    }

    movie(source: HTMLVideoElement, box?: DOMRect) {
        if (!this.preprinted || !box || !source.matches(".case-video video")) return false;
        const src = source.getAttribute("src") ?? "";
        const file = files[src]?.[Math.round(box.width * 2)];
        let item = this.motion.get(source);
        const usable = file && box.bottom >= scrollY - 240 && box.top <= scrollY + innerHeight + 240 &&
            Math.abs(file.h - box.height * 2) <= 3 &&
            !source.closest(".case-carousel-slide")?.getAnimations().some(a => a.playState === "running");
        if (item && (!usable || item.file !== file)) {
            this.stop(source, item);
            item = undefined;
        }
        if (!usable) return false;
        if (!item) {
            const frame = this.frame(src);
            frame.style.visibility = "hidden";
            const player = presentationVideo(source, "https://assets.alexya.ng/about/case-print-" + file.sha256 + ".mp4",
                visible => {
                    if ((frame.style.visibility === "hidden") === visible) {
                        frame.style.visibility = visible ? "" : "hidden";
                        this.wake();
                    }
                }, video => video.videoWidth === file.w && video.videoHeight === file.h &&
                    Math.abs(video.duration - source.duration) < 0.06);
            player.video.width = file.w;
            player.video.height = file.h;
            const tint = document.createElement("div");
            if (file.rgb) tint.dataset.rgb = "";
            tint.append(player.video);
            frame.append(tint);
            item = { frame, file, player };
            this.motion.set(source, item);
        }
        position(item.frame, box, parseFloat(getComputedStyle(source).borderTopLeftRadius), devicePixelRatio);
        return item.frame.style.visibility !== "hidden";
    }

    // The history hold is a single frozen canvas. Reconstruct the visible
    // interiors at their last published positions, never from the incoming
    // document. Use the screen ramp for this temporary copy (canvas SVG
    // filters are not portable); do not read back any video pixels.
    snapshot(ctx: CanvasRenderingContext2D, y: number) {
        if (!this.paperReady) return;
        const pattern = ctx.createPattern(paperTile(this.atlas), "repeat");
        if (!pattern) return;
        pattern.setTransform(new DOMMatrix().scale(0.5));
        for (const item of [...this.stills.values(), ...this.motion.values()]) {
            const style = item.frame.style;
            const left = -parseFloat(style.backgroundPositionX), top = -parseFloat(style.backgroundPositionY);
            const w = parseFloat(style.width), h = parseFloat(style.height);
            if (style.visibility === "hidden" || top + h <= y || top >= y + innerHeight) continue;
            const src = "ink" in item ? item.ink : item.player.video;
            if (src instanceof HTMLVideoElement && src.readyState < 2) continue;
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(left, top, w, h, parseFloat(style.borderRadius));
            ctx.clip();
            ctx.drawImage(src, left, top, w, h);
            if ("ink" in item || !item.file.rgb) {
                ctx.globalCompositeOperation = "screen";
                ctx.fillStyle = "rgb(48,60,145)";
                ctx.fillRect(left, top, w, h);
            }
            ctx.globalCompositeOperation = "multiply";
            ctx.fillStyle = pattern;
            ctx.fillRect(left, top, w, h);
            ctx.restore();
        }
    }

    private stop(source: HTMLVideoElement, item: Motion) {
        item.player.dispose();
        item.frame.remove();
        this.motion.delete(source);
    }

    dispose() {
        if (this.paperReady) this.host.style.removeProperty("--media-paper");
        for (const { frame } of this.stills.values()) frame.remove();
        for (const [source, item] of this.motion) this.stop(source, item);
    }
}
