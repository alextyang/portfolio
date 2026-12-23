import { NativeMedia } from "./nativeMedia";
import { MediaColour } from "./mediaColour";
import { PageMirror } from "./pageMirror";
import { createSoftwareGenrePrintGlobe, type GenrePrintGlobeHandle } from "./genrePrintGlobe";
import { positionRect } from "./videoPlane";

// Zero-WebGL prebaked mode (?print=baked, ?print=cpu, ?print=proof).
// Keeps native plates, prebaked case videos, and proof fallbacks unchanged.
export class BakedLayers {
    private readonly mirror: PageMirror;
    private readonly visibility: IntersectionObserver;
    private readonly active = new Set<HTMLVideoElement>();
    private readonly bounds = new WeakMap<Element, DOMRect>();
    private readonly stills = new Set<HTMLImageElement>();
    private readonly dirty = new Set<HTMLImageElement>();
    // No usable plate: the monochrome proof is the final print.
    private readonly proofed = new WeakSet<HTMLImageElement>();
    private rescan = true;
    private colour?: MediaColour;
    private readonly native: NativeMedia;
    private genreGlobe: GenrePrintGlobeHandle | null = null;

    constructor(private wake: () => void, private host: HTMLElement) {
        this.native = new NativeMedia(host, wake, true);
        this.mirror = new PageMirror(this.invalidate, this.native);
        this.visibility = new IntersectionObserver(changes => {
            for (const { target, isIntersecting } of changes) {
                if (target instanceof HTMLImageElement && isIntersecting) this.dirty.add(target);
            }
            this.wake();
        }, { rootMargin: "100% 0px" });
    }

    scroll() {
        this.colour?.scroll();
        for (const source of this.stills) {
            if (this.native.hasStill(source)) continue;
            const rect = this.bounds.get(source);
            if (rect && rect.bottom >= scrollY - innerHeight && rect.top <= scrollY + 2 * innerHeight) {
                this.dirty.add(source);
                this.wake();
            }
        }
        if (this.active.size) this.wake();
    }

    invalidate = (element: Element) => {
        if (!element.isConnected || this.host.contains(element)) return;
        if (element instanceof HTMLImageElement && element.hasAttribute("data-print-figure")) this.dirty.add(element);
        this.wake();
    };

    layout = () => {
        this.rescan = true;
        this.wake();
    };

    private inspect() {
        const genreEl = document.querySelector<HTMLElement>('[data-ink="genre-poster"]');
        const genreCanvas = genreEl && !this.host.contains(genreEl)
            ? genreEl.querySelector<HTMLCanvasElement>("[data-genre-print-canvas]")
            : null;
        if (!genreEl || !genreCanvas) {
            this.genreGlobe?.dispose();
            this.genreGlobe = null;
        } else if (this.genreGlobe?.owns(genreEl, genreCanvas)) {
            this.genreGlobe.sync();
        } else {
            this.genreGlobe?.dispose();
            this.genreGlobe = createSoftwareGenrePrintGlobe(genreEl, genreCanvas);
        }

        for (const el of document.querySelectorAll<HTMLImageElement | HTMLVideoElement>(
            ".case-image img[data-print-figure], .case-video video, [data-home-page] video")) {
            if (el.closest(".case-carousel-slide.is-inactive, .ink-parked")) {
                this.bounds.delete(el);
                continue;
            }
            const rect = positionRect(el, "document");
            const old = this.bounds.get(el);
            if (rect.width && rect.height) this.bounds.set(el, rect);
            else this.bounds.delete(el);
            if (el instanceof HTMLVideoElement) {
                if (!this.active.has(el)) {
                    this.visibility.observe(el);
                    this.active.add(el);
                }
            } else {
                if (el.closest(".case-carousel-slide")) continue;
                if (!this.stills.has(el)) {
                    this.stills.add(el);
                    this.visibility.observe(el);
                }
                if (!old || old.width !== rect.width || old.height !== rect.height ||
                    old.x !== rect.x || old.y !== rect.y) this.dirty.add(el);
            }
        }
        for (const source of this.stills) {
            if (!source.isConnected || !this.bounds.has(source)) {
                this.visibility.unobserve(source);
                this.clearProof(source);
                this.stills.delete(source);
                this.dirty.delete(source);
            }
        }
        for (const source of this.active) {
            if (!source.isConnected || !this.bounds.has(source)) {
                this.visibility.unobserve(source);
                this.active.delete(source);
            }
        }
        if (!this.colour && document.querySelector(".case-body")) {
            this.colour = new MediaColour(this.host, source =>
                this.native.stillFrame(source) ?? (this.proofed.has(source) ? source : null));
        }
        this.native.index(this.bounds);
        this.colour?.index(this.bounds);
        this.rescan = false;
    }

    private setProof(source: HTMLImageElement) {
        const value = "url(" + JSON.stringify(source.dataset.figureSrc) + ")";
        if (source.style.getPropertyValue("--figure-proof") !== value) {
            source.style.setProperty("--figure-proof", value);
        }
        if (!source.hasAttribute("data-figure-proof")) source.dataset.figureProof = "";
    }

    private clearProof(source: HTMLImageElement) {
        this.proofed.delete(source);
        if (!source.hasAttribute("data-figure-proof")) return;
        source.removeAttribute("data-figure-proof");
        source.style.removeProperty("--figure-proof");
    }

    private still(source: HTMLImageElement) {
        const rect = this.bounds.get(source);
        if (source.closest(".case-carousel-slide")) return;
        if (!rect || rect.bottom < scrollY - innerHeight || rect.top > scrollY + 2 * innerHeight) return;
        const state = this.mirror.resting(source, rect);
        if (state === false) this.proofed.add(source);
        else this.proofed.delete(source);
        if (state === "ready") this.clearProof(source);
        else if (state === false || !this.native.hasStill(source)) this.setProof(source);
        this.colour?.update(source);
    }

    render() {
        if (this.rescan) this.inspect();
        for (const source of this.dirty) this.still(source);
        this.dirty.clear();
        for (const source of this.active) this.native.movie(source, this.bounds.get(source));
    }

    dispose() {
        this.genreGlobe?.dispose();
        this.genreGlobe = null;
        this.colour?.dispose();
        this.visibility.disconnect();
        this.native.dispose();
        for (const el of this.stills) this.clearProof(el);
        this.mirror.dispose();
    }
}
