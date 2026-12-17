"use client";

import { useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import BackgroundVideoLoop from "./bgVideoLoop";
import chapters from "./homeVideoChapters.json";
import sizes from "./homeVideoSizes.json";

// Seek only to chapters with a nearby clean keyframe. The print file
// still contains the whole movie. Round the entry into the first frame
// (31.633 is a fraction of a millisecond before frame 949 / 30).
const start = ([, t]: number[]) => t === 0 ? 0 : t + 0.001;
const phone = chapters.phone.map(start);
const desktop = chapters.desktop.map(start);
const assets = "https://assets.alexya.ng/about/home-print-";

// Mount only on the client, after print mode resolves. Keep this choice for
// the lifetime of the player, even across toolbar and viewport resizes.
// The 5K encode exceeds twice the source bytes. The 3840 print at a
// whole multiple is the measured fallback, not an interpolated cover.
const available = sizes.filter(([w]) => w < 5120);
function choosePrint() {
    const width = innerWidth * 2, height = innerHeight * 2;
    const [w, h] = available.find(([x, y]) => x >= width && y >= height) ?? available[available.length - 1];
    const scale = Math.ceil(Math.max(width / w, height / h));
    return { w, h, scale };
}

export default function PrintedHomeVideo(props: Omit<ComponentProps<typeof BackgroundVideoLoop>, "source" | "chapterStarts">) {
    const [{ w, h, scale }] = useState(choosePrint);
    const layer = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const box = layer.current!;
        const centre = () => {
            const snap = (n: number) => Math.round(n * devicePixelRatio) / devicePixelRatio;
            box.style.setProperty("--movie-x", snap((box.clientWidth - w * scale / 2) / 2) + "px");
            box.style.setProperty("--movie-y", snap((box.clientHeight - h * scale / 2) / 2) + "px");
        };
        centre();
        const observer = new ResizeObserver(centre);
        observer.observe(box);
        window.addEventListener("resize", centre);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", centre);
        };
    }, [w, h, scale]);

    // Body-level sibling: above the paper that hides the source DOM, below
    // the transparent print canvases. No video frames pass through WebGL.
    return createPortal(
        <div ref={layer} data-print-movie={props.visible ? "visible" : "hidden"} aria-hidden="true"
            style={{ "--movie-width": w + "px", "--movie-height": h + "px", "--movie-scale": scale / 2 } as CSSProperties}>
            <BackgroundVideoLoop {...props} chapterStarts={w < 1000 ? phone : desktop}
                source={assets + w + "x" + h + "-h264.mp4"} />
        </div>,
        document.body,
    );
}
