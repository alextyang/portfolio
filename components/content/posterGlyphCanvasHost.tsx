"use client";

import { OrthographicCamera } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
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
import { GlyphImageHoverNoiseMesh } from "../media/glyphImageHoverNoise";
import {
    registerGlyphPoster,
    unregisterGlyphPoster,
    updateGlyphPosterVersion,
} from "../print/glyphBridge";
import { usePagePrintRenderer } from "../print/printMode";

export type PosterGlyphDescriptor = {
    anchorRef: RefObject<HTMLDivElement | null>;
    imageUrl: string;
    width: number;
    height: number;
    dpr: number;
    cellSize: number;
    hoveredCellSize: number;
    showGlyphOnHover: boolean;
    keyWhiteToAlpha: boolean;
    pauseNoiseAnimation: boolean;
    isHovered: boolean;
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
    const dirtyIdsRef = useRef<Set<string>>(new Set());
    const needsClearRef = useRef(false);
    const versionsRef = useRef<Map<string, number>>(new Map());
    const prevCountRef = useRef(posters.length);
    const prevViewportRef = useRef("");

    const markDirty = useCallback((id: string) => {
        dirtyIdsRef.current.add(id);
    }, []);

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

    // Priority 1 runs right after all priority-0 GlyphImageHoverNoiseMesh frames
    // have updated uniforms, ensuring glyphBridge notifies PrintLayers with the
    // freshly rendered pixels already in the drawing buffer.
    useFrame(({ gl, scene, camera }) => {
        if (dirtyIdsRef.current.size === 0 && !needsClearRef.current) return;
        needsClearRef.current = false;
        gl.render(scene, camera);
        const flushed = Array.from(dirtyIdsRef.current);
        dirtyIdsRef.current.clear();
        for (const id of flushed) {
            const nextVersion = (versionsRef.current.get(id) ?? 0) + 1;
            versionsRef.current.set(id, nextVersion);
            updateGlyphPosterVersion(id, nextVersion);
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
        if (!anchor) return;
        const posterEl = anchor.closest<HTMLElement>("[data-print-poster]") ?? anchor;
        registerGlyphPoster(id, { canvas: gl.domElement, anchor, poster: posterEl });
        return () => {
            unregisterGlyphPoster(id);
        };
    }, [id, gl.domElement, poster.anchorRef]);

    useEffect(() => {
        const anchor = poster.anchorRef.current;
        const host = hostRef.current;

        if (!anchor || !host) return;

        let frameId = 0;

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
            frameId = window.requestAnimationFrame(updateLayout);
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
                window.cancelAnimationFrame(frameId);
            }

            updateLayoutRef.current = null;
        };
    }, [gl, hostRef, poster.anchorRef, size.height, size.width, invalidate]);

    useEffect(() => {
        updateLayoutRef.current?.();
    }, [poster]);

    if (!layout) return null;

    return (
        <GlyphImageHoverNoiseMesh
            imageUrl={poster.imageUrl}
            width={layout.width}
            height={layout.height}
            resolutionWidth={layout.resolutionWidth}
            resolutionHeight={layout.resolutionHeight}
            cellSize={poster.cellSize}
            hoveredCellSize={poster.hoveredCellSize}
            isHovered={poster.isHovered}
            keyWhiteToAlpha={poster.keyWhiteToAlpha}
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

    // Never create a WebGL context during SSR, bake mode, or zero-WebGL prebaked mode.
    const shouldMountCanvas =
        process.env.NEXT_PUBLIC_BAKE_PRINT !== "1" &&
        (renderer === "off" || renderer === "hardware") &&
        webglSupported &&
        !webglFailed;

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
            <div ref={hostRef} data-glyph-host={shouldMountCanvas ? "" : undefined} className="relative">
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
                                gl={{ alpha: true, preserveDrawingBuffer: true }}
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
        && currentDescriptor.pauseNoiseAnimation === nextDescriptor.pauseNoiseAnimation
        && currentDescriptor.showGlyphOnHover === nextDescriptor.showGlyphOnHover
        && currentDescriptor.width === nextDescriptor.width;
}
