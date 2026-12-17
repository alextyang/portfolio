import { positionRect } from "./videoPlane";

const DURATION = 600;
// Linear x(t), smoothstep y(t). The shader uniform and compositor use
// exactly the same ease, including when reversing a partially complete fade.
const EASE = "cubic-bezier(0.333333, 0, 0.666667, 1)";

type Source = HTMLImageElement | HTMLVideoElement;
type Unit = { top: number; bottom: number; sources: Source[] };
type Plane = {
    src?: string;
    surface?: HTMLElement;       // wrapper that fades; isolates the paper multiply
    canvas?: HTMLCanvasElement;  // frozen video frame inside the wrapper
    time?: number;
    effect?: KeyframeEffect;
};
type Active = {
    unit: Unit;
    planes: Map<Source, Plane>;
    animations: Animation[];
    leaving: boolean;
};

const playing = (source: Source) => source instanceof HTMLVideoElement && !source.paused;

// Stills need neither a second print nor a second GPU upload on each tick.
// Composite the decoded, unfiltered original over the cached ink. Match the
// mirror's *content* box and radius, leaving its printed keyline uncovered.
// The wrapper isolates its group: print.css multiplies the paper colour over the
// original inside it, so white shows the print's white, and the compositor
// fades the whole group with one opacity.
function wrap(child: HTMLImageElement | HTMLCanvasElement) {
    const surface = document.createElement("div");
    surface.dataset.printColour = "";
    surface.append(child);
    return surface;
}

function placeImage(image: HTMLElement, source: Source) {
    const box = positionRect(source, "document");
    const style = getComputedStyle(source);
    const inset = parseFloat(style.borderLeftWidth);
    Object.assign(image.style, {
        left: box.x + inset + "px", top: box.y + inset + "px",
        width: box.width - 2 * inset + "px", height: box.height - 2 * inset + "px",
        borderRadius: style.borderTopLeftRadius,
    });
}

export class MediaColour {
    private readonly reduced = matchMedia("(prefers-reduced-motion: reduce)");
    private units: Unit[] = [];
    private chosen?: Unit;
    private active?: Active;

    constructor(private host: HTMLElement, private wake: () => void, private dpr: number) {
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
                    active.planes.get(s)?.src === s.dataset.figureSrc));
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
                    if (active.unit.sources.some(playing)) this.wake();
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
            if (surface) placeImage(surface, source);
        }
    }

    private start(unit: Unit) {
        const planes = new Map<Source, Plane>();
        const active: Active = { unit, planes, animations: [], leaving: false };
        this.active = active;
        const loading: Promise<void>[] = [];
        for (const source of unit.sources) {
            const plane: Plane = { src: source.dataset.figureSrc };
            planes.set(source, plane);
            if (source instanceof HTMLVideoElement) continue;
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
            // Playing video uses the same timeline without a DOM target.
            // Its decoder samples the eased progress in the existing ink pass.
            for (const plane of planes.values()) {
                if (plane.surface) this.host.append(plane.surface);
                plane.effect = new KeyframeEffect(plane.surface ?? null, [{ opacity: 0 }, { opacity: 1 }],
                    { duration: DURATION, easing: EASE, fill: "both" });
                const animation = new Animation(plane.effect, document.timeline);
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
                } else if (active.unit.sources.some(playing)) this.wake();
            };
            if (unit.sources.some(s => s instanceof HTMLVideoElement)) this.wake();
        };
        if (!loading.length) begin();
        else void Promise.all(loading).then(begin);
    }

    amount(video: HTMLVideoElement) {
        const active = this.active;
        const plane = active?.planes.get(video);
        if (!active || !plane?.effect) return 0;
        const effect = plane.effect;

        // No decoder ticks while paused. Freeze the untoned frame once and
        // let the compositor fade it like a still, rather than reprinting a
        // multi-megapixel live region on every rAF. Refresh after a seek.
        if (video.paused && !video.seeking) {
            if (plane.time !== video.currentTime) {
                const canvas = plane.canvas ?? document.createElement("canvas");
                if (!plane.canvas) {
                    const box = video.getBoundingClientRect();
                    canvas.width = Math.min(video.videoWidth, Math.ceil(box.width * this.dpr));
                    canvas.height = Math.min(video.videoHeight, Math.ceil(box.height * this.dpr));
                    plane.canvas = canvas;
                    plane.surface = wrap(canvas);
                    placeImage(plane.surface, video);
                    this.host.append(plane.surface);
                    effect.target = plane.surface;
                }
                canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
                plane.time = video.currentTime;
            }
            return 0;
        }
        if (plane.surface) {
            effect.target = null;
            plane.surface.remove();
            plane.surface = plane.canvas = undefined;
            plane.time = undefined;
        }
        // Avoid a computed timing/style flush for each decoder frame.
        const t = Math.min(1, Math.max(0, Number(active.animations[0].currentTime) / DURATION));
        return t * t * (3 - 2 * t);
    }

    private clear() {
        const active = this.active;
        if (!active) return;
        this.active = undefined;
        for (const animation of active.animations) animation.cancel();
        for (const { surface } of active.planes.values()) surface?.remove();
        if (active.unit.sources.some(playing)) this.wake();
    }

    dispose() {
        this.reduced.removeEventListener("change", this.scroll);
        this.clear();
    }
}
