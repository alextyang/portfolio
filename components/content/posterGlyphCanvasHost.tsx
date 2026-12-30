"use client";

import { OrthographicCamera } from "@react-three/drei";
import { advance, Canvas, useFrame, useStore, useThree } from "@react-three/fiber";
import {
    Component,
    createContext,
    type PropsWithChildren,
    type ReactNode,
    type RefObject,
    Suspense,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from "react";
import { GLYPH_HOVER_FINE_CELL_SIZE, GLYPH_HOVER_REDDIT_STEPS } from "../media/glyphHoverConfig";
import { GlyphImageHoverNoiseMesh, type GlyphTextureSource } from "../media/glyphImageHoverNoise";
import { usePagePrintRenderer } from "../print/printMode";

export { GLYPH_HOVER_FINE_CELL_SIZE, GLYPH_HOVER_REDDIT_STEPS };

export type PosterGlyphTextureSource = GlyphTextureSource;

export type PosterGlyphDescriptor = {
    anchorRef: RefObject<HTMLDivElement | null>;
    imageUrl: string;
    width: number;
    height: number;
    dpr: number;
    cellSize: number;
    mediumCellSize?: number;
    mediumFineCellSize?: number;
    hoveredCellSize: number;
    showGlyphOnHover: boolean;
    keyWhiteToAlpha: boolean;
    pauseNoiseAnimation: boolean;
    isHovered: boolean;
    textureSource?: PosterGlyphTextureSource | null;
    revealTextureSource?: PosterGlyphTextureSource | null;
    revealImageUrl?: string | null;
};

type PosterGlyphDescriptorUpdate = Partial<Omit<PosterGlyphDescriptor, "anchorRef">> & {
    anchorRef?: RefObject<HTMLDivElement | null>;
};

type PosterGlyphRegistry = {
    active: boolean;
    registerPoster: (id: string, descriptor: PosterGlyphDescriptor) => void;
    updatePosterState: (id: string, descriptor: PosterGlyphDescriptorUpdate) => void;
    unregisterPoster: (id: string) => void;
};

type PosterGlyphLayout = {
    left: number;
    top: number;
    width: number;
    height: number;
    resolutionWidth: number;
    resolutionHeight: number;
};

const MAX_CONTEXT_RETRIES = 2;

// Campfire glyph glow (plain mode only): strength and warm amber/orange palette.
const CAMPFIRE_GLOW_STRENGTH = 1.0;
const CAMPFIRE_GLOW_INNER_COLOR: readonly [number, number, number] = [0.92, 0.42, 0.05];
const CAMPFIRE_GLOW_OUTER_COLOR: readonly [number, number, number] = [0.94, 0.60, 0.18];

// Reddit Party Game glyph background (plain mode only): slightly heavier, soft purple resting dots.
const GAME_BG_DOT_COLOR: readonly [number, number, number] = [0.44, 0.23, 0.68];
const GAME_BG_DOT_WEIGHT = 1.0;

let cachedWebGLSupport: boolean | null = null;

function hasWebGLSupport() {
    if (cachedWebGLSupport !== null) return cachedWebGLSupport;
    if (typeof document === "undefined") return false;
    try {
        const probe = document.createElement("canvas");
        const gl = probe.getContext("webgl2", { alpha: true }) ?? probe.getContext("webgl", { alpha: true });
        if (!gl) {
            cachedWebGLSupport = false;
            return false;
        }
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        cachedWebGLSupport = true;
        return true;
    } catch {
        cachedWebGLSupport = false;
        return false;
    }
}

const subscribeNoop = () => () => {};

function useWebGLSupport() {
    return useSyncExternalStore(subscribeNoop, hasWebGLSupport, () => false);
}

const EMPTY_READY: ReadonlySet<string> = new Set();
const PosterGlyphRegistryContext = createContext<PosterGlyphRegistry | null>(null);
const PosterGlyphReadyContext = createContext<ReadonlySet<string>>(EMPTY_READY);

// View Transitions suppress ResizeObserver callbacks while preparing the incoming
// snapshot, which prevents R3F's internal useMeasure from mounting the canvas root.
// Wrap ResizeObserver to emit one timer-driven measurement when data-vt-preparing is set.
class ImmediateResizeObserver {
    private observer: ResizeObserver;
    private timers = new Set<number>();
    private disconnected = false;

    constructor(private callback: ResizeObserverCallback) {
        this.observer = new ResizeObserver(callback);
    }

    observe(target: Element, options?: ResizeObserverOptions) {
        this.observer.observe(target, options);
        if (typeof document !== "undefined" && document.documentElement.hasAttribute("data-vt-preparing")) {
            const id = window.setTimeout(() => {
                this.timers.delete(id);
                if (this.disconnected || !target.isConnected) return;
                const contentRect = target.getBoundingClientRect();
                this.callback([
                    {
                        target,
                        contentRect,
                        borderBoxSize: [{ inlineSize: contentRect.width, blockSize: contentRect.height }],
                        contentBoxSize: [{ inlineSize: contentRect.width, blockSize: contentRect.height }],
                        devicePixelContentBoxSize: [{ inlineSize: contentRect.width, blockSize: contentRect.height }],
                    } as unknown as ResizeObserverEntry,
                ], this.observer);
            }, 0);
            this.timers.add(id);
        }
    }

    unobserve(target: Element) {
        this.observer.unobserve(target);
    }

    disconnect() {
        this.disconnected = true;
        for (const id of this.timers) window.clearTimeout(id);
        this.timers.clear();
        this.observer.disconnect();
    }
}

const CANVAS_RESIZE_CONFIG = {
    polyfill: typeof ResizeObserver !== "undefined" ? (ImmediateResizeObserver as unknown as typeof ResizeObserver) : undefined,
};

function SharedPosterGlyphScene({
    hostRef,
    posters,
    canvasDpr,
    onPosterReady,
}: {
    hostRef: RefObject<HTMLDivElement | null>;
    posters: Array<[string, PosterGlyphDescriptor]>;
    canvasDpr: number;
    onPosterReady: (id: string) => void;
}) {
    const { size, invalidate } = useThree();
    const store = useStore();
    const dirtyIdsRef = useRef<Set<string>>(new Set());
    const flushedIdsRef = useRef<Set<string>>(new Set());
    const needsClearRef = useRef(false);
    const prevCountRef = useRef(posters.length);
    const prevViewportRef = useRef("");

    const markDirty = useCallback((id: string) => {
        dirtyIdsRef.current.add(id);
    }, []);

    // View Transitions suppress requestAnimationFrame while preparing the incoming
    // snapshot, so pump R3F manually with timers until registered posters render once.
    useEffect(() => {
        if (!document.documentElement.hasAttribute("data-vt-preparing") || posters.length === 0) return;
        let ticks = 0;
        let timer = 0;
        let stopped = false;
        const pump = () => {
            if (stopped || !document.documentElement.hasAttribute("data-vt-preparing")) return;
            try {
                const state = store.getState();
                const hostRect = hostRef.current?.getBoundingClientRect();
                if (hostRect && hostRect.width > 0 && hostRect.height > 0 &&
                    (Math.abs(state.size.width - hostRect.width) > 0.5 ||
                        Math.abs(state.size.height - hostRect.height) > 0.5)) {
                    state.setSize(hostRect.width, hostRect.height);
                }
                advance(performance.now(), true, state);
            } catch {
                // Ignore transient errors while Suspense mounts textures.
            }
            ticks += 1;
            const allFlushed = posters.every(([id]) => flushedIdsRef.current.has(id));
            if (allFlushed || ticks >= 65) return;
            timer = window.setTimeout(pump, 16);
        };
        timer = window.setTimeout(pump, 0);
        return () => {
            stopped = true;
            window.clearTimeout(timer);
        };
    }, [hostRef, posters, store]);

    // Resize or poster removal clears/changes the shared canvas buffer.
    useEffect(() => {
        const viewportKey = `${size.width}|${size.height}|${canvasDpr}`;
        const resized = prevViewportRef.current !== viewportKey;
        const removed = posters.length === 0 || posters.length < prevCountRef.current;
        prevViewportRef.current = viewportKey;
        prevCountRef.current = posters.length;
        if (!resized && !removed) return;
        needsClearRef.current = true;
        if (resized) {
            for (const [id] of posters) dirtyIdsRef.current.add(id);
        }
        invalidate();
    }, [size.width, size.height, canvasDpr, posters, invalidate]);

    // Priority 1 renders right after priority-0 GlyphImageHoverNoiseMesh frames
    // update uniforms, so onPosterReady hides the fallback image only after pixels render.
    useFrame(({ gl, scene, camera }) => {
        if (dirtyIdsRef.current.size === 0 && !needsClearRef.current) return;
        needsClearRef.current = false;
        gl.render(scene, camera);
        const flushed = Array.from(dirtyIdsRef.current);
        dirtyIdsRef.current.clear();
        for (const id of flushed) {
            flushedIdsRef.current.add(id);
            onPosterReady(id);
        }
    }, 1);

    return posters.map(([id, poster]) => (
        <Suspense key={id} fallback={null}>
            <RegisteredPosterGlyph
                id={id}
                hostRef={hostRef}
                poster={poster}
                onDirty={markDirty}
            />
        </Suspense>
    ));
}

function SharedPosterGlyphCamera() {
    const { size } = useThree();

    return (
        <OrthographicCamera
            makeDefault
            position={[0, 0, 5]}
            left={-size.width / 2}
            right={size.width / 2}
            top={size.height / 2}
            bottom={-size.height / 2}
            near={-1000}
            far={1000}
            zoom={1}
        />
    );
}

function RegisteredPosterGlyph({
    id,
    hostRef,
    poster,
    onDirty,
}: {
    id: string;
    hostRef: RefObject<HTMLDivElement | null>;
    poster: PosterGlyphDescriptor;
    onDirty: (id: string) => void;
}) {
    const { gl, size, invalidate } = useThree();
    const [layout, setLayout] = useState<PosterGlyphLayout | null>(null);
    const updateLayoutRef = useRef<(() => void) | null>(null);

    const handleDirty = useCallback(() => {
        onDirty(id);
    }, [id, onDirty]);

    useEffect(() => {
        const anchor = poster.anchorRef.current;
        const host = hostRef.current;

        if (!anchor || !host) return;

        let frameId = 0;
        let frameIsTimer = false;

        const updateLayout = () => {
            frameId = 0;

            const nextLayout = measurePosterLayout(anchor, host, gl.getPixelRatio());
            setLayout((currentLayout) => {
                if (layoutsMatch(currentLayout, nextLayout)) return currentLayout;
                invalidate();
                return nextLayout;
            });
        };

        updateLayoutRef.current = updateLayout;

        const scheduleLayoutUpdate = () => {
            if (frameId !== 0) return;
            if (document.documentElement.hasAttribute("data-vt-preparing")) {
                frameIsTimer = true;
                frameId = window.setTimeout(updateLayout, 0);
            } else {
                frameIsTimer = false;
                frameId = window.requestAnimationFrame(updateLayout);
            }
        };

        scheduleLayoutUpdate();

        const resizeObserver = new ResizeObserver(scheduleLayoutUpdate);
        resizeObserver.observe(anchor);
        resizeObserver.observe(host);

        window.addEventListener("resize", scheduleLayoutUpdate);
        window.addEventListener("scroll", scheduleLayoutUpdate, true);

        return () => {
            resizeObserver.disconnect();
            window.removeEventListener("resize", scheduleLayoutUpdate);
            window.removeEventListener("scroll", scheduleLayoutUpdate, true);

            if (frameId !== 0) {
                if (frameIsTimer) window.clearTimeout(frameId);
                else window.cancelAnimationFrame(frameId);
            }

            updateLayoutRef.current = null;
        };
    }, [gl, hostRef, poster.anchorRef, size.height, size.width, invalidate]);

    useEffect(() => {
        updateLayoutRef.current?.();
    }, [poster]);

    if (!layout) return null;

    const isGenreProject = id === "genre-project";
    const isCampfire = id === "campfire";
    const isPartyGame = id === "party-game";
    const printTextureScale: [number, number] = isGenreProject
        ? [poster.width, poster.height]
        : [poster.width * 2, poster.height * 2];

    return (
        <GlyphImageHoverNoiseMesh
            imageUrl={poster.imageUrl}
            width={layout.width}
            height={layout.height}
            resolutionWidth={layout.resolutionWidth}
            resolutionHeight={layout.resolutionHeight}
            cellSize={poster.cellSize}
            mediumCellSize={poster.mediumCellSize}
            mediumFineCellSize={poster.mediumFineCellSize}
            hoveredCellSize={poster.hoveredCellSize}
            showGlyphOnHover={poster.showGlyphOnHover}
            isHovered={poster.isHovered}
            keyWhiteToAlpha={poster.keyWhiteToAlpha}
            uInkStroke={isGenreProject ? 4.5 / 1200 : 0}
            uRevealInk={isCampfire ? 1 : 0}
            glowStrength={isCampfire ? CAMPFIRE_GLOW_STRENGTH : 0}
            glowInnerColor={isCampfire ? CAMPFIRE_GLOW_INNER_COLOR : undefined}
            glowOuterColor={isCampfire ? CAMPFIRE_GLOW_OUTER_COLOR : undefined}
            bgDotColor={isPartyGame ? GAME_BG_DOT_COLOR : undefined}
            bgDotWeight={isPartyGame ? GAME_BG_DOT_WEIGHT : 0}
            printTexture={1}
            printTextureScale={printTextureScale}
            textureSource={poster.textureSource}
            revealTextureSource={poster.revealTextureSource}
            revealImageUrl={poster.revealImageUrl}
            onFrameDirty={handleDirty}
            position={[
                layout.left + layout.width / 2 - size.width / 2,
                size.height / 2 - (layout.top + layout.height / 2),
                0,
            ]}
        />
    );
}

function measurePosterLayout(anchor: HTMLDivElement, host: HTMLDivElement, dpr: number): PosterGlyphLayout | null {
    const anchorRect = anchor.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();

    if (anchorRect.width === 0 || anchorRect.height === 0 || hostRect.width === 0 || hostRect.height === 0) {
        return null;
    }

    return {
        left: anchorRect.left - hostRect.left,
        top: anchorRect.top - hostRect.top,
        width: anchorRect.width,
        height: anchorRect.height,
        resolutionWidth: anchorRect.width * dpr,
        resolutionHeight: anchorRect.height * dpr,
    };
}

function layoutsMatch(currentLayout: PosterGlyphLayout | null, nextLayout: PosterGlyphLayout | null) {
    if (currentLayout === nextLayout) return true;
    if (!currentLayout || !nextLayout) return false;

    return [
        currentLayout.left - nextLayout.left,
        currentLayout.top - nextLayout.top,
        currentLayout.width - nextLayout.width,
        currentLayout.height - nextLayout.height,
        currentLayout.resolutionWidth - nextLayout.resolutionWidth,
        currentLayout.resolutionHeight - nextLayout.resolutionHeight,
    ].every((value) => Math.abs(value) < 0.01);
}

export function usePosterGlyphRegistry() {
    return useContext(PosterGlyphRegistryContext);
}

export function usePosterGlyphReady(id: string) {
    return useContext(PosterGlyphReadyContext).has(id);
}

class GlyphErrorBoundary extends Component<
    { onError: () => void; children: ReactNode },
    { failed: boolean }
> {
    state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    componentDidCatch() {
        this.props.onError();
    }

    render() {
        return this.state.failed ? null : this.props.children;
    }
}

export function PosterGlyphCanvasHost({ children }: PropsWithChildren) {
    const hostRef = useRef<HTMLDivElement>(null);
    const retriesRef = useRef(0);
    const renderer = usePagePrintRenderer();
    const webglSupported = useWebGLSupport();
    const [canvasKey, setCanvasKey] = useState(0);
    const [webglFailed, setWebglFailed] = useState(false);
    const [posterRegistry, setPosterRegistry] = useState<Record<string, PosterGlyphDescriptor>>({});
    const [readyIds, setReadyIds] = useState<ReadonlySet<string>>(() => new Set());

    // Plain mode only: never mount a glyph WebGL canvas during SSR, bake mode, or any print mode.
    const shouldMountCanvas =
        process.env.NEXT_PUBLIC_BAKE_PRINT !== "1" &&
        renderer === "off" &&
        webglSupported &&
        !webglFailed;
    const glyphPreviewActive =
        process.env.NEXT_PUBLIC_BAKE_PRINT !== "1" &&
        (renderer === null || shouldMountCanvas);

    const handlePosterReady = useCallback((id: string) => {
        setReadyIds((current) => {
            if (current.has(id)) return current;
            const next = new Set(current);
            next.add(id);
            return next;
        });
    }, []);

    const registerPoster = useCallback((id: string, descriptor: PosterGlyphDescriptor) => {
        setPosterRegistry((currentRegistry) => {
            const currentDescriptor = currentRegistry[id];

            if (currentDescriptor && posterDescriptorsMatch(currentDescriptor, descriptor)) {
                return currentRegistry;
            }

            return {
                ...currentRegistry,
                [id]: descriptor,
            };
        });
    }, []);

    const updatePosterState = useCallback((id: string, descriptor: PosterGlyphDescriptorUpdate) => {
        setPosterRegistry((currentRegistry) => {
            const currentDescriptor = currentRegistry[id];

            if (!currentDescriptor) return currentRegistry;

            const nextDescriptor = {
                ...currentDescriptor,
                ...descriptor,
            };

            if (posterDescriptorsMatch(currentDescriptor, nextDescriptor)) {
                return currentRegistry;
            }

            return {
                ...currentRegistry,
                [id]: nextDescriptor,
            };
        });
    }, []);

    const unregisterPoster = useCallback((id: string) => {
        setPosterRegistry((currentRegistry) => {
            if (!(id in currentRegistry)) return currentRegistry;

            const nextRegistry = { ...currentRegistry };
            delete nextRegistry[id];
            return nextRegistry;
        });
        setReadyIds((current) => {
            if (!current.has(id)) return current;
            const next = new Set(current);
            next.delete(id);
            return next;
        });
    }, []);

    const registry = useMemo<PosterGlyphRegistry>(() => {
        return {
            active: shouldMountCanvas,
            registerPoster,
            updatePosterState,
            unregisterPoster,
        };
    }, [shouldMountCanvas, registerPoster, unregisterPoster, updatePosterState]);

    const posters = useMemo(() => Object.entries(posterRegistry), [posterRegistry]);
    const allPostersReady = shouldMountCanvas && posters.length > 0 && posters.every(([id]) => readyIds.has(id));
    const canvasDpr = useMemo(() => {
        return posters.reduce((highestDpr, [, poster]) => Math.max(highestDpr, poster.dpr), 1);
    }, [posters]);

    const handleFailure = useCallback(() => {
        setWebglFailed(true);
        setReadyIds(new Set());
    }, []);

    const handleContextLost = useCallback((event: Event) => {
        event.preventDefault();
        setReadyIds(new Set());
        if (retriesRef.current >= MAX_CONTEXT_RETRIES) {
            setWebglFailed(true);
            return;
        }
        retriesRef.current += 1;
        setCanvasKey((current) => current + 1);
    }, []);

    return (
        <PosterGlyphRegistryContext.Provider value={registry}>
            <PosterGlyphReadyContext.Provider value={readyIds}>
            <div
                ref={hostRef}
                data-glyph-host={shouldMountCanvas ? "" : undefined}
                data-glyph-ready={allPostersReady ? "1" : undefined}
                data-glyph-preview={glyphPreviewActive ? "" : undefined}
                className="relative"
            >
                {shouldMountCanvas && (
                    <GlyphErrorBoundary onError={handleFailure}>
                        <div
                            data-glyph-canvas=""
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 z-[1]"
                        >
                            <Canvas
                                key={canvasKey}
                                dpr={canvasDpr}
                                frameloop="demand"
                                gl={{ alpha: true }}
                                resize={CANVAS_RESIZE_CONFIG}
                                style={{ pointerEvents: "none" }}
                                onCreated={({ gl }) => {
                                    gl.setClearColor("#000000", 0);
                                    gl.domElement.addEventListener("webglcontextlost", handleContextLost, { once: true });
                                }}
                            >
                                <SharedPosterGlyphCamera />
                                <SharedPosterGlyphScene
                                    hostRef={hostRef}
                                    posters={posters}
                                    canvasDpr={canvasDpr}
                                    onPosterReady={handlePosterReady}
                                />
                            </Canvas>
                        </div>
                    </GlyphErrorBoundary>
                )}

                <div className="relative bg-white/0">
                    {children}
                </div>
            </div>
            </PosterGlyphReadyContext.Provider>
        </PosterGlyphRegistryContext.Provider>
    );
}

function posterDescriptorsMatch(currentDescriptor: PosterGlyphDescriptor, nextDescriptor: PosterGlyphDescriptor) {
    return currentDescriptor.anchorRef === nextDescriptor.anchorRef
        && currentDescriptor.cellSize === nextDescriptor.cellSize
        && currentDescriptor.dpr === nextDescriptor.dpr
        && currentDescriptor.height === nextDescriptor.height
        && currentDescriptor.hoveredCellSize === nextDescriptor.hoveredCellSize
        && currentDescriptor.imageUrl === nextDescriptor.imageUrl
        && currentDescriptor.isHovered === nextDescriptor.isHovered
        && currentDescriptor.keyWhiteToAlpha === nextDescriptor.keyWhiteToAlpha
        && currentDescriptor.mediumCellSize === nextDescriptor.mediumCellSize
        && currentDescriptor.mediumFineCellSize === nextDescriptor.mediumFineCellSize
        && currentDescriptor.pauseNoiseAnimation === nextDescriptor.pauseNoiseAnimation
        && currentDescriptor.showGlyphOnHover === nextDescriptor.showGlyphOnHover
        && currentDescriptor.textureSource === nextDescriptor.textureSource
        && currentDescriptor.revealTextureSource === nextDescriptor.revealTextureSource
        && currentDescriptor.revealImageUrl === nextDescriptor.revealImageUrl
        && currentDescriptor.width === nextDescriptor.width;
}
