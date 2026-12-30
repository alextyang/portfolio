"use client";

import Image, { type StaticImageData } from "next/image";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { printModeKind, usePagePrintRenderer } from "../print/printMode";
import campfireDarkPoster from "./campfire-dark-poster.png";
import campfirePoster from "./campfire-poster.png";
import campfirePrintPoster from "./campfire-print-poster.png";
import emotionGlyphPoster from "./emotion-glyph-poster.png";
import emotionPrintPoster from "./emotion-print-poster.png";
import partyGamePoster from "./party-game-poster.png";
import partyGamePrintPoster from "./party-game-print-poster.png";
import {
    GLYPH_HOVER_FINE_CELL_SIZE,
    GLYPH_HOVER_REDDIT_STEPS,
    usePosterGlyphReady,
    usePosterGlyphRegistry,
} from "./posterGlyphCanvasHost";

type ExperimentKind = "campfire" | "party-game" | "emotion";

type ExperimentItem = {
    id: ExperimentKind;
    title: string;
    subtitle: string;
    href: string;
    glyphPoster: StaticImageData;
    darkPoster?: StaticImageData;
    printPoster: StaticImageData;
};

const EXPERIMENTS: readonly ExperimentItem[] = [
    {
        id: "campfire",
        title: "Internet Campfire",
        subtitle: "A web app with random stories from Reddit, using large-scale analysis of relative engagement and sentiment to identify interesting stories.",
        href: "https://reddit.alex.garden/",
        glyphPoster: campfirePoster,
        darkPoster: campfireDarkPoster,
        printPoster: campfirePrintPoster,
    },
    {
        id: "party-game",
        title: "r/AITA Party Game",
        subtitle: "Repurposes the internet campfire dataset as a discuss-and-debate party game where you guess whose side the comments are on.",
        href: "https://aita.win/",
        glyphPoster: partyGamePoster,
        printPoster: partyGamePrintPoster,
    },
    {
        id: "emotion",
        title: "Generative Abstract-Emotive UI",
        subtitle: "Inspired by the 'How We Feel' app, an orb that reflects an abstract-emotional affect of text or speech in real time.",
        href: "https://emotion.alex.garden/",
        glyphPoster: emotionGlyphPoster,
        printPoster: emotionPrintPoster,
    },
];

function ExperimentPoster({ item, nearViewport }: { item: ExperimentItem; nearViewport: boolean }) {
    const [isPointerHovered, setIsPointerHovered] = useState(false);
    const [isFocusHovered, setIsFocusHovered] = useState(false);
    const [isViewportCentered, setIsViewportCentered] = useState(false);
    const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
    const posterGlyphRegistry = usePosterGlyphRegistry();
    const printRenderer = usePagePrintRenderer();
    const printMode = !prefersReducedMotion && process.env.NEXT_PUBLIC_BAKE_PRINT !== "1" &&
        printModeKind() !== "proof" && (printRenderer === "hardware" || printRenderer === "software")
        ? printRenderer : null;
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
        const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
        const sync = () => setPrefersReducedMotion(mq.matches);
        sync();
        mq.addEventListener("change", sync);
        return () => mq.removeEventListener("change", sync);
    }, []);

    useEffect(() => {
        if (!posterGlyphRegistry?.active) return;

        const isRedditPoster = item.id === "campfire" || item.id === "party-game";
        const hoverSteps = isRedditPoster
            ? GLYPH_HOVER_REDDIT_STEPS
            : { hoveredCellSize: GLYPH_HOVER_FINE_CELL_SIZE };

        posterGlyphRegistry.registerPoster(item.id, {
            anchorRef: glyphAnchorRef,
            imageUrl: item.glyphPoster.src,
            revealImageUrl: item.darkPoster?.src ?? null,
            width: 300,
            height: 300,
            dpr: 3,
            cellSize: 16,
            ...hoverSteps,
            showGlyphOnHover: true,
            keyWhiteToAlpha: false,
            pauseNoiseAnimation: false,
            isHovered: latestIsHoveredRef.current,
            textureSource: null,
            revealTextureSource: null,
        });

        return () => {
            posterGlyphRegistry.unregisterPoster(item.id);
        };
    }, [item.id, item.glyphPoster.src, item.darkPoster?.src, posterGlyphRegistry?.active, posterGlyphRegistry]);

    useEffect(() => {
        if (!posterGlyphRegistry?.active || !nearViewport || prefersReducedMotion) return;

        let cancelled = false;
        let disposed = false;
        let disposeController: (() => void) | null = null;

        const fallbackToStatic = () => {
            if (cancelled || disposed) return;
            posterGlyphRegistry.updatePosterState(item.id, {
                textureSource: null,
                revealTextureSource: null,
            });
        };

        if (item.id === "campfire") {
            Promise.all([import("./campfireShader"), import("three")])
                .then(([{ createCampfireController }, three]) => {
                    if (cancelled || disposed) return;
                    const created = createCampfireController({ three, onContextLost: fallbackToStatic });
                    if (!created) return;
                    created.attachElement(posterRef.current);
                    posterGlyphRegistry.updatePosterState(item.id, {
                        textureSource: created.lightSource,
                        revealTextureSource: created.darkSource,
                    });
                    disposeController = () => {
                        if (disposed) return;
                        disposed = true;
                        posterGlyphRegistry.updatePosterState(item.id, {
                            textureSource: null,
                            revealTextureSource: null,
                        });
                        created.dispose();
                    };
                })
                .catch(() => {
                    // Keep static shader-rendered campfire light/dark PNG fallback.
                });
        } else if (item.id === "party-game") {
            Promise.all([import("./asteriskPoster"), import("three")])
                .then(([{ createAsteriskController }, three]) => {
                    if (cancelled || disposed) return;
                    const created = createAsteriskController({ three });
                    if (!created) return;
                    created.attachElement(posterRef.current);
                    posterGlyphRegistry.updatePosterState(item.id, {
                        textureSource: created.lightSource,
                        revealTextureSource: null,
                    });
                    disposeController = () => {
                        if (disposed) return;
                        disposed = true;
                        posterGlyphRegistry.updatePosterState(item.id, {
                            textureSource: null,
                            revealTextureSource: null,
                        });
                        created.dispose();
                    };
                })
                .catch(() => {
                    // Keep static party-game PNG fallback.
                });
        } else {
            Promise.all([import("./emotionShader"), import("three")])
                .then(([{ createEmotionController }, three]) => {
                    if (cancelled || disposed) return;
                    const created = createEmotionController({ three, onContextLost: fallbackToStatic });
                    if (!created) return;
                    created.attachElement(posterRef.current);
                    posterGlyphRegistry.updatePosterState(item.id, {
                        textureSource: created.glyphSource,
                        revealTextureSource: null,
                    });
                    disposeController = () => {
                        if (disposed) return;
                        disposed = true;
                        posterGlyphRegistry.updatePosterState(item.id, {
                            textureSource: null,
                            revealTextureSource: null,
                        });
                        created.dispose();
                    };
                })
                .catch(() => {
                    // Keep static shader-rendered emotion glyph PNG fallback.
                });
        }

        return () => {
            cancelled = true;
            if (disposeController) {
                disposeController();
                disposeController = null;
            }
        };
    }, [item.id, nearViewport, prefersReducedMotion, posterGlyphRegistry?.active, posterGlyphRegistry]);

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

    const fallbackVars = {
        "--exp-idle-bg": `url("${item.glyphPoster.src}")`,
    } as CSSProperties;

    return (
        <a
            ref={posterRef}
            data-ink-action=""
            data-print-src={item.printPoster.src}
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
                data-exp-poster={item.id}
                data-exp-glyph-ready={glyphReady ? "1" : undefined}
                data-glyph-poster={glyphActive ? item.id : undefined}
                style={fallbackVars}
                className="relative z-[2] w-full aspect-square mb-3 [html[data-print]_&]:mb-4"
            >
                <div ref={glyphAnchorRef} className="absolute inset-0">
                    {/* Single transparent print-safe image from SSR onward; plain-mode fallback uses CSS layers. */}
                    <Image
                        src={item.printPoster}
                        alt=""
                        width={600}
                        height={600}
                        unoptimized
                        loading="eager"
                        className={`block h-full w-full ${glyphReady ? "opacity-0" : ""}`}
                    />
                </div>
                {printMode && (
                    <div data-genre-print-mode={printMode} aria-hidden="true" className="genre-print-layer">
                        <canvas data-genre-print-canvas="" />
                    </div>
                )}
            </div>
            <div data-ink={`${item.id}-caption`} className="relative z-[2]">
                <h3 className="external-poster-title mt-0! [html[data-print]_&]:mt-8!">{item.title}</h3>
                <p className="opacity-60 sans small mt-1! mb-1!">{item.subtitle}</p>
            </div>
        </a>
    );
}

export function ExperimentsSection() {
    const gridRef = useRef<HTMLDivElement>(null);
    const [nearViewport, setNearViewport] = useState(
        () => typeof window !== "undefined" && typeof IntersectionObserver === "undefined",
    );

    useEffect(() => {
        const el = gridRef.current;
        if (!el || nearViewport || typeof IntersectionObserver === "undefined") return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setNearViewport(true);
                    observer.disconnect();
                }
            },
            { rootMargin: "300px 0px" },
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [nearViewport]);

    return (
        <>
            <p data-ink="experiments" className="sans small mt-16! sm:mt-20! mb-0! flex items-center"><span className="min-w-0 opacity-60">Experiments&nbsp;&nbsp;</span><span aria-hidden="true" className="ml-1 flex-1 border-t border-black" /></p>
            <div ref={gridRef} className="grid grid-cols-1 sm:grid-cols-[repeat(2,minmax(0,300px))] items-start gap-10 sm:gap-x-8 mt-8 sm:-mx-[2px]">
                {EXPERIMENTS.map((item) => (
                    <ExperimentPoster key={item.id} item={item} nearViewport={nearViewport} />
                ))}
            </div>
        </>
    );
}
