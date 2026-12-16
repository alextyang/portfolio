"use client";

import {
    createContext,
    type PropsWithChildren,
    type RefObject,
    useCallback,
    useContext,
    lazy,
    Suspense,
    useMemo,
    useRef,
    useState,
} from "react";
import { usePagePrintMode } from "../print/printMode";

const PosterScene = lazy(() => import("./posterScene"));

export type PosterGlyphDescriptor = {
    anchorRef: RefObject<HTMLDivElement | null>;
    imageUrl: string;
    width: number;
    height: number;
    dpr: number;
    keyWhiteToAlpha: boolean;
    isHovered: boolean;
};

type PosterGlyphDescriptorUpdate = Partial<Omit<PosterGlyphDescriptor, "anchorRef">> & {
    anchorRef?: RefObject<HTMLDivElement | null>;
};

type PosterGlyphRegistry = {
    registerPoster: (id: string, descriptor: PosterGlyphDescriptor) => void;
    updatePosterState: (id: string, descriptor: PosterGlyphDescriptorUpdate) => void;
    unregisterPoster: (id: string) => void;
};

const PosterGlyphRegistryContext = createContext<PosterGlyphRegistry | null>(null);

export function usePosterGlyphRegistry() {
    return useContext(PosterGlyphRegistryContext);
}

export function PosterGlyphCanvasHost({ children }: PropsWithChildren) {
    const hostRef = useRef<HTMLDivElement>(null);
    const [posterRegistry, setPosterRegistry] = useState<Record<string, PosterGlyphDescriptor>>({});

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
    }, []);

    const registry = useMemo<PosterGlyphRegistry>(() => {
        return {
            registerPoster,
            updatePosterState,
            unregisterPoster,
        };
    }, [registerPoster, unregisterPoster, updatePosterState]);

    const posters = useMemo(() => Object.entries(posterRegistry), [posterRegistry]);
    const canvasDpr = useMemo(() => {
        return posters.reduce((highestDpr, [, poster]) => Math.max(highestDpr, poster.dpr), 1);
    }, [posters]);

    const printMode = usePagePrintMode();
    if (printMode) return children;

    return (
        <PosterGlyphRegistryContext.Provider value={registry}>
            <div ref={hostRef} className="relative">
                {printMode === false && (
                    <Suspense fallback={null}>
                        <PosterScene hostRef={hostRef} posters={posters} canvasDpr={canvasDpr} />
                    </Suspense>
                )}

                <div className="relative bg-white/0">
                    {children}
                </div>
            </div>
        </PosterGlyphRegistryContext.Provider>
    );
}

function posterDescriptorsMatch(currentDescriptor: PosterGlyphDescriptor, nextDescriptor: PosterGlyphDescriptor) {
    return currentDescriptor.anchorRef === nextDescriptor.anchorRef
        && currentDescriptor.dpr === nextDescriptor.dpr
        && currentDescriptor.height === nextDescriptor.height
        && currentDescriptor.imageUrl === nextDescriptor.imageUrl
        && currentDescriptor.isHovered === nextDescriptor.isHovered
        && currentDescriptor.keyWhiteToAlpha === nextDescriptor.keyWhiteToAlpha
        && currentDescriptor.width === nextDescriptor.width;
}
