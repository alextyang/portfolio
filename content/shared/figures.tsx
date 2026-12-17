"use client";

import Image from "next/image";
import { usePagePrintMode } from "@/components/print/printMode";
import { useId, useRef, useState } from "react";
import { useVideoSync } from "@/components/media/videoSync";
import { VideoControls } from "@/components/media/videoControls";

type CaseMedia = { src: string; width: number; height: number };
type Point = { x: number; y: number };
const clamp = (n: number) => Math.max(0, Math.min(1, n));

// Fit the whole screenshot by default. At native size, object-position keeps
// the tapped point under the pointer. The mirror reads this same crop, so even
// the smallest phone detail goes through the normal ink and halftone screen.
export function CaseImage({ src, width, height, alt, dark }: CaseMedia & { alt: string; dark?: boolean }) {
    // Reserve the exact intrinsic dimensions during SSR without letting the
    // preload scanner fetch a multi-megapixel original behind the print.
    // The mirror requests one asset for the actual box. On no-GL, restore
    // the ordinary image element (including its native-size pan behaviour).
    const print = usePagePrintMode() !== false;
    const spacer = `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`;
    const [detail, setDetail] = useState<Point | null>(null);
    const drag = useRef<{ start: Point; origin: Point; moved: boolean } | null>(null);

    function pan(box: HTMLButtonElement, origin: Point, dx: number, dy: number) {
        setDetail({
            x: clamp(origin.x + dx / Math.max(1, width - box.clientWidth)),
            y: clamp(origin.y + dy / Math.max(1, height - box.clientHeight)),
        });
    }

    return (
        <button type="button" className={height > width ? "case-image case-portrait" : "case-image"}
            aria-label={`Zoom: ${alt}`} aria-pressed={!!detail}
            title={detail ? "Drag or use arrow keys to pan. Tap again or press Escape to zoom out." : "Zoom in"}
            onClick={event => {
                if (event.detail && drag.current?.moved) return;
                const box = event.currentTarget.getBoundingClientRect();
                setDetail(detail ? null : {
                    x: event.detail ? clamp((event.clientX - box.left) / box.width) : 0.5,
                    y: event.detail ? clamp((event.clientY - box.top) / box.height) : 0.5,
                });
            }}
            onPointerDown={event => {
                drag.current = null;
                if (!event.isPrimary || !detail) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { start: { x: event.clientX, y: event.clientY }, origin: detail, moved: false };
            }}
            onPointerMove={event => {
                const d = drag.current;
                if (!d || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                const dx = d.start.x - event.clientX, dy = d.start.y - event.clientY;
                if (!d.moved && Math.hypot(dx, dy) < 4) return;
                d.moved = true;
                pan(event.currentTarget, d.origin, dx, dy);
            }}
            onKeyDown={event => {
                if (!detail) return;
                if (event.key === "Escape") return setDetail(null);
                const dx = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
                const dy = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                if (!dx && !dy) return;
                event.preventDefault();
                const box = event.currentTarget;
                pan(box, detail, dx * box.clientWidth / 2, dy * box.clientHeight / 2);
            }}
        >
            <noscript>
                <Image src={src} width={width} height={height} alt={alt} unoptimized />
            </noscript>
            <Image src={print ? spacer : src} data-figure-src={src} width={width} height={height} alt={alt} unoptimized draggable={false}
                data-print-figure={dark ? "reverse" : "paper"}
                style={detail ? { objectFit: "none", objectPosition: `${detail.x * 100}% ${detail.y * 100}%` } : undefined} />
        </button>
    );
}

type Recording = CaseMedia & { id: string };

// The print overlay is transparent to gestures. Let the surrounding screen
// own taps, never WebKit's native video surface. Keep the visible controls
// outside the live plane, which prints above the mirrored document.
export function CaseVideo({ src, width, height, id, comparison }: CaseMedia & { id?: string; comparison?: Recording }) {
    const fallbackID = useId();
    const videoID = id ?? fallbackID;
    const { leader, follower, toggle, seek, restart } = useVideoSync();

    // A comparison's single control line spans both recordings beneath them.
    const portrait = !comparison && height > width ? "case-portrait" : undefined;
    return (
        <>
            <div className={height > width ? "case-video case-portrait" : "case-video"}>
                <div className="case-video-screen" onClick={toggle}>
                    <video ref={leader} src={src} width={width} height={height} id={videoID} muted autoPlay loop playsInline />
                </div>
            </div>
            {comparison && (
                <div className="case-video">
                    <div className="case-video-screen" onClick={toggle}>
                        <video ref={follower} {...comparison} muted loop playsInline preload="auto" />
                    </div>
                </div>
            )}
            <VideoControls video={leader} controls={comparison ? `${videoID} ${comparison.id}` : videoID}
                toggle={toggle} seek={seek} restart={comparison ? restart : undefined} className={portrait} />
        </>
    );
}
