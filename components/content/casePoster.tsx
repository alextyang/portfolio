"use client";

import { CaseStudy } from "@/content/cases";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { usePosterGlyphRegistry } from "./posterGlyphCanvasHost";
import Image from "next/image";
import { usePagePrintMode } from "../print/printMode";


const PrintImage = lazy(() => import("../media/printImage"));

// In video mode the page print draws the pre-keyed poster (white already
// transparent, so the printed panel shows through). It sits next to the
// source, as poster-keyed.png. Outside print mode the shader keys the white.
const keyedPosterUrl = (imageUrl: string) => imageUrl.replace(/\.png$/, "-keyed.png");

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
    const [isPointerHovered, setIsPointerHovered] = useState(false);
    const [isViewportCentered, setIsViewportCentered] = useState(false);
    const isHovered = isPointerHovered || isViewportCentered;
    const glyphAnchorRef = useRef<HTMLDivElement>(null);
    const posterRef = useRef<HTMLAnchorElement>(null);
    const initialPosterStateRef = useRef({
        isHovered,
        keyWhiteToAlpha: isVideoMode,
    });
    const posterGlyphRegistry = usePosterGlyphRegistry();
    const pagePrintMode = usePagePrintMode();
    const imageUrl = `/case/${caseStudy.slug}/${caseStudy.coverImageFilename}`;

    useEffect(() => {
        if (!posterGlyphRegistry || pagePrintMode) return;

        posterGlyphRegistry.registerPoster(caseStudy.slug, {
            anchorRef: glyphAnchorRef,
            imageUrl,
            width: 300,
            height: 525,
            dpr: 3,
            keyWhiteToAlpha: initialPosterStateRef.current.keyWhiteToAlpha,
            isHovered: initialPosterStateRef.current.isHovered,
        });

        return () => {
            posterGlyphRegistry.unregisterPoster(caseStudy.slug);
        };
    }, [caseStudy.slug, imageUrl, posterGlyphRegistry, pagePrintMode]);

    useEffect(() => {
        if (!posterGlyphRegistry || pagePrintMode) return;

        posterGlyphRegistry.updatePosterState(caseStudy.slug, {
            isHovered,
            keyWhiteToAlpha: isVideoMode,
        });
    }, [caseStudy.slug, isHovered, isVideoMode, posterGlyphRegistry, pagePrintMode]);

    useEffect(() => {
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
    }, []);

    return (
        <a
            ref={posterRef}
            data-print-src={isVideoMode ? keyedPosterUrl(imageUrl) : imageUrl}
            className={`group w-full max-w-[300px] relative after:content-[''] after:absolute after:-top-3 after:-left-3 after:-right-3 after:-bottom-3 sm:after:-top-4.5 sm:after:-left-4.5 sm:after:-right-5.75 sm:after:-bottom-3.5 after:bg-transparent after:z-0 after:rounded-lg after:scale-98 after:transition-all after:duration-300 after:ease-out ${disabled ? "pointer-events-none cursor-default" : `cursor-pointer hover:after:bg-(--hover-bg-color) hover:after:scale-100`}`}
            href={disabled ? undefined : `/case/${caseStudy.slug}`}
            aria-disabled={disabled}
            tabIndex={disabled ? -1 : undefined}
            onMouseEnter={() => setIsPointerHovered(true)}
            onMouseLeave={() => setIsPointerHovered(false)}
        >
            <div data-print-poster className="relative z-[2] w-full aspect-[300/525] mb-4">
                <div className="absolute inset-0">
                    {pagePrintMode ? (
                        <Image src={isVideoMode ? keyedPosterUrl(imageUrl) : imageUrl} alt="" width={300} height={525} unoptimized className="h-full w-full" />
                    ) : posterGlyphRegistry ? (
                        <div
                            ref={glyphAnchorRef}
                            style={{ width: "100%", height: "100%" }}
                        />
                    ) : (
                        <Suspense fallback={null}>
                            <PrintImage
                                imageUrl={imageUrl}
                                height={525}
                                width={300}
                                isHovered={isHovered}
                                keyWhiteToAlpha={isVideoMode}
                            />
                        </Suspense>
                    )}
                </div>
            </div>
            <div className="relative z-[2]">
                <h3 className="">{caseStudy.previewTitle}{titleSuffix && <span aria-hidden="true"> {titleSuffix}</span>}</h3>
                <p className="opacity-60 sans small mt-1! mb-1!">
                    {caseStudy.previewSubtitle}
                </p>
            </div>
        </a>
    );
}
