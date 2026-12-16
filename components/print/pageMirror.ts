// The original DOM supplies layout, selection and hit testing. Rasterize
// only the requested transparent patch, in client coordinates.
export type MirrorViewport = {
    width: number;
    height: number;
    left: number;
    top: number;
    dpr: number;
};

const ignoredTags = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "CANVAS", "HEAD", "SOURCE"]);
const number = (value: string) => Number.parseFloat(value) || 0;
const transparent = (color: string) => color === "transparent" || /^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(color) || /\/\s*0(?:\.0+)?\s*\)$/.test(color);

const textInkExponent = 3;
const textColors = new Map<string, number[]>();
let textColorContext: CanvasRenderingContext2D | null = null;

function textInk(color: string, opacity: number) {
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
    private selections: DOMRect[] = [];
    private viewport!: MirrorViewport;
    private styles = new WeakMap<Element, CSSStyleDeclaration>();
    readonly separate = new Set<Element>();

    constructor(private readonly invalidate: (element: Element) => void) {
        if (!this.ctx) throw new Error("Page print needs a 2D canvas");
    }

    private style(element: Element) {
        let style = this.styles.get(element);
        if (!style) {
            style = getComputedStyle(element);
            this.styles.set(element, style);
        }
        return style;
    }

    private intersects(rect: DOMRect) {
        const v = this.viewport;
        return rect.width > 0 && rect.height > 0 && rect.right > v.left && rect.bottom > v.top &&
            rect.left < v.left + v.width && rect.top < v.top + v.height;
    }

    paint(viewport: MirrorViewport, root: Element) {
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
        this.selections = selectionRects();
        this.paintElement(root, 1);
        return this.canvas;
    }

    private roundedPath(rect: DOMRect, style: CSSStyleDeclaration) {
        const radius = (value: string) => value.endsWith("%")
            ? Math.min(rect.width, rect.height) * number(value) / 100 : number(value);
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
        for (const [borderStyle, width, color, x, y, w, h] of sides) {
            if (borderStyle !== "solid" || !number(width) || transparent(color)) continue;
            ctx.fillStyle = color;
            ctx.fillRect(x, y, w, h);
        }
        ctx.restore();
        ctx.restore();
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

    private paintReplaced(element: Element, rect: DOMRect, style: CSSStyleDeclaration) {
        let source = "";
        const frame = element instanceof HTMLIFrameElement;
        if (frame) {
            this.roundedPath(rect, style);
            this.ctx.fillStyle = "white"; // white on the plate means uninked paper
            this.ctx.fill();
            source = element.dataset.printStill || "";
        } else if (element instanceof HTMLImageElement) {
            source = element.currentSrc || element.src;
        } else if (element instanceof SVGSVGElement) {
            const svg = element.cloneNode(true) as SVGSVGElement;
            svg.setAttribute("width", String(rect.width));
            svg.setAttribute("height", String(rect.height));
            svg.style.color = style.color;
            svg.style.stroke = style.stroke;
            svg.style.fill = style.fill;
            const markup = new XMLSerializer().serializeToString(svg);
            source = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);
        } else return;
        const image = this.image(source, element);
        if (!image) return;
        const left = number(style.paddingLeft) + number(style.borderLeftWidth);
        const top = number(style.paddingTop) + number(style.borderTopWidth);
        const box = new DOMRect(rect.left + left, rect.top + top,
            rect.width - left - number(style.paddingRight) - number(style.borderRightWidth),
            rect.height - top - number(style.paddingBottom) - number(style.borderBottomWidth));
        this.paintMedia(image, image.naturalWidth, image.naturalHeight, box, style, frame);
    }

    private paintMedia(source: CanvasImageSource, width: number, height: number, rect: DOMRect, style: CSSStyleDeclaration, still: boolean) {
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
        this.roundedPath(rect, style);
        ctx.clip();
        try {
            ctx.drawImage(source, rect.x + offset(px, rect.width - w), rect.y + offset(py, rect.height - h), w, h);
        } catch { /* A decoded resource can become unavailable between paints. */ }
        ctx.restore();
    }

    private pseudo(element: Element, parent: DOMRect, name: string) {
        const style = getComputedStyle(element, name);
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
        const marker = getComputedStyle(element, "::marker");
        const ctx = this.ctx;
        ctx.save();
        ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        ctx.fillStyle = marker.color;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        const index = element.parentElement instanceof HTMLOListElement
            ? element.parentElement.start + Array.from(element.parentElement.children).indexOf(element) : 1;
        const glyph = type === "disc" ? "•" : type === "circle" ? "◦" : type === "square" ? "▪" : index + ".";
        ctx.fillText(glyph, rect.left - 6, rect.top + (number(style.lineHeight) || number(style.fontSize)) / 2);
        ctx.restore();
    }

    private paintElement(element: Element, parentOpacity: number, underline?: CSSStyleDeclaration) {
        if (ignoredTags.has(element.tagName) || element.hasAttribute("data-page-print-overlay")) return;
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
        if (visible && element !== document.body && this.intersects(rect)) this.paintBox(rect, style);
        if (visible && element instanceof HTMLLIElement) this.marker(element, rect, style);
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
        if (visible && element !== document.body) this.pseudo(element, rect, "::before");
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
        if (!(element instanceof SVGSVGElement || element instanceof HTMLIFrameElement)) {
            const children = Array.from(element.childNodes).filter(n => !(n instanceof Element && this.separate.has(n)));
            const z = (node: Node) => node instanceof Element ? number(this.style(node).zIndex) : 0;
            // Stable ordering preserves inline text and sibling order for equal z.
            children.sort((a, b) => z(a) - z(b));
            let after = visible && element !== document.body;
            for (const child of children) {
                if (after && z(child) > 0) {
                    this.pseudo(element, rect, "::after");
                    after = false;
                }
                if (child instanceof Element) this.paintElement(child, opacity, decoration);
                else if (visible && child instanceof Text) this.paintText(child, style, opacity, decoration);
            }
            if (after) this.pseudo(element, rect, "::after");
        }
        ctx.restore();
    }

    private paintText(node: Text, style: CSSStyleDeclaration, opacity: number, underline?: CSSStyleDeclaration) {
        const text = node.data;
        if (!text.trim()) return;
        const ctx = this.ctx;
        ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        ctx.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
        ctx.fontKerning = "normal";
        ctx.textBaseline = "alphabetic";
        ctx.textAlign = "left";
        const metrics = ctx.measureText("Mg");
        const ascent = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent;
        const descent = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent;
        const range = document.createRange();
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
            const ink = textInk(underline.textDecorationColor, opacity);
            ctx.globalAlpha = ink.alpha;
            ctx.fillStyle = ink.color;
            const offset = number(underline.textUnderlineOffset) || number(style.fontSize) * 0.12;
            for (const line of range.getClientRects()) {
                const baseline = line.top + (line.height - ascent - descent) / 2 + ascent;
                ctx.fillRect(line.left, baseline + offset, line.width, Math.max(1, number(underline.textDecorationThickness)));
            }
        }
        const ink = textInk(style.color, opacity);
        ctx.globalAlpha = ink.alpha;
        ctx.fillStyle = ink.color;
        const draw = (word: string, rect: DOMRect) => {
            if (!this.intersects(rect)) return;
            const baseline = rect.top + (rect.height - ascent - descent) / 2 + ascent;
            const transformed = style.textTransform === "uppercase" ? word.toUpperCase()
                : style.textTransform === "lowercase" ? word.toLowerCase() : word;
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

    dispose() {
        for (const image of this.images.values()) image.onload = image.onerror = null;
        this.images.clear();
        this.pending.clear();
    }
}

export function selectionRects() {
    const rects: DOMRect[] = [];
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) {
        for (let i = 0; i < selection.rangeCount; i++) {
            rects.push(...selection.getRangeAt(i).getClientRects());
        }
    }
    return rects;
}
