"use client";

import { useLayoutEffect, useRef } from "react";

export default function MobileVideoEntry({ enabled }: { enabled: boolean }) {
    const spacerRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        if (!enabled || !window.matchMedia("(max-width: 639px)").matches) return;
        // Read the URL too: the header may still be synchronising its initial state.
        const subPage = new URLSearchParams(window.location.search).get("p");
        if (subPage === "resume" || subPage === "contact") return;
        // History state survives reloads and traversals. Leave previously visited
        // entries to browser/Next scroll restoration, including a saved zero.
        if (window.history.state?.homeVideoEntry || window.location.hash) return;
        window.history.replaceState({ ...window.history.state, homeVideoEntry: true }, "");
        const enterVideo = () => {
            if (spacerRef.current) {
                window.scrollTo({ top: Math.max(0, spacerRef.current.offsetHeight - 56), behavior: "instant" });
            }
        };
        enterVideo();
        // Next applies its new-route scroll reset after layout effects. Reapply
        // before the next frame; saved history entries never reach this branch.
        const frame = window.requestAnimationFrame(enterVideo);
        return () => window.cancelAnimationFrame(frame);
    }, [enabled]);

    return enabled ? <div ref={spacerRef} aria-hidden="true" className="h-[calc(100svh-56px)] w-full shrink-0 sm:hidden" /> : null;
}
