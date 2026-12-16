"use client";

import type { PropsWithChildren, RefObject } from "react";
export type PosterGlyphDescriptor = {
    anchorRef: RefObject<HTMLDivElement | null>;
    imageUrl: string;
    width: number;
    height: number;
    dpr: number;
    keyWhiteToAlpha: boolean;
    isHovered: boolean;
};

// Print is the only mode, and its no-WebGL fallback shows plain poster images,
// so the shared poster WebGL scene (posterScene.tsx) is no longer mounted.
// The descriptor type stays for that scene.
export function PosterGlyphCanvasHost({ children }: PropsWithChildren) {
    return children;
}
