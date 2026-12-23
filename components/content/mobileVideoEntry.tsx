"use client";

import { useLayoutEffect, useRef } from "react";
import {
    isManagedFreshNavigation,
    markFreshMobileVideoScroll,
    shouldSuppressMobileVideoEntry,
} from "../print/pageTransitions";

export default function MobileVideoEntry({ enabled }: { enabled: boolean }) {
    const spacerRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        if (!enabled || !spacerRef.current) return;
        // SSR reserves only the 28px resting inset. Expand the scrollable
        // movie and enter it in the same layout turn, before the next paint.
        spacerRef.current.dataset.entered = "";
        if (!window.matchMedia("(max-width: 639px)").matches) return;
        // Read the URL too: the header may still be synchronising its initial state.
        const subPage = new URLSearchParams(window.location.search).get("p");
        if (subPage === "resume" || subPage === "contact") return;
        // History state survives reloads and traversals. Leave previously visited
        // entries to browser/Next scroll restoration, including a saved zero.
        if (window.history.state?.homeVideoEntry || window.location.hash) return;
        window.history.replaceState({ ...window.history.state, homeVideoEntry: true }, "");
        if (shouldSuppressMobileVideoEntry()) return;
        const enterVideo = () => {
            if (spacerRef.current) {
                window.scrollTo({ top: Math.max(0, spacerRef.current.offsetHeight - 28), behavior: "instant" });
            }
        };
        enterVideo();
        if (isManagedFreshNavigation(window.location.pathname)) {
            markFreshMobileVideoScroll();
            return;
        }
        // Unmanaged navigations let Next apply its scroll reset after layout effects;
        // avoid scheduling rAF while a View Transition snapshot is preparing.
        if (document.documentElement.hasAttribute("data-vt-preparing")) return;
        const frame = window.requestAnimationFrame(enterVideo);
        return () => window.cancelAnimationFrame(frame);
    }, [enabled]);

    return enabled ? <div ref={spacerRef} data-video-entry="" aria-hidden="true" className="h-[calc(100svh-56px)] w-full shrink-0 sm:hidden" /> : null;
}
