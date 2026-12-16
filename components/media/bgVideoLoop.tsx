"use client";

import { useEffect, useRef } from "react";

type BackgroundVideoLoopProps = {
    source: string;
    chapterStarts: readonly number[];
    visible: boolean;
    fadeMs?: number;
    fadeInDelayMs?: number;
};

export default function BackgroundVideoLoop({
    source,
    chapterStarts,
    visible,
    fadeMs = 550,
    fadeInDelayMs = 180,
}: BackgroundVideoLoopProps) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const layerRef = useRef<HTMLDivElement>(null);
    const startRef = useRef<number | null>(null);
    const readyRef = useRef(false);

    useEffect(() => {
        const video = videoRef.current;
        const layer = layerRef.current;
        if (!video || !layer) return;

        let active = true;
        let delayPassed = false;

        const show = () => {
            if (active && visible && delayPassed && readyRef.current) {
                layer.style.opacity = "1";
            }
        };
        const play = () => {
            if (!visible || !readyRef.current) return;
            void video.play().then(show).catch(() => {
                // Leave the layer hidden if the browser refuses autoplay.
            });
        };
        const markReady = () => {
            if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
            // Never expose the initial frame before the chapter seek completes.
            if (!readyRef.current && Math.abs(video.currentTime - (startRef.current ?? 0)) > 0.1) return;
            readyRef.current = true;
            play();
        };
        const seekToChapter = () => {
            if (!readyRef.current && startRef.current !== null) {
                video.currentTime = startRef.current;
                markReady();
            }
        };

        video.addEventListener("loadedmetadata", seekToChapter);
        video.addEventListener("seeked", markReady);
        video.addEventListener("canplay", markReady);

        let timeout: number;
        if (visible) {
            if (startRef.current === null) {
                startRef.current = chapterStarts[Math.floor(Math.random() * chapterStarts.length)] ?? 0;
                video.src = `${source}#t=${startRef.current}`;
                video.load();
            }
            play();
            timeout = window.setTimeout(() => {
                delayPassed = true;
                if (!video.paused) show();
            }, fadeInDelayMs);
        } else {
            layer.style.opacity = "0";
            timeout = window.setTimeout(() => video.pause(), fadeMs);
        }

        return () => {
            active = false;
            window.clearTimeout(timeout);
            video.removeEventListener("loadedmetadata", seekToChapter);
            video.removeEventListener("seeked", markReady);
            video.removeEventListener("canplay", markReady);
        };
    }, [chapterStarts, fadeInDelayMs, fadeMs, source, visible]);

    return (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-20 overflow-hidden bg-white">
            <div ref={layerRef} className="absolute inset-0" style={{ opacity: 0, transition: `opacity ${fadeMs}ms ease`, willChange: "opacity" }}>
                <video ref={videoRef} className="absolute inset-0 h-full w-full object-cover" crossOrigin="anonymous" muted playsInline loop preload="metadata" />
            </div>
        </div>
    );
}
