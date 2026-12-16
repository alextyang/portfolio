import { PageMirror, selectionRects } from "./pageMirror";
import type { Layer, PrintGL } from "./printGL";
import { clientRect, positionRect, VideoPlane, type Position } from "./videoPlane";

type Patch = { texture: WebGLTexture; rect: DOMRect; dirty: DOMRect[] };
type Floating = Patch & { mode: Position; z: number };
type Stats = { mirrorMs: number; tilesPainted: number; bytesUploaded: number };
const BAND = 512;
const pad = (r: DOMRect, px: number) => new DOMRect(r.x - px, r.y - px, r.width + 2 * px, r.height + 2 * px);
const changed = (a: DOMRect, b: DOMRect) =>
    a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height;

function intersect(a: DOMRect, b: DOMRect) {
    const x = Math.max(a.left, b.left), y = Math.max(a.top, b.top);
    const w = Math.min(a.right, b.right) - x, h = Math.min(a.bottom, b.bottom) - y;
    return w > 0 && h > 0 ? new DOMRect(x, y, w, h) : null;
}

// Coalesce nearby edits, but never turn two distant selections into a
// viewport-sized upload.
function mark(tile: Patch, rect: DOMRect) {
    let box = intersect(tile.rect, rect);
    if (!box) return;
    for (let i = tile.dirty.length - 1; i >= 0; i--) {
        const other = tile.dirty[i];
        if (!intersect(pad(box, 2), other)) continue;
        const x = Math.min(box.x, other.x), y = Math.min(box.y, other.y);
        box = new DOMRect(x, y, Math.max(box.right, other.right) - x, Math.max(box.bottom, other.bottom) - y);
        tile.dirty.splice(i, 1);
    }
    tile.dirty.push(box);
}

export class PrintLayers {
    private readonly mirror: PageMirror;
    private readonly bands = new Map<number, Patch>();
    private readonly floating = new Map<Element, Floating>();
    private readonly videos = new Map<HTMLVideoElement, VideoPlane>();
    private readonly bounds = new WeakMap<Element, DOMRect>();
    private readonly targets = new Set<Element>();
    private owners = new WeakMap<Element, Element>();
    private selected: DOMRect[] = [];
    private width = 0;
    private height = 0;
    private dpr = 1;
    private bottom = 0;
    private rescan = true;
    private firstView = true;

    constructor(private gpu: PrintGL, private wake: () => void) {
        this.mirror = new PageMirror(this.invalidate);
    }

    invalidate = (element: Element) => {
        if (!element.isConnected || element.hasAttribute("data-page-print-overlay")) return;
        this.targets.add(element);
        this.wake();
    };

    layout = () => {
        this.rescan = true;
        this.wake();
    };

    selection = () => {
        const next = selectionRects().map(r => new DOMRect(r.x + scrollX, r.y + scrollY, r.width, r.height));
        for (const rect of [...this.selected, ...next]) this.damage(pad(rect, 2));
        this.selected = next;
        this.wake();
    };

    private damage(rect: DOMRect) {
        for (const tile of this.bands.values()) mark(tile, rect);
    }

    private patch(rect: DOMRect): Patch {
        const texture = this.gpu.texture();
        this.gpu.allocate(texture, Math.ceil(rect.width * this.dpr), Math.ceil(rect.height * this.dpr));
        return { texture, rect, dirty: [rect] };
    }

    private measure(element: Element, force: boolean) {
        const owner = this.owners.get(element);
        const layer = owner && this.floating.get(owner);
        if (layer) {
            if (force) mark(layer, layer.rect);
            return;
        }
        const old = this.bounds.get(element);
        const rect = positionRect(element, "document");
        if (old && !force && old.x === rect.x && old.y === rect.y && old.width === rect.width &&
            old.height > this.height && rect.height > this.height && old.height !== rect.height) {
            // A lazy image can lengthen the entire article. Its children are
            // measured separately; don't upload every band of an unchanged wrapper.
            const edge = Math.min(old.bottom, rect.bottom);
            this.damage(pad(new DOMRect(rect.x, edge, rect.width, Math.abs(old.height - rect.height)), 8));
            this.bounds.set(element, rect);
        } else if (force || !old || changed(old, rect)) {
            const inset = element.hasAttribute("data-print-src") ? 26 : 5;
            if (old) this.damage(pad(old, inset));
            this.damage(pad(rect, inset));
            this.bounds.set(element, rect);
        }
    }

    // Index positioning on layout changes, never on a scroll. Keep ordinary
    // page content in document space. Lift portal tooltips above moving media.
    private inspect() {
        this.mirror.syncFrames(document.body);
        this.bottom = document.documentElement.scrollHeight;
        const roots = this.mirror.separate;
        roots.clear();
        this.owners = new WeakMap();
        for (const element of document.body.querySelectorAll("*")) {
            if (element.matches("script, style, source, canvas, noscript, [data-page-print-overlay]")) continue;
            const style = getComputedStyle(element);
            const parent = element.parentElement && this.owners.get(element.parentElement);
            if (parent) this.owners.set(element, parent);
            else if (style.position === "fixed" || style.position === "sticky" || element.getAttribute("role") === "tooltip") {
                const mode = style.position === "fixed" || style.position === "sticky" ? style.position : "document";
                const box = positionRect(element, mode);
                if (box.width && box.height) {
                    roots.add(element);
                    this.owners.set(element, element);
                    const prior = this.floating.get(element);
                    const z = parseInt(style.zIndex) || 0;
                    if (!prior || changed(prior.rect, box) || prior.mode !== mode) {
                        if (prior) this.gpu.release(prior.texture);
                        this.floating.set(element, { ...this.patch(box), mode, z });
                    } else prior.z = z;
                }
            }
            this.measure(element, false);
            if (element instanceof HTMLVideoElement && !this.videos.has(element)) {
                this.videos.set(element, new VideoPlane(element, this.gpu, this.wake));
            }
        }
        for (const [root, layer] of this.floating) {
            if (!roots.has(root)) {
                this.gpu.release(layer.texture);
                this.floating.delete(root);
            }
        }
        for (const [source, video] of this.videos) {
            if (!source.isConnected) {
                video.dispose();
                this.videos.delete(source);
            }
        }
        this.rescan = false;
    }

    private repaint(tile: Patch, root: Element, mode: Position, stats: Stats) {
        if (!tile.dirty.length) return;
        const t = performance.now();
        const dpr = this.dpr;
        const client = clientRect(root, tile.rect, mode);
        for (const dirty of tile.dirty) {
            const x = Math.floor((dirty.x - tile.rect.x) * dpr);
            const y = Math.floor((dirty.y - tile.rect.y) * dpr);
            const w = Math.ceil((dirty.right - tile.rect.x) * dpr) - x;
            const h = Math.ceil((dirty.bottom - tile.rect.y) * dpr) - y;
            const canvas = this.mirror.paint({
                left: client.left + x / dpr, top: client.top + y / dpr,
                width: w / dpr, height: h / dpr, dpr,
            }, root);
            stats.bytesUploaded += this.gpu.patch(tile.texture, x, y, canvas);
        }
        tile.dirty.length = 0;
        stats.tilesPainted++;
        stats.mirrorMs += performance.now() - t;
    }

    private addBand(top: number, stats: Stats) {
        const tile = this.patch(new DOMRect(0, top, this.width, BAND));
        this.bands.set(top, tile);
        this.repaint(tile, document.body, "document", stats);
    }

    private missing(margin: number) {
        const first = Math.floor(Math.max(0, scrollY - margin) / BAND) * BAND;
        const end = Math.min(this.bottom, scrollY + this.height + margin);
        for (let top = first; top < end; top += BAND) {
            if (!this.bands.has(top)) return top;
        }
    }

    // Run in a separate idle task, one band at a time. A large scroll jump
    // prioritizes the visible gap over either of the prefetch margins.
    warm(stats: Stats) {
        if (this.firstView) return false;
        const visible = this.missing(0);
        const top = visible ?? this.missing(this.height);
        if (top === undefined) return false;
        this.addBand(top, stats);
        if (visible !== undefined) this.wake();
        return true;
    }

    resize(width: number, height: number, dpr: number) {
        this.width = width;
        this.height = height;
        this.dpr = dpr;
        this.gpu.resize(width, height, dpr);
        this.reset();
    }

    reset() {
        for (const band of this.bands.values()) this.gpu.release(band.texture);
        for (const layer of this.floating.values()) this.gpu.release(layer.texture);
        this.bands.clear();
        this.floating.clear();
        this.targets.clear();
        this.firstView = true;
        this.rescan = true;
    }

    render(stats: Stats, animations: Set<Element>) {
        for (const element of animations) this.targets.add(element);
        const indexing = this.rescan || this.targets.size;
        if (indexing) {
            const t = performance.now();
            if (this.rescan) this.inspect();
            for (const target of this.targets) {
                if (!target.isConnected) continue;
                if (target === document.body) {
                    for (const band of this.bands.values()) mark(band, band.rect);
                } else {
                    const layer = this.floating.get(target);
                    if (layer) {
                        const box = positionRect(target, layer.mode);
                        if (box.width && box.height && changed(layer.rect, box)) {
                            this.gpu.release(layer.texture);
                            Object.assign(layer, this.patch(box));
                        }
                    }
                    this.measure(target, true);
                }
            }
            this.targets.clear();
            for (const [source, video] of this.videos) {
                const owner = this.owners.get(source);
                const layer = owner && this.floating.get(owner);
                video.measure(layer?.mode ?? "document", layer?.z ?? 0);
            }
            stats.mirrorMs += performance.now() - t;
        }

        if (this.firstView) {
            this.firstView = false;
            let top;
            while ((top = this.missing(0)) !== undefined) this.addBand(top, stats);
        }
        const layers: (Layer & { z: number })[] = [];
        for (const [top, band] of this.bands) {
            if (top + BAND < scrollY - this.height * 2 || top > scrollY + this.height * 3) {
                this.gpu.release(band.texture);
                this.bands.delete(top);
                continue;
            }
            this.repaint(band, document.body, "document", stats);
            if (top + BAND > scrollY - 4 && top < scrollY + this.height + 4) {
                layers.push({ z: 0, texture: band.texture, rect: clientRect(document.body, band.rect, "document") });
            }
        }
        for (const [root, layer] of this.floating) {
            this.repaint(layer, root, layer.mode, stats);
            layers.push({ z: layer.z, texture: layer.texture, rect: clientRect(root, layer.rect, layer.mode) });
        }
        for (const video of this.videos.values()) {
            const layer = video.draw(stats);
            if (layer) layers.push({ ...layer, z: video.z });
        }
        layers.sort((a, b) => a.z - b.z);
        this.gpu.draw(layers, scrollX, scrollY);
    }

    dispose() {
        this.reset();
        for (const video of this.videos.values()) video.dispose();
        this.mirror.dispose();
    }
}
