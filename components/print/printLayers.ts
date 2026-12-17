import { NativeMedia } from "./nativeMedia";
import { MediaColour } from "./mediaColour";
import { PrintedIntro } from "./printedIntro";
import { PageMirror, selectionRects } from "./pageMirror";
import { intersect, pad, place, PrintBands, type Stats } from "./printBands";
import type { Layer, MediaBox, PrintGL } from "./printGL";
import { clientRect, positionRect, VideoPlane, type Position } from "./videoPlane";

type Floating = { texture?: WebGLTexture; rect: DOMRect; dirty: boolean; mode: Position; z: number };
type Region = { rect: DOMRect; fixed: boolean; video?: MediaBox };

const changed = (a: DOMRect, b: DOMRect) =>
    a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height;

export class PrintLayers {
    private readonly mirror: PageMirror;
    private readonly bands: PrintBands;
    private readonly intro?: PrintedIntro;
    private readonly live: HTMLCanvasElement[] = [];
    private readonly visibility: IntersectionObserver;
    private readonly floating = new Map<Element, Floating>();
    private readonly software = document.documentElement.dataset.printGl === "software";
    private readonly posters = new Map<HTMLVideoElement, { canvas: HTMLCanvasElement; src: string; time: number }>();
    private readonly videos = new Map<HTMLVideoElement, VideoPlane>();
    private readonly bounds = new WeakMap<Element, DOMRect>();
    private readonly targets = new Set<Element>();
    private owners = new WeakMap<Element, Element>();
    private selected: DOMRect[] = [];
    private rescan = true;
    private colour?: MediaColour;
    private readonly native?: NativeMedia;
    private readonly foreground = !!document.querySelector('[data-print-movie="visible"]');
    private followsViewport = false;

    constructor(
        private gpu: PrintGL, private wake: () => void, private host: HTMLElement,
        width: number, private height: number, private dpr: number,
    ) {
        if (gpu.atlas && dpr === 2) {
            this.native = new NativeMedia(host, gpu.atlas, wake);
        }
        this.mirror = new PageMirror(this.invalidate, this.native);
        if (this.foreground) this.intro = new PrintedIntro(host, gpu, this.mirror, dpr);
        this.bands = new PrintBands(host, this.mirror, gpu, width, height, dpr, this.foreground);
        // Off-screen video stops requesting decoder callbacks. Wake once on
        // entry/exit instead of polling every video on every scroll event.
        this.visibility = new IntersectionObserver(wake);
    }

    scroll() {
        this.colour?.scroll();
        if (this.followsViewport) this.wake();
    }

    warm(stats: Stats, until: number, direction = 0) {
        const work = this.bands.warm(stats, until, direction);
        // Unpublished strips are not inputs to the live composite.
        if (work === "published" && this.live.length) this.wake();
        return !!work;
    }

    invalidate = (element: Element) => {
        if (!element.isConnected || this.host.contains(element)) return;
        this.targets.add(element);
        this.wake();
    };

    layout = () => {
        this.rescan = true;
        this.wake();
    };

    selection = () => {
        const next = selectionRects().map(r => new DOMRect(r.x + scrollX, r.y + scrollY, r.width, r.height));
        for (const rect of [...this.selected, ...next]) this.bands.damage(pad(rect, 2));
        for (const layer of this.floating.values()) layer.dirty = true;
        this.selected = next;
        this.wake();
    };

    private measure(element: Element, force: boolean) {
        const owner = this.owners.get(element);
        const layer = owner && this.floating.get(owner);
        if (layer) {
            if (force) layer.dirty = true;
            return;
        }
        const old = this.bounds.get(element);
        const rect = positionRect(element, "document");
        // display:none elements have a zero client rect. Adding scrollY to
        // that rect on a lazy-load rescan must not damage the viewport edge.
        if (!rect.width && !rect.height) {
            if (old) this.bands.damage(pad(old, 5));
            this.bounds.delete(element);
            return;
        }
        // PageMirror reports nested changes on the embedding frame. Its
        // contents are clipped to the box; damage adds the filter halo and
        // intersects it with each cached band. Moves still need both boxes.
        if (force && element instanceof HTMLIFrameElement && old && !changed(old, rect)) {
            this.bands.damage(rect);
            return;
        }
        if (old && !force && old.x === rect.x && old.y === rect.y && old.width === rect.width &&
            old.height > this.height && rect.height > this.height && old.height !== rect.height) {
            // A lazy image can lengthen the entire article. Its children are
            // measured separately; don't upload every band of an unchanged wrapper.
            const edge = Math.min(old.bottom, rect.bottom);
            this.bands.damage(pad(new DOMRect(rect.x, edge, rect.width, Math.abs(old.height - rect.height)), 8));
            this.bounds.set(element, rect);
        } else if (force || !old || changed(old, rect)) {
            const inset = element.hasAttribute("data-print-src") ? 26 : 5;
            if (old) this.bands.damage(pad(old, inset));
            this.bands.damage(pad(rect, inset));
            this.bounds.set(element, rect);
        }
    }

    // Index positioning on layout changes, never on a scroll. Keep ordinary
    // page content in document space. Lift portal tooltips above moving media.
    private inspect() {
        this.mirror.syncFrames(document.body);
        this.bands.bottom = document.documentElement.scrollHeight;
        // Include the intro's overflow clip and the whole line that reflows
        // with the rotating phrase, not just each animated word.
        // Only the native movie uses separate static word surfaces.
        const intro = !this.foreground && document.querySelector('[data-slot="writing-text"]')?.closest("p")?.parentElement;
        const roots = this.mirror.separate;
        roots.clear();
        this.owners = new WeakMap();
        for (const element of document.body.querySelectorAll("*")) {
            if (this.host.contains(element) || element.matches("script, style, source, canvas, noscript, [data-print-colour], [data-print-colour] *")) continue;
            if (element.closest("[data-print-movie]")) continue;
            const style = getComputedStyle(element);
            const parent = element.parentElement && this.owners.get(element.parentElement);
            if (parent) this.owners.set(element, parent);
            else if (element === intro || style.position === "fixed" || style.position === "sticky" || element.getAttribute("role") === "tooltip") {
                const mode = style.position === "fixed" || style.position === "sticky" ? style.position : "document";
                const box = positionRect(element, mode);
                if (box.width && box.height) {
                    roots.add(element);
                    this.visibility.observe(element);
                    this.owners.set(element, element);
                    const prior = this.floating.get(element);
                    const z = parseInt(style.zIndex) || 0;
                    if (!prior || changed(prior.rect, box) || prior.mode !== mode) {
                        if (prior?.texture) this.gpu.release(prior.texture);
                        this.floating.set(element, { rect: box, dirty: true, mode, z });
                    } else prior.z = z;
                }
            }
            this.measure(element, false);
            if (element instanceof HTMLVideoElement && !this.videos.has(element)) {
                this.visibility.observe(element);
                this.videos.set(element, new VideoPlane(element, this.gpu, this.wake));
            }
        }
        for (const [root, layer] of this.floating) {
            if (!roots.has(root)) {
                if (layer.texture) this.gpu.release(layer.texture);
                this.visibility.unobserve(root);
                this.floating.delete(root);
            }
        }
        for (const [source, video] of this.videos) {
            if (!source.isConnected) {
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

    private repaint(layer: Floating, root: Element, stats: Stats) {
        if (!layer.dirty && layer.texture) return layer.texture;
        const t = performance.now(), dpr = this.dpr;
        if (!layer.texture) {
            layer.texture = this.gpu.texture();
            this.gpu.allocate(layer.texture, Math.ceil(layer.rect.width * dpr), Math.ceil(layer.rect.height * dpr));
        }
        const client = clientRect(root, layer.rect, layer.mode);
        const canvas = this.mirror.paint({
            left: client.left, top: client.top,
            width: Math.ceil(layer.rect.width * dpr) / dpr,
            height: Math.ceil(layer.rect.height * dpr) / dpr, dpr,
        }, root);
        stats.bytesUploaded += this.gpu.patch(layer.texture, 0, 0, canvas);
        stats.tilesPainted++;
        stats.mirrorMs += performance.now() - t;
        layer.dirty = false;
        return layer.texture;
    }

    render(stats: Stats, animations: Set<Element>, entering: boolean) {
        for (const element of animations) this.targets.add(element);
        const indexing = this.rescan || this.targets.size;
        if (indexing) {
            const t = performance.now();
            if (this.rescan) this.inspect();
            for (const target of this.targets) {
                if (!target.isConnected) continue;
                if (target === document.body) {
                    this.bands.damage(new DOMRect(0, 0, innerWidth, this.bands.bottom));
                } else {
                    const layer = this.floating.get(target);
                    if (layer) {
                        const box = positionRect(target, layer.mode);
                        if (box.width && box.height && changed(layer.rect, box)) {
                            if (layer.texture) this.gpu.release(layer.texture);
                            layer.texture = undefined;
                            layer.rect = box;
                        }
                    }
                    this.measure(target, true);
                }
            }
            this.targets.clear();
            this.intro?.sync(stats);
            for (const [source, video] of this.videos) {
                const owner = this.owners.get(source);
                const layer = owner && this.floating.get(owner);
                video.measure(layer?.mode ?? "document", layer?.z ?? 0);
            }
            stats.mirrorMs += performance.now() - t;
        }

        this.bands.render(stats, entering);
        if (this.floating.size || this.videos.size || this.live.length) return this.renderLive(stats);
        return false;
    }

    snapshot(ctx: CanvasRenderingContext2D, x: number, y: number) {
        ctx.save();
        ctx.scale(this.dpr, this.dpr);
        ctx.translate(-x, -y);
        this.native?.snapshot(ctx, y);
        const paper = getComputedStyle(document.documentElement).getPropertyValue("--print-paper");
        for (const video of this.videos.keys()) {
            const box = this.bounds.get(video);
            if (!box || box.bottom <= y || box.top >= y + innerHeight || video.readyState < 2 ||
                !video.matches(".case-video video")) continue;
            const style = getComputedStyle(video);
            if (!Number(style.opacity)) continue;
            const layer = document.createElement("canvas");
            layer.width = Math.max(1, Math.ceil(box.width * this.dpr));
            layer.height = Math.max(1, Math.ceil(box.height * this.dpr));
            const lc = layer.getContext("2d")!;
            lc.fillStyle = "white";
            lc.fillRect(0, 0, layer.width, layer.height);
            lc.drawImage(video, 0, 0, layer.width, layer.height);
            lc.globalCompositeOperation = "multiply";
            lc.fillStyle = paper;
            lc.fillRect(0, 0, layer.width, layer.height);
            ctx.save();
            ctx.globalAlpha = Number(style.opacity);
            ctx.beginPath();
            ctx.roundRect(box.x, box.y, box.width, box.height, parseFloat(style.borderTopLeftRadius) || 0);
            ctx.clip();
            ctx.drawImage(layer, box.x, box.y, box.width, box.height);
            ctx.restore();
        }
        ctx.restore();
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

    // The panel's backdrop-filter, which the DOM mirror cannot paint: blur the
    // video behind it, at the radius the stylesheet asks for, with the panel's
    // rounded corners, clipping and current opacity. The panel's own tint is
    // still printed from the mirror above this layer.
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
            if (regions.some(r => !changed(r.rect, region))) return;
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
        for (const [root, layer] of this.floating) {
            const rect = clientRect(root, layer.rect, layer.mode);
            if (!intersect(rect, viewport)) continue;
            // The About player has a white full-screen backing even when
            // paused/hidden. It is already the composite pass clear colour.
            if (layer.z < 0 && root.querySelector("video") && getComputedStyle(root).backgroundColor === "rgb(255, 255, 255)") continue;
            add({ rect, texture: this.repaint(layer, root, stats) }, layer.z, layer.mode);
        }
        const behind: (Layer & { z: number })[] = [];
        for (const [source, video] of this.videos) {
            const bounds = this.bounds.get(source);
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
            const owner = this.owners.get(source);
            const mode = owner && this.floating.get(owner)?.mode;
            add(layer, video.z, mode ?? "document", source);
            if (!source.matches(".case-video video")) behind.push(inputs[inputs.length - 1]);
        }
        const glass = fullVideo >= 0 && behind.length ? this.frost(behind, stats) : undefined;
        if (glass) inputs.push(glass);
        this.followsViewport = regions.some(r => r.fixed);
        if (regions.length) {
            // Preserve translucent backgrounds, negative-z video and portal
            // ordering. Each output includes intersecting planes only.
            inputs.unshift(...this.bands.sources().map(layer => ({ ...layer, z: 0 })));
            inputs.sort((a, b) => a.z - b.z);
        }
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
        this.colour?.dispose();
        this.visibility.disconnect();
        this.native?.dispose();
        this.intro?.dispose();
        this.bands.dispose();
        for (const layer of this.floating.values()) if (layer.texture) this.gpu.release(layer.texture);
        for (const canvas of this.live) canvas.remove();
        for (const { canvas } of this.posters.values()) canvas.remove();
        for (const video of this.videos.values()) video.dispose();
        this.mirror.dispose();
    }
}
