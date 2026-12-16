"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

// Case-study steps shown one at a time. A strip down the window's right edge names the next
// step ("Page 2 →", repeated like a still marquee); clicking or tapping it swaps to that step.
// The left edge does the same for the previous step.
export function CaseCarousel({ labels, slides }: { labels: string[]; slides: ReactNode[] }) {
    const ref = useRef<HTMLDivElement>(null);
    const [active, setActive] = useState(0);
    const [entering, setEntering] = useState<"next" | "previous" | null>(null);
    const activeSlide = useRef<HTMLDivElement>(null);

    // Move focus to the page just shown, so keyboard and screen-reader users continue
    // from its start rather than from a strip that may since have disappeared.
    useEffect(() => {
        if (entering) activeSlide.current?.focus({ preventScroll: true });
    }, [active, entering]);

    const show = (index: number) => {
        setEntering(index > active ? "next" : "previous");
        setActive(index);
        // If the reader has scrolled into the step, start the new one from its top.
        const top = ref.current?.getBoundingClientRect().top ?? 0;
        if (top < 0) window.scrollTo({ top: window.scrollY + top - 24, behavior: "smooth" });
    };

    return (
        <div ref={ref} className="case-carousel">
            {slides.map((slide, index) => (
                <div key={index} ref={index === active ? activeSlide : undefined} tabIndex={-1}
                    className={index !== active ? "case-carousel-slide is-inactive"
                        : entering ? `case-carousel-slide is-${entering}` : "case-carousel-slide"}>
                    {slide}
                </div>
            ))}
            {active > 0 && <EdgeStrip side="left" label={labels[active - 1]} onClick={() => show(active - 1)} />}
            {active < slides.length - 1 && <EdgeStrip side="right" label={labels[active + 1]} onClick={() => show(active + 1)} />}
        </div>
    );
}

function EdgeStrip({ side, label, onClick }: { side: "left" | "right"; label: string; onClick: () => void }) {
    // Drawn rather than typed, so the arrow keeps pointing sideways inside vertical text.
    const arrow = (
        <svg className="case-carousel-arrow" viewBox="0 0 16 16" aria-hidden>
            <path d={side === "right" ? "M2 8h11M9 4l4 4-4 4" : "M14 8H3M7 4 3 8l4 4"} />
        </svg>
    );
    return (
        <div className={`case-carousel-edge is-${side}`}>
            <button type="button" onClick={onClick} aria-label={`${side === "right" ? "Next" : "Previous"}: ${label}`}>
                <span className="case-carousel-marquee" aria-hidden>
                    {Array.from({ length: 16 }, (_, index) => (
                        <span key={index}>{side === "right" ? <>{label} {arrow}</> : <>{arrow} {label}</>}</span>
                    ))}
                </span>
            </button>
        </div>
    );
}
