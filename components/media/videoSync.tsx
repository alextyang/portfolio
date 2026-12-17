"use client";

import { useEffect, useRef } from "react";

// Only the leader autoplays. A user gesture must start both decoders in the
// same call stack (in particular when Safari has denied muted autoplay).
function play(leader: HTMLVideoElement, follower: HTMLVideoElement | null) {
    const videos = follower ? [leader, follower] : [leader];
    for (const video of videos) {
        if (!video.paused) continue;
        void video.play().catch(() => {
            // An interrupted play can reject after a subsequent successful play.
            if (video.paused) videos.forEach(item => item.pause());
        });
    }
}

export function useVideoSync() {
    const leader = useRef<HTMLVideoElement>(null);
    const follower = useRef<HTMLVideoElement>(null);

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
            play(first, second);
        };
        const pause = () => {
            if (!first.paused) return;
            second.pause();
            second.currentTime = first.currentTime;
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
        if (first.paused) play(first, follower.current);
        else first.pause();
    }

    function restart() {
        seek(0);
        if (leader.current) play(leader.current, follower.current);
    }

    return { leader, follower, toggle, seek, restart };
}
