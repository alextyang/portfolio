"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

// A spaced dash between a heading's two parts: "Build the schedule - 45 minutes".
const SEPARATOR = /\s+[-–—]\s+/;

// Column-cell heading: one line ("Title - detail") while it fits; when it would wrap, the
// dash is dropped and the detail moves to its own line in the secondary text color.
export function SplitHeading({ children }: { children?: ReactNode }) {
    const ref = useRef<HTMLHeadingElement>(null);
    const [split, setSplit] = useState(false);
    const text = typeof children === "string" ? children
        : Array.isArray(children) && children.every(child => typeof child === "string") ? children.join("") : null;
    const match = text ? SEPARATOR.exec(text) : null;

    useLayoutEffect(() => {
        const heading = ref.current;
        if (!heading) return;
        const measure = () => {
            // Lay out the one-line form, check whether it overflows, then apply before paint.
            heading.classList.remove("is-split");
            heading.style.whiteSpace = "nowrap";
            const wraps = heading.scrollWidth > heading.clientWidth + 1;
            heading.style.whiteSpace = "";
            heading.classList.toggle("is-split", wraps);
            setSplit(wraps);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(heading);
        document.fonts?.ready.then(measure);
        return () => observer.disconnect();
    }, [text]);

    if (!text || !match) return <h2>{children}</h2>;
    return (
        <h2 ref={ref} className={split ? "split-heading is-split" : "split-heading"}>
            <span>{text.slice(0, match.index)}</span>
            <span className="split-heading-sep">{match[0]}</span>
            <span className="split-heading-detail">{text.slice(match.index + match[0].length)}</span>
        </h2>
    );
}
