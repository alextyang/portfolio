import { presentationVideo } from "./presentationVideo";
import caseFiles from "./caseVideoSizes.json";

type Recording = { w: number; h: number; sha256: string; rgb?: boolean };
const files: Record<string, Record<string, Recording>> = caseFiles;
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
    constructor(private host: HTMLElement, private wake: () => void, private preprinted: boolean) {}

    private frame(src: string) {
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
    // source without another paint. Retire that plate now.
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
        // Give a matched AVC print one viewport to reach its first frame.
        // Until validated the original remains visible as a tinted proof.
        const usable = file && box.bottom >= scrollY - innerHeight && box.top <= scrollY + 2 * innerHeight &&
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
                        source.toggleAttribute("data-video-ink", visible);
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

    private stop(source: HTMLVideoElement, item: Motion) {
        source.removeAttribute("data-video-ink");
        item.player.dispose();
        item.frame.remove();
        this.motion.delete(source);
    }

    dispose() {
        for (const { frame } of this.stills.values()) frame.remove();
        for (const [source, item] of this.motion) this.stop(source, item);
    }
}
