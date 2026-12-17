import { printAtom } from "./atomPrinter";
import { inkKey } from "./inkKey";
import { PageMirror } from "./pageMirror";
import type { PrintGL } from "./printGL";

// Build-only entry point. The baker visits the production routes, including
// the actual Mantine + Markdown markup. No hand-drawn replicas or screenshots.
export function installBaker(gpu: PrintGL) {
    const mirror = new PageMirror(() => {});
    document.documentElement.dataset.bakeInk = "";
    Object.assign(window, {
        async bakeAtoms() {
            await document.fonts.ready;
            const atoms = [];
            for (const el of document.querySelectorAll<HTMLElement>("[data-ink]")) {
                const { width, height } = el.getBoundingClientRect();
                if (!width || !height || el.closest(".pointer-events-none.opacity-0")) continue;
                if (el.matches("[data-print-poster]")) await el.querySelector("img")!.decode();
                let ink = printAtom(el, mirror, gpu);
                if (await mirror.imagesReady()) ink = printAtom(el, mirror, gpu);
                atoms.push({
                    key: el.dataset.ink, box: [width, height], text: inkKey(el.textContent ?? ""),
                    png: ink.toDataURL().split(",")[1],
                });
            }
            return atoms;
        },
    });
}
