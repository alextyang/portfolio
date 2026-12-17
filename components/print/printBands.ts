export type Stats = {
    mirrorMs: number;
    tilesPainted: number;
    bytesUploaded: number;
    bandsPrinted: number;
    livePrinted: number;
};

const BAND = 512;
// Bound a large live movie's composite and output dimensions. Static page
// content is entirely native; no page-height band cache or scroll overscan.
const VISIBLE_BYTES = 640 * 1024 * 1024;
const HALO = 12;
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
