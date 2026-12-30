"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import LandingHeader, { type SubPage } from "@/components/content/landingHeader";
import { CasePoster } from "@/components/content/casePoster";
import { ExperimentsSection } from "@/components/content/experimentsSection";
import { GenreProjectPoster } from "@/components/content/genreProjectPoster";
import { PosterGlyphCanvasHost } from "@/components/content/posterGlyphCanvasHost";
import BackgroundVideoLoop from "@/components/media/bgVideoLoop";
import PrintedHomeVideo from "@/components/media/printedHomeVideo";
import GlassBackground from "@/components/ui/glassBackground";
import { caseStudies } from "@/content/cases";
import PagePrintOverlay from "@/components/print/PagePrintOverlay";
import { usePagePrintMode, usePagePrintRenderer } from "@/components/print/printMode";
import MobileVideoEntry from "@/components/content/mobileVideoEntry";

const videoModePrintSource = "https://assets.alexya.ng/about/about-loop-print-900p-v2.mp4";
// V2 chapter IDRs at 30 fps. Round fractional starts up into the first frame.
const videoModeChapterStarts = [0, 18, 30.767, 44.667, 55.867, 85.867, 101.4, 119.867];

const centerCentreCaseStudies = caseStudies.filter((caseStudy) => !caseStudy.isWip && caseStudy.projectAffiliation === "Center Centre");

const SUBPAGE_KEY = "p";
const SUBPAGE_EVENT = "home-subpage-change";
// "about" is the legacy name of video mode; old ?p=about links still open it.
const SUB_PAGES: SubPage[] = ["video", "about", "resume", "contact"];

function normalizeSubPage(subPageParam: string | null): SubPage | null {
    return SUB_PAGES.find((subPage) => subPage === subPageParam) ?? null;
}

function getSubPageSnapshot(): SubPage | null {
    return normalizeSubPage(new URLSearchParams(window.location.search).get(SUBPAGE_KEY));
}

function getServerSubPageSnapshot(): SubPage | null {
    return null;
}

function subscribeSubPage(onChange: () => void) {
    window.addEventListener("popstate", onChange);
    window.addEventListener(SUBPAGE_EVENT, onChange);
    const nav = (window as Window & { navigation?: EventTarget }).navigation;
    nav?.addEventListener("currententrychange", onChange);
    return () => {
        window.removeEventListener("popstate", onChange);
        window.removeEventListener(SUBPAGE_EVENT, onChange);
        nav?.removeEventListener("currententrychange", onChange);
    };
}

function updateSubPage(nextSubPage: SubPage | null) {
    const nextParams = new URLSearchParams(window.location.search);

    if (nextSubPage) {
        nextParams.set(SUBPAGE_KEY, nextSubPage);
    } else {
        nextParams.delete(SUBPAGE_KEY);
    }

    const nextQuery = nextParams.toString();
    const nextUrl = nextQuery ? `${window.location.pathname}?${nextQuery}` : window.location.pathname;
    window.history.replaceState(window.history.state, "", nextUrl);
    window.dispatchEvent(new Event(SUBPAGE_EVENT));
}

export default function HomePageClient() {
    const subPage = useSyncExternalStore(subscribeSubPage, getSubPageSnapshot, getServerSubPageSnapshot);
    const isAboutSubPage = subPage === "about";
    const printMode = usePagePrintMode();
    const renderer = usePagePrintRenderer();
    // Single gate for the native movie and fixed panel tint.
    const preprinted = renderer === "software";

    useLayoutEffect(() => {
        const pending = document.documentElement.dataset.subpagePending;
        if (!pending || pending === subPage || (subPage === null && getSubPageSnapshot() !== pending)) {
            delete document.documentElement.dataset.subpagePending;
        }
    }, [subPage]);

    // `isAboutSubPage` above is the legacy ?p=about spelling of video mode.
    const isVideoMode = subPage === null || isAboutSubPage || subPage === "video";
    // Plain mode has no homepage background video, panel, or phone spacer.
    const printVideoMode = printMode === true && isVideoMode;

    return (
        <div data-home-page="" className={`relative flex flex-col min-h-screen overflow-x-clip items-center justify-start px-(--page-x-margin) ${printVideoMode ? "pt-0 sm:pt-(--page-top)" : "pt-(--page-top)"}`}>
            <PagePrintOverlay />
            {process.env.NEXT_PUBLIC_BAKE_PRINT === "1" || renderer === null || renderer === "off" ? null : preprinted ? (
                <PrintedHomeVideo visible={isVideoMode} />
            ) : (
                <BackgroundVideoLoop
                    source={videoModePrintSource}
                    chapterStarts={videoModeChapterStarts}
                    visible={isVideoMode}
                />
            )}

            <MobileVideoEntry enabled={printVideoMode} />
            <div id="page-content-container" data-print-foreground={preprinted && isVideoMode ? "" : undefined}
                className={`relative max-w-(--page-width) w-full bg-white/0 ${printVideoMode ? "pt-16 sm:pt-0" : ""}`}>
                {printMode === true ? (
                    <div className={printVideoMode ? "absolute inset-y-0 -left-(--page-x-margin) -right-(--page-x-margin) -z-10 overflow-clip sm:contents sm:overflow-visible" : "contents"}>
                        <GlassBackground
                            containerId="page-content-container"
                            className="bg-white/90 [html[data-print-gl=hardware]_&]:backdrop-blur-lg [html[data-print-gl=hardware]_&]:bg-white/80 absolute -top-16 left-[calc(var(--page-x-margin)*-1)] right-[calc(var(--page-x-margin)*-1)] md:-left-16 md:-right-16 -z-10 rounded-lg"
                            topOffsetPx={64}
                            visible={isVideoMode}
                            fadeOutDelayMs={380}
                        />
                    </div>
                ) : null}
                <div id="landing-header-container" className="relative w-full bg-white/0">
                    <LandingHeader subPage={subPage} onSubPageChange={updateSubPage} />
                </div>

                <main className="relative w-full mt-16 sm:mt-20 px-4 md:px-0">
                    <PosterGlyphCanvasHost>
                        <GenreProjectPoster />
                        <p data-ink="centre" className="sans small mt-16! sm:mt-20! mb-0! flex items-center"><span className="min-w-0 opacity-60">Developer @ Center Centre&nbsp;&nbsp;</span><span aria-hidden="true" className="ml-1 flex-1 border-t border-black" /></p>
                        <p data-ink="work">
                            I built applications and tools that Center Centre used to run and drive enrollment in its online educational programs, and returned as a consultant to help new developers up-skill.
                        </p>

                        <div className="flex flex-col sm:flex-row items-start gap-10 sm:gap-8 mt-8 sm:-mx-[2px]">
                            {centerCentreCaseStudies.map((caseStudy) => (
                                <CasePoster key={caseStudy.slug} caseStudy={caseStudy} isVideoMode={printVideoMode} />
                            ))}
                        </div>

                        <ExperimentsSection />

                    </PosterGlyphCanvasHost>
                </main>
            </div>
        </div>
    );
}
