// A deliberately small DOM painter for the homepage prototype. Layout, hit testing,
// selection and accessibility still belong to the real document.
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

export class PageMirror {
    readonly canvas = document.createElement("canvas");
    private readonly ctx = this.canvas.getContext("2d")!;
    private readonly images = new Map<string, HTMLImageElement>();
    private readonly videos = new Map<HTMLVideoElement, HTMLVideoElement>();
    private readonly visibleVideos = new Set<HTMLVideoElement>();
    private selections: DOMRect[] = [];
    private viewport!: MirrorViewport;
    private styles = new WeakMap<Element, CSSStyleDeclaration>();
    hasPlayingVideo = false;

    constructor(private readonly invalidate: () => void) {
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

    paint(viewport: MirrorViewport) {
        this.viewport = viewport;
        this.styles = new WeakMap();
        this.hasPlayingVideo = false;
        this.visibleVideos.clear();
        const width = Math.ceil(viewport.width * viewport.dpr);
        const height = Math.ceil(viewport.height * viewport.dpr);
        if (this.canvas.width !== width || this.canvas.height !== height) {
            this.canvas.width = width;
            this.canvas.height = height;
        }
        const ctx = this.ctx;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, width, height);
        ctx.setTransform(width / viewport.width, 0, 0, height / viewport.height,
            -viewport.left * width / viewport.width, -viewport.top * height / viewport.height);
        this.selections = [];
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed) {
            for (let i = 0; i < selection.rangeCount; i++) {
                this.selections.push(...Array.from(selection.getRangeAt(i).getClientRects()));
            }
        }
        this.paintElement(document.body, 1);
        // Release detached CORS video companions when the playlist advances.
        for (const [source, video] of this.videos) {
            if (!this.visibleVideos.has(source)) video.pause();
            if (!source.isConnected) {
                video.pause();
                video.removeAttribute("src");
                video.load();
                this.videos.delete(source);
            }
        }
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

    private image(src: string) {
        let image = this.images.get(src);
        if (!image) {
            image = new Image();
            image.crossOrigin = "anonymous";
            image.onload = this.invalidate;
            image.onerror = this.invalidate;
            image.src = src;
            this.images.set(src, image);
        }
        return image.complete && image.naturalWidth ? image : null;
    }

    private paintMedia(source: CanvasImageSource, width: number, height: number, rect: DOMRect, style: CSSStyleDeclaration) {
        if (!width || !height) return;
        const ctx = this.ctx;
        const fit = style.objectFit;
        let w = rect.width, h = rect.height;
        if (fit === "cover" || fit === "contain" || fit === "scale-down" || fit === "none") {
            let scale = fit === "cover" ? Math.max(w / width, h / height) : Math.min(w / width, h / height);
            if (fit === "none") scale = 1;
            if (fit === "scale-down") scale = Math.min(1, scale);
            w = width * scale;
            h = height * scale;
        }
        const [px = "50%", py = "50%"] = style.objectPosition.split(" ");
        const offset = (value: string, space: number) => value.endsWith("%") ? number(value) / 100 * space : number(value);
        ctx.save();
        this.roundedPath(rect, style);
        ctx.clip();
        ctx.drawImage(source, rect.x + offset(px, rect.width - w), rect.y + offset(py, rect.height - h), w, h);
        ctx.restore();
    }

    private paintVideo(source: HTMLVideoElement, rect: DOMRect, style: CSSStyleDeclaration) {
        if (source.readyState < 2 || !source.currentSrc) return;
        this.visibleVideos.add(source);
        this.hasPlayingVideo ||= !source.paused && !source.ended;
        // The existing about player does not request CORS. A separate anonymous
        // decoder keeps the mirror origin-clean without changing its playback.
        let video = this.videos.get(source);
        if (!video) {
            video = document.createElement("video");
            video.crossOrigin = "anonymous";
            video.muted = true;
            video.playsInline = true;
            video.preload = "auto";
            video.onloadeddata = this.invalidate;
            video.onseeked = this.invalidate;
            video.src = source.currentSrc;
            this.videos.set(source, video);
        } else if (video.src !== source.currentSrc) {
            video.src = source.currentSrc;
        }
        if (video.readyState < 2) return;
        if (Math.abs(video.currentTime - source.currentTime) > 0.15 && !video.seeking) video.currentTime = source.currentTime;
        video.playbackRate = source.playbackRate;
        video.loop = source.loop;
        if (source.paused) video.pause();
        else if (video.paused) void video.play().catch(() => {});
        this.paintMedia(video, video.videoWidth, video.videoHeight, rect, style);
    }

    private paintElement(element: Element, parentOpacity: number) {
        if (ignoredTags.has(element.tagName) || element.hasAttribute("data-page-print-overlay")) return;
        const style = this.style(element);
        if (style.display === "none" || style.contentVisibility === "hidden") return;
        const opacity = parentOpacity * Number(style.opacity);
        if (opacity <= 0) return;
        const ctx = this.ctx;
        const rect = element.getBoundingClientRect();
        const visible = style.visibility === "visible";
        ctx.save();
        ctx.globalAlpha = opacity;
        if (visible && this.intersects(rect)) this.paintBox(rect, style);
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
        const posterSrc = element.getAttribute("data-print-src");
        if (visible && posterSrc) {
            const anchor = element.querySelector("[data-print-poster]");
            const image = this.image(posterSrc);
            if (anchor && image && this.intersects(anchor.getBoundingClientRect())) {
                this.paintMedia(image, image.naturalWidth, image.naturalHeight, anchor.getBoundingClientRect(), this.style(anchor));
            }
        }
        if (visible && this.intersects(rect)) {
            if (element instanceof HTMLImageElement && !element.closest("[data-print-src]")) {
                const image = this.image(element.currentSrc || element.src);
                if (image) this.paintMedia(image, image.naturalWidth, image.naturalHeight, rect, style);
            } else if (element instanceof HTMLVideoElement) {
                this.paintVideo(element, rect, style);
            }
        }
        for (const child of element.childNodes) {
            if (child instanceof Element) this.paintElement(child, opacity);
            else if (visible && child.nodeType === Node.TEXT_NODE) this.paintText(child as Text, style, opacity);
        }
        ctx.restore();
    }

    private paintText(node: Text, style: CSSStyleDeclaration, opacity: number) {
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
        ctx.globalAlpha = opacity;
        ctx.fillStyle = style.color;
        const draw = (word: string, rect: DOMRect) => {
            if (!this.intersects(rect)) return;
            const baseline = rect.top + (rect.height - ascent - descent) / 2 + ascent;
            const transformed = style.textTransform === "uppercase" ? word.toUpperCase()
                : style.textTransform === "lowercase" ? word.toLowerCase() : word;
            ctx.fillText(transformed, rect.left, baseline);
            if (style.textDecorationLine.includes("underline")) {
                ctx.fillRect(rect.left, baseline + number(style.fontSize) * 0.12, rect.width, Math.max(1, number(style.textDecorationThickness)));
            }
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
        for (const video of this.videos.values()) {
            video.onloadeddata = video.onseeked = null;
            video.pause();
            video.removeAttribute("src");
            video.load();
        }
        this.videos.clear();
    }
}
