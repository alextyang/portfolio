import { positionRect } from "./videoPlane";

const DURATION = 600;
// Linear x(t), smoothstep y(t), including when reversing a partial fade.
const EASE = "cubic-bezier(0.333333, 0, 0.666667, 1)";

type Source = HTMLImageElement | HTMLVideoElement;
type Unit = { top: number; bottom: number; sources: Source[] };
type Plane = {
    src?: string;
    surface?: HTMLElement;       // still wrapper (paper multiply) or the real video element
};
type Active = {
    unit: Unit;
    planes: Map<Source, Plane>;
    animations: Animation[];
    leaving: boolean;
};

const original = (source: Source) => source instanceof HTMLVideoElement ? source.src : source.dataset.figureSrc;

// Stills need neither a second print nor a second GPU upload on each tick.
// Composite the decoded, unfiltered original over the cached ink. Match the
// mirror's *content* box and radius, leaving its printed keyline uncovered.
// The wrapper isolates its group: print.css multiplies the paper colour over the
// original inside it, so white shows the print's white, and the compositor
// fades the whole group with one opacity.
function wrap(child: HTMLImageElement) {
    const surface = document.createElement("div");
    surface.dataset.printColour = "";
    surface.append(child);
    return surface;
}

function placeImage(image: HTMLElement, source: Source) {
    const box = positionRect(source, "document");
    const style = getComputedStyle(source);
    const inset = parseFloat(style.borderLeftWidth);
    const x = box.x + inset, y = box.y + inset;
    Object.assign(image.style, {
        left: x + "px", top: y + "px",
        width: box.width - 2 * inset + "px", height: box.height - 2 * inset + "px",
        borderRadius: style.borderTopLeftRadius,
    });
    image.style.setProperty("--paper-x", -x + "px");
    image.style.setProperty("--paper-y", -y + "px");
}

function alignVideoPaper(surface: HTMLElement, source: HTMLVideoElement) {
    const box = positionRect(source, "document");
    surface.style.setProperty("--paper-x", -box.x + "px");
    surface.style.setProperty("--paper-y", -box.y + "px");
}

export class MediaColour {
    private readonly reduced = matchMedia("(prefers-reduced-motion: reduce)");
    private units: Unit[] = [];
    private chosen?: Unit;
    private active?: Active;

    constructor(private host: HTMLElement) {
        this.reduced.addEventListener("change", this.scroll);
    }

    // Rebuild on layout only. Inactive slides have no box. Wait for a
    // carousel's entering transform to finish; native-size inspection always
    // uses the printed crop, including while the pointer pans it.
    index(bounds: WeakMap<Element, DOMRect>) {
        const groups = new Map<Element, Unit>();
        for (const source of document.querySelectorAll<Source>(".case-image img[data-figure-src], .case-video video")) {
            const rect = bounds.get(source);
            if (!rect?.width || !rect.height || source.closest('.case-image[aria-pressed="true"]')) continue;
            if (source.closest(".case-carousel-slide")?.getAnimations().some(a => a.playState === "running")) continue;
            const key = source.closest(".case-pair") ?? source;
            const unit = groups.get(key) ?? { top: rect.top, bottom: rect.bottom, sources: [] };
            unit.top = Math.min(rect.top, unit.top);
            unit.bottom = Math.max(rect.bottom, unit.bottom);
            unit.sources.push(source);
            groups.set(key, unit);
        }
        this.units = Array.from(groups.values());
        const active = this.active;
        if (active) {
            const same = this.units.find(u => u.sources.length === active.unit.sources.length &&
                u.sources.every((s, i) => s === active.unit.sources[i] &&
                    active.planes.get(s)?.src === original(s)));
            if (!same) this.clear();
            else {
                active.unit = same;
                this.place(active);
            }
        }
        this.scroll();
    }

    scroll = () => {
        const middle = scrollY + innerHeight / 2;
        const hold = innerHeight * 0.035;
        let next: Unit | undefined, best = Infinity;
        for (const unit of this.units) {
            const distance = Math.abs((unit.top + unit.bottom) / 2 - middle);
            const bias = unit.sources[0] === this.chosen?.sources[0] ? hold : 0;
            if (distance > Math.max(innerHeight * 0.3, (unit.bottom - unit.top) / 2) + bias) continue;
            if (distance - bias < best) {
                next = unit;
                best = distance - bias;
            }
        }
        this.chosen = next;
        const active = this.active;
        if (active) {
            const out = active.unit !== next;
            const clock = active.animations[0];
            // Only one unit can have nonzero colour: finish the old fade
            // before starting the latest choice. Skip invisible departures.
            if (out && (!clock || this.reduced.matches || active.unit.bottom <= scrollY ||
                active.unit.top >= scrollY + innerHeight || !clock.currentTime)) {
                this.clear();
            } else {
                if (active.leaving !== out) {
                    active.leaving = out;
                    for (const animation of active.animations) animation.reverse();
                }
                if (this.reduced.matches && clock?.playState === "running") {
                    for (const animation of active.animations) animation.finish();
                }
                return;
            }
        }
        if (next) this.start(next);
    };

    private place(active: Active) {
        for (const [source, { surface }] of active.planes) {
            if (!surface) continue;
            if (surface.hasAttribute("data-print-colour")) placeImage(surface, source);
            else if (source instanceof HTMLVideoElement) alignVideoPaper(surface, source);
        }
    }

    private start(unit: Unit) {
        const planes = new Map<Source, Plane>();
        const active: Active = { unit, planes, animations: [], leaving: false };
        this.active = active;
        const loading: Promise<void>[] = [];
        for (const source of unit.sources) {
            const plane: Plane = { src: original(source) };
            planes.set(source, plane);
            if (source instanceof HTMLVideoElement) {
                // Fade the isolated wrapper around the real video so the paper
                // tile multiplies cleanly over white without an SVG video filter.
                plane.surface = source.closest<HTMLElement>(".case-video-colour") ?? source;
                continue;
            }
            const image = new Image();
            image.crossOrigin = "anonymous";
            image.src = source.dataset.figureSrc!;
            plane.surface = wrap(image);
            // A missing original must not prevent its companion from fading.
            loading.push(image.decode().catch(() => { plane.surface = undefined; }));
        }
        const begin = () => {
            if (this.active !== active) return; // scrolled away during decode
            this.place(active);
            for (const [, plane] of planes) {
                if (plane.surface?.hasAttribute("data-print-colour")) this.host.append(plane.surface);
                const effect = new KeyframeEffect(plane.surface ?? null, [{ opacity: 0 }, { opacity: 1 }],
                    { duration: DURATION, easing: EASE, fill: "both" });
                const animation = new Animation(effect, document.timeline);
                active.animations.push(animation);
                animation.play();
                if (this.reduced.matches) animation.finish();
            }
            const clock = active.animations[0];
            clock.onfinish = () => {
                if (this.active !== active || clock.playState !== "finished") return;
                if (active.leaving) {
                    this.clear();
                    this.scroll();
                }
            };
        };
        if (!loading.length) begin();
        else void Promise.all(loading).then(begin);
    }

    private clear() {
        const active = this.active;
        if (!active) return;
        this.active = undefined;
        for (const animation of active.animations) animation.cancel();
        for (const [, { surface }] of active.planes) {
            if (surface?.hasAttribute("data-print-colour")) surface.remove();
        }
    }

    dispose() {
        this.reduced.removeEventListener("change", this.scroll);
        this.clear();
    }
}
