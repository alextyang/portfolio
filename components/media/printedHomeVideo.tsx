"use client";

import { type ComponentProps } from "react";
import { createPortal } from "react-dom";
import BackgroundVideoLoop from "./bgVideoLoop";

// Play the smooth grayscale master through a static periodic halftone screen
// + pure CSS contrast/screen/multiply compositing (no SVG video filter, which
// macOS Safari ignores on hardware-decoded video layers, and no WebGL).
const source = "https://assets.alexya.ng/about/about-loop-print-900p-v2.mp4";
const chapters = [0, 18, 30.767, 44.667, 55.867, 85.867, 101.4, 119.867];

export default function PrintedHomeVideo(props: Omit<ComponentProps<typeof BackgroundVideoLoop>, "source" | "chapterStarts">) {
    // Body-level sibling below the native foreground. No video frames
    // pass through WebGL.
    return createPortal(
        <div data-print-movie={props.visible ? "visible" : "hidden"} aria-hidden="true">
            <div data-print-movie-stage="">
                <div data-print-movie-halftone="">
                    <BackgroundVideoLoop {...props} chapterStarts={chapters} source={source} />
                    <div data-print-halftone-screen="" />
                </div>
            </div>
        </div>,
        document.body,
    );
}
