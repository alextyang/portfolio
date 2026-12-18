"use client";

import { type ComponentProps } from "react";
import { createPortal } from "react-dom";
import BackgroundVideoLoop from "./bgVideoLoop";

// Play the pre-toned grayscale master (exact plate.ts unsharp mask + gamma +
// contrast + black/white cut, zero halftone noise for clean H.264 compression)
// underneath flat Safari-safe CSS blend overlays (static halftone screen,
// riso blue ink, speckled paper texture). Zero WebGL, zero CSS video filters.
const source = "https://assets.alexya.ng/about/about-loop-tone-900p-v2.mp4";
const chapters = [0, 18, 30.767, 44.667, 55.867, 85.867, 101.4, 119.867];

export default function PrintedHomeVideo(props: Omit<ComponentProps<typeof BackgroundVideoLoop>, "source" | "chapterStarts">) {
    // Body-level sibling below the native foreground. No video frames
    // pass through WebGL.
    return createPortal(
        <div data-print-movie={props.visible ? "visible" : "hidden"} aria-hidden="true">
            <BackgroundVideoLoop {...props} chapterStarts={chapters} source={source} />
            <div data-print-halftone-screen="" />
            <div data-print-movie-ink="" />
            <div data-print-movie-paper="" />
        </div>,
        document.body,
    );
}
