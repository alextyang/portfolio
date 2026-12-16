"use client";

import { CaseStudy } from "@/content/cases";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { usePosterGlyphRegistry } from "./posterGlyphCanvasHost";
import Image from "next/image";
import { usePagePrintMode } from "../print/printMode";


const PrintImage = lazy(() => import("../media/printImage"));

// Video mode shows the original poster with its white keyed out. The
// pre-keyed PNG sits next to the source, as poster-keyed.png.
const keyedPosterUrl = (imageUrl: string) => imageUrl.replace(/\.png$/, "-keyed.png");

// The print overlay is opaque and sits above the page, so the page cannot show
// an unprinted image through it. Draw the keyed poster inside the overlay
// instead, above its canvases, at the page poster's document position.
function OverlayPoster({ anchorRef, src }: { anchorRef: RefObject<HTMLElement | null>; src: string }) {
    const [placement, setPlacement] = useState<{
        host: HTMLElement;
        left: number;
        top: number;
        width: number;
        height: number;
    } | null>(null);

    useLayoutEffect(() => {
        const anchor = anchorRef.current;
        if (!anchor) return;

        let frameId = 0;
        const measure = () => {
            frameId = 0;
            const host = document.querySelector<HTMLElement>("[data-page-print-overlay]");
            if (!host) return;
            const rect = anchor.getBoundingClientRect();
            const origin = host.getBoundingClientRect();
            const next = { host, left: rect.left - origin.left, top: rect.top - origin.top, width: rect.width, height: rect.height };
            setPlacement((current) => current && current.host === host && current.left === next.left && current.top === next.top
                && current.width === next.width && current.height === next.height ? current : next);
        };
        const schedule = () => {
            if (frameId === 0) frameId = window.requestAnimationFrame(measure);
        };

        schedule();
        // Anything above the poster that changes height moves it without resizing it.
        const observer = new ResizeObserver(schedule);
        for (const element of [anchor, document.body, document.getElementById("landing-header-container"), anchor.closest("main")]) {
            if (element) observer.observe(element);
        }
        window.addEventListener("resize", schedule);
        void document.fonts?.ready.then(schedule);

        return () => {
            if (frameId !== 0) window.cancelAnimationFrame(frameId);
            observer.disconnect();
            window.removeEventListener("resize", schedule);
        };
    }, [anchorRef]);

    if (!placement) return null;
    const { host, ...box } = placement;

    return createPortal(
        <Image
            src={src}
            alt=""
            width={300}
            height={525}
            unoptimized
            style={{ position: "absolute", zIndex: 2, pointerEvents: "none", ...box }}
        />,
        host,
    );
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
    const [isPointerHovered, setIsPointerHovered] = useState(false);
    const [isViewportCentered, setIsViewportCentered] = useState(false);
    const isHovered = isPointerHovered || isViewportCentered;
    const glyphAnchorRef = useRef<HTMLDivElement>(null);
    const posterRef = useRef<HTMLAnchorElement>(null);
    const posterBoxRef = useRef<HTMLDivElement>(null);
    const initialHoveredRef = useRef(isHovered);
    const posterGlyphRegistry = usePosterGlyphRegistry();
    const pagePrintMode = usePagePrintMode();
    const imageUrl = `/case/${caseStudy.slug}/${caseStudy.coverImageFilename}`;

    useEffect(() => {
        if (!posterGlyphRegistry || pagePrintMode || isVideoMode) return;

        posterGlyphRegistry.registerPoster(caseStudy.slug, {
            anchorRef: glyphAnchorRef,
            imageUrl,
            width: 300,
            height: 525,
            dpr: 3,
            keyWhiteToAlpha: false,
            isHovered: initialHoveredRef.current,
        });

        return () => {
            posterGlyphRegistry.unregisterPoster(caseStudy.slug);
        };
    }, [caseStudy.slug, imageUrl, posterGlyphRegistry, pagePrintMode, isVideoMode]);

    useEffect(() => {
        if (!posterGlyphRegistry || pagePrintMode || isVideoMode) return;

        posterGlyphRegistry.updatePosterState(caseStudy.slug, {
            isHovered,
            keyWhiteToAlpha: false,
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
            data-print-src={imageUrl}
            className={`group w-full max-w-[300px] relative after:content-[''] after:absolute after:-top-3 after:-left-3 after:-right-3 after:-bottom-3 sm:after:-top-4.5 sm:after:-left-4.5 sm:after:-right-5.75 sm:after:-bottom-3.5 after:bg-transparent after:z-0 after:rounded-lg after:scale-98 after:transition-all after:duration-300 after:ease-out ${disabled ? "pointer-events-none cursor-default" : `cursor-pointer hover:after:bg-(--hover-bg-color) hover:after:scale-100`}`}
            href={disabled ? undefined : `/case/${caseStudy.slug}`}
            aria-disabled={disabled}
            tabIndex={disabled ? -1 : undefined}
            onMouseEnter={() => setIsPointerHovered(true)}
            onMouseLeave={() => setIsPointerHovered(false)}
        >
            {/* In print mode the keyed poster is drawn by OverlayPoster; hide the page copy so it is not printed beneath. */}
            <div ref={posterBoxRef} data-print-poster className={`relative z-[2] w-full aspect-[300/525] mb-4${isVideoMode && pagePrintMode ? " invisible" : ""}`}>
                <div className="absolute inset-0">
                    {isVideoMode ? (
                        <Image src={keyedPosterUrl(imageUrl)} alt="" width={300} height={525} unoptimized className="h-full w-full" />
                    ) : pagePrintMode ? (
                        <Image src={imageUrl} alt="" width={300} height={525} unoptimized className="h-full w-full" />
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
                            />
                        </Suspense>
                    )}
                </div>
            </div>
            {isVideoMode && pagePrintMode && <OverlayPoster anchorRef={posterBoxRef} src={keyedPosterUrl(imageUrl)} />}
            <div className="relative z-[2]">
                <h3 className="">{caseStudy.previewTitle}{titleSuffix && <span aria-hidden="true"> {titleSuffix}</span>}</h3>
                <p className="opacity-60 sans small mt-1! mb-1!">
                    {caseStudy.previewSubtitle}
                </p>
            </div>
        </a>
    );
}
