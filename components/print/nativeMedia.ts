import { presentationVideo } from "./presentationVideo";
import caseFiles from "./caseVideoSizes.json";

type Recording = { w: number; h: number; sha256: string; rgb?: boolean };
const files: Record<string, Record<string, Recording>> = caseFiles;
const lastPosition = new WeakMap<HTMLElement, string>();
function position(frame: HTMLElement, box: DOMRect, radius: number, grid = 2) {
    const x = Math.round(box.x * grid) / grid, y = Math.round(box.y * grid) / grid;
    const width = Math.round(box.width * grid) / grid, height = Math.round(box.height * grid) / grid;
    const key = `${x},${y},${width},${height},${radius}`;
    if (lastPosition.get(frame) === key) return;
    lastPosition.set(frame, key);
    Object.assign(frame.style, {
        left: Math.floor(x) + "px", top: Math.floor(y) + "px",
        transform: "translate(" + (x - Math.floor(x)) + "px," + (y - Math.floor(y)) + "px)",
        width: width + "px",
        height: height + "px", borderRadius: radius + "px",
        // WebKit does not clip a composited <video> to an ancestor's
        // border-radius; a clip path rounds every plate on every engine.
        clipPath: "inset(0 round " + radius + "px)",
        backgroundPosition: -x + "px " + -y + "px",
    });
}

type Still = { frame: HTMLElement; src: string; ink: HTMLImageElement };
type Motion = { frame: HTMLElement; file: Recording; radius: number; player: ReturnType<typeof presentationVideo> };

export class NativeMedia {
    private readonly stills = new Map<HTMLImageElement, Still>();
    private readonly motion = new Map<HTMLVideoElement, Motion>();
    private readonly halftoned = new Set<HTMLElement>();
    // One policy switch. Hardware retains source cadence and exact live ink.
    constructor(private host: HTMLElement, private wake: () => void, private preprinted: boolean) {}

    private ensureHalftone(wrapper: HTMLElement) {
        if (this.halftoned.has(wrapper)) return;
        for (const layer of ["burn", "clamp-low", "dodge", "clamp-high"] as const) {
            if (wrapper.querySelector(`[data-print-video-halftone="${layer}"]`)) continue;
            const el = document.createElement("div");
            el.dataset.printVideoHalftone = layer;
            el.setAttribute("aria-hidden", "true");
            wrapper.append(el);
        }
        this.halftoned.add(wrapper);
    }

    private clearHalftone(wrapper: HTMLElement) {
        for (const el of wrapper.querySelectorAll("[data-print-video-halftone]")) el.remove();
        this.halftoned.delete(wrapper);
    }

    hasStill(source: HTMLImageElement) { return this.stills.has(source); }
    stillFrame(source: HTMLImageElement) { return this.stills.get(source)?.frame; }

    private frame(src: string) {
        const frame = document.createElement("div");
        frame.dataset.printPlate = src;
        if (document.documentElement.hasAttribute("data-vt-preparing")) frame.dataset.inkInstant = "1";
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
            image.style.width = "100%";
            image.style.height = "100%";
            frame.append(image);
            item = { frame, src, ink };
            this.stills.set(source, item);
        }
        position(item.frame, box, radius);
        return true;
    }

    // A carousel, segmented control or inspector can remove or repurpose a
    // source without another paint. Retire that plate now.
    index(bounds: WeakMap<Element, DOMRect>) {
        // Batch all computed-style reads before DOM writes to avoid interleaved layout flushes.
        const measured = Array.from(this.stills, ([source, item]) => {
            const rect = bounds.get(source);
            const style = getComputedStyle(source);
            return {
                source, item, rect,
                inset: parseFloat(style.borderLeftWidth),
                objectFit: style.objectFit,
                // The plate covers the content box: its corner is the keyline's inner radius.
                radius: Math.max(0, parseFloat(style.borderTopLeftRadius) - parseFloat(style.borderLeftWidth)),
            };
        });
        const motionRadii = new Map<HTMLVideoElement, number>();
        for (const [source] of this.motion) {
            if (source.isConnected && bounds.has(source)) {
                motionRadii.set(source, parseFloat(getComputedStyle(source).borderTopLeftRadius));
            }
        }
        for (const { source, item, rect, inset, objectFit, radius } of measured) {
            const w = rect ? rect.width - 2 * inset : 0;
            const h = rect ? rect.height - 2 * inset : 0;
            const aspectDelta = w > 0 && h > 0 && item.ink.naturalHeight
                ? Math.abs((item.ink.naturalWidth / item.ink.naturalHeight) - (w / h))
                : 1;
            if (!source.isConnected || !rect || source.dataset.figureSrc !== item.src ||
                objectFit !== "fill" || aspectDelta > 0.05) {
                item.frame.remove();
                this.stills.delete(source);
            } else {
                position(item.frame, new DOMRect(rect.x + inset, rect.y + inset, w, h), radius);
            }
        }
        for (const [source, item] of this.motion) {
            const radius = motionRadii.get(source);
            if (radius === undefined) this.stop(source, item);
            else item.radius = radius;
        }
        for (const wrapper of this.halftoned) {
            if (!wrapper.isConnected || wrapper.hasAttribute("data-ink-only")) {
                this.clearHalftone(wrapper);
            }
        }
    }

    movie(source: HTMLVideoElement, box?: DOMRect) {
        if (!this.preprinted || !box || !source.matches(".case-video video")) return false;
        const inkOnly = !!source.closest("[data-ink-only]");
        const wrapper = source.closest<HTMLElement>(".case-video-colour");
        if (wrapper) {
            const px = -box.x + "px";
            const py = -box.y + "px";
            if (wrapper.style.getPropertyValue("--paper-x") !== px) wrapper.style.setProperty("--paper-x", px);
            if (wrapper.style.getPropertyValue("--paper-y") !== py) wrapper.style.setProperty("--paper-y", py);
            if (!inkOnly) this.ensureHalftone(wrapper);
            else if (this.halftoned.has(wrapper)) this.clearHalftone(wrapper);
        }
        // In software/baked mode, only ink-only recordings mount a prebaked
        // plate <video>. Colour case videos keep a single native <video> with
        // plate-matched halftone dodge/burn, blue-ink, and paper layers so two
        // decoders can never ghost.
        if (!inkOnly) {
            const existing = this.motion.get(source);
            if (existing) this.stop(source, existing);
            return false;
        }
        const src = source.getAttribute("src") ?? "";
        const map = files[src];
        const targetW = Math.round(box.width * 2);
        const widths = map ? Object.keys(map).map(Number).sort((a, b) => a - b) : [];
        const picked = widths.find(w => w >= targetW) ?? widths[widths.length - 1];
        const file = picked !== undefined ? map[String(picked)] : undefined;
        let item = this.motion.get(source);
        const aspectDelta = file && box.height > 0 ? Math.abs((file.w / file.h) - (box.width / box.height)) : 1;
        // Give a matched AVC print one viewport to reach its first frame.
        // Until validated the original remains visible with CSS ink tint.
        const usable = !!file && box.bottom >= scrollY - innerHeight && box.top <= scrollY + 2 * innerHeight &&
            aspectDelta <= 0.06 &&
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
                        source.toggleAttribute("data-video-ink", visible);
                        this.wake();
                    }
                }, video => video.videoWidth === file.w && video.videoHeight === file.h &&
                    (!Number.isFinite(source.duration) || Math.abs(video.duration - source.duration) < 0.15));
            player.video.width = file.w;
            player.video.height = file.h;
            const tint = document.createElement("div");
            if (file.rgb) tint.dataset.rgb = "";
            tint.append(player.video);
            frame.append(tint);
            const radius = parseFloat(getComputedStyle(source).borderTopLeftRadius);
            item = { frame, file, radius, player };
            this.motion.set(source, item);
        }
        position(item.frame, box, item.radius, devicePixelRatio);
        return item.frame.style.visibility !== "hidden";
    }

    private stop(source: HTMLVideoElement, item: Motion) {
        source.removeAttribute("data-video-ink");
        item.player.dispose();
        item.frame.remove();
        this.motion.delete(source);
    }

    dispose() {
        for (const { frame } of this.stills.values()) frame.remove();
        for (const [source, item] of this.motion) this.stop(source, item);
        for (const wrapper of this.halftoned) this.clearHalftone(wrapper);
        for (const wrapper of document.querySelectorAll<HTMLElement>(".case-video-colour")) {
            wrapper.style.removeProperty("--paper-x");
            wrapper.style.removeProperty("--paper-y");
        }
    }
}
