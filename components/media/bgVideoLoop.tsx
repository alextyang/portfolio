"use client";

import { useEffect, useRef, useState } from "react";
import { homeVideoPosterUrl } from "./homePosters";

type BackgroundVideoLoopProps = {
    // null means the source is not known yet; nothing is loaded until it resolves.
    source: string | null;
    chapterStarts: readonly number[];
    visible: boolean;
    fadeMs?: number;
    fadeInDelayMs?: number;
    playbackRate?: number;
    showPoster?: boolean;
};

export default function BackgroundVideoLoop({
    source,
    chapterStarts,
    visible,
    fadeMs = 550,
    fadeInDelayMs = 180,
    playbackRate = 1,
    showPoster = false,
}: BackgroundVideoLoopProps) {
    // Two stacked videos: a source change preloads on the standby one and swaps
    // instantly once it shows the right frame, so there is no blank flash.
    const videoRefs = [useRef<HTMLVideoElement>(null), useRef<HTMLVideoElement>(null)];
    const layerRef = useRef<HTMLDivElement>(null);
    const activeRef = useRef(0);
    const startRef = useRef<number | null>(null);
    const loadedSourceRef = useRef<string | null>(null);
    const readyRef = useRef(false);
    const visibleRef = useRef(visible);
    const swapTokenRef = useRef(0);
    const delayPassedRef = useRef(false);
    const [posterUrl, setPosterUrl] = useState<string | null>(null);

    useEffect(() => {
        for (const ref of videoRefs) {
            const video = ref.current;
            if (!video) continue;
            video.defaultPlaybackRate = playbackRate;
            video.playbackRate = playbackRate;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [playbackRate]);

    useEffect(() => {
        visibleRef.current = visible;
        const layer = layerRef.current;
        const video = videoRefs[activeRef.current].current;
        if (!video || !layer) return;
        let active = true;

        const show = () => {
            if (active && visible && delayPassedRef.current && readyRef.current) layer.style.opacity = "1";
        };
        const play = () => {
            if (!visible || !readyRef.current) return;
            video.defaultPlaybackRate = playbackRate;
            video.playbackRate = playbackRate;
            void video.play().then(show).catch(() => {
                // Leave the layer hidden if the browser refuses autoplay.
            });
        };

        let timeout: number;
        if (visible) {
            delayPassedRef.current = false;
            play();
            timeout = window.setTimeout(() => {
                delayPassedRef.current = true;
                if (!video.paused) show();
            }, fadeInDelayMs);
        } else {
            layer.style.opacity = "0";
            timeout = window.setTimeout(() => {
                if (!visibleRef.current) videoRefs[activeRef.current].current?.pause();
            }, fadeMs);
        }
        return () => {
            active = false;
            window.clearTimeout(timeout);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fadeInDelayMs, fadeMs, visible, source]);

    useEffect(() => {
        const layer = layerRef.current;
        const current = videoRefs[activeRef.current].current;
        const standby = videoRefs[1 - activeRef.current].current;
        if (!source || !layer || !current || !standby || loadedSourceRef.current === source) return;
        if (loadedSourceRef.current === null && !visible) return;

        if (loadedSourceRef.current === null) {
            // First load: join the loop at a random chapter start.
            const start = chapterStarts[Math.floor(Math.random() * chapterStarts.length)] ?? 0;
            startRef.current = start;
            loadedSourceRef.current = source;
            if (showPoster) {
                const isPhone = window.matchMedia("(max-width: 639px)").matches;
                setPosterUrl(homeVideoPosterUrl(start, isPhone));
            }
            const ready = () => {
                if (current.seeking || current.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
                // Never expose the initial frame before the chapter seek completes.
                if (Math.abs(current.currentTime - start) > 0.1) return;
                cleanup();
                readyRef.current = true;
                if (!visibleRef.current) return;
                void current.play().then(() => {
                    if (delayPassedRef.current) layer.style.opacity = "1";
                }).catch(() => {});
            };
            const seek = () => {
                if (Math.abs(current.currentTime - start) > 0.1) current.currentTime = start;
                ready();
            };
            const cleanup = () => {
                current.removeEventListener("loadedmetadata", seek);
                current.removeEventListener("seeked", ready);
                current.removeEventListener("canplay", ready);
            };
            current.addEventListener("loadedmetadata", seek);
            current.addEventListener("seeked", ready);
            current.addEventListener("canplay", ready);
            current.defaultPlaybackRate = playbackRate;
            current.playbackRate = playbackRate;
            current.src = `${source}#t=${start}`;
            current.load();
            return;
        }

        // Source changed mid-session (print toggled): keep time, chapter and play state.
        const token = ++swapTokenRef.current;
        const wasPlaying = !current.paused;
        const base = current.currentTime;
        const began = performance.now();
        loadedSourceRef.current = source;
        let expected = base;
        const retarget = () => {
            const duration = standby.duration;
            let t = base + (wasPlaying ? ((performance.now() - began) / 1000) * playbackRate : 0);
            if (Number.isFinite(duration) && duration > 0) t %= duration;
            expected = t;
            return t;
        };
        const cleanup = () => {
            standby.removeEventListener("loadedmetadata", seek);
            standby.removeEventListener("seeked", ready);
            standby.removeEventListener("canplay", ready);
        };
        const ready = () => {
            if (token !== swapTokenRef.current) return cleanup();
            if (standby.seeking || standby.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
            if (Math.abs(standby.currentTime - expected) > 0.75) return;
            cleanup();
            const finish = () => {
                if (token !== swapTokenRef.current) return;
                standby.style.opacity = "1";
                current.style.opacity = "0";
                current.pause();
                activeRef.current = 1 - activeRef.current;
            };
            if (wasPlaying && visibleRef.current) {
                void standby.play().then(finish).catch(finish);
            } else {
                finish();
            }
        };
        const seek = () => {
            standby.currentTime = retarget();
            ready();
        };
        standby.addEventListener("loadedmetadata", seek);
        standby.addEventListener("seeked", ready);
        standby.addEventListener("canplay", ready);
        standby.defaultPlaybackRate = playbackRate;
        standby.playbackRate = playbackRate;
        standby.src = `${source}#t=${base}`;
        standby.load();
        return () => {
            // Leave an in-flight swap running; a newer source supersedes it via the token.
        };
    }, [chapterStarts, source, visible]); // eslint-disable-line react-hooks/exhaustive-deps

    const videoClass = "absolute inset-0 h-full w-full object-cover";
    return (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-20 overflow-hidden bg-white">
            {showPoster && posterUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                    src={posterUrl}
                    alt=""
                    decoding="async"
                    fetchPriority="high"
                    className={videoClass}
                    style={{ opacity: visible ? 1 : 0, transition: `opacity ${fadeMs}ms ease` }}
                />
            ) : null}
            <div ref={layerRef} className="absolute inset-0" style={{ opacity: 0, transition: `opacity ${fadeMs}ms ease`, willChange: "opacity" }}>
                <video ref={videoRefs[0]} className={videoClass} style={{ opacity: 1 }} crossOrigin="anonymous" muted playsInline loop preload="metadata" />
                <video ref={videoRefs[1]} className={videoClass} style={{ opacity: 0 }} crossOrigin="anonymous" muted playsInline loop preload="metadata" />
            </div>
        </div>
    );
}
