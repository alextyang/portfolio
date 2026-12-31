import { liningFamily } from "./liningDigits";
import { figureFilter, figureTone } from "./riso";
import sizes from "./risoSizes.json";
import type { NativeMedia } from "./nativeMedia";
import type { MediaBox } from "./printGL";

// WebKit accepts ctx.filter but draws unfiltered. Test once by drawing.
let canvasFilters: boolean | undefined;
function filtersApply() {
    if (canvasFilters === undefined) {
        const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        if (!ctx) return canvasFilters = false;
        ctx.canvas.width = ctx.canvas.height = 1;
        ctx.filter = "grayscale(1)";
        ctx.fillStyle = "#f00";
        ctx.fillRect(0, 0, 1, 1);
        const [r, g] = ctx.getImageData(0, 0, 1, 1).data;
        canvasFilters = r < 200 && g > 20;
    }
    return canvasFilters;
}

// The original DOM supplies layout, selection and hit testing. Rasterize
// only the requested transparent patch, in client coordinates.
export type MirrorViewport = {
    width: number;
    height: number;
    left: number;
    top: number;
    dpr: number;
};

const plates: Record<string, { tone: string; widths: number[]; wide: boolean }> = sizes;

const isElement = (node: Node): node is Element => node.nodeType === 1;
const isText = (node: Node): node is Text => node.nodeType === 3;
const isSvg = (element: Element): element is SVGSVGElement => element.localName === "svg";
const isFrame = (element: Element): element is HTMLIFrameElement => element.localName === "iframe";
const svgProperties = [
    "fill", "stroke", "stroke-width", "stroke-opacity", "fill-opacity", "opacity",
    "color", "font-family", "font-size", "font-style", "font-weight", "font-variant",
    "letter-spacing", "text-anchor", "dominant-baseline", "visibility", "display",
    "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin",
    "paint-order", "vector-effect",
];

const ignoredTags = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "CANVAS", "HEAD", "SOURCE"]);
const number = (value: string) => Number.parseFloat(value) || 0;
const transparent = (color: string) => color === "transparent" || /^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(color) || /\/\s*0(?:\.0+)?\s*\)$/.test(color);

const textInkExponent = 3;
const textColors = new Map<string, number[]>();
let textColorContext: CanvasRenderingContext2D | null = null;

// Canvas text ignores font-variant-numeric; put the lining-figure Baskervville digits first.
function canvasFamily(style: CSSStyleDeclaration) {
    return /baskervville/i.test(style.fontFamily) && style.fontVariantNumeric.includes("lining-nums")
        ? `${liningFamily()}, ${style.fontFamily}` : style.fontFamily;
}

// Elements whose opacity is owned by CSS motion/visibility (not baked into ink).
export function usesCssOpacity(element: Element): boolean {
    return element.matches(".ink-word, [data-print-poster], .mantine-Tooltip-tooltip") ||
        (element instanceof HTMLElement && element.style.opacity !== "");
}

// Calibrate live muted text opacity before plate.ts contrast/cut so 0.25 and
// 0.40 gain legible halftone coverage while 0.60/0.76/0.85/1.00 remain
// distinct and strictly monotone (preserving exact 0 and 1 endpoints).
export function calibrateLiveInkOpacity(opacity: number): number {
    if (opacity <= 0) return 0;
    if (opacity >= 1) return 1;
    return 0.79 * Math.pow(opacity, 0.36);
}

function textInk(color: string, opacity: number, liveRiso = false) {
    let rgba = textColors.get(color);
    if (!rgba) {
        // Canvas resolves computed CSS colours (including oklch) to sRGB.
        textColorContext ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        textColorContext.clearRect(0, 0, 1, 1);
        textColorContext.fillStyle = color;
        textColorContext.fillRect(0, 0, 1, 1);
        rgba = Array.from(textColorContext.getImageData(0, 0, 1, 1).data, value => value / 255);
        textColors.set(color, rgba);
    }
    const [r, g, b, alpha] = rgba;
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    // Light lettering must still knock out the ink of its background.
    if (luminance >= 0.5) return { color, alpha: opacity };
    if (liveRiso) {
        const tone = Math.min(1, Math.max(0, opacity * alpha));
        if (tone <= 0) return { color, alpha: 0 };
        const fullInk = Math.min(1, Math.max(0, 1 - luminance));
        const boosted = 1 - Math.pow(1 - fullInk, textInkExponent);
        const scale = luminance > 0 ? Math.min(1, (1 - boosted) / luminance) : 1;
        const baseAlpha = boosted === 0 ? 0 : boosted / (1 - luminance * scale);
        return {
            color: `rgb(${r * scale * 255} ${g * scale * 255} ${b * scale * 255})`,
            alpha: baseAlpha * calibrateLiveInkOpacity(tone),
        };
    }
    const ink = Math.min(1, Math.max(0, opacity * alpha * (1 - luminance)));
    const boosted = 1 - Math.pow(1 - ink, textInkExponent);
    // Keep the colour's hue: increase coverage first, then darken its RGB
    // channels together when the requested ink exceeds its opaque density.
    const scale = luminance > 0 ? Math.min(1, (1 - boosted) / luminance) : 1;
    return {
        color: `rgb(${r * scale * 255} ${g * scale * 255} ${b * scale * 255})`,
        alpha: boosted === 0 ? 0 : boosted / (1 - luminance * scale),
    };
}

export class PageMirror {
    readonly canvas = document.createElement("canvas");
    private readonly ctx = this.canvas.getContext("2d")!;
    private readonly images = new Map<string, HTMLImageElement>();
    private readonly pending = new Map<string, Set<Element>>();
    private readonly frames = new Map<HTMLIFrameElement, {
        mirror: PageMirror; document: Document | null; cleanup: () => void; disconnect: () => void;
    }>();
    private selections: DOMRect[] = [];
    private viewport!: MirrorViewport;
    private figures?: MediaBox[];
    private styles = new WeakMap<Element, CSSStyleDeclaration>();
    readonly separate = new Set<Element>();

    constructor(private readonly invalidate: (element: Element) => void, private readonly native?: NativeMedia,
        private readonly liveRiso = false) {
        if (!this.ctx) throw new Error("Page print needs a 2D canvas");
    }

    private style(element: Element) {
        let style = this.styles.get(element);
        if (!style) {
            style = element.ownerDocument.defaultView!.getComputedStyle(element);
            this.styles.set(element, style);
        }
        return style;
    }

    private intersects(rect: DOMRect) {
        const v = this.viewport;
        return rect.width > 0 && rect.height > 0 && rect.right > v.left && rect.bottom > v.top &&
            rect.left < v.left + v.width && rect.top < v.top + v.height;
    }

    paint(viewport: MirrorViewport, root: Element, figures?: MediaBox[]) {
        this.figures = figures;
        this.viewport = viewport;
        this.styles = new WeakMap();
        const width = Math.round(viewport.width * viewport.dpr);
        const height = Math.round(viewport.height * viewport.dpr);
        if (this.canvas.width !== width) this.canvas.width = width;
        if (this.canvas.height !== height) this.canvas.height = height;
        const ctx = this.ctx;
        ctx.resetTransform();
        ctx.clearRect(0, 0, width, height);
        ctx.setTransform(viewport.dpr, 0, 0, viewport.dpr,
            -viewport.left * viewport.dpr, -viewport.top * viewport.dpr);
        this.selections = root.hasAttribute("data-ink") ? [] : selectionRects(root.ownerDocument);
        // Offline baked atoms cancel root opacity so CSS applies it once.
        // Live hardware prints bake root tone opacity before the shader, while
        // leaving motion/visibility elements under CSS opacity control.
        // SegmentedControl puts opacity-80 on the parent <label> wrapping .ink-tab.
        const isAtomRoot = root.hasAttribute("data-ink") || root.hasAttribute("data-live-ink");
        const cancelRootOpacity = isAtomRoot && (!this.liveRiso || usesCssOpacity(root));
        const rootOpacity = cancelRootOpacity ? Number(this.style(root).opacity) : 1;
        const segLabel = this.liveRiso && root.matches(".ink-tab")
            ? root.closest<HTMLElement>(".mantine-SegmentedControl-label")
            : null;
        const segHovered = !!segLabel && (
            segLabel.matches(":hover, :focus-visible, :has(:focus-visible), [data-force-ink]") ||
            !!segLabel.closest(".mantine-SegmentedControl-control")?.matches(":has(input:focus-visible)")
        );
        const parentOpacity = segLabel && !segHovered ? Number(this.style(segLabel).opacity) : 1;
        this.paintElement(root, (rootOpacity > 0 ? 1 / rootOpacity : 1) * parentOpacity);
        return this.canvas;
    }

    private roundedPath(rect: DOMRect, style: CSSStyleDeclaration, inset = 0) {
        const radius = (value: string) => Math.max(0, (value.endsWith("%")
            ? Math.min(rect.width, rect.height) * number(value) / 100 : number(value)) - inset);
        this.ctx.beginPath();
        this.ctx.roundRect(rect.x, rect.y, rect.width, rect.height, [
            radius(style.borderTopLeftRadius), radius(style.borderTopRightRadius),
            radius(style.borderBottomRightRadius), radius(style.borderBottomLeftRadius),
        ]);
    }

    private paintBox(rect: DOMRect, style: CSSStyleDeclaration) {
        const ctx = this.ctx;
        ctx.save();
        if (style.mixBlendMode !== "normal") {
            ctx.globalCompositeOperation = style.mixBlendMode === "plus-lighter" ? "lighter" : style.mixBlendMode as GlobalCompositeOperation;
        }
        if (!transparent(style.backgroundColor)) {
            this.roundedPath(rect, style);
            ctx.fillStyle = style.backgroundColor;
            ctx.fill();
        }
        if (!number(style.borderTopWidth) && !number(style.borderLeftWidth) &&
            !number(style.borderBottomWidth) && !number(style.borderRightWidth)) {
            ctx.restore();
            return;
        }
        const sides = [
            [style.borderTopStyle, style.borderTopWidth, style.borderTopColor, rect.x, rect.y, rect.width, number(style.borderTopWidth)],
            [style.borderBottomStyle, style.borderBottomWidth, style.borderBottomColor, rect.x, rect.bottom - number(style.borderBottomWidth), rect.width, number(style.borderBottomWidth)],
            [style.borderLeftStyle, style.borderLeftWidth, style.borderLeftColor, rect.x, rect.y, number(style.borderLeftWidth), rect.height],
            [style.borderRightStyle, style.borderRightWidth, style.borderRightColor, rect.right - number(style.borderRightWidth), rect.y, number(style.borderRightWidth), rect.height],
        ] as const;
        ctx.save();
        this.roundedPath(rect, style);
        ctx.clip();
        const rounded = [style.borderTopLeftRadius, style.borderTopRightRadius,
            style.borderBottomRightRadius, style.borderBottomLeftRadius].some(value => number(value) > 0);
        if (rounded && sides.every(([borderStyle, width, color]) =>
            borderStyle === "solid" && width === style.borderTopWidth && color === style.borderTopColor)) {
            // Stroke the outer contour and clip its outer half, keeping the full
            // border width inside the box and continuous around rounded ends.
            ctx.lineWidth = number(style.borderTopWidth) * 2;
            ctx.strokeStyle = style.borderTopColor;
            ctx.stroke();
            ctx.restore();
            ctx.restore();
            return;
        }
        for (const [borderStyle, width, color, x, y, w, h] of sides) {
            if (borderStyle !== "solid" || !number(width) || transparent(color)) continue;
            ctx.fillStyle = color;
            ctx.fillRect(x, y, w, h);
        }
        ctx.restore();
        ctx.restore();
    }

    get loading() { return this.pending.size > 0; }

    async imagesReady() {
        const pending = Array.from(this.pending.keys(), key => this.images.get(key)!.decode());
        await Promise.all(pending);
        return pending.length > 0;
    }

    private image(src: string, owner: Element) {
        if (!src) return null;
        let image = this.images.get(src);
        if (!image) {
            image = new Image();
            image.crossOrigin = "anonymous";
            this.pending.set(src, new Set());
            image.onload = image.onerror = () => {
                this.pending.get(src)?.forEach(this.invalidate);
                this.pending.delete(src);
            };
            image.src = src;
            this.images.set(src, image);
        }
        this.pending.get(src)?.add(owner);
        return image.complete && image.naturalWidth ? image : null;
    }

    // Resolve resting plates using the nearest covering baked width so every
    // viewport width and DPR renders a crisp pre-printed plate (never blank).
    resting(figure: HTMLImageElement, rect: DOMRect): "ready" | "pending" | false {
        const src = figure.dataset.figureSrc;
        const plate = src && plates[src];
        if (!this.native || !src || !plate || plate.tone !== figure.dataset.printFigure) return false;
        const style = getComputedStyle(figure);
        const inset = number(style.borderLeftWidth);
        const area = new DOMRect(rect.x + inset, rect.y + inset, rect.width - 2 * inset, rect.height - 2 * inset);
        if (area.width <= 0 || area.height <= 0) return false;
        const targetWidth = Math.round(area.width * 2);
        const widths = [...plate.widths].sort((a, b) => a - b);
        const width = widths.find(w => w >= targetWidth) ?? widths[widths.length - 1];
        if (!width || style.objectFit !== "fill") return false;
        const url = src.replace(".png", ".riso-" + width + ".png");
        const ink = this.image(url, figure);
        if (this.pending.has(url)) return "pending";
        if (!ink || !ink.naturalWidth || !ink.naturalHeight) return false;
        const aspectDelta = Math.abs((ink.naturalWidth / ink.naturalHeight) - (area.width / area.height));
        return aspectDelta <= 0.05 &&
            this.native.still(figure, ink, area, Math.max(0, number(style.borderTopLeftRadius) - inset)) ? "ready" : false;
    }

    private paintReplaced(element: Element, rect: DOMRect, style: CSSStyleDeclaration) {
        if (element.localName === "canvas") {
            const canvas = element as HTMLCanvasElement;
            this.paintMedia(canvas, canvas.width, canvas.height, rect, style, false);
            return;
        }
        let source = "";
        const frame = isFrame(element);
        if (frame) {
            this.roundedPath(rect, style);
            this.ctx.fillStyle = "white"; // white on the plate means uninked paper
            this.ctx.fill();
            const nested = this.frames.get(element);
            if (nested?.document?.documentElement) {
                const left = rect.left + element.clientLeft, top = rect.top + element.clientTop;
                const v = this.viewport;
                const x = Math.max(left, v.left), y = Math.max(top, v.top);
                const right = Math.min(left + element.clientWidth, v.left + v.width);
                const bottom = Math.min(top + element.clientHeight, v.top + v.height);
                if (right > x && bottom > y) {
                    const canvas = nested.mirror.paint({
                        left: x - left, top: y - top, width: right - x, height: bottom - y, dpr: v.dpr,
                    }, nested.document.documentElement);
                    this.ctx.save();
                    this.roundedPath(rect, style);
                    this.ctx.clip();
                    this.ctx.drawImage(canvas, x, y, right - x, bottom - y);
                    this.ctx.restore();
                }
                return;
            }
            source = element.dataset.printStill || "";
        } else if (element.localName === "img") {
            source = (element as HTMLImageElement).currentSrc || (element as HTMLImageElement).src;
        } else if (isSvg(element)) {
            const svg = element.cloneNode(true) as SVGSVGElement;
            svg.setAttribute("width", String(rect.width));
            svg.setAttribute("height", String(rect.height));
            // Class-based rules belong to the source document, not the SVG image.
            const originals = [element, ...element.querySelectorAll("*")];
            const copies = [svg, ...svg.querySelectorAll("*")];
            originals.forEach((node, index) => {
                const computed = this.style(node);
                for (const property of svgProperties) {
                    (copies[index] as SVGElement).style.setProperty(property, computed.getPropertyValue(property));
                }
            });
            const markup = new XMLSerializer().serializeToString(svg);
            source = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);
        } else return;
        const left = number(style.paddingLeft) + number(style.borderLeftWidth);
        const top = number(style.paddingTop) + number(style.borderTopWidth);
        const box = new DOMRect(rect.left + left, rect.top + top,
            rect.width - left - number(style.paddingRight) - number(style.borderRightWidth),
            rect.height - top - number(style.paddingBottom) - number(style.borderBottomWidth));
        const figure = element instanceof HTMLImageElement && element.dataset.printFigure ? element : null;
        const original = figure?.dataset.figureSrc;
        const tone = figure?.dataset.printFigure;
        const d = this.viewport.dpr;
        const width = Math.round(box.width * d);
        const plate = original && plates[original];
        const media = figure?.matches(".case-image img[data-print-figure]") ? this.figures : undefined;
        const w = Number(figure?.getAttribute("width")), h = Number(figure?.getAttribute("height"));
        let image: HTMLImageElement | null = null;
        let baked: HTMLImageElement | undefined;
        if (!this.native && !this.liveRiso && media && w && h && original && plate && plate.tone === tone && d === 2 &&
            style.objectFit === "fill" && plate.widths.includes(width)) {
            const url = original.replace(".png", ".riso-" + width + ".png");
            const rim = original.replace(".png", ".riso-edge.png");
            const ink = this.image(url, element), edges = this.image(rim, element);
            // Wait rather than racing the full source against its plate.
            // Missing/corrupt assets invalidate the box and fall through.
            if ((!ink && this.pending.has(url)) || (!edges && this.pending.has(rim))) return;
            if (ink && edges && edges.naturalWidth === Math.max(w, h) && ink.naturalWidth === width &&
                Math.abs(ink.naturalHeight - box.height * d) <= 1) {
                baked = ink;
                image = edges;
            }
        }
        image ??= original ? this.image(original, element) :
            figure?.complete && figure.naturalWidth ? figure : this.image(source, element);
        if (!image) return;
        if (media) {
            const rect = new DOMRect(box.x + scrollX, box.y + scrollY, box.width, box.height);
            const radius = Math.max(0, number(style.borderTopLeftRadius) - left);
            const native = baked && figure ? this.native?.still(figure, baked, rect, radius) : false;
            media.push({ rect, radius, baked, native, tone: baked || filtersApply() ? 0 : figureTone(tone) });
            // The CSS keyline already surrounds this frame. Never reconstruct
            // the multi-megapixel perimeter just to discard its canvas.
            if (native) return;
        }
        if (baked && tone && plate) {
            this.paintMedia(this.rim(image, w, h, plate.wide), w, h, box, style, false, tone);
        } else {
            this.paintMedia(image, image.naturalWidth, image.naturalHeight, box, style, frame, tone);
        }
    }

    // Keyline sharpening reads across the edge. Reassemble only the original
    // perimeter samples into a single reusable surface. Keep the source
    // extent: resizing each edge separately changes fractional-pixel coverage.
    private lastRim?: { image: HTMLImageElement; canvas: HTMLCanvasElement };

    private rim(image: HTMLImageElement, w: number, h: number, wide: boolean) {
        if (image === this.lastRim?.image) return this.lastRim.canvas;
        if (this.lastRim) this.lastRim.canvas.width = 0;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { colorSpace: wide ? "display-p3" : "srgb", willReadFrequently: true })!;
        const t = image.naturalHeight / 4;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(image, 0, 0, w, t, 0, 0, w, t);
        ctx.drawImage(image, 0, t, w, t, 0, h - t, w, t);
        ctx.transform(0, -1, 1, 0, 0, h);
        ctx.drawImage(image, t, 2 * t, h - 2 * t, t, t, 0, h - 2 * t, t);
        ctx.drawImage(image, t, 3 * t, h - 2 * t, t, t, w - t, h - 2 * t, t);
        this.lastRim = { image, canvas };
        return canvas;
    }

    private paintMedia(source: CanvasImageSource, width: number, height: number, rect: DOMRect, style: CSSStyleDeclaration, still: boolean, tone?: string) {
        if (!width || !height || rect.width <= 0 || rect.height <= 0) return;
        const ctx = this.ctx;
        const fit = still ? "contain" : style.objectFit;
        let w = rect.width, h = rect.height;
        if (fit === "cover" || fit === "contain" || fit === "scale-down" || fit === "none") {
            let scale = fit === "cover" ? Math.max(w / width, h / height) : Math.min(w / width, h / height);
            if (fit === "none") scale = 1;
            if (fit === "scale-down") scale = Math.min(1, scale);
            w = width * scale;
            h = height * scale;
        }
        const [px = "50%", py = "50%"] = still ? ["50%", "0%"] : style.objectPosition.split(" ");
        const offset = (value: string, space: number) => value.endsWith("%") ? number(value) / 100 * space : number(value);
        ctx.save();
        this.roundedPath(rect, style, still ? 0 : number(style.borderLeftWidth) + number(style.paddingLeft));
        ctx.clip();
        if (tone) {
            // Paper: 1.125x - 0.125, so white stays white and pale strokes
            // pick up ink. Reverse: lift coloured code out of the dark editor
            // before the plate's chroma term can turn it back into solid ink.
            ctx.imageSmoothingQuality = "high";
            ctx.filter = figureFilter(tone);
        }
        try {
            if (tone && fit === "none" && w >= rect.width && h >= rect.height) {
                // Pan only the requested source window. Never filter a whole
                // multi-megapixel document at native size for a phone crop.
                ctx.drawImage(source, offset(px, w - rect.width), offset(py, h - rect.height),
                    rect.width, rect.height, rect.x, rect.y, rect.width, rect.height);
            } else {
                ctx.drawImage(source, rect.x + offset(px, rect.width - w), rect.y + offset(py, rect.height - h), w, h);
            }
        } catch { /* A decoded resource can become unavailable between paints. */ }
        ctx.restore();
    }

    private pseudo(element: Element, parent: DOMRect, name: string) {
        if (name === "::before" && element.hasAttribute("data-print-flow-source")) return;
        const style = element.ownerDocument.defaultView!.getComputedStyle(element, name);
        if (style.content === "none" || style.content === "normal" || style.display === "none" ||
            transparent(style.backgroundColor)) return;
        const left = number(style.left), top = number(style.top);
        const w = number(style.width) || parent.width - left - number(style.right);
        const h = number(style.height) || parent.height - top - number(style.bottom);
        if (w <= 0 || h <= 0) return;
        const x = style.left === "auto" && style.right !== "auto" ? parent.right - number(style.right) - w : parent.x + left;
        const y = style.top === "auto" && style.bottom !== "auto" ? parent.bottom - number(style.bottom) - h : parent.y + top;
        this.ctx.save();
        this.ctx.globalAlpha *= Number(style.opacity);
        this.paintBox(new DOMRect(x, y, w, h), style);
        this.ctx.restore();
    }

    private marker(element: HTMLLIElement, rect: DOMRect, style: CSSStyleDeclaration) {
        const type = style.listStyleType;
        if (type === "none") return;
        const marker = element.ownerDocument.defaultView!.getComputedStyle(element, "::marker");
        const ctx = this.ctx;
        ctx.save();
        ctx.font = `${style.fontWeight} ${style.fontSize} ${canvasFamily(style)}`;
        ctx.fillStyle = marker.color;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        const index = element.parentElement?.localName === "ol"
            ? (element.parentElement as HTMLOListElement).start + Array.from(element.parentElement.children).indexOf(element) : 1;
        const glyph = type === "disc" ? "•" : type === "circle" ? "◦" : type === "square" ? "▪" : index + ".";
        ctx.fillText(glyph, rect.left - 6, rect.top + (number(style.lineHeight) || number(style.fontSize)) / 2);
        ctx.restore();
    }

    private paintElement(element: Element, parentOpacity: number, underline?: CSSStyleDeclaration) {
        if ((ignoredTags.has(element.tagName) &&
            !(element.localName === "canvas" && element.ownerDocument !== document)) ||
            element.hasAttribute("data-page-print-overlay") || element.hasAttribute("data-print-defs") || element.hasAttribute("data-print-movie")) return;
        const style = this.style(element);
        if (style.display === "none" || style.contentVisibility === "hidden") return;
        const opacity = parentOpacity * Number(style.opacity);
        if (opacity <= 0) return;
        const ctx = this.ctx;
        const rect = element.getBoundingClientRect();
        // Keep zero-height wrappers and modest visual overflow (e.g. the
        // offset return icon, list markers and poster hover backgrounds).
        if (rect.height && (rect.top > this.viewport.top + this.viewport.height + 128 ||
            rect.bottom < this.viewport.top - 128) && style.display !== "contents") return;
        const visible = style.visibility === "visible";
        ctx.save();
        ctx.globalAlpha = opacity;
        if (visible && element !== element.ownerDocument.body && this.intersects(rect)) this.paintBox(rect, style);
        if (visible && element.localName === "li") this.marker(element as HTMLLIElement, rect, style);
        // Clip each axis independently: the animated headline and dashed label
        // both have overflow clipping that a plain text walk would lose.
        const clipX = /hidden|clip|scroll|auto/.test(style.overflowX);
        const clipY = /hidden|clip|scroll|auto/.test(style.overflowY);
        if (clipX || clipY) {
            const v = this.viewport;
            ctx.beginPath();
            ctx.rect(clipX ? rect.left : v.left, clipY ? rect.top : v.top,
                clipX ? rect.width : v.width, clipY ? rect.height : v.height);
            ctx.clip();
        }
        if (visible && element !== element.ownerDocument.body) this.pseudo(element, rect, "::before");
        if (visible && this.intersects(rect)) {
            this.paintReplaced(element, rect, style);
            // In streamed home markup the post-hydration image may not exist yet.
            if (element.hasAttribute("data-print-poster") && !element.querySelector("img")) {
                const src = element.closest("[data-print-src]")?.getAttribute("data-print-src");
                const poster = src && this.image(src, element);
                if (poster) this.paintMedia(poster, poster.naturalWidth, poster.naturalHeight, rect, style, false);
            }
        }
        const decoration = style.textDecorationLine.includes("underline") ? style : underline;
        if (!(isSvg(element) || isFrame(element))) {
            const children = Array.from(element.childNodes).filter(n => !(isElement(n) && this.separate.has(n)));
            const z = (node: Node) => isElement(node) ? number(this.style(node).zIndex) : 0;
            // Stable ordering preserves inline text and sibling order for equal z.
            children.sort((a, b) => z(a) - z(b));
            let after = visible && element !== element.ownerDocument.body;
            for (const child of children) {
                if (after && z(child) > 0) {
                    this.pseudo(element, rect, "::after");
                    after = false;
                }
                if (isElement(child)) this.paintElement(child, opacity, decoration);
                else if (visible && isText(child)) this.paintText(child, style, opacity, decoration);
            }
            if (after) this.pseudo(element, rect, "::after");
        }
        ctx.restore();
    }

    private paintText(node: Text, style: CSSStyleDeclaration, opacity: number, underline?: CSSStyleDeclaration) {
        const text = node.data;
        if (!text.trim()) return;
        const ctx = this.ctx;
        ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${canvasFamily(style)}`;
        ctx.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
        ctx.fontKerning = "normal";
        ctx.textBaseline = "alphabetic";
        ctx.textAlign = "left";
        const metrics = ctx.measureText("Mg");
        const ascent = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent;
        const descent = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent;
        const range = node.ownerDocument.createRange();
        range.selectNodeContents(node);
        // Selection is painted after ancestor boxes, directly behind its text.
        for (const line of range.getClientRects()) {
            for (const selected of this.selections) {
                const x = Math.max(line.left, selected.left), y = Math.max(line.top, selected.top);
                const right = Math.min(line.right, selected.right), bottom = Math.min(line.bottom, selected.bottom);
                if (right <= x || bottom <= y) continue;
                ctx.globalAlpha = 1;
                ctx.fillStyle = "#999";
                ctx.fillRect(x, y, right - x, bottom - y);
            }
        }
        if (underline) {
            const ink = textInk(underline.textDecorationColor, opacity, this.liveRiso);
            ctx.globalAlpha = ink.alpha;
            ctx.fillStyle = ink.color;
            const offset = number(underline.textUnderlineOffset) || number(style.fontSize) * 0.12;
            for (const line of range.getClientRects()) {
                const baseline = line.top + (line.height - ascent - descent) / 2 + ascent;
                ctx.fillRect(line.left, baseline + offset, line.width, Math.max(1, number(underline.textDecorationThickness)));
            }
        }
        const ink = textInk(style.color, opacity, this.liveRiso);
        ctx.globalAlpha = ink.alpha;
        ctx.fillStyle = ink.color;
        // In vertical writing modes the browser sets Latin words sideways, tops facing right.
        const vertical = style.writingMode.startsWith("vertical") || style.writingMode === "sideways-rl";
        const draw = (word: string, rect: DOMRect) => {
            if (!this.intersects(rect)) return;
            const transformed = style.textTransform === "uppercase" ? word.toUpperCase()
                : style.textTransform === "lowercase" ? word.toLowerCase() : word;
            if (vertical) {
                ctx.save();
                ctx.translate(rect.left + rect.width / 2, rect.top);
                ctx.rotate(Math.PI / 2);
                ctx.fillText(transformed, 0, -rect.width / 2 + (rect.width - ascent - descent) / 2 + ascent);
                ctx.restore();
                return;
            }
            const baseline = rect.top + (rect.height - ascent - descent) / 2 + ascent;
            ctx.fillText(transformed, rect.left, baseline);
        };
        for (const match of text.matchAll(/\S+/gu)) {
            const start = match.index!;
            range.setStart(node, start);
            range.setEnd(node, start + match[0].length);
            const rects = range.getClientRects();
            if (rects.length === 1) draw(match[0], rects[0]);
            else {
                // Long words can wrap; retain the browser's character positions.
                let offset = start;
                for (const character of match[0]) {
                    range.setStart(node, offset);
                    offset += character.length;
                    range.setEnd(node, offset);
                    const rect = range.getClientRects()[0];
                    if (rect) draw(character, rect);
                }
            }
        }
    }

    // Called only during layout indexing; scrolling reuses the existing tiles.
    syncFrames(root: Element) {
        const current = new Set(root.querySelectorAll("iframe"));
        for (const [frame, state] of this.frames) {
            if (!current.has(frame)) {
                state.cleanup();
                state.disconnect();
                state.mirror.dispose();
                this.frames.delete(frame);
            }
        }
        for (const frame of current) {
            if (this.frames.has(frame)) continue;
            const state = {
                mirror: new PageMirror(() => this.invalidate(frame)),
                document: null as Document | null,
                cleanup: () => {},
                disconnect: () => {},
            };
            const attach = () => {
                state.disconnect();
                state.mirror.dispose();
                state.document = null;
                try {
                    const doc = frame.contentDocument;
                    if (doc?.documentElement && doc.defaultView) {
                        state.document = doc;
                        const borrowedFonts = new Set<FontFace>();
                        const dirty = () => {
                            // Canvas text uses the parent document's font set.
                            doc.fonts.forEach(face => {
                                if (!document.fonts.has(face)) {
                                    document.fonts.add(face);
                                    borrowedFonts.add(face);
                                }
                            });
                            this.invalidate(frame);
                        };
                        const mutations = new MutationObserver(dirty);
                        mutations.observe(doc.documentElement, {
                            subtree: true, childList: true, characterData: true, attributes: true,
                        });
                        const resize = new ResizeObserver(dirty);
                        resize.observe(doc.documentElement);
                        const events = ["pointerover", "pointerout", "focusin", "focusout", "scroll", "load"];
                        events.forEach(type => doc.addEventListener(type, dirty, true));
                        doc.defaultView.addEventListener("resize", dirty);
                        doc.fonts.addEventListener("loadingdone", dirty);
                        void doc.fonts.ready.then(() => {
                            if (state.document === doc) dirty();
                        });
                        state.disconnect = () => {
                            mutations.disconnect();
                            resize.disconnect();
                            events.forEach(type => doc.removeEventListener(type, dirty, true));
                            doc.defaultView?.removeEventListener("resize", dirty);
                            doc.fonts.removeEventListener("loadingdone", dirty);
                            borrowedFonts.forEach(face => document.fonts.delete(face));
                        };
                    }
                } catch { /* Cross-origin frames retain their still fallback. */ }
                this.invalidate(frame);
            };
            frame.addEventListener("load", attach);
            state.cleanup = () => frame.removeEventListener("load", attach);
            this.frames.set(frame, state);
            attach();
        }
    }

    dispose() {
        for (const state of this.frames.values()) {
            state.cleanup();
            state.disconnect();
            state.mirror.dispose();
        }
        this.frames.clear();
        for (const image of this.images.values()) image.onload = image.onerror = null;
        this.images.clear();
        if (this.lastRim) this.lastRim.canvas.width = 0;
        this.lastRim = undefined;
        this.pending.clear();
    }
}

export function selectionRects(doc: Document = document) {
    const rects: DOMRect[] = [];
    const selection = doc.getSelection();
    if (selection && !selection.isCollapsed) {
        for (let i = 0; i < selection.rangeCount; i++) {
            rects.push(...selection.getRangeAt(i).getClientRects());
        }
    }
    return rects;
}
