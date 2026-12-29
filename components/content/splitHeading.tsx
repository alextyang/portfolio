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
    if (text && match) {
        return (
            <h2 data-ink={ink} {...editAttrs} className="split-heading">
                {text.slice(0, match.index)}{" "}
                <span className="split-heading-detail">{text.slice(match.index + match[0].length)}</span>
            </h2>
        );
    }

    if (Array.isArray(children)) {
        const splitIdx = children.findIndex(child => typeof child === "string" && SEPARATOR.test(child));
        if (splitIdx >= 0) {
            const pivot = children[splitIdx] as string;
            const sepMatch = SEPARATOR.exec(pivot)!;
            const before = [...children.slice(0, splitIdx), pivot.slice(0, sepMatch.index)].filter(c => c !== "");
            const after = [pivot.slice(sepMatch.index + sepMatch[0].length), ...children.slice(splitIdx + 1)].filter(c => c !== "");
            return (
                <h2 data-ink={ink} {...editAttrs} className="split-heading">
                    {before}{" "}
                    <span className="split-heading-detail">{after}</span>
                </h2>
            );
        }
    }

    return <h2 data-ink={ink} {...editAttrs}>{children}</h2>;
}
