"use client";

import { useLayoutEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { setPrintMode, usePagePrintMode } from "./printMode";

const load = () => import("./printEngine");
const early = typeof document !== "undefined" && document.documentElement.hasAttribute("data-print")
    ? load() : null;

export function SitePrintOverlay() {
    const enabled = usePagePrintMode();
    const path = usePathname();
    const params = useSearchParams();
    const canvas = useRef<HTMLCanvasElement>(null);
    const engine = useRef<ReturnType<typeof import("./printEngine").startPrint> | null>(null);

    useLayoutEffect(() => {
        const target = canvas.current;
        if (!enabled || !target) return;
        let disposed = false;
        void (early ?? load()).then(({ startPrint }) => {
            if (disposed) return;
            const started = startPrint(target);
            if (disposed) started.dispose();
            else engine.current = started;
        }).catch(error => {
            console.warn("Print engine could not load; showing the normal page.", error);
            setPrintMode(false);
        });
        return () => {
            disposed = true;
            engine.current?.dispose();
            engine.current = null;
        };
    }, [enabled]);

    useLayoutEffect(() => {
        engine.current?.navigate();
    }, [path, params]);

    return enabled ? (
        <div data-page-print-overlay aria-hidden="true">
            <canvas ref={canvas} data-print-renderer hidden />
        </div>
    ) : null;
}

// Compatibility for the original home-only mount. The root layout owns the overlay.
export default function PagePrintOverlay() {
    return null;
}
