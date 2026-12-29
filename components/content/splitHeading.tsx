import type { ReactNode } from "react";

// A spaced dash between a heading's two parts: "Build the schedule - 45 minutes".
const SEPARATOR = /\s+[-–—]\s+/;

// Column-cell heading: the dash is dropped and the detail sits on its own line below the
// title, in the secondary text color.
export function SplitHeading({
    children,
    ink,
    editSrc,
    editSlot,
}: {
    ink: string;
    children?: ReactNode;
    editSrc?: string;
    editSlot?: string;
}) {
    const text = typeof children === "string" ? children
        : Array.isArray(children) && children.every(child => typeof child === "string") ? children.join("") : null;
    const match = text ? SEPARATOR.exec(text) : null;
    const editAttrs = {
        ...(editSrc ? { "data-edit-src": editSrc } : {}),
        ...(editSlot ? { "data-edit-slot": editSlot } : {}),
    };
    if (!text || !match) return <h2 data-ink={ink} {...editAttrs}>{children}</h2>;

    return (
        <h2 data-ink={ink} {...editAttrs} className="split-heading">
            {text.slice(0, match.index)}{" "}
            <span className="split-heading-detail">{text.slice(match.index + match[0].length)}</span>
        </h2>
    );
}
