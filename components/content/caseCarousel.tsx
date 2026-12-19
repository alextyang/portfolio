"use client";

import { inkKey } from "../print/inkKey";
import { useEffect, useRef, useState, type ReactNode } from "react";

// Case-study steps shown one at a time. A strip down the window's right edge names the next
// step ("Stage 2 →", repeated like a still marquee); clicking or tapping it swaps to that step.
// The left edge does the same for the previous step.
export function CaseCarousel({ labels, slides }: { labels: string[]; slides: ReactNode[] }) {
    const ref = useRef<HTMLDivElement>(null);
    const [active, setActive] = useState(0);
    const [entering, setEntering] = useState<"next" | "previous" | null>(null);
    const activeSlide = useRef<HTMLDivElement>(null);
    // As many whole "Stage N →" repeats (each about 105px with its gap) as fit the strip's
    // full height; the strip spaces them evenly, so none is cut off at the bottom.
    const [repeats, setRepeats] = useState(16);

    useEffect(() => {
        const carousel = ref.current;
        if (!carousel) return;
        const observer = new ResizeObserver(() => setRepeats(Math.max(1, Math.floor((carousel.offsetHeight - 48) / 112))));
        observer.observe(carousel);
        return () => observer.disconnect();
    }, []);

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
                <div key={index} data-slide={index} ref={index === active ? activeSlide : undefined} tabIndex={-1} inert={index !== active}
                    className={index !== active ? "case-carousel-slide is-inactive"
                        : entering ? `case-carousel-slide is-${entering}` : "case-carousel-slide"}>
                    {slide}
                </div>
            ))}
            {labels.map((label, index) => <EdgeStrip key={index}
                side={index < active ? "left" : "right"} label={label}
                visible={Math.abs(active - index) === 1} repeats={repeats} onClick={() => show(index)} />)}
        </div>
    );
}

function EdgeStrip({ side, label, visible, repeats, onClick }: {
    side: "left" | "right"; label: string; visible: boolean; repeats: number; onClick: () => void;
}) {
    // Drawn rather than typed, so the arrow keeps pointing sideways inside vertical text.
    const arrow = (
        <svg className="case-carousel-arrow" viewBox="0 0 16 16" aria-hidden>
            <path d={side === "right" ? "M2 8h11M9 4l4 4-4 4" : "M14 8H3M7 4 3 8l4 4"} />
        </svg>
    );
    return (
        <div inert={!visible} className={`case-carousel-edge is-${side}`}>
            <button data-ink-action="" type="button" onClick={onClick} aria-label={`${side === "right" ? "Next" : "Previous"}: ${label}`}>
                <span className="case-carousel-marquee" aria-hidden>
                    {Array.from({ length: repeats }, (_, index) => (
                        <span key={index}>
                            <span className="edge-label"><span data-ink={"edge-" + inkKey(label)}>{label}</span></span>
                            {arrow}
                        </span>
                    ))}
                </span>
            </button>
        </div>
    );
}
