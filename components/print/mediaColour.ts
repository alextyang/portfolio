import { positionRect } from "./videoPlane";

// Case stills show in colour from the start, with no fade: the decoded,
// unfiltered original over its pre-printed riso plate. print.css sets the
// plane's opacity (--media-colour), so a light share of the plate's print
// shows through. The wrapper isolates its group and multiplies the paper
// tile over the original, so white shows exactly the print's white.
// Videos need no plane: print.css shows their own colour wrapper the same way.
// Carousel slides move, so their colour lives inside the slide's ink window.
function wrap(child: HTMLImageElement) {
    const surface = document.createElement("div");
    surface.dataset.printColour = "";
    surface.append(child);
    return surface;
}

// Match the mirror's *content* box and radius, leaving its printed keyline uncovered.
function placeImage(surface: HTMLElement, source: HTMLImageElement) {
    const box = positionRect(source, "document");
    const style = getComputedStyle(source);
    const inset = parseFloat(style.borderLeftWidth);
    const x = box.x + inset, y = box.y + inset;
    const radius = Math.max(0, parseFloat(style.borderTopLeftRadius) - inset);
    Object.assign(surface.style, {
        left: x + "px", top: y + "px",
        width: box.width - 2 * inset + "px", height: box.height - 2 * inset + "px",
        borderRadius: radius + "px",
        clipPath: "inset(0 round " + radius + "px)",
    });
    surface.style.setProperty("--paper-x", -x + "px");
    surface.style.setProperty("--paper-y", -y + "px");
}

export class MediaColour {
    private sources: { source: HTMLImageElement; top: number; bottom: number }[] = [];
    private readonly planes = new Map<HTMLImageElement, { src: string; surface: HTMLElement }>();

    constructor(private host: HTMLElement) {}

    // Rebuild on layout only. Inactive slides have no box; a zoomed figure
    // shows its own native-size original instead.
    index(bounds: WeakMap<Element, DOMRect>) {
        this.sources = [];
        const keep = new Set<HTMLImageElement>();
        for (const source of document.querySelectorAll<HTMLImageElement>(".case-image img[data-figure-src]")) {
            const rect = bounds.get(source);
            if (!rect?.width || !rect.height || source.closest('.case-image[aria-pressed="true"], .case-carousel, [data-ink-only]')) continue;
            keep.add(source);
            this.sources.push({ source, top: rect.top, bottom: rect.bottom });
        }
        for (const [source, plane] of this.planes) {
            if (!keep.has(source) || plane.src !== source.dataset.figureSrc) {
                plane.surface.remove();
                this.planes.delete(source);
            } else {
                placeImage(plane.surface, source);
            }
        }
        this.scroll();
    }

    // Decode originals one screen ahead; keep them once shown.
    scroll = () => {
        for (const { source, top, bottom } of this.sources) {
            if (this.planes.has(source) || bottom < scrollY - innerHeight || top > scrollY + 2 * innerHeight) continue;
            const src = source.dataset.figureSrc!;
            const image = new Image();
            image.crossOrigin = "anonymous";
            image.src = src;
            const surface = wrap(image);
            this.planes.set(source, { src, surface });
            void image.decode().then(() => {
                if (this.planes.get(source)?.surface !== surface || !source.isConnected) return;
                placeImage(surface, source);
                this.host.append(surface);
            }, () => {
                if (this.planes.get(source)?.surface === surface) this.planes.delete(source);
            });
        }
    };

    dispose() {
        for (const { surface } of this.planes.values()) surface.remove();
        this.planes.clear();
    }
}
