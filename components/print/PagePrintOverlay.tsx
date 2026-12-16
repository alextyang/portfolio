"use client";

import { useLayoutEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { applyPrintQuery, setPrintMode, usePagePrintMode } from "./printMode";

const load = () => import("./printEngine");
const early = typeof document !== "undefined" && document.documentElement.hasAttribute("data-print")
    ? load() : null;

export function SitePrintOverlay() {
    const enabled = usePagePrintMode();
    const path = usePathname();
    const params = useSearchParams();
    const flag = params.get("print");
    const canvas = useRef<HTMLCanvasElement>(null);
    const engine = useRef<ReturnType<typeof import("./printEngine").startPrint> | null>(null);

    useLayoutEffect(() => {
        applyPrintQuery(flag);
    }, [flag]);

    useLayoutEffect(() => {
        const target = canvas.current;
        if (!enabled || !target) return;
        let disposed = false;
        void (early ?? load()).then(({ startPrint }) => {
            if (!disposed) engine.current = startPrint(target, () => setPrintMode(false));
        }).catch(error => console.warn("Print engine could not load; retaining paper.", error));
        return () => {
            disposed = true;
            engine.current?.dispose();
            engine.current = null;
        };
    }, [enabled]);

    useLayoutEffect(() => {
        engine.current?.navigate();
    }, [path, params]);

    return enabled ? <canvas ref={canvas} data-page-print-overlay aria-hidden="true" /> : null;
}

// Compatibility for the original home-only mount. The root layout owns the canvas.
export default function PagePrintOverlay() {
    return null;
}
