"use client";

import Image from "next/image";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { usePagePrintRenderer } from "../print/printMode";
import genrePoster from "./genre-poster.png";
import genrePrintPoster from "./genre-print-poster.png";
import {
    GLYPH_HOVER_FINE_CELL_SIZE,
    type PosterGlyphTextureSource,
    usePosterGlyphReady,
    usePosterGlyphRegistry,
} from "./posterGlyphCanvasHost";

const POSTER_ID = "genre-project";
const GENRE_PROJECT_URL = "https://genre.alex.garden/";

export function GenreProjectPoster() {
    const [isPointerHovered, setIsPointerHovered] = useState(false);
    const [isViewportCentered, setIsViewportCentered] = useState(false);
    const posterGlyphRegistry = usePosterGlyphRegistry();
    const printRenderer = usePagePrintRenderer();
    const printGlobeMode =
        process.env.NEXT_PUBLIC_BAKE_PRINT !== "1" &&
        (printRenderer === "hardware" || printRenderer === "software")
            ? printRenderer
            : null;
    const glyphActive = !!posterGlyphRegistry?.active;
    const glyphReady = usePosterGlyphReady(POSTER_ID) && glyphActive;
    const isHovered = glyphActive && (isPointerHovered || isViewportCentered);
    const glyphAnchorRef = useRef<HTMLDivElement>(null);
    const posterRef = useRef<HTMLAnchorElement>(null);
    const latestIsHoveredRef = useRef(isHovered);

    useEffect(() => {
        latestIsHoveredRef.current = isHovered;
    }, [isHovered]);

    useEffect(() => {
        if (!posterGlyphRegistry?.active) return;

        posterGlyphRegistry.registerPoster(POSTER_ID, {
            anchorRef: glyphAnchorRef,
            imageUrl: genrePoster.src,
            width: 1200,
            height: 630,
            dpr: 3,
            cellSize: 16,
            hoveredCellSize: GLYPH_HOVER_FINE_CELL_SIZE,
            showGlyphOnHover: true,
            keyWhiteToAlpha: false,
            pauseNoiseAnimation: false,
            isHovered: latestIsHoveredRef.current,
            textureSource: null,
        });

        return () => {
            posterGlyphRegistry.unregisterPoster(POSTER_ID);
        };
    }, [posterGlyphRegistry?.active, posterGlyphRegistry]);

    useEffect(() => {
        if (!posterGlyphRegistry?.active) return;

        let cancelled = false;
        let controller: {
            source: PosterGlyphTextureSource;
            attachElement: (el: Element | null) => void;
            dispose: () => void;
        } | null = null;

        import("./genreGlobe")
            .then(({ createGenreGlobeController }) => {
                if (cancelled) return;
                const created = createGenreGlobeController();
                if (!created) return;
                controller = created;
                controller.attachElement(posterRef.current);
                posterGlyphRegistry.updatePosterState(POSTER_ID, {
                    textureSource: controller.source,
                });
            })
            .catch(() => {
                // Keep static genre-poster.png fallback if the live globe module fails to load.
            });

        return () => {
            cancelled = true;
            if (controller) {
                posterGlyphRegistry.updatePosterState(POSTER_ID, {
                    textureSource: null,
                });
                controller.dispose();
                controller = null;
            }
        };
    }, [posterGlyphRegistry?.active, posterGlyphRegistry]);

    useEffect(() => {
        if (!posterGlyphRegistry?.active) return;

        posterGlyphRegistry.updatePosterState(POSTER_ID, {
            isHovered,
            keyWhiteToAlpha: false,
            pauseNoiseAnimation: false,
        });
    }, [isHovered, posterGlyphRegistry?.active, posterGlyphRegistry]);

    useEffect(() => {
        const resetPointerHover = () => {
            setIsPointerHovered(false);
        };

        window.addEventListener("pagehide", resetPointerHover);

        return () => {
            window.removeEventListener("pagehide", resetPointerHover);
        };
    }, []);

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

    const fallbackVars = {
        "--genre-idle-bg": `url("${genrePoster.src}")`,
    } as CSSProperties;

    return (
        <a
            ref={posterRef}
            data-ink-action=""
            data-print-src={genrePrintPoster.src}
            href={GENRE_PROJECT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="group block w-full relative after:content-[''] after:absolute after:-top-3 after:-left-3 after:-right-3 after:-bottom-3 sm:after:-top-4.5 sm:after:-left-4.5 sm:after:-right-4.5 sm:after:-bottom-3.5 after:bg-transparent after:border-[length:var(--case-line-width)] after:border-transparent [html[data-print]_&]:after:border-0 after:z-0 after:rounded-lg after:scale-98 after:transition-all after:duration-300 after:ease-out cursor-pointer hover:after:border-(--case-rule-color) [html[data-print]_&]:hover:after:bg-(--hover-bg-color) hover:after:scale-100"
            onMouseEnter={() => setIsPointerHovered(true)}
            onMouseLeave={() => setIsPointerHovered(false)}
        >
            <div
                data-ink="genre-poster"
                data-print-poster
                data-genre-glyph-ready={glyphReady ? "1" : undefined}
                data-glyph-poster={glyphActive ? POSTER_ID : undefined}
                style={fallbackVars}
                className="relative z-[2] w-full aspect-[1200/630] mb-3 [html[data-print]_&]:mb-4"
            >
                <div ref={glyphAnchorRef} className="absolute inset-0">
                    {/* Single monochrome print-safe image from SSR onward; plain-mode fallback uses CSS. */}
                    <Image
                        src={genrePrintPoster}
                        alt=""
                        width={1200}
                        height={630}
                        unoptimized
                        loading="eager"
                        className={`block h-full w-full ${glyphReady ? "opacity-0" : ""}`}
                    />
                </div>
                {printGlobeMode && (
                    <div
                        data-genre-print-mode={printGlobeMode}
                        aria-hidden="true"
                        className="genre-print-layer"
                    >
                        <canvas data-genre-print-canvas="" />
                    </div>
                )}
            </div>
            <div data-ink="genre-caption" className="relative z-[2]">
                <h3 className="external-poster-title mt-0! [html[data-print]_&]:mt-8!">The Genre Project</h3>
                <p className="opacity-60 sans small mt-1! mb-1!">
                    An interactive map of music styles, subgenres, scenes, traditions, and practices from across the world. Currently tracking 2,075 genres from 574 regions and cultures. An independent project.
                </p>
            </div>
        </a>
    );
}
