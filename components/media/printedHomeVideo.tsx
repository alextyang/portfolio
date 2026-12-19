"use client";

import { type ComponentProps } from "react";
import { createPortal } from "react-dom";
import BackgroundVideoLoop from "./bgVideoLoop";

// Play the grayscale homepage master (V3: the V2 frames with plate.ts's
// unsharp mask baked in, CRF 16, 18 Mbps, same 30 fps chapter keyframes)
// underneath flat Safari-safe CSS blend overlays: inverted plate.ts halftone
// threshold (color-dodge) + crisp dot-snap (color-burn) + riso blue ink at
// the shader's film thickness (screen) + speckled paper (multiply).
// Zero WebGL, zero CSS video filters.
const source = "https://assets.alexya.ng/about/about-loop-print-900p-v3.mp4";
const chapters = [0, 18, 30.767, 44.667, 55.867, 85.867, 101.4, 119.867];

export default function PrintedHomeVideo(props: Omit<ComponentProps<typeof BackgroundVideoLoop>, "source" | "chapterStarts">) {
    const stage = props.visible ? "visible" : "hidden";
    // Layer order on document.body (zero WebGL, zero CSS video filters):
    //   z=0  raw grayscale video ([data-print-movie])
    //   z=1  frosted glass panel ([data-print-glass], backdrop-blur-lg + white/72)
    //   z=2  continuous halftone (dodge + burn) + riso blue (screen) + paper (multiply)
    //   z=3  foreground printed text atoms & posters (#landing-header-container, main)
    // Putting the four print overlays ABOVE the frosted glass prints BOTH the video
    // and the blurred glass panel on one continuous 17.9° risograph screen, matching
    // the pre-optimization full-page shader.
    return createPortal(
        <>
            <div data-print-movie={stage} aria-hidden="true">
                <BackgroundVideoLoop {...props} chapterStarts={chapters} source={source} />
            </div>
            <div data-print-halftone-dodge="" data-print-movie-stage={stage} aria-hidden="true" />
            <div data-print-halftone-burn="" data-print-movie-stage={stage} aria-hidden="true" />
            <div data-print-halftone-clamp="low" data-print-movie-stage={stage} aria-hidden="true" />
            <div data-print-halftone-clamp="high" data-print-movie-stage={stage} aria-hidden="true" />
            <div data-print-movie-ink="" data-print-movie-stage={stage} aria-hidden="true" />
            <div data-print-movie-paper="" data-print-movie-stage={stage} aria-hidden="true" />
        </>,
        document.body,
    );
}
