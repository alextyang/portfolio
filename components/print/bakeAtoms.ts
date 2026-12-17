import { printAtom } from "./atomPrinter";
import { inkKey } from "./inkKey";
import { PageMirror } from "./pageMirror";
import type { PrintGL } from "./printGL";

// Build-only. Print the real markup, not screenshots or a duplicate layout.
// A line fragment gets its own small viewport into the anchor, never a
// rectangle spanning the text on either side of a wrapped link.
export function installBaker(gpu: PrintGL) {
    const mirror = new PageMirror(() => {});
    document.documentElement.dataset.bakeInk = "";
    async function capture(el: HTMLElement, box: DOMRect) {
        let ink = printAtom(el, mirror, gpu, box);
        if (await mirror.imagesReady()) ink = printAtom(el, mirror, gpu, box);
        const png = ink.toDataURL().split(",")[1];
        if (!png) throw Error("Empty print: " + el.dataset.ink);
        return png;
    }
    Object.assign(window, {
        async bakeAtoms(state: string) {
            await document.fonts.ready;
            const atoms = [];
            const seen = new Set<string>();
            for (const el of document.querySelectorAll<HTMLElement>("[data-ink]")) {
                const key = el.dataset.ink!;
                const box = el.getBoundingClientRect();
                if (!box.width || !box.height || el.closest(".pointer-events-none.opacity-0") || seen.has(key)) continue;
                seen.add(key);
                const text = inkKey(el.textContent ?? "");
                const slide = el.closest(".case-carousel-slide")?.getAttribute("data-slide");
                if (!state || el.closest("[data-ink-action], .mantine-SegmentedControl-label")) {
                    if (el.matches("[data-print-poster]")) await el.querySelector("img")!.decode();
                    atoms.push({ key, box: [box.width, box.height], text, slide, png: await capture(el, box) });
                }
                if (!state) continue;
                const links = el.querySelectorAll<HTMLElement>("a, .cursor-pointer");
                for (const [index, link] of links.entries()) {
                    const rects = [...link.getClientRects()].filter(r => r.width && r.height);
                    for (const [line, rect] of rects.entries()) {
                        atoms.push({
                            key, text, link: index, line, box: [rect.width, rect.height],
                            png: await capture(link, rect),
                        });
                    }
                }
            }
            return atoms;
        },
    });
}
