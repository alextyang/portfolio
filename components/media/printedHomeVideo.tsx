"use client";

import { type ComponentProps } from "react";
import { createPortal } from "react-dom";
import BackgroundVideoLoop from "./bgVideoLoop";

// Play the original full-bitrate grayscale homepage master (250 MB, 30 fps,
// exact V2 chapter keyframes) underneath flat Safari-safe CSS blend overlays:
// inverted plate.ts halftone threshold (color-dodge) + crisp dot-snap
// (color-burn) + riso blue ink (screen) + speckled paper (multiply).
// Zero WebGL, zero CSS video filters.
const source = "https://assets.alexya.ng/about/about-loop-print-900p-v2.mp4";
const chapters = [0, 18, 30.767, 44.667, 55.867, 85.867, 101.4, 119.867];

export default function PrintedHomeVideo(props: Omit<ComponentProps<typeof BackgroundVideoLoop>, "source" | "chapterStarts">) {
    // Body-level sibling below the native foreground. No video frames
    // pass through WebGL.
    return createPortal(
        <div data-print-movie={props.visible ? "visible" : "hidden"} aria-hidden="true">
            <BackgroundVideoLoop {...props} chapterStarts={chapters} source={source} />
            <div data-print-halftone-dodge="" />
            <div data-print-halftone-burn="" />
            <div data-print-movie-ink="" />
            <div data-print-movie-paper="" />
        </div>,
        document.body,
    );
}
