"use client";

import { useCallback, useEffect, useRef } from "react";

// Only the leader autoplays. A user gesture must start both decoders in the
// same call stack (in particular when Safari has denied muted autoplay).
function play(leader: HTMLVideoElement, follower: HTMLVideoElement | null, onDenied?: () => void) {
    const videos = follower ? [leader, follower] : [leader];
    for (const video of videos) {
        if (!video.paused) continue;
        void video.play().catch((error: unknown) => {
            if (error instanceof DOMException && error.name === "NotAllowedError") {
                onDenied?.();
            }
            // An interrupted play can reject after a subsequent successful play.
            if (video.paused) videos.forEach(item => item.pause());
        });
    }
}

export function useVideoSync() {
    const leader = useRef<HTMLVideoElement>(null);
    const follower = useRef<HTMLVideoElement>(null);
    const userPaused = useRef(false);
    const autoplayDenied = useRef(false);

    useEffect(() => {
        const first = leader.current, second = follower.current;
        if (!first || !second) return;

        // Native loops can differ by a frame. Follow explicit seeks and loop
        // wraps immediately; correct ordinary decoder drift without seeking
        // on every frame or repeatedly trying to play a blocked recording.
        const align = () => {
            if (second.readyState && Math.abs(second.currentTime - first.currentTime) > 0.08) {
                second.currentTime = first.currentTime;
            }
        };
        const start = () => {
            if (first.paused) return;
            align();
            play(first, second, () => { autoplayDenied.current = true; });
        };
        const pause = () => {
            if (!first.paused) return;
            second.pause();
            if (second.readyState) second.currentTime = first.currentTime;
        };
        const interrupted = () => {
            if (second.paused) first.pause();
        };
        const events = new AbortController();
        const options = { signal: events.signal };
        first.addEventListener("play", start, options);
        first.addEventListener("pause", pause, options);
        first.addEventListener("seeking", align, options);
        first.addEventListener("timeupdate", () => {
            // Don't continually cancel a slow decoder's pending seek.
            if (!second.seeking) align();
        }, options);
        second.addEventListener("loadedmetadata", align, options);
        second.addEventListener("pause", interrupted, options);
        if (!first.paused) start();
        return () => events.abort();
    }, []);

    function seek(time: number) {
        if (leader.current) leader.current.currentTime = time;
        if (follower.current) follower.current.currentTime = time;
    }

    function toggle() {
        const first = leader.current;
        if (!first) return;
        if (first.paused) {
            userPaused.current = false;
            autoplayDenied.current = false;
            play(first, follower.current);
        } else {
            userPaused.current = true;
            first.pause();
        }
    }

    function restart() {
        userPaused.current = false;
        autoplayDenied.current = false;
        seek(0);
        if (leader.current) play(leader.current, follower.current);
    }

    const resumeAuto = useCallback(() => {
        const first = leader.current;
        if (!first || userPaused.current || autoplayDenied.current) return;
        first.preload = "auto";
        if (follower.current) follower.current.preload = "auto";
        if (first.paused) {
            play(first, follower.current, () => { autoplayDenied.current = true; });
        }
    }, []);

    const pauseAuto = useCallback(() => {
        const first = leader.current;
        const second = follower.current;
        if (first && !first.paused) first.pause();
        if (second && !second.paused) second.pause();
    }, []);

    return { leader, follower, toggle, seek, restart, resumeAuto, pauseAuto };
}
