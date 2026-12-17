"use client";

import { useEffect, useState } from "react";
import { inkKey } from "../print/inkKey";

// Keep every phrase laid out in the same cell. A turn changes the visible
// surface, never the paragraph measure or the moving background's mask.
export default function WritingText({ texts }: { texts: string[] }) {
    const [current, setCurrent] = useState(0);
    useEffect(() => {
        if (texts.length < 2) return;
        const motion = matchMedia("(prefers-reduced-motion: reduce)");
        const timer = window.setInterval(() => {
            if (!document.hidden && !motion.matches) setCurrent(i => (i + 1) % texts.length);
        }, 6000);
        return () => window.clearInterval(timer);
    }, [texts.length]);

    return (
        <span className="ink-phrases" data-slot="writing-text">
            {texts.map((line, i) => (
                <span key={line} data-ink={"intro-" + inkKey(line)} aria-hidden={i !== current}>
                    {line}
                </span>
            ))}
        </span>
    );
}
