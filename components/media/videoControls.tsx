"use client";

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

type Props = {
    video: RefObject<HTMLVideoElement | null>;
    controls: string;
    toggle: () => void;
    seek: (time: number) => void;
    restart?: () => void;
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
                    // Distinct variant (0..3) per position, clock slot, and player
                    // without flickering stationary digits as seconds advance.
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

export function VideoControls({ video, controls, toggle, seek, restart, className }: Props) {
    const bar = useRef<HTMLDivElement>(null);
    const [paused, setPaused] = useState(true);
    const [duration, setDuration] = useState(0);
    const [time, setTime] = useState(0);

    useEffect(() => {
        const source = video.current;
        if (!source || !bar.current) return;

        // Read actual media state, including autoplay before hydration, a
        // denied play or an OS pause. Never tick a hidden printed timeline.
        let visible = false;
        let last = 0;
        const read = () => {
            last = source.currentTime;
            setPaused(source.paused);
            setDuration(Number.isFinite(source.duration) ? source.duration : 0);
            setTime(last);
        };
        const observer = new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            if (visible) read();
        });
        observer.observe(bar.current);
        const events = new AbortController();
        const options = { signal: events.signal };
        for (const name of ["play", "pause", "durationchange", "seeking", "seeked"]) {
            source.addEventListener(name, read, options);
        }
        // timeupdate can fire at frame rate. Limit moving ink to 8 Hz, while
        // keeping seeks immediate and clock text stable for a whole second.
        source.addEventListener("timeupdate", () => {
            if (visible && Math.abs(source.currentTime - last) >= 0.125) read();
        }, options);
        return () => {
            observer.disconnect();
            events.abort();
        };
    }, [video]);

    const subject = restart ? "both videos" : "video";
    const action = `${paused ? "Play" : "Pause"} ${subject}`;
    const elapsed = clock(time), total = duration ? clock(duration) : "–:––";
    const progress = duration ? Math.min(time / duration, 1) : 0;
    const playerSeed = hashSeed(controls);

    // A typeset line, like the caption: state word, elapsed, a hairline
    // timeline and the length. No boxes; the frame stays the only outline.
    return (
        <div className={["case-video-controls", className].filter(Boolean).join(" ")} ref={bar} data-pair={restart ? "" : undefined}>
            <button data-ink-action="" type="button" className="case-video-toggle" onClick={toggle} aria-controls={controls}
                aria-label={action} data-paused={paused}>
                {["Play", "Pause"].map((word, index) => (
                    <span key={word} aria-hidden="true" data-ink={"video-" + word + (restart ? "-pair" : "")}
                        data-show={paused === (index === 0)}>
                        <svg viewBox="0 0 10 10" fill="currentColor">
                            <path d={index === 0 ? "M1.5 0.5 9.5 5 1.5 9.5Z" : "M1.5 1H4V9H1.5ZM6 1H8.5V9H6Z"} />
                        </svg>
                        {word}{restart ? " both" : ""}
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
                    aria-controls={controls} aria-label={`Seek ${subject}`} aria-valuetext={`${elapsed} of ${total}`}
                    onChange={event => {
                        const next = event.currentTarget.valueAsNumber;
                        setTime(next);
                        seek(next);
                    }} />
            </div>
            <PrintedClock value={total} seed={playerSeed + 1} />
            {restart && (
                <button data-ink-action="" type="button" className="case-video-restart" onClick={restart} aria-controls={controls}
                    aria-label="Restart both videos">
                    <span data-ink="video-restart">Restart</span>
                </button>
            )}
        </div>
    );
}
