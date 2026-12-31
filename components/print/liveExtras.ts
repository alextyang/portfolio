import { FlowPrinter } from "./flowPrinter";
import { place, RASTER } from "./printBands";
import { liningFamily } from "./liningDigits";
import { calibrateLiveInkOpacity } from "./pageMirror";
import type { Printer } from "./livePrinter";

const GUTTER = 4;
const PROOF_RGB = "rgb(45, 56, 138)";
const PAPER_RGB = "rgb(237, 238, 242)";
const RAIL_TRACK_RGB = "rgba(45, 56, 138, 0.32)";

export function snapDoc(n: number) {
    return Math.round(n * RASTER) / RASTER;
}

export function encodeCanvas(canvas: HTMLCanvasElement, done: (url: string | null) => void) {
    // View Transitions suppress idle/rendering tasks in Chromium and WebKit,
    // which stalls canvas.toBlob() for ~1s per element; use synchronous toDataURL
    // only while preparing a transition snapshot and keep async toBlob elsewhere.
    if (document.documentElement.hasAttribute("data-vt-preparing")) {
        try {
            const url = canvas.toDataURL("image/png");
            canvas.width = 0;
            canvas.height = 0;
            done(url);
        } catch {
            canvas.width = 0;
            canvas.height = 0;
            done(null);
        }
        return;
    }
    canvas.toBlob(blob => {
        canvas.width = 0;
        canvas.height = 0;
        done(blob ? URL.createObjectURL(blob) : null);
    });
}

export function afterImageReady(url: string, onReady: () => void, onFail: () => void) {
    // During View Transition snapshot preparation, Chromium can defer img.decode()
    // indefinitely while rendering is suppressed; apply synchronous data: URLs
    // immediately so whenScreenReady() never stalls until maxTimer.
    if (document.documentElement.hasAttribute("data-vt-preparing") && url.startsWith("data:")) {
        onReady();
        return;
    }
    const img = new Image();
    img.src = url;
    void img.decode().then(onReady, onFail);
}

export function revokeIfBlob(url: string) {
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
}

export function isTransparentColor(color: string) {
    if (!color || color === "transparent") return true;
    const m = /rgba?\(([^)]+)\)/.exec(color);
    if (m) {
        const parts = m[1].split(/[,\s/]+/).filter(Boolean);
        return parts.length >= 4 && Number.parseFloat(parts[3]) <= 0.005;
    }
    const ok = /\/\s*([\d.]+)\s*\)$/.exec(color);
    if (ok) return Number.parseFloat(ok[1]) <= 0.005;
    return false;
}

export function isActuallyVisible(el: Element, ignoreSelfOpacity = false): boolean {
    if (!el.isConnected) return false;
    for (let node: Element | null = el; node; node = node.parentElement) {
        if (node.hasAttribute("inert")) return false;
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden") return false;
        if (!(node === el && ignoreSelfOpacity) && Number(style.opacity) <= 0.01) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
}

function getEffectiveOpacity(el: Element): number {
    let op = 1;
    for (let node: Element | null = el; node; node = node.parentElement) {
        const s = getComputedStyle(node);
        if (s.visibility === "hidden" || s.display === "none") return 0;
        op *= Number(s.opacity);
        if (op <= 0.005) return 0;
    }
    return op;
}

function hasVisibleBorder(style: CSSStyleDeclaration) {
    const sides = [
        [style.borderTopWidth, style.borderTopStyle, style.borderTopColor],
        [style.borderRightWidth, style.borderRightStyle, style.borderRightColor],
        [style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor],
        [style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor],
    ] as const;
    return sides.some(([w, st, c]) => Number.parseFloat(w) > 0 && st !== "none" && !isTransparentColor(c));
}

function isPaperOrWhite(color: string) {
    if (isTransparentColor(color)) return true;
    const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color);
    if (!m) return false;
    const r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
    return r >= 250 && g >= 250 && b >= 250;
}

const SKIP_ROOT = "[data-page-print-overlay], [data-print-defs], [data-print-movie], [data-print-halftone-dodge], [data-print-halftone-burn], [data-print-halftone-clamp], [data-print-movie-ink], [data-print-movie-paper], script, style, noscript, .sr-only, .printer-art-stack, [data-print-glass], .ink-window";

function distanceFromViewport(rect: DOMRect) {
    if (rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth) return -1;
    if (rect.bottom <= 0) return -rect.bottom;
    if (rect.top >= innerHeight) return rect.top - innerHeight;
    return Math.max(0, Math.abs((rect.top + rect.bottom) / 2 - innerHeight / 2));
}

function makeVisibilityCache() {
    const cache = new Map<Element, boolean>();
    const styles = new WeakMap<Element, CSSStyleDeclaration>();
    const styleOf = (el: Element) => {
        let s = styles.get(el);
        if (!s) {
            s = getComputedStyle(el);
            styles.set(el, s);
        }
        return s;
    };
    const isVisible = function (el: Element, ignoreSelfOpacity = false): boolean {
        if (!el.isConnected) return false;
        if (!ignoreSelfOpacity) {
            const hit = cache.get(el);
            if (hit !== undefined) return hit;
        }
        const chain: Element[] = [];
        let ok = true;
        for (let node: Element | null = el; node; node = node.parentElement) {
            if (node !== el) {
                const hit = cache.get(node);
                if (hit !== undefined) {
                    ok = hit;
                    break;
                }
            }
            if (node.hasAttribute("inert")) { ok = false; break; }
            const style = styleOf(node);
            if (style.display === "none" || style.visibility === "hidden") { ok = false; break; }
            if (!(node === el && ignoreSelfOpacity) && Number(style.opacity) <= 0.01) { ok = false; break; }
            if (!(node === el && ignoreSelfOpacity)) chain.push(node);
        }
        if (ok) {
            for (const n of chain) cache.set(n, true);
            const r = el.getBoundingClientRect();
            const res = r.width > 0.5 && r.height > 0.5;
            if (!ignoreSelfOpacity) cache.set(el, res);
            return res;
        }
        // Only cache failures when we didn't ignore self opacity.
        if (!ignoreSelfOpacity) cache.set(el, false);
        return false;
    };
    return Object.assign(isVisible, { styleOf });
}

function hasFixedOrStickyAncestor(el: Element): boolean {
    for (let node: Element | null = el; node; node = node.parentElement) {
        const s = getComputedStyle(node);
        if (s.position === "fixed" || s.position === "sticky") return true;
    }
    return false;
}

function hasDynamicAncestor(el: Element): boolean {
    for (let node: Element | null = el; node; node = node.parentElement) {
        const s = getComputedStyle(node);
        if (s.position === "fixed" || s.position === "sticky") return true;
        if (s.transform !== "none" || s.willChange.includes("transform") || s.willChange.includes("opacity")) return true;
    }
    return false;
}

const MAX_SVG_CACHE = 64;

function setStyleIfChanged(style: CSSStyleDeclaration, prop: "display" | "left" | "top" | "width" | "height" | "opacity" | "transform", value: string) {
    if (style[prop] !== value) style[prop] = value;
}

// Print inline SVGs once via the live shader, sharing cached outputs for
// identical icons (e.g. repeated carousel arrows), and track CSS transform/opacity
// during hover transitions (e.g. Return arrow slide) without re-running WebGL.
class SvgPrinter {
    private readonly entries = new Map<SVGSVGElement, {
        img: HTMLImageElement;
        url: string;
        key: string;
        html: string;
        w: number;
        h: number;
        color: string;
        generation: number;
        dynamic: boolean;
        scrollDynamic: boolean;
        bakeWrapper: boolean;
    }>();
    private readonly cache = new Map<string, string>();
    private readonly pending = new Set<string>();
    private readonly queue = new Set<SVGSVGElement>();
    private readonly waitersByKey = new Map<string, Set<SVGSVGElement>>();
    private count = 0;
    private disposed = false;

    constructor(private gpu: Printer, private host: HTMLElement, private onReady?: () => void) {}

    get metrics() { return this.entries.size; }
    get draws() { return this.count; }
    get pendingCount() { return this.pending.size; }
    get queueCount() { return this.queue.size; }

    scan(isVisible = makeVisibilityCache()) {
        const active = new Set<SVGSVGElement>();
        const positions: Array<{ svg: SVGSVGElement; entry: NonNullable<ReturnType<SvgPrinter["entries"]["get"]>>; rect: DOMRect; opacity: number; transform: string }> = [];
        for (const svg of document.querySelectorAll<SVGSVGElement>("svg")) {
            if (svg.closest(SKIP_ROOT)) continue;
            if (svg.closest("[data-ink], [data-live-ink]")) continue;
            if (!isVisible(svg, svg.dataset.liveSvgReady === "1")) continue;
            const style = isVisible.styleOf(svg);
            const { rect, transform } = this.unrotatedRect(svg, style);
            if (rect.width < 2 || rect.height < 2) continue;
            active.add(svg);
            const entry = this.entries.get(svg);
            const w = Math.round(rect.width * RASTER) / RASTER;
            const h = Math.round(rect.height * RASTER) / RASTER;
            const html = svg.innerHTML;
            if (entry && entry.w === w && entry.h === h && entry.html === html && entry.color === style.color) {
                const opParent = entry.bakeWrapper ? svg.parentElement?.parentElement : svg.parentElement;
                const op = opParent ? getEffectiveOpacity(opParent) : 1;
                positions.push({ svg, entry, rect, opacity: op, transform });
                this.queue.delete(svg);
            } else {
                this.queue.add(svg);
            }
        }
        const sx = scrollX;
        const sy = scrollY;
        for (const p of positions) {
            this.applyPosition(p.entry.img, p.rect, p.opacity, p.transform, sx, sy);
        }
        for (const [svg, entry] of this.entries) {
            if (!active.has(svg) || !svg.isConnected) {
                entry.generation++;
                entry.img.remove();
                delete svg.dataset.liveSvgReady;
                this.entries.delete(svg);
                this.queue.delete(svg);
            }
        }
        for (const svg of this.queue) {
            if (!active.has(svg) || !svg.isConnected) this.queue.delete(svg);
        }
        for (const [key, waiters] of this.waitersByKey) {
            for (const svg of waiters) {
                if (!active.has(svg) || !svg.isConnected) waiters.delete(svg);
            }
            if (!waiters.size && !this.pending.has(key)) this.waitersByKey.delete(key);
        }
    }

    step(deadlineMs: number, inViewOnly = false): boolean {
        if (!this.queue.size) return false;
        const candidates: Array<{ svg: SVGSVGElement; dist: number }> = [];
        for (const svg of this.queue) {
            if (!svg.isConnected) {
                this.queue.delete(svg);
                continue;
            }
            // Match hasInViewQueued/Pending visibility check (raw client rect)
            // so rotated SVGs never spin on the viewport boundary.
            const dist = distanceFromViewport(svg.getBoundingClientRect());
            if (!inViewOnly || dist < 0) candidates.push({ svg, dist });
        }
        candidates.sort((a, b) => a.dist - b.dist);
        let didWork = false;
        for (const { svg } of candidates) {
            if (didWork && !inViewOnly && performance.now() >= deadlineMs) break;
            if (!this.queue.delete(svg)) continue;
            const rect = this.unrotatedRect(svg).rect;
            if (rect.width >= 2 && rect.height >= 2) {
                this.ensure(svg, rect);
                didWork = true;
            }
        }
        return didWork;
    }

    hasInViewQueued(): boolean {
        for (const svg of this.queue) {
            if (svg.isConnected && distanceFromViewport(svg.getBoundingClientRect()) < 0) return true;
        }
        return false;
    }

    hasInViewPending(): boolean {
        if (this.hasInViewQueued()) return true;
        for (const set of this.waitersByKey.values()) {
            for (const svg of set) {
                if (svg.isConnected && distanceFromViewport(svg.getBoundingClientRect()) < 0) return true;
            }
        }
        return false;
    }

    private wrapperForInk(svg: SVGSVGElement): HTMLElement | null {
        const parent = svg.parentElement;
        if (!parent || parent.matches("[data-ink-action], .case-carousel-edge, .case-carousel-slide, .case-disclosure-panel")) {
            return null;
        }
        return parent.parentElement?.matches("[data-ink-action]") ? parent : null;
    }

    private isCaseArrow(svg: SVGSVGElement): boolean {
        const wrapper = svg.parentElement;
        return !!wrapper?.matches("[data-case-page] [data-ink-action] > div") &&
            !!wrapper.nextElementSibling?.matches("[data-ink$='-author'], [data-ink$='-return']");
    }

    private calibratedSvgOpacity(svg: SVGSVGElement, inkOpacity: number): number {
        return this.isCaseArrow(svg) ? calibrateLiveInkOpacity(inkOpacity) : inkOpacity;
    }

    private sampleTone<T>(svg: SVGSVGElement, read: () => T): T {
        const marked: HTMLElement[] = [];
        const owner = svg.closest<HTMLElement>("[data-ink-action]");
        const wrapper = this.wrapperForInk(svg);
        for (const node of [owner, wrapper]) {
            if (node && !node.hasAttribute("data-ink-sampling-tone")) {
                node.dataset.inkSamplingTone = "";
                marked.push(node);
            }
        }
        const hadReady = svg.dataset.liveSvgReady;
        if (hadReady !== undefined) delete svg.dataset.liveSvgReady;
        const hadSvgSampling = svg.hasAttribute("data-ink-sampling-tone");
        if (!hadSvgSampling) svg.dataset.inkSamplingTone = "";
        try {
            return read();
        } finally {
            if (!hadSvgSampling) delete svg.dataset.inkSamplingTone;
            if (hadReady !== undefined) svg.dataset.liveSvgReady = hadReady;
            for (const node of marked) delete node.dataset.inkSamplingTone;
        }
    }

    private unrotatedRect(svg: SVGSVGElement, style = getComputedStyle(svg)): { rect: DOMRect; transform: string } {
        const bounds = svg.getBoundingClientRect();
        const tf = style.transform;
        if (!tf || tf === "none") return { rect: bounds, transform: "" };
        const bw = Number.parseFloat(style.width);
        const bh = Number.parseFloat(style.height);
        if (!(bw > 0 && bh > 0)) return { rect: bounds, transform: tf };
        const padX = style.boxSizing === "border-box" ? 0
            : (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0) +
              (Number.parseFloat(style.borderLeftWidth) || 0) + (Number.parseFloat(style.borderRightWidth) || 0);
        const padY = style.boxSizing === "border-box" ? 0
            : (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0) +
              (Number.parseFloat(style.borderTopWidth) || 0) + (Number.parseFloat(style.borderBottomWidth) || 0);
        const w = bw + padX;
        const h = bh + padY;
        const m = new DOMMatrixReadOnly(tf);
        const cx = bounds.left + bounds.width / 2 - m.m41;
        const cy = bounds.top + bounds.height / 2 - m.m42;
        return { rect: new DOMRect(cx - w / 2, cy - h / 2, w, h), transform: tf };
    }

    private readSvgOpacity(svg: SVGSVGElement): { inkOpacity: number; ancestorOpacity: number; bakeWrapper: boolean } {
        const wrapper = this.wrapperForInk(svg);
        const parent = svg.parentElement;
        const selfOp = Number(getComputedStyle(svg).opacity);
        const clampedSelf = Number.isFinite(selfOp) ? Math.max(0, Math.min(1, selfOp)) : 1;
        if (!wrapper) {
            return {
                inkOpacity: clampedSelf,
                ancestorOpacity: parent ? getEffectiveOpacity(parent) : 1,
                bakeWrapper: false,
            };
        }
        const rawWrap = Number(getComputedStyle(wrapper).opacity);
        const wrapOp = Number.isFinite(rawWrap) ? Math.max(0, Math.min(1, rawWrap)) : 1;
        const ancestorOpacity = wrapper.parentElement ? getEffectiveOpacity(wrapper.parentElement) : 1;
        return {
            inkOpacity: clampedSelf * wrapOp,
            ancestorOpacity,
            bakeWrapper: true,
        };
    }

    private svgKey(svg: SVGSVGElement, w: number, h: number, color: string, stroke: string,
        strokeWidth: string, strokeLinecap: string, strokeLinejoin: string, fill: string, inkOpacity: number) {
        return `${w}x${h}|${inkOpacity.toFixed(3)}|${color}|${stroke}|${strokeWidth}|${strokeLinecap}|${strokeLinejoin}|${fill}|${svg.innerHTML}`;
    }

    interact(target: EventTarget | null) {
        if (!(target instanceof Element)) return;
        const owner = target.closest("[data-ink-action]");
        if (!owner) return;
        for (const svg of owner.querySelectorAll<SVGSVGElement>("svg")) {
            if (svg.closest(SKIP_ROOT) || svg.closest("[data-ink], [data-live-ink]")) continue;
            if (!isActuallyVisible(svg, svg.dataset.liveSvgReady === "1")) continue;
            const rect = this.unrotatedRect(svg).rect;
            if (rect.width < 2 || rect.height < 2) continue;
            this.ensure(svg, rect);
        }
    }

    syncPositions(forceAll = false, scrollOnly = false) {
        const sx = scrollX;
        const sy = scrollY;
        const updates: Array<{
            img: HTMLImageElement;
            visible: boolean;
            left: number;
            top: number;
            width: number;
            height: number;
            opacity: string;
            transform: string;
        }> = [];
        for (const [svg, entry] of this.entries) {
            if (scrollOnly && !entry.scrollDynamic) continue;
            if (!forceAll && !entry.dynamic) continue;
            if (!svg.isConnected || !isActuallyVisible(svg, svg.dataset.liveSvgReady === "1")) {
                updates.push({ img: entry.img, visible: false, left: 0, top: 0, width: 0, height: 0, opacity: "1", transform: "" });
                continue;
            }
            const style = getComputedStyle(svg);
            const { rect, transform } = this.unrotatedRect(svg, style);
            const opParent = entry.bakeWrapper ? svg.parentElement?.parentElement : svg.parentElement;
            const op = opParent ? getEffectiveOpacity(opParent) : 1;
            updates.push({
                img: entry.img,
                visible: true,
                left: rect.left + sx - GUTTER,
                top: rect.top + sy - GUTTER,
                width: rect.width + GUTTER * 2,
                height: rect.height + GUTTER * 2,
                opacity: String(op),
                transform,
            });
        }
        for (const u of updates) {
            if (!u.visible) {
                setStyleIfChanged(u.img.style, "display", "none");
                continue;
            }
            setStyleIfChanged(u.img.style, "display", "block");
            setStyleIfChanged(u.img.style, "left", `${u.left}px`);
            setStyleIfChanged(u.img.style, "top", `${u.top}px`);
            setStyleIfChanged(u.img.style, "width", `${u.width}px`);
            setStyleIfChanged(u.img.style, "height", `${u.height}px`);
            setStyleIfChanged(u.img.style, "opacity", u.opacity);
            setStyleIfChanged(u.img.style, "transform", u.transform);
        }
    }

    private ensure(svg: SVGSVGElement, rect: DOMRect) {
        const sampled = this.sampleTone(svg, () => {
            const style = getComputedStyle(svg);
            const opacity = this.readSvgOpacity(svg);
            const origShapes = svg.querySelectorAll("path, circle, rect, line, polyline, polygon");
            const shapeStyles = Array.from(origShapes, node => {
                const cs = getComputedStyle(node);
                return {
                    stroke: cs.stroke,
                    strokeWidth: cs.strokeWidth,
                    strokeLinecap: cs.strokeLinecap,
                    strokeLinejoin: cs.strokeLinejoin,
                    fill: cs.fill,
                    opacity: cs.opacity,
                };
            });
            return {
                color: style.color,
                stroke: style.stroke,
                strokeWidth: style.strokeWidth,
                strokeLinecap: style.strokeLinecap,
                strokeLinejoin: style.strokeLinejoin,
                fill: style.fill,
                transform: style.transform === "none" ? "" : style.transform,
                shapeStyles,
                ...opacity,
            };
        });
        const { inkOpacity, ancestorOpacity, bakeWrapper } = sampled;
        const w = Math.round(rect.width * RASTER) / RASTER;
        const h = Math.round(rect.height * RASTER) / RASTER;
        if (inkOpacity <= 0.005) return;
        const drawOpacity = this.calibratedSvgOpacity(svg, inkOpacity);
        const html = svg.innerHTML;
        const key = this.svgKey(svg, w, h, sampled.color, sampled.stroke, sampled.strokeWidth,
            sampled.strokeLinecap, sampled.strokeLinejoin, sampled.fill, drawOpacity);
        const existing = this.entries.get(svg);
        if (existing && existing.key === key) {
            existing.w = w;
            existing.h = h;
            existing.html = html;
            existing.color = sampled.color;
            this.applyPosition(existing.img, rect, ancestorOpacity, sampled.transform);
            return;
        }
        const cached = this.cache.get(key);
        if (cached) {
            this.mount(svg, key, cached, rect, ancestorOpacity, bakeWrapper, w, h, html, sampled.color, sampled.transform);
            return;
        }
        let waiters = this.waitersByKey.get(key);
        if (!waiters) {
            waiters = new Set();
            this.waitersByKey.set(key, waiters);
        }
        waiters.add(svg);
        if (this.pending.has(key)) return;
        this.pending.add(key);

        const clone = svg.cloneNode(true) as SVGSVGElement;
        clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        clone.setAttribute("width", String(w));
        clone.setAttribute("height", String(h));
        clone.removeAttribute("data-live-svg-ready");
        clone.style.opacity = "1";
        clone.style.color = sampled.color;
        clone.style.stroke = sampled.stroke;
        clone.style.strokeWidth = sampled.strokeWidth;
        clone.style.strokeLinecap = sampled.strokeLinecap;
        clone.style.strokeLinejoin = sampled.strokeLinejoin;
        clone.style.fill = sampled.fill;
        clone.style.overflow = "visible";
        // Inline computed fill/stroke on child primitives so WebKit data:image/svg+xml
        // resolves currentColor identically to the live DOM.
        const cloneShapes = clone.querySelectorAll("path, circle, rect, line, polyline, polygon");
        for (let i = 0; i < sampled.shapeStyles.length && i < cloneShapes.length; i++) {
            const cs = sampled.shapeStyles[i];
            const el = cloneShapes[i] as SVGElement;
            el.style.stroke = cs.stroke;
            el.style.strokeWidth = cs.strokeWidth;
            el.style.strokeLinecap = cs.strokeLinecap;
            el.style.strokeLinejoin = cs.strokeLinejoin;
            el.style.fill = cs.fill;
            el.style.opacity = cs.opacity;
        }

        const svgMarkup = new XMLSerializer().serializeToString(clone);
        const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
        const settle = (notify: boolean) => {
            this.pending.delete(key);
            this.waitersByKey.delete(key);
            if (notify && !this.disposed) this.onReady?.();
        };
        const srcImg = new Image();
        srcImg.onload = () => {
            if (this.disposed) {
                settle(false);
                return;
            }
            const outW = w + GUTTER * 2;
            const outH = h + GUTTER * 2;
            const srcCanvas = document.createElement("canvas");
            srcCanvas.width = Math.max(1, Math.round(outW * RASTER));
            srcCanvas.height = Math.max(1, Math.round(outH * RASTER));
            const ctx = srcCanvas.getContext("2d");
            if (!ctx) {
                settle(true);
                return;
            }
            ctx.scale(RASTER, RASTER);
            ctx.globalAlpha = drawOpacity;
            ctx.drawImage(srcImg, GUTTER, GUTTER, w, h);

            const originX = snapDoc(rect.left + scrollX - GUTTER);
            const originY = snapDoc(rect.top + scrollY - GUTTER);
            const outRect = new DOMRect(originX, originY, outW, outH);
            const outCanvas = document.createElement("canvas");
            outCanvas.width = srcCanvas.width;
            outCanvas.height = srcCanvas.height;
            const ok = this.gpu.draw(
                { rect: outRect, dpr: RASTER, layers: [{ rect: outRect, source: srcCanvas }], atom: true },
                outCanvas,
            );
            srcCanvas.width = 0;
            srcCanvas.height = 0;
            if (!ok) {
                outCanvas.width = 0;
                outCanvas.height = 0;
                settle(true);
                return;
            }
            this.count++;
            encodeCanvas(outCanvas, url => {
                if (!url || this.disposed) {
                    if (url) revokeIfBlob(url);
                    settle(!this.disposed);
                    return;
                }
                afterImageReady(url, () => {
                    if (this.disposed) {
                        revokeIfBlob(url);
                        settle(false);
                        return;
                    }
                    if (this.cache.size >= MAX_SVG_CACHE && !this.cache.has(key)) {
                        const used = new Set<string>();
                        for (const entry of this.entries.values()) used.add(entry.url);
                        for (const [ck, cv] of this.cache) {
                            if (used.has(cv)) continue;
                            revokeIfBlob(cv);
                            this.cache.delete(ck);
                            if (this.cache.size < MAX_SVG_CACHE) break;
                        }
                    }
                    this.cache.set(key, url);
                    const waiting = this.waitersByKey.get(key);
                    if (waiting) {
                        const sx = scrollX;
                        const sy = scrollY;
                        for (const el of waiting) {
                            if (!el.isConnected || this.entries.get(el)?.key === key) continue;
                            if (el.closest(SKIP_ROOT) || el.closest("[data-ink], [data-live-ink]")) continue;
                            if (!isActuallyVisible(el, el.dataset.liveSvgReady === "1")) continue;
                            const match = this.sampleTone(el, () => {
                                const s = getComputedStyle(el);
                                const r = this.unrotatedRect(el, s).rect;
                                const ew = Math.round(r.width * RASTER) / RASTER;
                                const eh = Math.round(r.height * RASTER) / RASTER;
                                const eop = this.readSvgOpacity(el);
                                const edrawOp = this.calibratedSvgOpacity(el, eop.inkOpacity);
                                const ekey = this.svgKey(el, ew, eh, s.color, s.stroke, s.strokeWidth,
                                    s.strokeLinecap, s.strokeLinejoin, s.fill, edrawOp);
                                return { r, ew, eh, color: s.color, tf: s.transform === "none" ? "" : s.transform, eop, ekey };
                            });
                            if (match.ekey === key) {
                                this.mount(el, key, url, match.r, match.eop.ancestorOpacity, match.eop.bakeWrapper,
                                    match.ew, match.eh, el.innerHTML, match.color, match.tf, sx, sy);
                            }
                        }
                    }
                    settle(true);
                }, () => {
                    revokeIfBlob(url);
                    settle(!this.disposed);
                });
            });
        };
        srcImg.onerror = () => {
            settle(!this.disposed);
        };
        srcImg.src = svgUrl;
    }

    private mount(svg: SVGSVGElement, key: string, url: string, rect: DOMRect, ancestorOpacity: number,
        bakeWrapper: boolean, w: number, h: number, html: string, color: string, transform: string,
        sx = scrollX, sy = scrollY) {
        let entry = this.entries.get(svg);
        if (!entry) {
            const img = document.createElement("img");
            img.dataset.printSvg = "";
            img.setAttribute("aria-hidden", "true");
            img.src = url;
            entry = {
                img,
                url,
                key,
                html,
                w,
                h,
                color,
                generation: 0,
                dynamic: hasDynamicAncestor(svg) || !!svg.closest("[data-ink-action], .case-return, .case-carousel-edge"),
                scrollDynamic: hasFixedOrStickyAncestor(svg),
                bakeWrapper,
            };
            this.host.append(img);
            this.entries.set(svg, entry);
        } else {
            if (entry.url !== url || entry.key !== key) {
                entry.img.src = url;
                entry.url = url;
                entry.key = key;
            }
            entry.html = html;
            entry.w = w;
            entry.h = h;
            entry.color = color;
            entry.bakeWrapper = bakeWrapper;
        }
        svg.dataset.liveSvgReady = "1";
        this.applyPosition(entry.img, rect, ancestorOpacity, transform, sx, sy);
    }

    private applyPosition(img: HTMLImageElement, rect: DOMRect, ancestorOpacity: number, transform: string,
        sx = scrollX, sy = scrollY) {
        setStyleIfChanged(img.style, "display", "block");
        setStyleIfChanged(img.style, "left", `${rect.left + sx - GUTTER}px`);
        setStyleIfChanged(img.style, "top", `${rect.top + sy - GUTTER}px`);
        setStyleIfChanged(img.style, "width", `${rect.width + GUTTER * 2}px`);
        setStyleIfChanged(img.style, "height", `${rect.height + GUTTER * 2}px`);
        setStyleIfChanged(img.style, "opacity", String(ancestorOpacity));
        setStyleIfChanged(img.style, "transform", transform);
    }

    dispose() {
        this.disposed = true;
        this.queue.clear();
        this.waitersByKey.clear();
        for (const [svg, entry] of this.entries) {
            entry.img.remove();
            delete svg.dataset.liveSvgReady;
        }
        this.entries.clear();
        for (const url of this.cache.values()) revokeIfBlob(url);
        this.cache.clear();
        this.pending.clear();
    }
}

// Print shell-only CSS borders and background fills (screenshots/videos borders,
// .case-column-cell rules, .case-carousel-edge borders & hover fills, Mantine
// SegmentedControl indicator, Tooltip popup shell) via the live shader.
class FramePrinter {
    private readonly entries = new Map<HTMLElement, {
        mode: "pseudo" | "overlay";
        canvas?: HTMLCanvasElement;
        states: Map<string, { url: string; sig: string }>;
        activeState: string;
        origin: { x: number; y: number };
        sig: string;
        savedBorder: string;
        savedBg: string;
    }>();
    private readonly queue = new Map<HTMLElement, { mode: "pseudo" | "overlay"; stateKey: string }>();
    private count = 0;
    private disposed = false;

    constructor(private gpu: Printer, private host: HTMLElement) {}

    get metrics() { return this.entries.size; }
    get draws() { return this.count; }
    get pendingCount() { return this.queue.size; }

    scan(isVisible = makeVisibilityCache()) {
        const active = new Set<HTMLElement>();
        const toApply: Array<{ el: HTMLElement; entry: NonNullable<ReturnType<FramePrinter["entries"]["get"]>>; rect: DOMRect }> = [];
        const candidates = document.querySelectorAll<HTMLElement>(
            ".case-image img[data-print-figure], .case-video, .case-column-cell, .case-carousel-edge button, .case-carousel-tab, .case-disclosure-toggle, .mantine-SegmentedControl-indicator, .mantine-Tooltip-tooltip",
        );
        for (const el of candidates) {
            if (el.closest(SKIP_ROOT) || el.closest("[data-ink], [data-live-ink]")) continue;
            if (!isVisible(el)) continue;
            const style = isVisible.styleOf(el);
            const hasBorder = hasVisibleBorder(style);
            const hasBg = !isPaperOrWhite(style.backgroundColor);
            if (!hasBorder && !hasBg && !this.entries.has(el)) continue;
            active.add(el);
            const isOverlay = el.tagName === "IMG" || el.matches(".case-video");
            const mode = isOverlay ? "overlay" : "pseudo";
            const stateKey = this.stateKey(el);
            const entry = this.entries.get(el);
            const rect = el.getBoundingClientRect();
            const sigPre = `${Math.round(rect.width * 2)}x${Math.round(rect.height * 2)}|${stateKey}`;
            if (entry && entry.activeState === stateKey && entry.sig === sigPre) {
                if (entry.mode === "overlay") toApply.push({ el, entry, rect });
                this.queue.delete(el);
                continue;
            }
            this.queue.set(el, { mode, stateKey });
        }
        for (const item of toApply) this.apply(item.el, item.entry, "", item.rect);
        for (const [el, entry] of this.entries) {
            if (!active.has(el) || !el.isConnected) {
                this.drop(el, entry);
                this.entries.delete(el);
                this.queue.delete(el);
            }
        }
        for (const el of this.queue.keys()) {
            if (!active.has(el) || !el.isConnected) this.queue.delete(el);
        }
    }

    step(deadlineMs: number, inViewOnly = false): boolean {
        if (!this.queue.size) return false;
        const candidates: Array<{ el: HTMLElement; dist: number }> = [];
        for (const el of this.queue.keys()) {
            if (!el.isConnected) {
                this.queue.delete(el);
                continue;
            }
            const dist = distanceFromViewport(el.getBoundingClientRect());
            if (!inViewOnly || dist < 0) candidates.push({ el, dist });
        }
        candidates.sort((a, b) => a.dist - b.dist);
        let didWork = false;
        for (const { el } of candidates) {
            if (didWork && !inViewOnly && performance.now() >= deadlineMs) break;
            const job = this.queue.get(el);
            if (!job) continue;
            this.queue.delete(el);
            this.ensure(el, job.mode, job.stateKey);
            didWork = true;
        }
        return didWork;
    }

    hasInViewPending(): boolean {
        for (const el of this.queue.keys()) {
            if (el.isConnected && distanceFromViewport(el.getBoundingClientRect()) < 0) return true;
        }
        return false;
    }

    interact(target: EventTarget | null) {
        if (!(target instanceof Element)) return;
        const button = target.closest<HTMLElement>(".case-carousel-edge button");
        if (!button) return;
        const entry = this.entries.get(button);
        if (!entry) return;
        const nextState = this.stateKey(button);
        if (nextState === entry.activeState) return;
        this.ensure(button, entry.mode, nextState);
    }

    syncPositions() {
        const updates: Array<{ canvas: HTMLCanvasElement; visible: boolean; left: string; top: string; width: string; height: string }> = [];
        for (const [el, entry] of this.entries) {
            if (entry.mode !== "overlay" || !entry.canvas) continue;
            if (!el.isConnected || !isActuallyVisible(el)) {
                updates.push({ canvas: entry.canvas, visible: false, left: "", top: "", width: "", height: "" });
                continue;
            }
            const rect = el.getBoundingClientRect();
            updates.push({
                canvas: entry.canvas,
                visible: true,
                left: `${rect.left + scrollX - GUTTER}px`,
                top: `${rect.top + scrollY - GUTTER}px`,
                width: `${rect.width + GUTTER * 2}px`,
                height: `${rect.height + GUTTER * 2}px`,
            });
        }
        for (const u of updates) {
            if (!u.visible) {
                setStyleIfChanged(u.canvas.style, "display", "none");
                continue;
            }
            setStyleIfChanged(u.canvas.style, "display", "block");
            setStyleIfChanged(u.canvas.style, "left", u.left);
            setStyleIfChanged(u.canvas.style, "top", u.top);
            setStyleIfChanged(u.canvas.style, "width", u.width);
            setStyleIfChanged(u.canvas.style, "height", u.height);
        }
    }

    private stateKey(el: HTMLElement) {
        if (el.matches(".case-carousel-edge button")) {
            if (el.matches(":focus-visible")) return "focus";
            if (el.matches(":hover")) return "hover";
        }
        if (el.matches(".case-carousel-tab")) {
            return el.getAttribute("aria-selected") === "true" ? "selected" : "rest";
        }
        return "rest";
    }

    private ensure(el: HTMLElement, mode: "pseudo" | "overlay", stateKey: string) {
        let entry = this.entries.get(el);
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const sigPre = `${Math.round(rect.width * 2)}x${Math.round(rect.height * 2)}|${stateKey}`;

        // Fast path: skip un-hiding and re-reading border/bg when box size hasn't changed
        // and we already cached this state (prevents forced style recalcs and redundant draws).
        if (entry && entry.activeState === stateKey && entry.sig === sigPre) {
            if (entry.mode === "overlay") this.apply(el, entry, "", rect);
            return;
        }

        // Read original unmasked border/bg by clearing our own hide marker temporarily.
        const wasHidden = el.hasAttribute("data-live-frame-ready") || el.hasAttribute("data-live-border-hidden");
        const prevReady = el.dataset.liveFrameReady;
        const prevBorderHidden = el.dataset.liveBorderHidden;
        if (wasHidden) {
            delete el.dataset.liveFrameReady;
            delete el.dataset.liveBorderHidden;
        }
        const style = getComputedStyle(el);
        const bt = Number.parseFloat(style.borderTopWidth) || 0;
        const br = Number.parseFloat(style.borderRightWidth) || 0;
        const bb = Number.parseFloat(style.borderBottomWidth) || 0;
        const bl = Number.parseFloat(style.borderLeftWidth) || 0;
        const bColors = [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor];
        const bStyles = [style.borderTopStyle, style.borderRightStyle, style.borderBottomStyle, style.borderLeftStyle];
        const radii = [
            Number.parseFloat(style.borderTopLeftRadius) || 0,
            Number.parseFloat(style.borderTopRightRadius) || 0,
            Number.parseFloat(style.borderBottomRightRadius) || 0,
            Number.parseFloat(style.borderBottomLeftRadius) || 0,
        ];
        const bg = mode === "overlay" ? "transparent" : style.backgroundColor;
        if (wasHidden) {
            if (prevReady !== undefined) el.dataset.liveFrameReady = prevReady;
            if (prevBorderHidden !== undefined) el.dataset.liveBorderHidden = prevBorderHidden;
        }

        const sig = `${Math.round(rect.width * 2)}x${Math.round(rect.height * 2)}|${bt},${br},${bb},${bl}|${bColors.join(",")}|${bStyles.join(",")}|${radii.join(",")}|${bg}`;

        if (!entry) {
            const origin = {
                x: snapDoc(rect.left + scrollX - GUTTER),
                y: snapDoc(rect.top + scrollY - GUTTER),
            };
            entry = { mode, states: new Map(), activeState: stateKey, origin, sig: "", savedBorder: "", savedBg: "" };
            this.entries.set(el, entry);
        }

        const cached = entry.states.get(stateKey);
        if (cached && cached.sig === sig) {
            entry.activeState = stateKey;
            entry.sig = sigPre;
            this.apply(el, entry, cached.url, rect);
            return;
        }

        const outW = rect.width + GUTTER * 2;
        const outH = rect.height + GUTTER * 2;
        // Guard extremely tall boxes (e.g. long carousels) within safe texture limits.
        const scale = Math.min(RASTER, 4096 / Math.max(outW, outH));
        const pxW = Math.max(1, Math.round(outW * scale));
        const pxH = Math.max(1, Math.round(outH * scale));
        const srcCanvas = document.createElement("canvas");
        srcCanvas.width = pxW;
        srcCanvas.height = pxH;
        const ctx = srcCanvas.getContext("2d");
        if (!ctx) return;

        ctx.scale(scale, scale);
        ctx.translate(GUTTER, GUTTER);
        const w = rect.width, h = rect.height;

        if (!isTransparentColor(bg) && !isPaperOrWhite(bg)) {
            ctx.beginPath();
            ctx.roundRect(0, 0, w, h, radii);
            ctx.fillStyle = bg;
            ctx.fill();
        }
        const uniform = bt === br && br === bb && bb === bl && bt > 0 &&
            bStyles.every(s => s === "solid") &&
            bColors.every(c => c === bColors[0]) && !isTransparentColor(bColors[0]);
        if (uniform) {
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(0, 0, w, h, radii);
            ctx.clip();
            ctx.lineWidth = bt * 2;
            ctx.strokeStyle = bColors[0];
            ctx.stroke();
            ctx.restore();
        } else {
            if (bt > 0 && bStyles[0] !== "none" && !isTransparentColor(bColors[0])) {
                ctx.fillStyle = bColors[0];
                ctx.fillRect(0, 0, w, bt);
            }
            if (br > 0 && bStyles[1] !== "none" && !isTransparentColor(bColors[1])) {
                ctx.fillStyle = bColors[1];
                ctx.fillRect(w - br, 0, br, h);
            }
            if (bb > 0 && bStyles[2] !== "none" && !isTransparentColor(bColors[2])) {
                ctx.fillStyle = bColors[2];
                ctx.fillRect(0, h - bb, w, bb);
            }
            if (bl > 0 && bStyles[3] !== "none" && !isTransparentColor(bColors[3])) {
                ctx.fillStyle = bColors[3];
                ctx.fillRect(0, 0, bl, h);
            }
        }

        const outRect = new DOMRect(entry.origin.x, entry.origin.y, outW, outH);
        const maxB = Math.max(bt, br, bb, bl);
        const maxR = Math.max(...radii);
        const inset = Math.ceil(maxB + maxR + 8);
        const hole = (isTransparentColor(bg) || isPaperOrWhite(bg)) &&
            w > inset * 2 + 8 && h > inset * 2 + 8
            ? new DOMRect(entry.origin.x + GUTTER + inset, entry.origin.y + GUTTER + inset, w - inset * 2, h - inset * 2)
            : undefined;
        const outCanvas = mode === "overlay" ? (entry.canvas ?? document.createElement("canvas")) : document.createElement("canvas");
        outCanvas.width = pxW;
        outCanvas.height = pxH;
        const ok = this.gpu.draw(
            { rect: outRect, dpr: scale, layers: [{ rect: outRect, source: srcCanvas }], atom: true, hole },
            outCanvas,
        );
        srcCanvas.width = 0;
        srcCanvas.height = 0;
        if (!ok) {
            if (mode === "pseudo") {
                outCanvas.width = 0;
                outCanvas.height = 0;
            }
            return;
        }
        this.count++;
        entry.sig = sigPre;
        entry.activeState = stateKey;

        if (mode === "overlay") {
            entry.states.set(stateKey, { url: "", sig });
            if (!entry.canvas) {
                outCanvas.dataset.printFrame = "";
                outCanvas.setAttribute("aria-hidden", "true");
                entry.canvas = outCanvas;
                this.host.append(outCanvas);
            }
            el.dataset.liveBorderHidden = "1";
            outCanvas.style.display = "block";
            outCanvas.style.left = `${rect.left + scrollX - GUTTER}px`;
            outCanvas.style.top = `${rect.top + scrollY - GUTTER}px`;
            outCanvas.style.width = `${outW}px`;
            outCanvas.style.height = `${outH}px`;
            return;
        }

        el.dataset.liveFrame = "";
        encodeCanvas(outCanvas, url => {
            if (!url || this.disposed || !el.isConnected) {
                if (url) revokeIfBlob(url);
                return;
            }
            afterImageReady(url, () => {
                if (this.disposed || !el.isConnected) {
                    revokeIfBlob(url);
                    return;
                }
                const prev = entry!.states.get(stateKey);
                entry!.states.set(stateKey, { url, sig });
                if (entry!.activeState === stateKey) {
                    this.apply(el, entry!, url, rect);
                }
                if (prev && prev.url !== url) {
                    const stale = prev.url;
                    requestAnimationFrame(() => revokeIfBlob(stale));
                }
            }, () => revokeIfBlob(url));
        });
    }

    private apply(el: HTMLElement, entry: NonNullable<ReturnType<FramePrinter["entries"]["get"]>>, url: string, rect: DOMRect) {
        if (entry.mode === "overlay") {
            if (entry.canvas) {
                setStyleIfChanged(entry.canvas.style, "display", "block");
                setStyleIfChanged(entry.canvas.style, "left", `${rect.left + scrollX - GUTTER}px`);
                setStyleIfChanged(entry.canvas.style, "top", `${rect.top + scrollY - GUTTER}px`);
                setStyleIfChanged(entry.canvas.style, "width", `${rect.width + GUTTER * 2}px`);
                setStyleIfChanged(entry.canvas.style, "height", `${rect.height + GUTTER * 2}px`);
            }
            if (el.dataset.liveBorderHidden !== "1") el.dataset.liveBorderHidden = "1";
            return;
        }
        el.dataset.liveFrame = "";
        el.style.setProperty("--live-frame", `url(${url})`);
        el.dataset.liveFrameReady = "live";
    }

    private drop(el: HTMLElement, entry: NonNullable<ReturnType<FramePrinter["entries"]["get"]>>) {
        if (entry.canvas) {
            entry.canvas.width = 0;
            entry.canvas.height = 0;
            entry.canvas.remove();
        }
        for (const s of entry.states.values()) revokeIfBlob(s.url);
        entry.states.clear();
        delete el.dataset.liveFrame;
        delete el.dataset.liveFrameReady;
        delete el.dataset.liveBorderHidden;
        el.style.removeProperty("--live-frame");
    }

    dispose() {
        this.disposed = true;
        this.queue.clear();
        for (const [el, entry] of this.entries) this.drop(el, entry);
        this.entries.clear();
    }
}

// Print every visible .case-video-rail (unfilled track + filled bar + playhead tick)
// live through the shader at a locked document-space origin. Redraws only when
// --progress or rect changes; zero draws while paused.
class RailPrinter {
    private readonly entries = new Map<HTMLElement, {
        canvas: HTMLCanvasElement;
        srcCanvas: HTMLCanvasElement;
        srcCtx: CanvasRenderingContext2D;
        origin: { x: number; y: number };
        sig: string;
    }>();
    private readonly queue = new Set<HTMLElement>();
    private count = 0;

    constructor(private gpu: Printer, private host: HTMLElement) {}

    get metrics() { return this.entries.size; }
    get draws() { return this.count; }
    get pendingCount() { return this.queue.size; }

    scan(isVisible = makeVisibilityCache(), immediate = false) {
        const active = new Set<HTMLElement>();
        for (const rail of document.querySelectorAll<HTMLElement>(".case-video-rail")) {
            if (rail.closest(SKIP_ROOT) || !isVisible(rail, rail.dataset.liveRailReady === "1")) continue;
            active.add(rail);
            if (immediate) this.renderRail(rail);
            else this.queue.add(rail);
        }
        for (const [rail, entry] of this.entries) {
            if (!active.has(rail) || !rail.isConnected) {
                entry.canvas.width = 0;
                entry.canvas.height = 0;
                entry.canvas.remove();
                entry.srcCanvas.width = 0;
                entry.srcCanvas.height = 0;
                delete rail.dataset.liveRailReady;
                this.entries.delete(rail);
                this.queue.delete(rail);
            }
        }
        for (const rail of this.queue) {
            if (!active.has(rail) || !rail.isConnected) this.queue.delete(rail);
        }
    }

    renderDirty(rails: Iterable<HTMLElement>) {
        const isVisible = makeVisibilityCache();
        for (const rail of rails) {
            if (!rail.isConnected || rail.closest(SKIP_ROOT) || !isVisible(rail, rail.dataset.liveRailReady === "1")) continue;
            this.renderRail(rail);
        }
    }

    step(deadlineMs: number, inViewOnly = false): boolean {
        if (!this.queue.size) return false;
        let didWork = false;
        const candidates: Array<{ rail: HTMLElement; dist: number }> = [];
        for (const rail of this.queue) {
            if (!rail.isConnected) {
                this.queue.delete(rail);
                continue;
            }
            const dist = distanceFromViewport(rail.getBoundingClientRect());
            if (!inViewOnly || dist < 0) candidates.push({ rail, dist });
        }
        candidates.sort((a, b) => a.dist - b.dist);
        for (const { rail } of candidates) {
            if (didWork && !inViewOnly && performance.now() >= deadlineMs) break;
            if (!this.queue.delete(rail)) continue;
            this.renderRail(rail);
            didWork = true;
        }
        return didWork;
    }

    hasInViewPending(): boolean {
        for (const rail of this.queue) {
            if (rail.isConnected && distanceFromViewport(rail.getBoundingClientRect()) < 0) return true;
        }
        return false;
    }

    private renderRail(rail: HTMLElement) {
        const rect = rail.getBoundingClientRect();
        if (rect.width < 2) return;
        const progress = Math.max(0, Math.min(1, Number.parseFloat(rail.style.getPropertyValue("--progress")) || 0));
        const x = snapDoc(rect.left + scrollX - GUTTER);
        const y = snapDoc(rect.top + scrollY - 8);
        const sig = `${Math.round(rect.width * 2)}|${x},${y}|${progress.toFixed(4)}`;
        let entry = this.entries.get(rail);
        if (entry && entry.sig === sig) return;

        const outW = rect.width + GUTTER * 2;
        const outH = 18;
        const pxW = Math.max(1, Math.round(outW * RASTER));
        const pxH = Math.max(1, Math.round(outH * RASTER));
        if (!entry) {
            const srcCanvas = document.createElement("canvas");
            const srcCtx = srcCanvas.getContext("2d");
            if (!srcCtx) return;
            const canvas = document.createElement("canvas");
            canvas.dataset.printRail = "";
            canvas.setAttribute("aria-hidden", "true");
            this.host.append(canvas);
            entry = { canvas, srcCanvas, srcCtx, origin: { x, y }, sig: "" };
            this.entries.set(rail, entry);
        }
        const { srcCanvas, srcCtx: ctx } = entry;
        if (srcCanvas.width !== pxW) srcCanvas.width = pxW;
        if (srcCanvas.height !== pxH) srcCanvas.height = pxH;
        ctx.resetTransform();
        ctx.clearRect(0, 0, pxW, pxH);
        ctx.scale(RASTER, RASTER);
        // Unfilled 1px track centred at y=8.5, matching globals.css .case-video-rail.
        ctx.fillStyle = RAIL_TRACK_RGB;
        ctx.fillRect(GUTTER, 8, rect.width, 1);
        // Played 2px bar.
        ctx.fillStyle = PROOF_RGB;
        ctx.fillRect(GUTTER, 7.5, rect.width * progress, 2);
        // 2x11px playhead mark matching .case-video-rail i (top: -5px -> y=3).
        ctx.fillRect(GUTTER + rect.width * progress - 1, 3, 2, 11);

        const outRect = new DOMRect(entry.origin.x, entry.origin.y, outW, outH);
        place(entry.canvas, new DOMRect(rect.left + scrollX - GUTTER, rect.top + scrollY - 8, outW, outH), RASTER);
        const ok = this.gpu.draw(
            { rect: outRect, dpr: RASTER, layers: [{ rect: outRect, source: srcCanvas }], atom: true },
            entry.canvas,
        );
        if (!ok) return;
        entry.sig = sig;
        this.count++;
        if (rail.dataset.liveRailReady !== "1") rail.dataset.liveRailReady = "1";
    }

    dispose() {
        this.queue.clear();
        for (const [rail, entry] of this.entries) {
            entry.canvas.width = 0;
            entry.canvas.height = 0;
            entry.canvas.remove();
            entry.srcCanvas.width = 0;
            entry.srcCanvas.height = 0;
            delete rail.dataset.liveRailReady;
        }
        this.entries.clear();
    }
}

// Print the Emails split-flap hours-saved cards (.rf-flip) live through the shader,
// animating the 3D rotateX fold on rAF while flipping and holding the last print
// with zero draws once settled.
class FlipPrinter {
    private readonly entries = new Map<HTMLElement, {
        canvas: HTMLCanvasElement;
        srcCanvas: HTMLCanvasElement;
        srcCtx: CanvasRenderingContext2D;
        origin: { x: number; y: number };
        sig: string;
        fontSig: string;
        fonts: string[];
        animating: boolean;
        lastDraw: number;
    }>();
    private readonly queue = new Set<HTMLElement>();
    private rafId = 0;
    private maxMs = 0;
    private count = 0;
    private disposed = false;

    constructor(private gpu: Printer, private host: HTMLElement, private onReady?: () => void) {}

    get metrics() { return { boards: this.entries.size, maxMs: +this.maxMs.toFixed(2), draws: this.count }; }
    get pendingCount() { return this.queue.size; }

    scan(isVisible = makeVisibilityCache(), immediate = false) {
        const active = new Set<HTMLElement>();
        for (const board of document.querySelectorAll<HTMLElement>(".rf-flip")) {
            if (board.closest(SKIP_ROOT) || !isVisible(board)) continue;
            active.add(board);
            if (immediate) {
                if (this.renderBoard(board)) this.ensureLoop();
            } else this.queue.add(board);
        }
        for (const [board, entry] of this.entries) {
            if (!active.has(board) || !board.isConnected) {
                entry.canvas.width = 0;
                entry.canvas.height = 0;
                entry.canvas.remove();
                entry.srcCanvas.width = 0;
                entry.srcCanvas.height = 0;
                delete board.dataset.liveFlipReady;
                this.entries.delete(board);
                this.queue.delete(board);
            }
        }
        for (const board of this.queue) {
            if (!active.has(board) || !board.isConnected) this.queue.delete(board);
        }
    }

    step(deadlineMs: number, inViewOnly = false): boolean {
        if (!this.queue.size) return false;
        let didWork = false;
        for (const board of Array.from(this.queue)) {
            if (didWork && !inViewOnly && performance.now() >= deadlineMs) break;
            if (!board.isConnected) {
                this.queue.delete(board);
                continue;
            }
            if (inViewOnly) {
                const r = board.getBoundingClientRect();
                if (r.bottom <= -40 || r.top >= innerHeight + 40) continue;
            }
            this.queue.delete(board);
            if (this.renderBoard(board)) this.ensureLoop();
            didWork = true;
        }
        return didWork;
    }

    hasInViewPending(): boolean {
        for (const board of this.queue) {
            if (!board.isConnected) continue;
            const r = board.getBoundingClientRect();
            if (r.bottom > -40 && r.top < innerHeight + 40) return true;
        }
        return false;
    }

    hasNearBoards(): boolean {
        for (const board of this.entries.keys()) {
            const r = board.getBoundingClientRect();
            if (r.bottom > -40 && r.top < innerHeight + 40) return true;
        }
        for (const board of this.queue) {
            const r = board.getBoundingClientRect();
            if (r.bottom > -40 && r.top < innerHeight + 40) return true;
        }
        return false;
    }

    scheduleScan() {
        if (this.rafId || this.disposed) return;
        this.rafId = requestAnimationFrame(() => {
            this.rafId = 0;
            if (this.disposed) return;
            let anyAnimating = false;
            let drained = false;
            const boards = this.entries.size > 0
                ? new Set<HTMLElement>([...this.entries.keys(), ...this.queue])
                : document.querySelectorAll<HTMLElement>(".rf-flip");
            for (const board of boards) {
                if (!board.isConnected || board.closest(SKIP_ROOT) || !isActuallyVisible(board)) continue;
                if (this.queue.delete(board)) drained = true;
                const hadReady = board.dataset.liveFlipReady === "1";
                if (this.renderBoard(board)) anyAnimating = true;
                if (!hadReady && board.dataset.liveFlipReady === "1") drained = true;
            }
            if (drained) this.onReady?.();
            if (anyAnimating) this.ensureLoop();
        });
    }

    // Keep a single rAF scheduler here; renderBoard only draws and reports animation state.
    private ensureLoop() {
        if (this.rafId || this.disposed) return;
        const tick = () => {
            this.rafId = 0;
            if (this.disposed) return;
            let anyAnimating = false;
            for (const board of this.entries.keys()) {
                if (this.renderBoard(board)) anyAnimating = true;
            }
            if (anyAnimating && !this.rafId && !this.disposed) {
                this.rafId = requestAnimationFrame(tick);
            }
        };
        this.rafId = requestAnimationFrame(tick);
    }

    private renderBoard(board: HTMLElement): boolean {
        const cards = Array.from(board.querySelectorAll<HTMLElement>(".rf-flip-card"));
        if (!cards.length) return false;
        const boardRect = board.getBoundingClientRect();
        if (boardRect.width <= 0 || boardRect.height <= 0) return false;
        // Skip off-screen updates while idle; still render once so audits see it printed.
        const inView = boardRect.bottom > -40 && boardRect.top < innerHeight + 40;
        let entry = this.entries.get(board);
        if (entry && !inView) return false;

        const now = performance.now();
        let animating = false;
        const cardStates = cards.map(card => {
            const shown = card.dataset.flipShown ?? "0";
            const from = card.dataset.flipFrom;
            const to = card.dataset.flipTo;
            const ms = Number(card.dataset.flipMs) || 420;
            const startedAt = Number(card.dataset.flipStarted) || 0;
            let phase = -1;
            if (from !== undefined && to !== undefined && startedAt > 0) {
                const raw = (now - startedAt) / ms;
                if (raw >= 0 && raw < 1) {
                    phase = raw;
                    animating = true;
                }
            }
            return { card, rect: card.getBoundingClientRect(), shown, from, to, phase };
        });

        const sig = cardStates.map(c => `${c.shown}:${c.phase >= 0 ? c.phase.toFixed(3) : "s"}`).join("|") +
            `|${Math.round(boardRect.width)}x${Math.round(boardRect.height)}`;
        if (entry && entry.sig === sig) {
            return animating;
        }
        // Throttle mid-flip redraws to ~30 fps so GPU draws stay low while looking smooth.
        if (entry && animating && now - entry.lastDraw < 33) {
            return true;
        }

        const t0 = performance.now();
        const origin = entry?.origin ?? {
            x: snapDoc(boardRect.left + scrollX - GUTTER),
            y: snapDoc(boardRect.top + scrollY - GUTTER),
        };
        const outW = boardRect.width + GUTTER * 2;
        const outH = boardRect.height + GUTTER * 2;
        const pxW = Math.max(1, Math.round(outW * RASTER));
        const pxH = Math.max(1, Math.round(outH * RASTER));
        const fontSig = `${Math.round(boardRect.width)}x${Math.round(boardRect.height)}|${cardStates.length}`;
        if (!entry) {
            const canvas = document.createElement("canvas");
            canvas.dataset.printFlip = "";
            canvas.setAttribute("aria-hidden", "true");
            this.host.append(canvas);
            const srcCanvas = document.createElement("canvas");
            const srcCtx = srcCanvas.getContext("2d");
            if (!srcCtx) {
                canvas.remove();
                return false;
            }
            entry = { canvas, srcCanvas, srcCtx, origin, sig: "", fontSig: "", fonts: [], animating: false, lastDraw: 0 };
            this.entries.set(board, entry);
        }
        if (entry.fontSig !== fontSig) {
            entry.fonts = cardStates.map(c => {
                const s = getComputedStyle(c.card);
                const family = /baskervville/i.test(s.fontFamily)
                    ? `${liningFamily()}, ${s.fontFamily}`
                    : s.fontFamily;
                return `${s.fontWeight} ${s.fontSize} ${family}`;
            });
            entry.fontSig = fontSig;
        }
        const { srcCanvas, srcCtx: ctx } = entry;
        if (srcCanvas.width !== pxW) srcCanvas.width = pxW;
        if (srcCanvas.height !== pxH) srcCanvas.height = pxH;
        ctx.resetTransform();
        ctx.clearRect(0, 0, pxW, pxH);
        ctx.scale(RASTER, RASTER);

        const drawHalf = (
            x: number, y: number, w: number, h: number,
            isTop: boolean, digit: string, font: string, scaleY = 1, alpha = 1,
        ) => {
            const halfH = h / 2 - 1;
            const r = Math.min(5, halfH);
            const radii = isTop ? [r, r, 0, 0] : [0, 0, r, r];
            ctx.save();
            ctx.globalAlpha = alpha;
            if (scaleY !== 1) {
                const pivotY = isTop ? y + halfH : y + h / 2 + 1;
                ctx.translate(0, pivotY);
                ctx.scale(1, Math.max(0.02, scaleY));
                ctx.translate(0, -pivotY);
            }
            const topY = isTop ? y : y + h / 2 + 1;
            ctx.beginPath();
            ctx.roundRect(x, topY, w, halfH, radii);
            ctx.fillStyle = PROOF_RGB;
            ctx.fill();
            ctx.clip();
            ctx.fillStyle = PAPER_RGB;
            ctx.font = font;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(digit, x + w / 2, y + h / 2 + 2);
            ctx.restore();
        };

        for (let i = 0; i < cardStates.length; i++) {
            const c = cardStates[i];
            const x = c.rect.left - boardRect.left + GUTTER;
            const y = c.rect.top - boardRect.top + GUTTER;
            const w = c.rect.width, h = c.rect.height;
            const font = entry.fonts[i];
            if (c.phase < 0 || c.from === undefined || c.to === undefined) {
                drawHalf(x, y, w, h, true, c.shown, font);
                drawHalf(x, y, w, h, false, c.shown, font);
            } else {
                // Base halves behind the turning flap match content/emails/resultsFigures.tsx.
                drawHalf(x, y, w, h, true, c.shown, font);
                drawHalf(x, y, w, h, false, c.from, font);
                if (c.phase < 0.5) {
                    const p = c.phase * 2;
                    // ease-in fold of top flap from 0 to 90deg.
                    const angle = (p * p) * (Math.PI / 2);
                    drawHalf(x, y, w, h, true, c.from, font, Math.cos(angle));
                } else {
                    const p = (c.phase - 0.5) * 2;
                    // ease-out unfold of bottom flap from 90deg to 0.
                    const inv = 1 - p;
                    const angle = (inv * inv) * (Math.PI / 2);
                    drawHalf(x, y, w, h, false, c.to, font, Math.cos(angle));
                }
            }
        }

        const outRect = new DOMRect(entry.origin.x, entry.origin.y, outW, outH);
        place(entry.canvas, new DOMRect(boardRect.left + scrollX - GUTTER, boardRect.top + scrollY - GUTTER, outW, outH), RASTER);
        const ok = this.gpu.draw(
            { rect: outRect, dpr: RASTER, layers: [{ rect: outRect, source: srcCanvas }], atom: true },
            entry.canvas,
        );
        this.maxMs = Math.max(this.maxMs, performance.now() - t0);
        if (!ok) return animating;
        entry.sig = sig;
        entry.animating = animating;
        entry.lastDraw = now;
        this.count++;
        board.dataset.liveFlipReady = "1";
        return animating;
    }

    dispose() {
        this.disposed = true;
        this.queue.clear();
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
        for (const [board, entry] of this.entries) {
            entry.canvas.width = 0;
            entry.canvas.height = 0;
            entry.canvas.remove();
            entry.srcCanvas.width = 0;
            entry.srcCanvas.height = 0;
            delete board.dataset.liveFlipReady;
        }
        this.entries.clear();
    }
}

export class LiveExtras {
    readonly svgs: SvgPrinter;
    readonly frames: FramePrinter;
    readonly rails: RailPrinter;
    readonly flips: FlipPrinter;
    readonly flows: FlowPrinter;
    private syncRaf = 0;
    private syncUntil = 0;
    private railRaf = 0;
    private readonly dirtyRails = new Set<HTMLElement>();

    constructor(gpu: Printer, host: HTMLElement, onReady?: () => void) {
        this.svgs = new SvgPrinter(gpu, host, onReady);
        this.frames = new FramePrinter(gpu, host);
        this.rails = new RailPrinter(gpu, host);
        this.flips = new FlipPrinter(gpu, host, onReady);
        this.flows = new FlowPrinter(gpu, host, onReady);
    }

    metrics() {
        return {
            svgCount: this.svgs.metrics,
            svgDraws: this.svgs.draws,
            svgPending: this.svgs.pendingCount,
            frameCount: this.frames.metrics,
            frameDraws: this.frames.draws,
            railCount: this.rails.metrics,
            railDraws: this.rails.draws,
            pendingExtras: this.pendingCount,
            flip: this.flips.metrics,
            flow: this.flows.metrics,
        };
    }

    get pendingCount() {
        return this.svgs.queueCount + this.frames.pendingCount + this.rails.pendingCount + this.flips.pendingCount + this.flows.pendingCount;
    }

    // Animated flows start after the transition; their still plates satisfy readiness.
    hasInViewQueued() {
        return this.svgs.hasInViewQueued() || this.frames.hasInViewPending() ||
            this.rails.hasInViewPending() || this.flips.hasInViewPending();
    }

    hasInViewPending() {
        return this.svgs.hasInViewPending() || this.frames.hasInViewPending() ||
            this.rails.hasInViewPending() || this.flips.hasInViewPending();
    }

    scan() {
        const isVisible = makeVisibilityCache();
        this.svgs.scan(isVisible);
        this.frames.scan(isVisible);
        this.rails.scan(isVisible, false);
        this.flips.scan(isVisible, false);
        this.flows.scan(isVisible);
    }

    step(deadlineMs: number, inViewOnly = false): boolean {
        if (this.svgs.step(deadlineMs, inViewOnly)) return true;
        if (this.rails.step(deadlineMs, inViewOnly)) return true;
        if (this.frames.step(deadlineMs, inViewOnly)) return true;
        if (this.flips.step(deadlineMs, inViewOnly)) return true;
        if (this.flows.step(deadlineMs, inViewOnly)) return true;
        return false;
    }

    updateRails(rails: Iterable<HTMLElement>) {
        for (const r of rails) this.dirtyRails.add(r);
        if (document.documentElement.hasAttribute("data-vt-preparing")) {
            const batch = Array.from(this.dirtyRails);
            this.dirtyRails.clear();
            this.rails.renderDirty(batch);
            return;
        }
        if (this.railRaf) return;
        this.railRaf = requestAnimationFrame(() => {
            this.railRaf = 0;
            if (!this.dirtyRails.size) return;
            const batch = Array.from(this.dirtyRails);
            this.dirtyRails.clear();
            this.rails.renderDirty(batch);
        });
    }

    updateFlips() {
        this.flips.scheduleScan();
    }

    updateDynamic() {
        const isVisible = makeVisibilityCache();
        this.rails.scan(isVisible, true);
        this.flips.scan(isVisible, true);
    }

    interact(target: EventTarget | null) {
        this.frames.interact(target);
        this.svgs.interact(target);
        this.svgs.syncPositions(true);
        this.pulseSync(320);
    }

    scroll() {
        // Defer flip scanning off the synchronous scroll handler only when boards are near view.
        if (this.flips.hasNearBoards()) this.flips.scheduleScan();
        this.svgs.syncPositions(false, true);
    }

    pulseSync(durationMs = 300) {
        this.syncUntil = Math.max(this.syncUntil, performance.now() + durationMs);
        if (this.syncRaf) return;
        const step = () => {
            this.syncRaf = 0;
            this.svgs.syncPositions(true);
            this.frames.syncPositions();
            if (performance.now() < this.syncUntil) {
                this.syncRaf = requestAnimationFrame(step);
            }
        };
        this.syncRaf = requestAnimationFrame(step);
    }

    dispose() {
        cancelAnimationFrame(this.syncRaf);
        this.syncRaf = 0;
        cancelAnimationFrame(this.railRaf);
        this.railRaf = 0;
        this.dirtyRails.clear();
        this.svgs.dispose();
        this.frames.dispose();
        this.rails.dispose();
        this.flips.dispose();
        this.flows.dispose();
    }
}

// Automatically discover any visible non-media element containing direct text
// that is not already inside an explicit [data-ink] block, stamping data-live-ink
// so live hardware mode never depends on hand-placed tags for coverage.
const AUTO_INK_SKIP = "[data-ink], [data-live-ink], .rf-flip-card, .case-video-time-ink";

export function autoTagLiveInk(host: HTMLElement) {
    const isVisible = makeVisibilityCache();
    const checked = new Set<Element>();
    const tagged: HTMLElement[] = [];
    const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        {
            acceptNode(node) {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    const el = node as Element;
                    if (el === host || el.hasAttribute("inert") || el.matches(SKIP_ROOT) || el.matches(AUTO_INK_SKIP)) {
                        return NodeFilter.FILTER_REJECT;
                    }
                    const style = isVisible.styleOf(el);
                    if (style.display === "none" || Number(style.opacity) <= 0.01) {
                        return NodeFilter.FILTER_REJECT;
                    }
                    return NodeFilter.FILTER_SKIP;
                }
                return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
            },
        },
    );
    let node: Node | null;
    while ((node = walker.nextNode())) {
        const el = node.parentElement;
        if (!el || checked.has(el) || host.contains(el)) continue;
        checked.add(el);
        // Re-check ancestors in case an enclosing element was tagged earlier in this walk.
        if (el.closest(AUTO_INK_SKIP)) continue;
        if (!isVisible(el)) continue;
        el.dataset.liveInk = "1";
        tagged.push(el);
    }
    // Pre-print opt-in elements (e.g. collapsed header email reveal) at rest while
    // hidden behind an ancestor opacity/clip wrapper so they print once at their
    // exact final layout position with zero plain-text flash on reveal.
    for (const el of document.querySelectorAll<HTMLElement>("[data-live-ink-preprint]")) {
        if (checked.has(el) || host.contains(el)) continue;
        checked.add(el);
        if (el.closest(SKIP_ROOT) || el.closest(AUTO_INK_SKIP)) continue;
        const style = isVisible.styleOf(el);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) <= 0.01) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0.5 || r.height <= 0.5) continue;
        el.dataset.liveInk = "1";
        tagged.push(el);
    }
    return tagged;
}
