export type Stats = {
    mirrorMs: number;
    tilesPainted: number;
    bytesUploaded: number;
    bandsPrinted: number;
    livePrinted: number;
};

export const RASTER = 2;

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
