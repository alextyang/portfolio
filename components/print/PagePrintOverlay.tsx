"use client";

import { Suspense, useLayoutEffect, useRef } from "react";
import { preconnect } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { nativeAtoms } from "./nativeAtoms";
import { inkTables } from "./inkTables";
import { printOverride, setPrintMode, setPrintRenderer, usePagePrintMode } from "./printMode";

const load = () => import("./printEngine");
const early = typeof document !== "undefined" && document.documentElement.hasAttribute("data-print")
    ? load() : null;

// Keep this outside the search-param suspense boundary so the HTML
// preload scanner can start the asset handshake before hydration.
export function SitePrintOverlay() {
    if (typeof window === "undefined" && process.env.PRINT_ATOM_BASE !== "" &&
        process.env.NEXT_PUBLIC_BAKE_PRINT !== "1") {
        const base = process.env.PRINT_ATOM_BASE ?? "https://assets.alexya.ng/print";
        if (URL.canParse(base)) preconnect(new URL(base).origin, { crossOrigin: "anonymous" });
    }
    return <Suspense fallback={null}><PrintRuntime /></Suspense>;
}

function PrintRuntime() {
    const enabled = usePagePrintMode();
    const router = useRouter();
    const path = usePathname();
    const params = useSearchParams();
    const canvas = useRef<HTMLCanvasElement>(null);
    const engine = useRef<ReturnType<typeof import("./printEngine").startPrint> | null>(null);

    // Apply URL fallback overrides (?print=off|proof|cpu|gpu-main|gpu) before
    // atoms or live WebGL start. Atom decoding remains independent of WebGL.
    useLayoutEffect(() => {
        const override = printOverride();
        if (override === "off") {
            delete document.documentElement.dataset.atoms;
            setPrintMode(false);
            return;
        }
        if (override === "proof") {
            delete document.documentElement.dataset.atoms;
            return;
        }
        return nativeAtoms();
    }, []);

    useLayoutEffect(() => {
        const target = canvas.current;
        if (!enabled || !target || printOverride() === "off") return;
        let disposed = false;
        void (early ?? load()).then(({ startPrint }) => {
            if (disposed) return;
            const started = startPrint(target);
            if (disposed) started.dispose();
            else engine.current = started;
        }).catch(error => {
            if (disposed) return;
            console.warn("Live print unavailable; using native playback.", error);
            setPrintRenderer("software");
        });
        return () => {
            disposed = true;
            engine.current?.dispose();
            engine.current = null;
        };
    }, [enabled]);

    // The posters are plain anchors. A document load would tear down the
    // root overlay. Leave downloads, other tabs and modified clicks native.
    useLayoutEffect(() => {
        if (!enabled) return;
        const openPoster = (event: MouseEvent) => {
            if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
                event.altKey || event.shiftKey || !(event.target instanceof Element)) return;
            const link = event.target.closest<HTMLAnchorElement>("a[data-print-src][href]");
            if (!link || link.origin !== location.origin || !link.pathname.startsWith("/case/") ||
                link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
            event.preventDefault();
            const current = new URLSearchParams(location.search);
            const next = new URLSearchParams(link.search);
            for (const key of ["print", "stats"]) {
                if (current.has(key) && !next.has(key)) next.set(key, current.get(key)!);
            }
            const query = next.toString();
            router.push(link.pathname + (query ? "?" + query : "") + link.hash);
        };
        document.addEventListener("click", openPoster);
        return () => document.removeEventListener("click", openPoster);
    }, [enabled, router]);

    useLayoutEffect(() => {
        engine.current?.navigate();
    }, [path, params]);

    return enabled ? (
        <div data-page-print-overlay aria-hidden="true">
            <svg width="0" height="0" style={{ position: "absolute" }}>
                <defs>
                    <filter id="case-print-ink" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
                        <feComponentTransfer>
                            <feFuncR type="table" tableValues={inkTables[0]} />
                            <feFuncG type="table" tableValues={inkTables[1]} />
                            <feFuncB type="table" tableValues={inkTables[2]} />
                        </feComponentTransfer>
                    </filter>
                    <filter id="case-print-paper" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
                        <feComponentTransfer>
                            <feFuncR type="linear" slope={237 / 255} />
                            <feFuncG type="linear" slope={238 / 255} />
                            <feFuncB type="linear" slope={242 / 255} />
                        </feComponentTransfer>
                    </filter>
                </defs>
            </svg>
            <canvas ref={canvas} data-print-renderer hidden />
        </div>
    ) : null;
}

// Compatibility for the original home-only mount. The root layout owns the overlay.
export default function PagePrintOverlay() {
    return null;
}
