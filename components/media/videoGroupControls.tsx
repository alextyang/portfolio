"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

type Props = {
    ids: readonly string[];
    className?: string;
};

function clock(time: number) {
    return `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
}

const CLOCK_GLYPHS = "0123456789:\u2013";

function hashSeed(text: string) {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return Math.abs(h);
}

function PrintedClock({ value, seed }: { value: string; seed: number }) {
    return (
        <span className="case-video-time" aria-label={value}>
            <span className="case-video-time-plain">
                {value}
                <canvas className="case-video-time-live" width={0} height={0} aria-hidden="true" />
            </span>
            <span className="case-video-time-ink" aria-hidden="true">
                {Array.from(value, (ch, idx) => {
                    const g = CLOCK_GLYPHS.indexOf(ch);
                    if (g < 0) return <span key={idx}>{ch}</span>;
                    const v = (seed + idx * 3) & 3;
                    return (
                        <span
                            key={idx}
                            className={ch === ":" ? "ink-clock-glyph is-colon" : "ink-clock-glyph"}
                            style={{ "--g": g, "--v": v } as CSSProperties}
                        />
                    );
                })}
            </span>
        </span>
    );
}

function getVideos(ids: readonly string[]): HTMLVideoElement[] {
    const out: HTMLVideoElement[] = [];
    for (const id of ids) {
        const el = document.getElementById(id);
        if (el instanceof HTMLVideoElement) out.push(el);
    }
    return out;
}

// Follow the longest recording so the shared timeline spans one full cycle of
// the longest clip while shorter loops advance naturally in proportion.
function pickLeader(videos: HTMLVideoElement[]): HTMLVideoElement | null {
    let best: HTMLVideoElement | null = null;
    let bestDuration = -1;
    for (const v of videos) {
        const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
        if (d > bestDuration) {
            bestDuration = d;
            best = v;
        }
    }
    return best ?? videos[0] ?? null;
}

export function VideoGroupControls({ ids, className }: Props) {
    const bar = useRef<HTMLDivElement>(null);
    const userPausedRef = useRef(false);
    const [paused, setPaused] = useState(true);
    const [duration, setDuration] = useState(0);
    const [time, setTime] = useState(0);
    const controls = ids.join(" ");

    const toggle = useCallback(() => {
        const videos = getVideos(controls.split(" "));
        if (!videos.length) return;
        const allPaused = videos.every(v => v.paused);
        if (allPaused) {
            userPausedRef.current = false;
            for (const v of videos) {
                v.preload = "auto";
                if (v.paused) void v.play().catch(() => {});
            }
            setPaused(false);
        } else {
            userPausedRef.current = true;
            for (const v of videos) v.pause();
            setPaused(true);
        }
    }, [controls]);

    const seek = useCallback((next: number) => {
        const videos = getVideos(controls.split(" "));
        if (!videos.length) return;
        const leader = pickLeader(videos);
        for (const v of videos) {
            if (!Number.isFinite(v.duration) || v.duration <= 0) continue;
            v.currentTime = v === leader
                ? Math.min(next, v.duration)
                : next % v.duration;
        }
    }, [controls]);

    useEffect(() => {
        const node = bar.current;
        if (!node) return;
        const videos = getVideos(controls.split(" "));
        if (!videos.length) return;

        let barVisible = false;
        let last = 0;

        const read = () => {
            const leader = pickLeader(videos);
            last = leader ? leader.currentTime : 0;
            setPaused(videos.every(v => v.paused));
            setDuration(leader && Number.isFinite(leader.duration) ? leader.duration : 0);
            setTime(last);
        };

        const barObserver = new IntersectionObserver(([entry]) => {
            barVisible = entry.isIntersecting;
            if (barVisible) read();
        });
        barObserver.observe(node);

        // Keep autoplay near the viewport and pause off-screen when the whole
        // gallery leaves view, while respecting an explicit Pause all choice.
        const gallery = node.closest(".case-gallery") ?? node.parentElement;
        let galleryObserver: IntersectionObserver | null = null;
        if (gallery) {
            galleryObserver = new IntersectionObserver(([entry]) => {
                if (entry.isIntersecting) {
                    if (!userPausedRef.current) {
                        for (const v of videos) {
                            v.preload = "auto";
                            if (v.paused) void v.play().catch(() => {});
                        }
                    }
                } else {
                    for (const v of videos) {
                        if (!v.paused) v.pause();
                    }
                }
            }, { rootMargin: "300px 0px" });
            galleryObserver.observe(gallery);
        }

        const events = new AbortController();
        const options = { signal: events.signal };

        for (const v of videos) {
            v.addEventListener("play", () => {
                // Prevent a late-intersecting video from starting if user paused all.
                if (userPausedRef.current) {
                    v.pause();
                    return;
                }
                read();
            }, options);
            for (const name of ["pause", "loadedmetadata", "durationchange", "seeking", "seeked"]) {
                v.addEventListener(name, read, options);
            }
            v.addEventListener("timeupdate", () => {
                const leader = pickLeader(videos);
                if (v === leader && barVisible && Math.abs(v.currentTime - last) >= 0.125) {
                    read();
                }
            }, options);

            // Tapping any video frame in the collage toggles all six together.
            const screen = v.closest<HTMLElement>(".case-video-screen");
            if (screen) {
                screen.addEventListener("click", toggle, options);
            }
        }

        read();

        return () => {
            barObserver.disconnect();
            galleryObserver?.disconnect();
            events.abort();
        };
    }, [controls, toggle]);

    const action = `${paused ? "Play" : "Pause"} all videos`;
    const elapsed = clock(time), total = duration ? clock(duration) : "–:––";
    const progress = duration ? Math.min(time / duration, 1) : 0;
    const playerSeed = hashSeed(controls);

    return (
        <div className={["case-video-controls", className].filter(Boolean).join(" ")} ref={bar} data-pair="">
            <button data-ink-action="" type="button" className="case-video-toggle" onClick={toggle} aria-controls={controls}
                aria-label={action} data-paused={paused}>
                {["Play", "Pause"].map((word, index) => (
                    <span key={word} aria-hidden="true" data-ink={"video-" + word + "-all"}
                        data-show={paused === (index === 0)}>
                        <svg viewBox="0 0 10 10" fill="currentColor">
                            <path d={index === 0 ? "M1.5 0.5 9.5 5 1.5 9.5Z" : "M1.5 1H4V9H1.5ZM6 1H8.5V9H6Z"} />
                        </svg>
                        {word} all
                    </span>
                ))}
            </button>
            <PrintedClock value={elapsed} seed={playerSeed} />
            <div className="case-video-seek" data-ink-action="">
                <div className="case-video-rail" style={{ "--progress": progress } as CSSProperties}>
                    <span />
                    <i data-ink="video-playhead" aria-hidden="true" />
                </div>
                <input type="range" min={0} max={duration} step="any" value={time} disabled={!duration}
                    aria-controls={controls} aria-label="Seek all videos" aria-valuetext={`${elapsed} of ${total}`}
                    onChange={event => {
                        const next = event.currentTarget.valueAsNumber;
                        setTime(next);
                        seek(next);
                    }} />
            </div>
            <PrintedClock value={total} seed={playerSeed + 1} />
        </div>
    );
}
