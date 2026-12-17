import { NativeMedia } from "./nativeMedia";
import { MediaColour } from "./mediaColour";
import { PageMirror } from "./pageMirror";
import { printAtom } from "./atomPrinter";
import { intersect, pad, place, type Stats } from "./printBands";
import type { Layer, MediaBox, PrintGL } from "./printGL";
import { positionRect, VideoPlane, type Position } from "./videoPlane";

type Region = { rect: DOMRect; fixed: boolean; video?: MediaBox };

export class PrintLayers {
    private readonly mirror: PageMirror;
    private readonly live: HTMLCanvasElement[] = [];
    private readonly visibility: IntersectionObserver;
    private readonly software = document.documentElement.dataset.printGl === "software";
    private readonly posters = new Map<HTMLVideoElement, { canvas: HTMLCanvasElement; src: string; time: number }>();
    private readonly videos = new Map<HTMLVideoElement, VideoPlane>();
    private readonly bounds = new WeakMap<Element, DOMRect>();
    private readonly stills = new Map<HTMLImageElement, HTMLCanvasElement | null>();
    private readonly dirty = new Set<HTMLImageElement>();
    private white?: WebGLTexture;
    private rescan = true;
    private colour?: MediaColour;
    private readonly native?: NativeMedia;
    private readonly pending = new Set<HTMLElement>();
    private disposed = false;

    constructor(private gpu: PrintGL, private wake: () => void, private host: HTMLElement, private dpr: number) {
        if (gpu.atlas && dpr === 2) this.native = new NativeMedia(host, wake);
        this.mirror = new PageMirror(this.invalidate, this.native);
        this.visibility = new IntersectionObserver(changes => {
            for (const { target, isIntersecting } of changes) {
                if (target instanceof HTMLImageElement && isIntersecting) this.dirty.add(target);
            }
            this.wake();
        }, { rootMargin: "100% 0px" });
    }

    scroll() {
        this.colour?.scroll();
        if (this.videos.size) this.wake();
    }

    invalidate = (element: Element) => {
        if (!element.isConnected || this.host.contains(element)) return;
        if (element instanceof HTMLImageElement && element.hasAttribute("data-print-figure")) this.dirty.add(element);
        this.wake();
    };

    layout = () => {
        this.rescan = true;
        this.wake();
    };

    // Print only a failed geometry check, never its parent or neighbours.
    // The source remains visible until every SVG and the final ink decode.
    private async mismatch(el: HTMLElement) {
        if (this.software || this.pending.has(el) || !el.isConnected) return;
        this.pending.add(el);
        const { width, height } = el.getBoundingClientRect();
        const content = el.textContent;
        try {
            let ink = printAtom(el, this.mirror, this.gpu);
            if (await this.mirror.imagesReady()) {
                if (this.disposed || !el.isConnected) return;
                ink = printAtom(el, this.mirror, this.gpu);
            }
            const img = new Image();
            img.src = ink.toDataURL();
            await img.decode();
            const now = el.getBoundingClientRect();
            if (!this.disposed && el.isConnected && el.hasAttribute("data-ink-mismatch") &&
                el.textContent === content && now.width === width && now.height === height) {
                el.style.setProperty("--live-ink", "url(" + img.src + ")");
                el.dataset.inkReady = "live";
            }
        } catch { /* Proof is a complete fallback, even on context loss. */ }
        finally {
            this.pending.delete(el);
            if (!this.disposed && el.isConnected && el.textContent !== content) this.wake();
        }
    }

    private inspect() {
        for (const el of document.querySelectorAll<HTMLImageElement | HTMLVideoElement>(
            ".case-image img[data-print-figure], .case-video video, [data-home-page] video")) {
            // Parked slides retain real layout for the native atom picker,
            // but never enter colour selection or live movie composition.
            if (el.closest(".case-carousel-slide.is-inactive, .ink-parked")) {
                this.bounds.delete(el);
                continue;
            }
            const rect = positionRect(el, "document");
            const old = this.bounds.get(el);
            if (rect.width && rect.height) this.bounds.set(el, rect);
            else this.bounds.delete(el);
            if (el instanceof HTMLVideoElement) {
                if (!this.videos.has(el)) {
                    this.visibility.observe(el);
                    this.videos.set(el, new VideoPlane(el, this.gpu, this.wake));
                }
            } else {
                // Carousel plates belong to the transforming DOM, not the
                // absolute overlay. Keep their bounds for colour selection.
                if (el.closest(".case-carousel-slide")) continue;
                if (!this.stills.has(el)) {
                    this.stills.set(el, null);
                    this.visibility.observe(el);
                }
                if (!old || old.width !== rect.width || old.height !== rect.height ||
                    old.x !== rect.x || old.y !== rect.y) this.dirty.add(el);
            }
        }
        for (const [source, canvas] of this.stills) {
            if (!source.isConnected || !this.bounds.has(source)) {
                this.visibility.unobserve(source);
                canvas?.remove();
                this.stills.delete(source);
                this.dirty.delete(source);
            }
        }
        for (const [source, video] of this.videos) {
            if (!source.isConnected || !this.bounds.has(source)) {
                this.dropPoster(source);
                this.visibility.unobserve(source);
                video.dispose();
                this.videos.delete(source);
            }
        }
        if (!this.colour && document.querySelector(".case-body")) this.colour = new MediaColour(this.host);
        this.native?.index(this.bounds);
        this.colour?.index(this.bounds);
        this.rescan = false;
    }

    // The original sharp pass remains for unmatched resting figures only.
    private still(source: HTMLImageElement, stats: Stats) {
        const rect = this.bounds.get(source);
        if (source.closest(".case-carousel-slide")) return;
        if (!rect || rect.bottom < scrollY - innerHeight || rect.top > scrollY + 2 * innerHeight) return;
        const d = this.dpr, figures: MediaBox[] = [];
        const image = this.mirror.paint({
            left: rect.x - scrollX, top: rect.y - scrollY, width: rect.width, height: rect.height, dpr: d,
        }, source, figures);
        const old = this.stills.get(source);
        if (!figures.length) return;
        if (figures[0].native) {
            old?.remove();
            this.stills.set(source, null);
            return;
        }
        const canvas = old ?? document.createElement("canvas");
        canvas.dataset.printStill = "";
        canvas.style.borderRadius = getComputedStyle(source).borderTopLeftRadius;
        place(canvas, rect, d);
        const texture = this.gpu.texture();
        try {
            this.gpu.allocate(texture, image.width, image.height);
            stats.bytesUploaded += this.gpu.patch(texture, 0, 0, image);
            this.gpu.draw([{ texture, rect }], rect, d, canvas, { figures });
            stats.livePrinted++;
            if (!old) this.host.append(canvas);
            this.stills.set(source, canvas);
        } finally {
            this.gpu.release(texture);
        }
    }

    render(stats: Stats) {
        const measuring = this.rescan;
        if (measuring) this.inspect();
        for (const source of this.dirty) this.still(source, stats);
        this.dirty.clear();
        if (!this.software) {
            for (const el of document.querySelectorAll<HTMLElement>("[data-ink-mismatch]:not([data-ink-ready])")) {
                void this.mismatch(el);
            }
        }
        for (const [source, video] of this.videos) {
            const home = !source.matches(".case-video video");
            if (home || measuring) video.measure(home ? "fixed" : "document", home ? -20 : 0);
        }
        if (this.videos.size || this.live.length) this.renderLive(stats);
    }

    private dropPoster(source: HTMLVideoElement) {
        this.posters.get(source)?.canvas.remove();
        this.posters.delete(source);
    }

    // Until the hosted print decodes (or for an unsupported size), keep
    // one sharp frame on software GL. Reuse the same path when hardware
    // playback is paused: scrolling over the frame or repainting controls
    // must not reprint it. A paused seek refreshes it once.
    private poster(source: HTMLVideoElement, plane: VideoPlane, stats: Stats, rect?: DOMRect) {
        if (!rect || rect.bottom <= scrollY || rect.top >= scrollY + innerHeight) {
            this.dropPoster(source);
            return;
        }
        const current = this.posters.get(source);
        if (current && current.src === source.currentSrc &&
            (!source.paused || source.seeking || current.time === source.currentTime) &&
            current.canvas.width === Math.round(rect.width * this.dpr) &&
            current.canvas.height === Math.round(rect.height * this.dpr)) {
            place(current.canvas, rect, this.dpr);
            return;
        }
        this.dropPoster(source);
        const layer = plane.draw(stats, true);
        if (!layer) return;
        const canvas = document.createElement("canvas");
        canvas.dataset.printLive = "poster";
        canvas.style.borderRadius = (layer.radius ?? 0) + "px";
        place(canvas, rect, this.dpr);
        this.gpu.draw([{ ...layer, rect }], rect, this.dpr, canvas, {
            video: { rect, radius: layer.radius ?? 0 },
        });
        plane.suspend();
        this.host.append(canvas);
        this.posters.set(source, { canvas, src: source.currentSrc, time: source.currentTime });
        stats.livePrinted++;
    }

    private frost(behind: (Layer & { z: number })[], stats: Stats) {
        const t = performance.now();
        const element = document.querySelector("[data-print-glass]");
        if (!element) return;
        const style = getComputedStyle(element);
        const sigma = parseFloat(/blur\(([\d.]+)px\)/.exec(style.backdropFilter || "")?.[1] ?? "");
        if (!(sigma > 0)) return;
        const box = element.getBoundingClientRect();
        let { left, top, right, bottom } = new DOMRect(0, 0, innerWidth, innerHeight);
        let opacity = 1;
        for (let node: Element | null = element; node; node = node.parentElement) {
            const s = node === element ? style : getComputedStyle(node);
            opacity *= Number(s.opacity);
            if (node === element || s.display === "contents") continue;
            const rect = node.getBoundingClientRect();
            if (s.overflowX !== "visible") [left, right] = [Math.max(left, rect.left), Math.min(right, rect.right)];
            if (s.overflowY !== "visible") [top, bottom] = [Math.max(top, rect.top), Math.min(bottom, rect.bottom)];
        }
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
        if (opacity <= 0 || right <= left || bottom <= top) return;
        const area = new DOMRect(left + scrollX, top + scrollY, right - left, bottom - top);
        const texture = this.gpu.backdrop(behind, area, sigma);
        stats.mirrorMs += performance.now() - t;
        return {
            texture, rect: area, opacity, z: Math.max(...behind.map(b => b.z)) + 0.5,
            radius: parseFloat(style.borderTopLeftRadius) || 0,
            size: [box.width, box.height] as [number, number],
            window: [(box.left - left) / area.width, (box.top - top) / area.height,
                box.width / area.width, box.height / area.height] as [number, number, number, number],
        };
    }

    private renderLive(stats: Stats) {
        const d = this.dpr;
        const regions: Region[] = [];
        const inputs: (Layer & { z: number })[] = [];
        const viewport = new DOMRect(0, 0, innerWidth, innerHeight);
        let fullVideo = -1;
        const add = (layer: Layer, z: number, mode: Position, video?: HTMLVideoElement) => {
            const box = layer.rect;
            const rect = new DOMRect(box.x + scrollX, box.y + scrollY, box.width, box.height);
            inputs.push({ ...layer, rect, z });
            const fixed = mode !== "document";
            const x = Math.floor(rect.x * d), y = Math.floor(rect.y * d);
            const right = Math.ceil(rect.right * d), bottom = Math.ceil(rect.bottom * d);
            const region = new DOMRect(x / d, y / d, (right - x) / d, (bottom - y) / d);
            // The two crossfading videos occupy one output rectangle.
            if (regions.some(({rect: a}) => a.x === region.x && a.y === region.y &&
                a.width === region.width && a.height === region.height)) return;
            if (video && mode === "fixed" && box.left <= 0 && box.top <= 0 &&
                box.right >= viewport.right && box.bottom >= viewport.bottom) {
                fullVideo = regions.length;
            }
            regions.push({
                fixed, rect: region,
                video: video?.matches(".case-video video") ? {
                    rect, radius: layer.radius ?? 0,
                } : undefined,
            });
        };
        const behind: (Layer & { z: number })[] = [];
        for (const [source, video] of this.videos) {
            const bounds = this.bounds.get(source);
            if (source.closest(".case-carousel-slide")?.getAnimations().some(a => a.playState === "running")) {
                this.dropPoster(source);
                video.suspend();
                continue;
            }
            if (this.native?.movie(source, bounds)) {
                this.dropPoster(source);
                video.suspend();
                continue;
            }
            if ((this.software || source.paused) && source.matches(".case-video video")) {
                this.poster(source, video, stats, bounds);
                continue;
            }
            this.dropPoster(source);
            const layer = video.draw(stats);
            if (!layer) continue;
            const mode = source.matches(".case-video video") ? "document" : "fixed";
            add(layer, video.z, mode, source);
            if (mode === "fixed") behind.push(inputs[inputs.length - 1]);
        }
        const glass = fullVideo >= 0 && behind.length ? this.frost(behind, stats) : undefined;
        if (glass) {
            inputs.push(glass);
            // White tint belongs inside the print pass, after the blur but
            // before the screen. A one-pixel source replaces the old bands.
            if (!this.white) {
                const white = document.createElement("canvas");
                white.width = white.height = 1;
                const ctx = white.getContext("2d")!;
                ctx.fillStyle = "white";
                ctx.fillRect(0, 0, 1, 1);
                this.white = this.gpu.texture();
                this.gpu.allocate(this.white, 1, 1);
                this.gpu.patch(this.white, 0, 0, white);
            }
            inputs.push({ ...glass, texture: this.white, opacity: glass.opacity * 0.8, z: glass.z + 0.1 });
        }
        inputs.sort((a, b) => a.z - b.z);
        this.host.toggleAttribute("data-video-ready", fullVideo >= 0);
        // Each live output is an opaque print of ALL intersecting inputs.
        // A later fixed viewport print completely covers earlier canvases.
        // Keep their animated inputs above, but avoid printing twice and
        // resizing the drawing buffer and both targets twice per video frame.
        let count = 0;
        for (let i = Math.max(0, fullVideo); i < regions.length; i++) {
            const { fixed, rect, video } = regions[i];
            const canvas = this.live[count] ?? document.createElement("canvas");
            if (!this.live[count]) {
                this.live.push(canvas);
                canvas.dataset.printLive = "";
                this.host.append(canvas);
            }
            const position = fixed ? new DOMRect(rect.x - scrollX, rect.y - scrollY, rect.width, rect.height) : rect;
            place(canvas, position, d, fixed);
            const sample = pad(rect, 12 / d);
            this.gpu.draw(inputs.filter(input => intersect(input.rect, sample)), rect, d, canvas, { video });
            stats.livePrinted++;
            count++;
        }
        while (this.live.length > count) this.live.pop()!.remove();
        return fullVideo >= 0;
    }

    dispose() {
        this.disposed = true;
        this.colour?.dispose();
        this.visibility.disconnect();
        this.native?.dispose();
        this.host.removeAttribute("data-video-ready");
        if (this.white) this.gpu.release(this.white);
        for (const canvas of this.live) canvas.remove();
        for (const canvas of this.stills.values()) canvas?.remove();
        for (const { canvas } of this.posters.values()) canvas.remove();
        for (const video of this.videos.values()) video.dispose();
        this.mirror.dispose();
    }
}
