import { matchesImage } from "./nativeStates";
import risoSizes from "./risoSizes.json";

const plates: Record<string, { tone: string; widths: number[] }> = risoSizes;

// The original screenshot is always a usable native-size fallback. Upgrade
// only after the generated URL, tone selector and intrinsic size all match;
// for fluid carousel widths without an exact baked slide key, fall back to
// the nearest covering pre-printed .riso-W.png plate rather than raw colour.
export function preparePlates(source: HTMLImageElement) {
    const frame = source.parentElement!;
    const carousel = source.closest(".case-carousel");
    const src = source.dataset.figureSrc ?? "";
    const proof = 'url("' + src + '")';
    const enabled = document.documentElement.hasAttribute("data-atoms");
    let disposed = false, visible = false, raster = 0;
    function fallbackRiso(targetWidth: number) {
        const plate = plates[src];
        if (!plate || plate.tone !== source.dataset.printFigure) return null;
        const sorted = [...plate.widths].sort((a, b) => a - b);
        const picked = sorted.find(w => w >= targetWidth) ?? sorted[sorted.length - 1];
        return picked ? 'url("' + src.replace(".png", ".riso-" + picked + ".png") + '")' : null;
    }
    function fit() {
        if (!carousel || !visible || disposed) return;
        const style = getComputedStyle(source);
        const border = parseFloat(style.borderLeftWidth);
        const rect = source.getBoundingClientRect();
        const w = Math.round(2 * (rect.width - 2 * border));
        if (!w || raster === w) return;
        raster = w;
        // Colour is the original itself; load it only once the carousel is near.
        if (!source.closest("[data-ink-only]")) frame.style.setProperty("--colour", proof);
        // Live hardware mode prints carousel screenshots directly from the
        // original image via riso.ts instead of loading prebaked slide assets.
        if (document.documentElement.dataset.printGl === "hardware") return;
        frame.style.removeProperty("--fitted");
        delete frame.dataset.fitted;
        const [h, url] = style.getPropertyValue("--slide-" + w).trim().split(/\s+/);
        const valid = enabled && Math.abs(Number(h) - 2 * (rect.height - 2 * border)) <= 1;
        void (valid ? matchesImage(url, w, Number(h)) : Promise.resolve(false)).then(ok => {
            if (disposed || raster !== w) return;
            if (ok) {
                frame.style.setProperty("--fitted", url);
                frame.dataset.fitted = "baked";
                return;
            }
            const riso = fallbackRiso(w);
            frame.style.setProperty("--fitted", riso ?? proof);
            frame.dataset.fitted = riso ? "riso" : "proof";
        });
    }
    // Warm all slide surfaces together, one screen ahead.
    const observer = new IntersectionObserver(records => {
        for (const entry of records) {
            if (entry.target === carousel) { visible = entry.isIntersecting; fit(); }
        }
    }, { rootMargin: "100% 0px" });
    const resize = new ResizeObserver(fit);
    if (carousel) { observer.observe(carousel); resize.observe(source); }
    return () => {
        disposed = true;
        observer.disconnect();
        resize.disconnect();
        frame.style.removeProperty("--colour");
        frame.style.removeProperty("--fitted");
        delete frame.dataset.fitted;
    };
}
