import { geoGraticule, geoOrthographic, geoPath } from "d3-geo";
import type { Feature, MultiPolygon, Position } from "geojson";
import * as THREE from "three";
import landTopologyData from "./genreGlobeLand.json";
import type { PosterGlyphTextureSource } from "./posterGlyphCanvasHost";

// Real Genre Project SVG globe using d3-geo geoOrthographic + geoPath
// (matching openspec/changes/social-previews/reference/lib.mjs and static/globe.mjs spin = 6 deg/s).
const POSTER_WIDTH = 1200;
const POSTER_HEIGHT = 630;
const GLOBE_CX = 600;
const GLOBE_CY = 315;
const GLOBE_RADIUS = 206;
const GLOBE_RIM_WIDTH = 4;
const GLOBE_STROKE_WIDTH = 3.5;
const GLOBE_SVG_SIZE = 420; // (206 + 4/2 + 2) * 2
const GLOBE_SVG_HALF = GLOBE_SVG_SIZE / 2;
const GLOBE_LEFT = GLOBE_CX - GLOBE_SVG_HALF;
const GLOBE_TOP = GLOBE_CY - GLOBE_SVG_HALF;

const INITIAL_LON = 20;
const GLOBE_TILT = -18;
const SPIN_DEG_PER_SEC = 6;
const TARGET_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
const MAX_DT_SEC = 0.25;

const BG_COLOR = "#ffffff";
const LINE_COLOR = "#151514";
const PLATE_LINE_COLOR = "#000000";
const SPOKE_WIDTH = 4;
const PILL_HEIGHT = 60;
const PILL_GAP = 2;

export type GenreGlobeTone = "color" | "plate-gray";

// Match plate.ts luminance + chroma density curve so the zero-WebGL software
// halftone tiles screen colored pills at the same density as PrintGL.
function plateEquivalentGray(hex: string): string {
    const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
    const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
    const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
    const sourceLum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const lightness = Math.pow(sourceLum, 1 / 1.15);
    const density = Math.min(1, Math.max(0, (1 - lightness) + 0.5 * chroma * lightness));
    const vEq = Math.round(Math.pow(1 - density, 1.15) * 255);
    return `rgb(${vEq}, ${vEq}, ${vEq})`;
}

// Stationary pill geometry matching components/content/genre-poster.png (1200x630 space).
const PILLS = [
    { cx: 842, cy: 86, pw: 138, color: "#2397aa" },
    { cx: 1050, cy: 214, pw: 186, color: "#aa7a3c" },
    { cx: 954, cy: 366, pw: 162, color: "#6b63bd" },
    { cx: 918, cy: 540, pw: 126, color: "#d05db0" },
    { cx: 300, cy: 94, pw: 126, color: "#d8872d" },
    { cx: 135, cy: 298, pw: 156, color: "#4d9c4a" },
    { cx: 255, cy: 534, pw: 204, color: "#c44e35" },
] as const;

type LandTopology = {
    transform: { scale: [number, number]; translate: [number, number] };
    arcs: number[][][];
    objects: { land: { type: string; arcs: number[][][] } };
};

const GRATICULE = geoGraticule()
    .step([20, 20])
    .extentMajor([[-180, -80.01], [180, 80.01]])();

let cachedLandFeature: Feature<MultiPolygon> | null = null;

function getLandFeature(): Feature<MultiPolygon> {
    if (cachedLandFeature) return cachedLandFeature;

    const topology = landTopologyData as unknown as LandTopology;
    const [sx, sy] = topology.transform.scale;
    const [tx, ty] = topology.transform.translate;

    const decodeArc = (index: number): Position[] => {
        const reversed = index < 0;
        const rawArc = topology.arcs[reversed ? ~index : index];
        let x = 0;
        let y = 0;
        const pts: Position[] = new Array(rawArc.length);
        for (let i = 0; i < rawArc.length; i++) {
            x += rawArc[i][0];
            y += rawArc[i][1];
            pts[i] = [x * sx + tx, y * sy + ty];
        }
        if (reversed) pts.reverse();
        return pts;
    };

    const coordinates = topology.objects.land.arcs.map((poly) =>
        poly.map((ringArcs) => {
            const coords: Position[] = [];
            for (let i = 0; i < ringArcs.length; i++) {
                const pts = decodeArc(ringArcs[i]);
                for (let j = i === 0 ? 0 : 1; j < pts.length; j++) {
                    coords.push(pts[j]);
                }
            }
            return coords;
        }),
    );

    cachedLandFeature = {
        type: "Feature",
        properties: {},
        geometry: {
            type: "MultiPolygon",
            coordinates,
        },
    };

    return cachedLandFeature;
}

const projection = geoOrthographic()
    .scale(GLOBE_RADIUS)
    .translate([GLOBE_SVG_HALF, GLOBE_SVG_HALF])
    .clipAngle(90)
    .precision(0.3);

const svgPath = geoPath(projection);

export function buildGenreGlobeSvg(lonDeg: number, lineColor = LINE_COLOR): string {
    projection.rotate([lonDeg, GLOBE_TILT, 0]);
    const graticuleD = svgPath(GRATICULE) ?? "";
    const landD = svgPath(getLandFeature()) ?? "";

    return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${GLOBE_SVG_SIZE} ${GLOBE_SVG_SIZE}" width="${GLOBE_SVG_SIZE}" height="${GLOBE_SVG_SIZE}">` +
        `<circle cx="${GLOBE_SVG_HALF}" cy="${GLOBE_SVG_HALF}" r="${GLOBE_RADIUS}" fill="${BG_COLOR}"/>` +
        `<path d="${graticuleD}" fill="none" stroke="${lineColor}" stroke-width="${GLOBE_STROKE_WIDTH}"/>` +
        `<path d="${landD}" fill="${BG_COLOR}" stroke="${lineColor}" stroke-width="${GLOBE_STROKE_WIDTH}" stroke-linejoin="round"/>` +
        `<circle cx="${GLOBE_SVG_HALF}" cy="${GLOBE_SVG_HALF}" r="${GLOBE_RADIUS}" fill="none" stroke="${lineColor}" stroke-width="${GLOBE_RIM_WIDTH}"/>` +
        `</svg>`
    );
}

function traceRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.arcTo(x + w, y, x + w, y + radius, radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
    ctx.lineTo(x + radius, y + h);
    ctx.arcTo(x, y + h, x, y + h - radius, radius);
    ctx.lineTo(x, y + radius);
    ctx.arcTo(x, y, x + radius, y, radius);
    ctx.closePath();
}

function drawStaticPosterLayer(ctx: CanvasRenderingContext2D, tone: GenreGlobeTone = "color") {
    const lineColor = tone === "plate-gray" ? PLATE_LINE_COLOR : LINE_COLOR;
    ctx.fillStyle = BG_COLOR;
    ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

    ctx.strokeStyle = lineColor;
    ctx.lineWidth = SPOKE_WIDTH;
    ctx.lineCap = "butt";
    ctx.beginPath();
    for (const pill of PILLS) {
        const ang = Math.atan2(pill.cy - GLOBE_CY, pill.cx - GLOBE_CX);
        ctx.moveTo(GLOBE_CX + Math.cos(ang) * GLOBE_RADIUS, GLOBE_CY + Math.sin(ang) * GLOBE_RADIUS);
        ctx.lineTo(pill.cx, pill.cy);
    }
    ctx.stroke();

    ctx.fillStyle = BG_COLOR;
    for (const pill of PILLS) {
        traceRoundedRect(
            ctx,
            pill.cx - pill.pw / 2 - PILL_GAP,
            pill.cy - PILL_HEIGHT / 2 - PILL_GAP,
            pill.pw + PILL_GAP * 2,
            PILL_HEIGHT + PILL_GAP * 2,
            PILL_HEIGHT / 2 + PILL_GAP,
        );
        ctx.fill();
    }

    for (const pill of PILLS) {
        ctx.fillStyle = tone === "plate-gray" ? plateEquivalentGray(pill.color) : pill.color;
        traceRoundedRect(
            ctx,
            pill.cx - pill.pw / 2,
            pill.cy - PILL_HEIGHT / 2,
            pill.pw,
            PILL_HEIGHT,
            PILL_HEIGHT / 2,
        );
        ctx.fill();
    }
}

export type GenreGlobeFrameMeta = {
    lon: number;
    version: number;
    isFirstFrame: boolean;
};

export type GenreGlobeFrameController = {
    attachElement: (el: Element | null) => void;
    dispose: () => void;
};

export type GenreGlobeController = {
    source: PosterGlyphTextureSource;
    attachElement: (el: Element | null) => void;
    dispose: () => void;
};

type RunnerOptions = {
    tone: GenreGlobeTone;
    autoAdvance: boolean;
    onFrame: (canvas: HTMLCanvasElement, meta: GenreGlobeFrameMeta) => void;
    onWake?: () => void;
    canAdvance?: () => boolean;
    onDispose?: () => void;
};

function createGenreGlobeRunner({
    tone,
    autoAdvance,
    onFrame,
    onWake,
    canAdvance,
    onDispose,
}: RunnerOptions) {
    if (typeof document === "undefined" || typeof window === "undefined") return null;

    const staticCanvas = document.createElement("canvas");
    staticCanvas.width = POSTER_WIDTH;
    staticCanvas.height = POSTER_HEIGHT;
    const staticCtx = staticCanvas.getContext("2d");

    const canvas = document.createElement("canvas");
    canvas.width = POSTER_WIDTH;
    canvas.height = POSTER_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!staticCtx || !ctx) {
        staticCanvas.width = 0;
        staticCanvas.height = 0;
        canvas.width = 0;
        canvas.height = 0;
        return null;
    }

    const lineColor = tone === "plate-gray" ? PLATE_LINE_COLOR : LINE_COLOR;

    // Draw stationary spokes and pills once; animated frames composite only the 420x420 SVG globe.
    drawStaticPosterLayer(staticCtx, tone);
    ctx.drawImage(staticCanvas, 0, 0);

    let lon = INITIAL_LON;
    let version = 0;
    let hasDecodedFirstFrame = false;
    let lastAdvanceMs: number | null = null;
    let lastDecodeStartMs = Number.NEGATIVE_INFINITY;
    let disposed = false;
    let isElementVisible = true;
    let isDocumentVisible = !document.hidden;
    let timerId = 0;

    let decodeInFlight = false;
    let decodeGeneration = 0;
    let activeImg: HTMLImageElement | null = null;
    let activeBlobUrl: string | null = null;

    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = reducedMotionQuery.matches;

    let intersectionObserver: IntersectionObserver | null = null;

    const clearTimer = () => {
        if (timerId !== 0) {
            window.clearTimeout(timerId);
            timerId = 0;
        }
    };

    const releaseActiveDecode = (abortSrc: boolean) => {
        if (activeImg) {
            activeImg.onload = null;
            activeImg.onerror = null;
            if (abortSrc) activeImg.src = "";
            activeImg = null;
        }
        if (activeBlobUrl) {
            URL.revokeObjectURL(activeBlobUrl);
            activeBlobUrl = null;
        }
        decodeInFlight = false;
    };

    const canSpin = () =>
        !disposed && isElementVisible && isDocumentVisible && !reducedMotion && (canAdvance ? canAdvance() : true);

    const scheduleNext = () => {
        clearTimer();
        if (!canSpin()) {
            lastAdvanceMs = null;
            return;
        }
        if (decodeInFlight) return;
        const elapsed = performance.now() - lastDecodeStartMs;
        const delay = Number.isFinite(elapsed) ? Math.max(0, Math.min(FRAME_INTERVAL_MS, FRAME_INTERVAL_MS - elapsed)) : 0;
        timerId = window.setTimeout(() => {
            timerId = 0;
            if (!canSpin()) {
                lastAdvanceMs = null;
                return;
            }
            if (decodeInFlight) return;
            if (autoAdvance) {
                consumeFrame(performance.now());
            } else {
                onWake?.();
            }
        }, delay);
    };

    const startDecode = (targetLon: number, startedAtMs: number) => {
        if (disposed || decodeInFlight) return;
        clearTimer();

        const svg = buildGenreGlobeSvg(targetLon, lineColor);
        const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        const generation = ++decodeGeneration;

        decodeInFlight = true;
        lastDecodeStartMs = startedAtMs;
        activeImg = img;
        activeBlobUrl = url;

        img.onload = () => {
            if (disposed || generation !== decodeGeneration || activeImg !== img) {
                if (activeImg === img) releaseActiveDecode(true);
                return;
            }
            if (hasDecodedFirstFrame && !canSpin()) {
                releaseActiveDecode(true);
                return;
            }

            ctx.drawImage(
                staticCanvas,
                GLOBE_LEFT,
                GLOBE_TOP,
                GLOBE_SVG_SIZE,
                GLOBE_SVG_SIZE,
                GLOBE_LEFT,
                GLOBE_TOP,
                GLOBE_SVG_SIZE,
                GLOBE_SVG_SIZE,
            );
            ctx.drawImage(img, GLOBE_LEFT, GLOBE_TOP, GLOBE_SVG_SIZE, GLOBE_SVG_SIZE);
            releaseActiveDecode(false);

            const isFirstFrame = !hasDecodedFirstFrame;
            lon = targetLon;
            hasDecodedFirstFrame = true;
            version += 1;
            if (autoAdvance && isFirstFrame && canSpin()) {
                lastAdvanceMs = performance.now();
            }

            onFrame(canvas, { lon, version, isFirstFrame });
            if (canSpin()) scheduleNext();
        };

        img.onerror = () => {
            // Retain the last good composited frame and release this failed decode.
            if (generation !== decodeGeneration || activeImg !== img) return;
            releaseActiveDecode(false);
            if (canSpin()) scheduleNext();
        };

        img.src = url;
    };

    const syncSpinState = () => {
        if (!canSpin()) {
            clearTimer();
            lastAdvanceMs = null;
            if (hasDecodedFirstFrame && decodeInFlight) {
                decodeGeneration += 1;
                releaseActiveDecode(true);
            }
            return;
        }
        if (timerId === 0) {
            if (!decodeInFlight) lastAdvanceMs = autoAdvance && hasDecodedFirstFrame ? performance.now() : null;
            scheduleNext();
        }
    };

    const consumeFrame = (now: number) => {
        if (!canSpin()) {
            clearTimer();
            lastAdvanceMs = null;
            return;
        }
        if (!hasDecodedFirstFrame) return;

        if (lastAdvanceMs === null) {
            lastAdvanceMs = now;
            if (timerId === 0) scheduleNext();
            return;
        }

        if (!decodeInFlight && now - lastDecodeStartMs >= FRAME_INTERVAL_MS - 1) {
            const dt = Math.min(MAX_DT_SEC, Math.max(0, (now - lastAdvanceMs) / 1000));
            const nextLon = dt > 0 ? (lon + SPIN_DEG_PER_SEC * dt) % 360 : lon;
            lastAdvanceMs = now;
            startDecode(nextLon, now);
        }

        if (timerId === 0) scheduleNext();
    };

    const handleVisibilityChange = () => {
        isDocumentVisible = !document.hidden;
        syncSpinState();
    };

    const handleReducedMotionChange = (event: MediaQueryListEvent) => {
        reducedMotion = event.matches;
        syncSpinState();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    reducedMotionQuery.addEventListener("change", handleReducedMotionChange);

    // Load the initial real SVG frame immediately (including reduced motion); fallback PNG stays active until decoded.
    startDecode(INITIAL_LON, performance.now());

    const attachElement = (el: Element | null) => {
        if (intersectionObserver) {
            intersectionObserver.disconnect();
            intersectionObserver = null;
        }
        if (!el || disposed || typeof IntersectionObserver === "undefined") {
            isElementVisible = true;
            syncSpinState();
            return;
        }

        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
            isElementVisible =
                rect.bottom > 0 &&
                rect.right > 0 &&
                rect.top < window.innerHeight &&
                rect.left < window.innerWidth;
            syncSpinState();
        }

        intersectionObserver = new IntersectionObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (!entry) return;
            isElementVisible = entry.isIntersecting;
            syncSpinState();
        });
        intersectionObserver.observe(el);
    };

    const dispose = () => {
        if (disposed) return;
        disposed = true;
        decodeGeneration += 1;
        clearTimer();
        releaseActiveDecode(true);
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        reducedMotionQuery.removeEventListener("change", handleReducedMotionChange);
        if (intersectionObserver) {
            intersectionObserver.disconnect();
            intersectionObserver = null;
        }
        onDispose?.();
        staticCanvas.width = 0;
        staticCanvas.height = 0;
        canvas.width = 0;
        canvas.height = 0;
    };

    return {
        canvas,
        getVersion: () => version,
        hasFirstFrame: () => hasDecodedFirstFrame,
        isDisposed: () => disposed,
        syncSpinState,
        consumeFrame,
        attachElement,
        dispose,
    };
}

export function createGenreGlobeFrameController(
    onFrame: (canvas: HTMLCanvasElement, meta: GenreGlobeFrameMeta) => void,
    options?: { tone?: GenreGlobeTone },
): GenreGlobeFrameController | null {
    const runner = createGenreGlobeRunner({
        tone: options?.tone ?? "color",
        autoAdvance: true,
        onFrame,
    });
    if (!runner) return null;
    return {
        attachElement: runner.attachElement,
        dispose: runner.dispose,
    };
}

export function createGenreGlobeController(): GenreGlobeController | null {
    if (typeof document === "undefined" || typeof window === "undefined") return null;

    const wakeListeners = new Set<() => void>();
    const notifyWake = () => {
        for (const wake of wakeListeners) wake();
    };

    let texture: THREE.CanvasTexture | null = null;
    const runner = createGenreGlobeRunner({
        tone: "color",
        autoAdvance: false,
        onFrame: () => {
            if (texture) texture.needsUpdate = true;
            notifyWake();
        },
        onWake: notifyWake,
        canAdvance: () => wakeListeners.size > 0,
        onDispose: () => {
            wakeListeners.clear();
            texture?.dispose();
            texture = null;
        },
    });
    if (!runner) return null;

    texture = new THREE.CanvasTexture(runner.canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;

    const source: PosterGlyphTextureSource = {
        getTexture: () => (runner.isDisposed() || !runner.hasFirstFrame() ? null : texture),
        getVersion: () => runner.getVersion(),
        subscribeWake: (wake: () => void) => {
            if (runner.isDisposed()) return () => {};
            wakeListeners.add(wake);
            if (runner.hasFirstFrame()) {
                if (texture) texture.needsUpdate = true;
                wake();
            }
            runner.syncSpinState();
            return () => {
                wakeListeners.delete(wake);
                runner.syncSpinState();
            };
        },
        onFrameConsumed: runner.consumeFrame,
    };

    return { source, attachElement: runner.attachElement, dispose: runner.dispose };
}
