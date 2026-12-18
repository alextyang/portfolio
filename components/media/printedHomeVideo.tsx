"use client";

import { type ComponentProps } from "react";
import { createPortal } from "react-dom";
import BackgroundVideoLoop from "./bgVideoLoop";

// Play the smooth grayscale master underneath flat CSS blend overlays
// (overlay halftone grain, screen riso blue, multiply paper texture).
// Keeping ZERO CSS filters on <video> or its ancestors avoids macOS Safari
// AVFoundation compositor breakouts that leave video unblended black-and-white.
const source = "https://assets.alexya.ng/about/about-loop-print-900p-v2.mp4";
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
