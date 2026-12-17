import type { PageMirror } from "./pageMirror";
import type { Layer, MediaBox, PrintGL } from "./printGL";

export type Stats = {
    mirrorMs: number;
    tilesPainted: number;
    bytesUploaded: number;
    bandsPrinted: number;
    livePrinted: number;
};

const BAND = 512;
// Print this far past both viewport edges. Mobile toolbars float over the page
// and change innerHeight as they collapse, so the viewport alone leaves raw
// page showing beneath them.
export const REACH = 240;
export const SCROLL_BUDGET = 8; // ms, one strip at most per animation frame
const HALO = 12; // raster pixels of source read past each band edge
const CACHE_BYTES = 192 * 1024 * 1024; // bands kept, including the idle margin
const VISIBLE_BYTES = 640 * 1024 * 1024; // bands on screen, never dropped

type Band = {
    top: number;
    texture: WebGLTexture;
    canvas: HTMLCanvasElement;
    rows: number;
    dirty?: DOMRect;
    uploaded?: { area: DOMRect; figures: MediaBox[]; ms: number };
};

// The print always rasterises at two pixels per CSS pixel, whatever the
// display. That ties the halftone cell (one raster px) to 0.5 CSS px, so text
// prints exactly as legibly on a 1x screen as on a Retina one; the browser
// scales the canvases down to CSS size. Only a screen so large that the
// visible bands alone exceed VISIBLE_BYTES lowers it. Everything else is
// budgeted by band count (CACHE_BYTES) instead. Count both the mirror texture
// and the printed surface.
export const RASTER = 2;

export function rasterScale(width: number, height: number) {
    let rows = BAND * RASTER;
    const visible = Math.ceil(height / BAND) + 1;
    while (rows > 1 && visible * bandBytes(width, rows) > VISIBLE_BYTES) rows--;
    return rows / BAND;
}

function bandBytes(width: number, rows: number, gutter = HALO) {
    return Math.round(width * rows / BAND) * (rows + gutter) * 8;
}

export function intersect(a: DOMRect, b: DOMRect) {
    const x = Math.max(a.left, b.left), y = Math.max(a.top, b.top);
    const w = Math.min(a.right, b.right) - x, h = Math.min(a.bottom, b.bottom) - y;
    return w > 0 && h > 0 ? new DOMRect(x, y, w, h) : null;
}

export function pad(r: DOMRect, px: number) {
    return new DOMRect(r.x - px, r.y - px, r.width + 2 * px, r.height + 2 * px);
}

export function place(canvas: HTMLCanvasElement, rect: DOMRect, dpr: number, fixed = false) {
    const w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    canvas.style.position = fixed ? "fixed" : "absolute";
    canvas.style.left = rect.x + "px";
    canvas.style.top = rect.y + "px";
    canvas.style.width = rect.width + "px";
    canvas.style.height = rect.height + "px";
}

export class PrintBands {
    private readonly bands = new Map<number, Band>();
    private readonly capacity: number;
    private readonly rows: number;
    private readonly width: number;
    private readonly gutterCss: number;
    private readonly gutter: number;
    private first = true;
    private stripRows = 512;
    bottom = 0;

    constructor(
        private host: HTMLElement, private mirror: PageMirror, private gpu: PrintGL,
        width: number, private height: number, private dpr: number, private foreground: boolean,
    ) {
        this.rows = BAND * dpr;
        this.width = Math.round(width * dpr) / dpr;
        this.gutter = HALO;
        this.gutterCss = this.gutter / dpr;
        this.capacity = Math.floor(CACHE_BYTES / bandBytes(width, this.rows, this.gutter));
    }

    damage(rect: DOMRect) {
        // Content changes invalidate the whole image. Keep the old damage crop
        // (and thus plate phase on its keyline); only source reads need the extra gutter.
        const area = pad(rect, HALO / this.dpr);
        for (const band of this.bands.values()) {
            let box = intersect(area, new DOMRect(0, band.top, this.width, BAND));
            if (!box) continue;
            band.uploaded = undefined;
            if (band.rows !== this.rows) {
                // A band still warming prints its unfilled rows from the current
                // DOM anyway; repaint only the filled rows that changed. Resetting
                // it instead never finishes beside a playing video's controls.
                const filled = band.top + band.rows / this.dpr;
                if (box.top >= filled) continue;
                box = new DOMRect(box.x, box.y, box.width, Math.min(box.bottom, filled) - box.y);
            }
            const prior = band.dirty;
            if (!prior) band.dirty = box;
            else {
                const x = Math.min(prior.x, box.x), y = Math.min(prior.y, box.y);
                band.dirty = new DOMRect(x, y, Math.max(prior.right, box.right) - x, Math.max(prior.bottom, box.bottom) - y);
            }
        }
    }

    private create(top: number): Band {
        const texture = this.gpu.texture();
        const canvas = document.createElement("canvas");
        canvas.dataset.printBand = String(top);
        place(canvas, new DOMRect(0, top, this.width, BAND), this.dpr);
        this.gpu.allocate(texture, canvas.width, this.rows + 2 * this.gutter);
        const band = { top, texture, canvas, rows: 0 };
        this.bands.set(top, band);
        return band;
    }

    private drop(band: Band) {
        this.bands.delete(band.top);
        this.gpu.release(band.texture);
        band.canvas.remove();
        band.canvas.width = 0;
    }

    private paint(band: Band, area: DOMRect, stats: Stats, until = Infinity) {
        const t = performance.now(), d = this.dpr;
        const x = Math.floor(area.x * d + 1e-6), y = Math.floor((area.y - band.top) * d + 1e-6);
        const right = Math.ceil(area.right * d - 1e-6), end = Math.ceil((area.bottom - band.top) * d - 1e-6);
        const ready = band.uploaded?.area;
        let figures: MediaBox[];
        if (band.uploaded && ready && ready.x === area.x && ready.y === area.y &&
            ready.width === area.width && ready.height === area.height) {
            figures = band.uploaded.figures;
        } else {
            figures = [];
            const from = Math.max(0, x - this.gutter), to = Math.min(band.canvas.width, right + this.gutter);
            const canvas = this.mirror.paint({
                left: from / d - scrollX, top: band.top + (y - this.gutter) / d - scrollY,
                width: (to - from) / d, height: (end - y + 2 * this.gutter) / d, dpr: d,
            }, document.body, figures);
            stats.bytesUploaded += this.gpu.patch(band.texture, from, y, canvas);
            stats.mirrorMs += performance.now() - t;
            stats.tilesPainted++;
            // Upload is atomic. If it consumed most of the slice, keep the
            // texture, not the shared scratch canvas, and print next frame.
            if (performance.now() >= until - 2) {
                band.uploaded = { area, figures, ms: performance.now() - t };
                return false;
            }
        }
        band.uploaded = undefined;
        const source = new DOMRect(0, band.top - this.gutterCss, this.width, BAND + 2 * this.gutterCss);
        const crop = new DOMRect(x / d, band.top + y / d, (right - x) / d, (end - y) / d);
        stats.bytesUploaded += this.gpu.draw([{ texture: band.texture, rect: source }], crop, d, band.canvas, { x, y, figures, foreground: this.foreground });
        stats.bandsPrinted++;
        return true;
    }

    private fill(band: Band, stats: Stats, rows: number, until = Infinity) {
        const count = Math.min(this.rows - band.rows, rows);
        const area = new DOMRect(0, band.top + band.rows / this.dpr, this.width, count / this.dpr);
        if (!this.paint(band, area, stats, until)) return;
        band.rows += count;
        // Never publish a half-painted (or still black) canvas.
        if (band.rows === this.rows) this.host.append(band.canvas);
    }

    // Visible gaps first, then alternate equally distant bands above/below.
    // Prune before allocation, including any partially warmed bands.
    private wanted(margin: number, direction = 0) {
        const bottom = scrollY + (direction ? innerHeight : this.height);
        const first = Math.floor(Math.max(0, scrollY - REACH) / BAND) * BAND;
        const end = Math.ceil((bottom + REACH) / BAND) * BAND;
        const wanted = new Set<number>();
        const add = (y: number) => {
            if (y >= 0 && y < this.bottom && wanted.size < this.capacity) wanted.add(y);
        };
        // Bands in view are never budgeted away; only the idle margin is.
        for (let y = first; y < end; y += BAND) if (y >= 0 && y < this.bottom) wanted.add(y);
        // Keep the idle margin cached while moving, but only fill gaps in
        // the window. Scan from the leading edge, with visible gaps first.
        const gaps = direction ? [...wanted].filter(top => this.bands.get(top)?.rows !== this.rows) : undefined;
        if (gaps && !gaps.length) return [];
        for (let i = 0; i < margin; i += BAND) {
            add(end + i);
            add(first - BAND - i);
        }
        for (const band of this.bands.values()) if (!wanted.has(band.top)) this.drop(band);
        if (!gaps) return wanted;
        if (direction > 0) gaps.reverse();
        return [gaps.find(top => top < bottom && top + BAND > scrollY) ?? gaps[0]];
    }

    render(stats: Stats, entering: boolean) {
        // Restoration can move the viewport while the first video frame
        // loads. Complete any newly visible strips before lifting the cover.
        if (this.first || entering) {
            this.first = false;
            for (const top of this.wanted(0)) {
                const band = this.bands.get(top) ?? this.create(top);
                if (band.rows < this.rows) this.fill(band, stats, this.rows);
            }
        }
        for (const band of this.bands.values()) {
            // Keep the last print of offscreen content until idle. Lazy
            // images loading ahead must not punch a hole in a fast scroll.
            const box = band.dirty;
            if (!box || box.bottom <= scrollY - REACH || box.top >= scrollY + this.height + REACH) continue;
            this.paint(band, box, stats);
            band.dirty = undefined;
        }
    }

    warm(stats: Stats, until: number, direction = 0) {
        if (this.first) return;
        if (direction && performance.now() >= until - 2) return "pending";
        const rows = direction ? this.stripRows : Number.isFinite(until) ? 64 : this.rows;
        for (const top of this.wanted(2 * this.height, direction)) {
            const band = this.bands.get(top) ?? this.create(top);
            const start = performance.now();
            if (start >= until - 2) return "pending";
            // Finish a deferred draw at exactly its uploaded size, even when
            // switching between scrolling and idle, or changing strip size.
            const pending = band.uploaded;
            if (band.dirty) {
                const box = band.dirty;
                const h = pending?.area.height ?? Math.min(box.height, rows / this.dpr);
                if (!this.paint(band, new DOMRect(box.x, box.y, box.width, h), stats, until)) return "pending";
                band.dirty = h < box.height ? new DOMRect(box.x, box.y + h, box.width, box.height - h) : undefined;
            } else if (band.rows < this.rows) {
                const count = pending ? Math.round(pending.area.height * this.dpr) : rows;
                this.fill(band, stats, count, until);
                // Prefer stable GL target sizes. Count both halves of a split
                // strip, and amortise the fixed mirror walk over larger strips.
                if (band.uploaded) return "pending";
                if (direction) {
                    const ms = performance.now() - start + (pending?.ms ?? 0);
                    // Tiny strips repeat the same mirror walk and upload wait.
                    // On narrow canvases even half a band is only ~0.5 MP.
                    const minRows = band.canvas.width <= 1024 ? 512 : 256;
                    if (ms > SCROLL_BUDGET) this.stripRows = Math.max(minRows, rows / 2);
                    else if (ms < SCROLL_BUDGET / 2 && count >= rows) this.stripRows = Math.min(1024, rows * 2);
                }
            } else continue;
            return band.rows === this.rows ? "published" : "pending";
        }
    }

    // Live foreground/background layers need the original transparent DOM,
    // not a second halftoning of the print. Crop away overlapping gutters.
    sources(): Layer[] {
        const result: Layer[] = [];
        for (const band of this.bands.values()) {
            if (band.rows !== this.rows) continue;
            result.push({
                texture: band.texture, rect: new DOMRect(0, band.top, this.width, BAND),
                crop: [0, this.gutter / (this.rows + 2 * this.gutter), 1, this.rows / (this.rows + 2 * this.gutter)],
            });
        }
        return result;
    }

    dispose() {
        for (const band of this.bands.values()) this.drop(band);
    }
}
