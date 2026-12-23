import { positionRect } from "./videoPlane";

// Case stills show in colour once their ink is down, with no colour fade: the
// decoded, unfiltered original over its settled riso print. print.css sets the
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
type Placement = { x: number; y: number; w: number; h: number; radius: number; sig: string };

function readPlacement(source: HTMLImageElement): Placement {
    const box = positionRect(source, "document");
    const style = getComputedStyle(source);
    const inset = parseFloat(style.borderLeftWidth);
    const x = box.x + inset, y = box.y + inset;
    const w = box.width - 2 * inset, h = box.height - 2 * inset;
    const radius = Math.max(0, parseFloat(style.borderTopLeftRadius) - inset);
    return { x, y, w, h, radius, sig: `${x},${y},${w},${h},${radius}` };
}

function applyPlacement(surface: HTMLElement, p: Placement, plane?: Plane) {
    if (plane && plane.sig === p.sig) return;
    Object.assign(surface.style, {
        left: p.x + "px", top: p.y + "px",
        width: p.w + "px", height: p.h + "px",
        borderRadius: p.radius + "px",
        clipPath: "inset(0 round " + p.radius + "px)",
    });
    surface.style.setProperty("--paper-x", -p.x + "px");
    surface.style.setProperty("--paper-y", -p.y + "px");
    if (plane) plane.sig = p.sig;
}

type Plane = {
    src: string;
    surface: HTMLElement;
    decoded: boolean;
    ink?: HTMLElement; // the printed layer this plane last saw
    inked: boolean; // that layer has finished fading in
    sig?: string;
};

export class MediaColour {
    private sources: { source: HTMLImageElement; top: number; bottom: number }[] = [];
    private readonly planes = new Map<HTMLImageElement, Plane>();

    // `printed` returns the source's mounted print, or nothing while it has none.
    constructor(private host: HTMLElement, private printed: (source: HTMLImageElement) => HTMLElement | null | undefined) {}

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
        // Batch all layout/style reads before mutating surface styles.
        const toPlace: Array<{ source: HTMLImageElement; plane: Plane; placement: Placement }> = [];
        const toRemove: HTMLImageElement[] = [];
        for (const [source, plane] of this.planes) {
            if (!keep.has(source) || plane.src !== source.dataset.figureSrc) {
                toRemove.push(source);
            } else {
                toPlace.push({ source, plane, placement: readPlacement(source) });
            }
        }
        for (const source of toRemove) {
            this.planes.get(source)?.surface.remove();
            this.planes.delete(source);
        }
        for (const { source, plane, placement } of toPlace) {
            applyPlacement(plane.surface, placement, plane);
            this.update(source);
        }
        this.scroll();
    }

    // Call whenever a source's print mounts, changes or goes. The original and
    // the print load in either order; colour waits for both, and for the ink's
    // own fade, so it never shows over bare paper.
    update(source: HTMLImageElement) {
        const plane = this.planes.get(source);
        if (!plane) return;
        const ink = this.printed(source) ?? undefined;
        if (plane.ink !== ink) {
            plane.ink = ink;
            const fades = ink?.getAnimations() ?? [];
            plane.inked = !!ink && !fades.length;
            // A cancelled fade (view transition, reduced motion) also ends it.
            if (fades.length) void Promise.allSettled(fades.map(fade => fade.finished)).then(() => {
                if (this.planes.get(source) !== plane || plane.ink !== ink) return;
                plane.inked = true;
                this.update(source);
            });
        }
        if (!plane.decoded || !plane.inked) {
            plane.surface.remove();
        } else if (!plane.surface.isConnected && source.isConnected) {
            applyPlacement(plane.surface, readPlacement(source), plane);
            this.host.append(plane.surface);
        }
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
            const plane: Plane = { src, surface, decoded: false, inked: false };
            this.planes.set(source, plane);
            void image.decode().then(() => {
                if (this.planes.get(source) !== plane) return;
                plane.decoded = true;
                this.update(source);
            }, () => {
                if (this.planes.get(source) === plane) this.planes.delete(source);
            });
        }
    };

    dispose() {
        for (const { surface } of this.planes.values()) surface.remove();
        this.planes.clear();
        this.sources = [];
    }
}
