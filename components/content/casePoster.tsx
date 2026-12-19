"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CaseStudy } from "@/content/cases";
import Image from "next/image";
import Link from "next/link";
import { usePosterGlyphReady, usePosterGlyphRegistry } from "./posterGlyphCanvasHost";

// The proof image and its baked ink use the same keyed original, so
// the frosted panel can show through even before the ink decodes.
// In plain mode the glyph shader reads poster.png; in print modes no glyph canvas runs.
const keyedPosterUrl = (imageUrl: string) => imageUrl.replace(/\.png$/, "-keyed.png");

const CARRY_PARAMS = ["print", "stats"] as const;

function subscribeCarryQuery(onChange: () => void) {
    window.addEventListener("popstate", onChange);
    window.addEventListener("page-print-mode", onChange);
    return () => {
        window.removeEventListener("popstate", onChange);
        window.removeEventListener("page-print-mode", onChange);
    };
}

function getCarryQuery() {
    const current = new URLSearchParams(window.location.search);
    const next = new URLSearchParams();
    for (const key of CARRY_PARAMS) {
        const value = current.get(key);
        if (value !== null) next.set(key, value);
    }
    const query = next.toString();
    return query ? `?${query}` : "";
}

export function CasePoster({
    caseStudy,
    isVideoMode = false,
    disabled = false,
    titleSuffix = "",
}: {
    caseStudy: CaseStudy;
    isVideoMode?: boolean;
    disabled?: boolean;
    titleSuffix?: string;
}) {
    const carryQuery = useSyncExternalStore(subscribeCarryQuery, getCarryQuery, () => "");
    const [isPointerHovered, setIsPointerHovered] = useState(false);
    const [isViewportCentered, setIsViewportCentered] = useState(false);
    const posterGlyphRegistry = usePosterGlyphRegistry();
    const glyphActive = !!posterGlyphRegistry?.active;
    const glyphReady = usePosterGlyphReady(caseStudy.slug) && glyphActive;
    const isHovered = glyphActive && (isPointerHovered || isViewportCentered);
    const glyphAnchorRef = useRef<HTMLDivElement>(null);
    const posterRef = useRef<HTMLAnchorElement>(null);
    const latestPosterStateRef = useRef({
        isHovered,
        keyWhiteToAlpha: true,
        pauseNoiseAnimation: isVideoMode,
    });
    const imageUrl = `/case/${caseStudy.slug}/${caseStudy.coverImageFilename}`;

    useEffect(() => {
        latestPosterStateRef.current = {
            isHovered,
            keyWhiteToAlpha: isVideoMode,
            pauseNoiseAnimation: isVideoMode,
        };
    }, [isHovered, isVideoMode]);

    useEffect(() => {
        if (!posterGlyphRegistry?.active) return;

        posterGlyphRegistry.registerPoster(caseStudy.slug, {
            anchorRef: glyphAnchorRef,
            imageUrl,
            width: 300,
            height: 525,
            dpr: 3,
            cellSize: 16,
            hoveredCellSize: 6,
            showGlyphOnHover: false,
            keyWhiteToAlpha: latestPosterStateRef.current.keyWhiteToAlpha,
            pauseNoiseAnimation: latestPosterStateRef.current.pauseNoiseAnimation,
            isHovered: latestPosterStateRef.current.isHovered,
        });

        return () => {
            posterGlyphRegistry.unregisterPoster(caseStudy.slug);
        };
    }, [caseStudy.slug, imageUrl, posterGlyphRegistry?.active, posterGlyphRegistry]);

    useEffect(() => {
        if (!posterGlyphRegistry?.active) return;

        posterGlyphRegistry.updatePosterState(caseStudy.slug, {
            isHovered,
            keyWhiteToAlpha: true,
            pauseNoiseAnimation: isVideoMode,
        });
    }, [caseStudy.slug, isVideoMode, isHovered, posterGlyphRegistry?.active, posterGlyphRegistry]);

    useEffect(() => {
        if (!glyphActive) return;
        const poster = posterRef.current;
        const mediaQuery = window.matchMedia("(max-width: 639px)");

        if (!poster) return;

        let frameId = 0;

        const updateViewportCenteredState = () => {
            frameId = 0;

            if (!mediaQuery.matches) {
                setIsViewportCentered(false);
                return;
            }

            const rect = poster.getBoundingClientRect();
            const viewportCenter = window.innerHeight / 2;
            const posterCenter = rect.top + rect.height / 2;
            const activeDistance = Math.min(window.innerHeight * 0.32, 260);

            setIsViewportCentered(Math.abs(posterCenter - viewportCenter) <= activeDistance);
        };

        const scheduleUpdate = () => {
            if (frameId !== 0) return;
            frameId = window.requestAnimationFrame(updateViewportCenteredState);
        };

        updateViewportCenteredState();
        window.addEventListener("scroll", scheduleUpdate, { passive: true });
        window.addEventListener("resize", scheduleUpdate);
        mediaQuery.addEventListener("change", scheduleUpdate);

        return () => {
            if (frameId !== 0) {
                window.cancelAnimationFrame(frameId);
            }

            window.removeEventListener("scroll", scheduleUpdate);
            window.removeEventListener("resize", scheduleUpdate);
            mediaQuery.removeEventListener("change", scheduleUpdate);
        };
    }, [glyphActive]);

    const className = `group w-full max-w-[300px] relative after:content-[''] after:absolute after:-top-3 after:-left-3 after:-right-3 after:-bottom-3 sm:after:-top-4.5 sm:after:-left-4.5 sm:after:-right-5.75 sm:after:-bottom-3.5 after:bg-transparent after:border-[length:var(--case-line-width)] after:border-transparent [html[data-print]_&]:after:border-0 after:z-0 after:rounded-lg after:scale-98 after:transition-all after:duration-300 after:ease-out ${disabled ? "pointer-events-none cursor-default" : `cursor-pointer hover:after:border-(--case-rule-color) [html[data-print]_&]:hover:after:bg-(--hover-bg-color) hover:after:scale-100`}`;
    const content = (
        <>
            <div
                data-ink={caseStudy.slug + (isVideoMode ? "-keyed" : "-poster")}
                data-print-poster
                data-glyph-poster={glyphActive ? caseStudy.slug : undefined}
                className="relative z-[2] w-full aspect-[300/525] mb-3 [html[data-print]_&]:mb-4"
            >
                <div ref={glyphAnchorRef} className="absolute inset-0">
                    <Image
                        src={keyedPosterUrl(imageUrl)}
                        alt=""
                        width={300}
                        height={525}
                        unoptimized
                        loading="eager"
                        className={`h-full w-full ${glyphReady ? "opacity-0" : ""}`}
                    />
                </div>
            </div>
            <div data-ink={caseStudy.slug + "-caption"} className="relative z-[2]">
                <h3 className="mt-0! [html[data-print]_&]:mt-8!">{caseStudy.previewTitle}{titleSuffix && <span aria-hidden="true"> {titleSuffix}</span>}</h3>
                <p className="opacity-60 sans small mt-1! mb-1!">
                    {caseStudy.previewSubtitle}
                </p>
            </div>
        </>
    );

    if (disabled) {
        return (
            <a
                ref={posterRef}
                data-print-src={isVideoMode ? keyedPosterUrl(imageUrl) : imageUrl}
                className={className}
                aria-disabled
                tabIndex={-1}
            >
                {content}
            </a>
        );
    }

    return (
        <Link
            ref={posterRef}
            data-ink-action=""
            data-print-src={isVideoMode ? keyedPosterUrl(imageUrl) : imageUrl}
            className={className}
            href={`/case/${caseStudy.slug}${carryQuery}`}
            prefetch={true}
            onMouseEnter={() => setIsPointerHovered(true)}
            onMouseLeave={() => setIsPointerHovered(false)}
        >
            {content}
        </Link>
    );
}
