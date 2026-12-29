"use client";

import { inkKey } from "../print/inkKey";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

// Case-study steps shown one at a time. A tab bar at the top and edge controls on the sides
// switch steps ("Stage 2 →"); clicking or tapping either swaps to that step.
export function CaseCarousel({ labels, tabSubtitles, slides }: { labels: string[]; tabSubtitles?: string[]; slides: ReactNode[] }) {
    const id = useId();
    const ref = useRef<HTMLDivElement>(null);
    const [active, setActive] = useState(0);
    const [entering, setEntering] = useState<"next" | "previous" | null>(null);
    const focusTarget = useRef<"slide" | "tab" | null>(null);
    const activeSlide = useRef<HTMLDivElement>(null);
    const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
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

    // Move focus to the page just shown on bumper/tab click, or keep focus on the newly
    // selected tab during tablist arrow-key navigation.
    useEffect(() => {
        if (!entering) return;
        if (focusTarget.current === "tab") tabRefs.current[active]?.focus({ preventScroll: true });
        else activeSlide.current?.focus({ preventScroll: true });
    }, [active, entering]);

    const show = (index: number, target: "slide" | "tab" = "slide") => {
        if (index === active) return;
        focusTarget.current = target;
        setEntering(index > active ? "next" : "previous");
        setActive(index);
        // If the reader has scrolled into the step, start the new one from its top.
        const top = ref.current?.getBoundingClientRect().top ?? 0;
        if (target === "slide" && top < 0) window.scrollTo({ top: window.scrollY + top - 24, behavior: "smooth" });
    };

    const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
        const count = labels.length;
        let next: number | null = null;
        if (event.key === "ArrowRight") next = (index + 1) % count;
        else if (event.key === "ArrowLeft") next = (index - 1 + count) % count;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = count - 1;
        if (next === null) return;
        event.preventDefault();
        show(next, "tab");
    };

    useEffect(() => {
        if (process.env.NEXT_PUBLIC_EDIT !== "1") return;
        const carousel = ref.current;
        if (!carousel) return;
        const onSelect = (event: Event) => {
            const idx = (event as CustomEvent<{ index: number }>).detail?.index;
            if (typeof idx === "number" && idx >= 0 && idx < labels.length) {
                setEntering(null);
                setActive(idx);
            }
        };
        carousel.addEventListener("edit:carousel", onSelect);
        return () => carousel.removeEventListener("edit:carousel", onSelect);
    }, [labels.length]);

    return (
        <div
            ref={ref}
            className="case-carousel"
            data-edit-carousel-active={process.env.NEXT_PUBLIC_EDIT === "1" ? active : undefined}
            data-edit-carousel-count={process.env.NEXT_PUBLIC_EDIT === "1" ? labels.length : undefined}
        >
            <div className="case-carousel-tabs sans" role="tablist" aria-label="Case study stages">
                {labels.map((label, index) => {
                    const subtitle = tabSubtitles?.[index] || "";
                    const isActive = index === active;
                    return (
                        <button
                            key={index}
                            ref={el => { tabRefs.current[index] = el; }}
                            id={`${id}-tab-${index}`}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-controls={`${id}-panel-${index}`}
                            aria-label={subtitle ? `${label}: ${subtitle}` : label}
                            tabIndex={isActive ? 0 : -1}
                            data-ink-action=""
                            className={isActive ? "case-carousel-tab is-active" : "case-carousel-tab"}
                            onClick={() => show(index, "slide")}
                            onKeyDown={event => onTabKeyDown(event, index)}
                        >
                            <span className="ink-tab case-carousel-tab-body" data-ink={"tab-" + inkKey(subtitle ? `${label}-${subtitle}` : label)}>
                                <span className="case-carousel-tab-title">{label}</span>
                                {subtitle && <span className="case-carousel-tab-sub">{subtitle}</span>}
                            </span>
                        </button>
                    );
                })}
            </div>
            {slides.map((slide, index) => (
                <div key={index} id={`${id}-panel-${index}`} role="tabpanel" aria-labelledby={`${id}-tab-${index}`}
                    data-slide={index} ref={index === active ? activeSlide : undefined} tabIndex={-1} inert={index !== active}
                    className={index !== active ? "case-carousel-slide is-inactive"
                        : entering ? `case-carousel-slide is-${entering}` : "case-carousel-slide"}>
                    {slide}
                </div>
            ))}
            {labels.map((label, index) => <EdgeStrip key={index}
                slideIndex={index}
                side={index < active ? "left" : "right"} label={label}
                visible={Math.abs(active - index) === 1} repeats={repeats} onClick={() => show(index, "slide")} />)}
        </div>
    );
}

function EdgeStrip({ slideIndex, side, label, visible, repeats, onClick }: {
    slideIndex: number; side: "left" | "right"; label: string; visible: boolean; repeats: number; onClick: () => void;
}) {
    // Drawn rather than typed, so the arrow keeps pointing sideways inside vertical text.
    const arrow = (
        <svg className="case-carousel-arrow" viewBox="0 0 16 16" aria-hidden>
            <path d={side === "right" ? "M2 8h11M9 4l4 4-4 4" : "M14 8H3M7 4 3 8l4 4"} />
        </svg>
    );
    return (
        <div
            inert={!visible}
            data-edit-edge-slide={process.env.NEXT_PUBLIC_EDIT === "1" ? slideIndex : undefined}
            className={`case-carousel-edge is-${side}`}
        >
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
