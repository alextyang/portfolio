import type { PageMirror } from "./pageMirror";
import type { PrintGL } from "./printGL";

// The source includes whitespace around the box for outside list markers,
// rules, descenders and the reconstruction kernel. Coordinates stay local for
// the offline bake; live prints pass docOrigin so screen phase and paper film
// align across elements in document space.
export function mirrorAtom(el: HTMLElement, mirror: PageMirror, box = el.getBoundingClientRect(),
    origin?: { x: number; y: number }) {
    const { left, top, width, height } = box;
    const gutter = el.matches("ul,ol") ? 28 : 4;
    const w = Math.round((width + gutter + 4) * 2);
    const h = Math.round((height + 8) * 2);
    const ox = origin ? origin.x : 0;
    const oy = origin ? origin.y : 0;
    const rect = new DOMRect(ox, oy, w / 2, h / 2);
    const src = mirror.paint({ left: left - gutter, top: top - 4, width: w / 2, height: h / 2, dpr: 2 }, el);
    return { rect, src, w, h };
}

// The offline baker intentionally stays synchronous.
export function printAtom(el: HTMLElement, mirror: PageMirror, gpu: PrintGL, box = el.getBoundingClientRect()) {
    const { rect, src, w, h } = mirrorAtom(el, mirror, box);
    const texture = gpu.texture();
    const ink = document.createElement("canvas");
    ink.width = w;
    ink.height = h;
    try {
        gpu.allocate(texture, w, h);
        gpu.patch(texture, 0, 0, src);
        gpu.draw([{ texture, rect }], rect, 2, ink, { atom: true });
        return ink;
    } finally {
        gpu.release(texture);
    }
}
