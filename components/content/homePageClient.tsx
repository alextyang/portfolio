"use client";

import { useEffect, useState } from "react";
import LandingHeader, { type SubPage } from "@/components/content/landingHeader";
import { CasePoster } from "@/components/content/casePoster";
import { PosterGlyphCanvasHost } from "@/components/content/posterGlyphCanvasHost";
import BackgroundVideoLoop from "@/components/media/bgVideoLoop";
import GlassBackground from "@/components/ui/glassBackground";
import { caseStudies } from "@/content/cases";
import PagePrintOverlay from "@/components/print/PagePrintOverlay";
import { usePagePrintMode } from "@/components/print/printMode";

const aboutVideoColorSource = "https://assets.alexya.ng/about/about-loop.mp4";
const aboutVideoPrintSource = "https://assets.alexya.ng/about/about-loop-print-900p.mp4";
const aboutVideoChapterStarts = [0, 18.5, 31.633, 49.633, 62.9, 76.8, 88, 118, 133.533, 152];

const centerCentreCaseStudies = caseStudies.filter((caseStudy) => !caseStudy.isWip && caseStudy.projectAffiliation === "Center Centre");

const SUBPAGE_KEY = "p";
const SUB_PAGES: SubPage[] = ["about", "resume", "contact"];

function normalizeSubPage(subPageParam: string | null): SubPage | null {
    return SUB_PAGES.find((subPage) => subPage === subPageParam) ?? null;
}

export default function HomePageClient({
    initialSubPageParam = null,
}: {
    initialSubPageParam?: string | null;
}) {
    const [subPage, setSubPage] = useState<SubPage | null>(() => normalizeSubPage(initialSubPageParam));
    const isAboutSubPage = subPage === "about";
    const printMode = usePagePrintMode();

    useEffect(() => {
        const syncSubPageFromUrl = () => {
            const nextParams = new URLSearchParams(window.location.search);
            setSubPage(normalizeSubPage(nextParams.get(SUBPAGE_KEY)));
        };

        window.addEventListener("popstate", syncSubPageFromUrl);

        return () => {
            window.removeEventListener("popstate", syncSubPageFromUrl);
        };
    }, []);

    const updateSubPage = (nextSubPage: SubPage | null) => {
        setSubPage(nextSubPage);

        const nextParams = new URLSearchParams(window.location.search);

        if (nextSubPage) {
            nextParams.set(SUBPAGE_KEY, nextSubPage);
        } else {
            nextParams.delete(SUBPAGE_KEY);
        }

        const nextQuery = nextParams.toString();
        const nextUrl = nextQuery ? `${window.location.pathname}?${nextQuery}` : window.location.pathname;
        window.history.replaceState(window.history.state, "", nextUrl);
    };

    return (
        <div className="relative flex flex-col min-h-screen items-center justify-start px-(--page-x-margin) pt-(--page-top) ">
            <PagePrintOverlay />
            <BackgroundVideoLoop
                source={printMode === null ? null : printMode ? aboutVideoPrintSource : aboutVideoColorSource}
                chapterStarts={aboutVideoChapterStarts}
                visible={isAboutSubPage}
                fadeMs={550}
                fadeInDelayMs={180}
            />

            <div id="page-content-container" className="relative max-w-(--page-width) w-full bg-white/0">
                <GlassBackground
                    containerId="page-content-container"
                    className="bg-white/60 backdrop-blur-lg absolute -top-10 left-[calc(var(--page-x-margin)/-2)] right-[calc(var(--page-x-margin)/-2)] md:-left-10 md:-right-10 -z-10 rounded-lg"
                    topOffsetPx={40}
                    visible={isAboutSubPage}
                    fadeOutDelayMs={380}
                />
                <div id="landing-header-container" className="relative w-full bg-white/0">
                    <LandingHeader subPage={subPage} onSubPageChange={updateSubPage} />
                </div>

                <main className="relative w-full mt-5 px-4 md:px-0">
                    <PosterGlyphCanvasHost>
                        <p className="opacity-60 sans small mt-20! mb-0! flex items-baseline overflow-hidden"><span className="shrink-0">Developer @ Center Centre&nbsp;&nbsp;</span><span className="opacity-50 ml-1 flex-1 overflow-hidden whitespace-nowrap">{"-".repeat(400)}</span></p>
                        <p>
                            I made the systems behind the business easier for the team to use and adapt as its needs changed.
                        </p>

                        <div className="flex flex-col sm:flex-row items-start gap-10 sm:gap-8 mt-8 sm:-mx-[2px]">
                            {centerCentreCaseStudies.map((caseStudy) => (
                                <CasePoster key={caseStudy.slug} caseStudy={caseStudy} isAboutSubPage={isAboutSubPage} />
                            ))}
                        </div>

                    </PosterGlyphCanvasHost>
                </main>
            </div>
        </div>
    );
}
