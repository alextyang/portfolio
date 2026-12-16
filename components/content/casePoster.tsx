"use client";

import { CaseStudy } from "@/content/cases";
import Image from "next/image";
import { usePagePrintMode } from "../print/printMode";


// In video mode the page print draws the pre-keyed poster (white already
// transparent, so the printed panel shows through). It sits next to the
// source, as poster-keyed.png. Without print mode (the no-WebGL fallback) the same plain files are used.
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
    const pagePrintMode = usePagePrintMode();
    const imageUrl = `/case/${caseStudy.slug}/${caseStudy.coverImageFilename}`;

    return (
        <a
            data-print-src={isVideoMode ? keyedPosterUrl(imageUrl) : imageUrl}
            className={`group w-full max-w-[300px] relative after:content-[''] after:absolute after:-top-3 after:-left-3 after:-right-3 after:-bottom-3 sm:after:-top-4.5 sm:after:-left-4.5 sm:after:-right-5.75 sm:after:-bottom-3.5 after:bg-transparent after:z-0 after:rounded-lg after:scale-98 after:transition-all after:duration-300 after:ease-out ${disabled ? "pointer-events-none cursor-default" : `cursor-pointer hover:after:bg-(--hover-bg-color) hover:after:scale-100`}`}
            href={disabled ? undefined : `/case/${caseStudy.slug}`}
            aria-disabled={disabled}
            tabIndex={disabled ? -1 : undefined}
        >
            <div data-print-poster className="relative z-[2] w-full aspect-[300/525] mb-4">
                <div className="absolute inset-0">
                    {pagePrintMode !== null && (
                        <Image src={isVideoMode ? keyedPosterUrl(imageUrl) : imageUrl} alt="" width={300} height={525} unoptimized className="h-full w-full" />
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
