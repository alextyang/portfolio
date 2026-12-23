"use client";

import Image, { type StaticImageData } from "next/image";
import { useEffect, useRef, useState } from "react";
import campfirePoster from "./campfire-poster.png";
import campfirePrintPoster from "./campfire-print-poster.png";
import emotionPoster from "./emotion-poster.png";
import emotionPrintPoster from "./emotion-print-poster.png";
import { usePagePrintMode } from "../print/printMode";
import { type PosterGlyphTextureSource, usePosterGlyphReady, usePosterGlyphRegistry } from "./posterGlyphCanvasHost";

type ExperimentKind = "campfire" | "emotion";

type ExperimentItem = {
    id: ExperimentKind;
    title: string;
    href: string;
    poster: StaticImageData;
    printPoster: StaticImageData;
};

const EXPERIMENTS: readonly ExperimentItem[] = [
    {
        id: "campfire",
        title: "Internet Campfire",
        href: "https://reddit.alex.garden/",
        poster: campfirePoster,
        printPoster: campfirePrintPoster,
    },
    {
        id: "emotion",
        title: "Generative Abstract Emotive Orb",
        href: "https://emotion.alex.garden/",
        poster: emotionPoster,
        printPoster: emotionPrintPoster,
    },
];

function ExperimentPoster({ item }: { item: ExperimentItem }) {
    const [isPointerHovered, setIsPointerHovered] = useState(false);
    const [isFocusHovered, setIsFocusHovered] = useState(false);
    const [isViewportCentered, setIsViewportCentered] = useState(false);
    const posterGlyphRegistry = usePosterGlyphRegistry();
    const printMode = usePagePrintMode();
    const displayPoster = printMode === true ? item.printPoster : item.poster;
    const glyphActive = !!posterGlyphRegistry?.active;
    const glyphReady = usePosterGlyphReady(item.id) && glyphActive;
    const isHovered = glyphActive && (isPointerHovered || isFocusHovered || isViewportCentered);
    const glyphAnchorRef = useRef<HTMLDivElement>(null);
    const posterRef = useRef<HTMLAnchorElement>(null);
    const latestIsHoveredRef = useRef(isHovered);

    useEffect(() => {
        latestIsHoveredRef.current = isHovered;
    }, [isHovered]);

    useEffect(() => {
        if (!posterGlyphRegistry?.active) return;

        posterGlyphRegistry.registerPoster(item.id, {
            anchorRef: glyphAnchorRef,
            imageUrl: item.poster.src,
            width: 300,
            height: 300,
            dpr: 3,
            cellSize: 16,
            hoveredCellSize: 6,
            showGlyphOnHover: false,
            keyWhiteToAlpha: false,
            pauseNoiseAnimation: false,
            isHovered: latestIsHoveredRef.current,
            textureSource: null,
            revealTextureSource: null,
        });

        return () => {
            posterGlyphRegistry.unregisterPoster(item.id);
        };
    }, [item.id, item.poster.src, posterGlyphRegistry?.active, posterGlyphRegistry]);

    useEffect(() => {
        if (!posterGlyphRegistry?.active) return;

        let cancelled = false;
        let disposeController: (() => void) | null = null;

        if (item.id === "campfire") {
            import("./campfireShader")
                .then(({ createCampfireController }) => {
                    if (cancelled) return;
                    const created = createCampfireController();
                    if (!created) return;
                    created.attachElement(posterRef.current);
                    posterGlyphRegistry.updatePosterState(item.id, {
                        textureSource: created.lightSource,
                        revealTextureSource: created.darkSource,
                    });
                    disposeController = () => {
                        posterGlyphRegistry.updatePosterState(item.id, {
                            textureSource: null,
                            revealTextureSource: null,
                        });
                        created.dispose();
                    };
                })
                .catch(() => {
                    // Keep static shader-rendered campfire-poster.png fallback.
                });
        } else {
            import("./emotionShader")
                .then(({ createEmotionController }) => {
                    if (cancelled) return;
                    const created = createEmotionController();
                    if (!created) return;
                    created.attachElement(posterRef.current);
                    posterGlyphRegistry.updatePosterState(item.id, {
                        textureSource: created.source,
                        revealTextureSource: null,
                    });
                    disposeController = () => {
                        posterGlyphRegistry.updatePosterState(item.id, {
                            textureSource: null,
                            revealTextureSource: null,
                        });
                        created.dispose();
                    };
                })
                .catch(() => {
                    // Keep static shader-rendered emotion-poster.png fallback.
                });
        }

        return () => {
            cancelled = true;
            if (disposeController) {
                disposeController();
                disposeController = null;
            }
        };
    }, [item.id, posterGlyphRegistry?.active, posterGlyphRegistry]);

    useEffect(() => {
        if (!posterGlyphRegistry?.active) return;

        posterGlyphRegistry.updatePosterState(item.id, {
            isHovered,
            keyWhiteToAlpha: false,
            pauseNoiseAnimation: false,
        });
    }, [item.id, isHovered, posterGlyphRegistry?.active, posterGlyphRegistry]);

    useEffect(() => {
        const resetInteraction = () => {
            setIsPointerHovered(false);
            setIsFocusHovered(false);
        };

        window.addEventListener("pagehide", resetInteraction);

        return () => {
            window.removeEventListener("pagehide", resetInteraction);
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

    return (
        <a
            ref={posterRef}
            data-ink-action=""
            data-print-src={displayPoster.src}
            href={item.href}
            target="_blank"
            rel="noopener noreferrer"
            className="group w-full max-w-[300px] relative after:content-[''] after:absolute after:-top-3 after:-left-3 after:-right-3 after:-bottom-3 sm:after:-top-4.5 sm:after:-left-4.5 sm:after:-right-4.5 sm:after:-bottom-3.5 after:bg-transparent after:border-[length:var(--case-line-width)] after:border-transparent [html[data-print]_&]:after:border-0 after:z-0 after:rounded-lg after:scale-98 after:transition-all after:duration-300 after:ease-out cursor-pointer hover:after:border-(--case-rule-color) [html[data-print]_&]:hover:after:bg-(--hover-bg-color) hover:after:scale-100"
            onMouseEnter={() => setIsPointerHovered(true)}
            onMouseLeave={() => setIsPointerHovered(false)}
            onFocus={(event) => {
                if (event.currentTarget.matches(":focus-visible")) {
                    setIsFocusHovered(true);
                }
            }}
            onBlur={() => setIsFocusHovered(false)}
        >
            <div
                data-ink={`${item.id}-poster`}
                data-print-poster
                data-glyph-poster={glyphActive ? item.id : undefined}
                className="relative z-[2] w-full aspect-square mb-3 [html[data-print]_&]:mb-4"
            >
                <div ref={glyphAnchorRef} className="absolute inset-0">
                    <Image
                        src={displayPoster}
                        alt=""
                        width={600}
                        height={600}
                        unoptimized
                        loading="eager"
                        className={`block h-full w-full ${glyphReady ? "opacity-0" : ""}`}
                    />
                </div>
            </div>
            <div data-ink={`${item.id}-caption`} className="relative z-[2]">
                <h3 className="mt-0! [html[data-print]_&]:mt-8!">{item.title}</h3>
            </div>
        </a>
    );
}

export function ExperimentsSection() {
    return (
        <>
            <p data-ink="experiments" className="sans small mt-16! sm:mt-20! mb-0! flex items-center"><span className="min-w-0 opacity-60">Experiments&nbsp;&nbsp;</span><span aria-hidden="true" className="ml-1 flex-1 border-t border-black" /></p>
            <div className="flex flex-col sm:flex-row items-start gap-10 sm:gap-8 mt-8 sm:-mx-[2px]">
                {EXPERIMENTS.map((item) => (
                    <ExperimentPoster key={item.id} item={item} />
                ))}
            </div>
        </>
    );
}

export type { PosterGlyphTextureSource };
