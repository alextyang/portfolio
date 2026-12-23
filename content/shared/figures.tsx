"use client";

import Image from "next/image";
import { usePagePrintMode } from "@/components/print/printMode";
import { useEffect, useId, useRef, useState } from "react";
import { preparePlates } from "@/components/print/nativePlates";
import { useVideoSync } from "@/components/media/videoSync";
import { VideoControls } from "@/components/media/videoControls";

type CaseMedia = { src: string; width: number; height: number; inkOnly?: boolean };
type Point = { x: number; y: number };
const clamp = (n: number) => Math.max(0, Math.min(1, n));

// Pan the entire native-size print under a stationary rounded window.
export function CaseImage({ src, width, height, alt, dark, inkOnly }: CaseMedia & { alt: string; dark?: boolean }) {
    // Reserve the exact intrinsic dimensions during SSR without letting the
    // preload scanner fetch a multi-megapixel original behind the print.
    // The mirror requests one asset for the actual box. On no-GL, restore
    // the ordinary image element. Zoom never changes the mirror source.
    const print = usePagePrintMode() === true;
    const spacer = `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`;
    const [detail, setDetail] = useState<Point | null>(null);
    const drag = useRef<{ start: Point; origin: Point; moved: boolean } | null>(null);

    const source = useRef<HTMLImageElement>(null);
    useEffect(() => {
        if (print && source.current && process.env.NEXT_PUBLIC_BAKE_PRINT !== "1") return preparePlates(source.current);
    }, [print, src, width, height, dark]);

    function pan(box: HTMLButtonElement, origin: Point, dx: number, dy: number) {
        const port = box.querySelector<HTMLElement>(".ink-window")!;
        setDetail({
            x: clamp(origin.x + dx / Math.max(1, width - port.clientWidth)),
            y: clamp(origin.y + dy / Math.max(1, height - port.clientHeight)),
        });
    }

    return (
        <button type="button" className={height > width ? "case-image case-portrait" : "case-image"}
            data-ink-only={inkOnly ? "" : undefined}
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
            <Image ref={source} src={print ? spacer : src} data-figure-src={src} width={width} height={height}
                alt={alt} unoptimized draggable={false} data-print-figure={dark ? "reverse" : "paper"} />
            <span className="ink-window" aria-hidden="true">
                <span className="ink-colour" data-ink-only={inkOnly ? "" : undefined} />
                <span className="ink-inspector" style={{
                    width, height,
                    // Zoom shows the colour original at native size, on the print's paper.
                    backgroundImage: detail ? 'url("' + src + '")' : "none",
                    transform: detail ? "translate3d(calc((100cqw - 100%) * " + detail.x +
                        "), calc((100cqh - 100%) * " + detail.y + "), 0)" : undefined,
                }} />
            </span>
        </button>
    );
}

type Recording = CaseMedia & { id: string };

// The print overlay is transparent to gestures. Let the surrounding screen
// own taps, never WebKit's native video surface. Keep the visible controls
// outside the live plane, which prints above the mirrored document.
export function CaseVideo({ src, width, height, id, inkOnly, comparison, controls = true }: CaseMedia & { id?: string; comparison?: Recording; controls?: boolean }) {
    const fallbackID = useId();
    const videoID = id ?? fallbackID;
    const { leader, follower, toggle, seek, restart, resumeAuto, pauseAuto } = useVideoSync();

    // Autoplay near the viewport and suspend when both elements leave view or
    // their enclosing carousel slide becomes inactive. Group-controlled videos
    // (controls={false}) are managed by VideoGroupControls instead.
    useEffect(() => {
        if (!controls) return;
        const first = leader.current;
        const second = follower.current;
        if (!first) return;

        const visible = new Set<Element>();
        const slide = first.closest<HTMLElement>(".case-carousel-slide");
        const isSlideActive = () => !slide || (!slide.classList.contains("is-inactive") && !slide.hasAttribute("inert"));

        const syncPlayback = () => {
            if (visible.size > 0 && isSlideActive()) resumeAuto();
            else pauseAuto();
        };

        const observer = new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (entry.isIntersecting) visible.add(entry.target);
                else visible.delete(entry.target);
            }
            syncPlayback();
        }, { rootMargin: "300px 0px" });
        observer.observe(first);
        if (second) observer.observe(second);

        const slideObserver = slide ? new MutationObserver(syncPlayback) : null;
        slideObserver?.observe(slide!, { attributes: true, attributeFilter: ["class", "inert"] });

        return () => {
            observer.disconnect();
            slideObserver?.disconnect();
        };
    }, [controls, leader, follower, resumeAuto, pauseAuto]);

    // A comparison's single control line spans both recordings beneath them.
    const portrait = !comparison && height > width ? "case-portrait" : undefined;
    return (
        <>
            <div className={height > width ? "case-video case-portrait" : "case-video"}>
                <div className="case-video-screen" onClick={controls ? toggle : undefined}>
                    <div className="case-video-colour" data-ink-only={inkOnly ? "" : undefined}>
                        <video ref={leader} src={src} width={width} height={height} id={videoID} muted loop playsInline preload="metadata" />
                    </div>
                </div>
            </div>
            {comparison && (
                <div className="case-video">
                    <div className="case-video-screen" onClick={controls ? toggle : undefined}>
                        <div className="case-video-colour" data-ink-only={comparison.inkOnly ? "" : undefined}>
                            <video ref={follower} src={comparison.src} width={comparison.width} height={comparison.height} id={comparison.id} muted loop playsInline preload="metadata" />
                        </div>
                    </div>
                </div>
            )}
            {controls && (
                <VideoControls video={leader} controls={comparison ? `${videoID} ${comparison.id}` : videoID}
                    toggle={toggle} seek={seek} restart={comparison ? restart : undefined} className={portrait} />
            )}
        </>
    );
}
