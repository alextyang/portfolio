"use client";

import { Suspense, useLayoutEffect, useRef } from "react";
import { preconnect } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { nativeAtoms } from "./nativeAtoms";
import { disablePrintMode, printModeKind, setPrintMode, usePagePrintMode } from "./printMode";
import {
    handlePopStateTransition,
    navigateWithTransition,
    notifyRouteCommitted,
    registerPrintEngine,
    registerPrintEnginePreloader,
} from "./pageTransitions";

const load = () => import("./printEngine");
let early: Promise<typeof import("./printEngine")> | null =
    typeof document !== "undefined" && document.documentElement.hasAttribute("data-print")
        ? load() : null;
early?.catch(() => { early = null; });

function preloadPrintEngine() {
    if (!early) {
        early = load();
        early.catch(() => { early = null; });
    }
    void import("./livePrinter").catch(() => {});
}

if (typeof document !== "undefined") {
    registerPrintEnginePreloader(preloadPrintEngine);
}

export function SitePrintOverlay({ atomOrigin = null }: { atomOrigin?: string | null }) {
    return <Suspense fallback={null}><PrintRuntime atomOrigin={atomOrigin} /></Suspense>;
}

function PrintRuntime({ atomOrigin }: { atomOrigin: string | null }) {
    const enabled = usePagePrintMode();
    const router = useRouter();
    const path = usePathname();
    const params = useSearchParams();
    const canvas = useRef<HTMLCanvasElement>(null);
    const engine = useRef<ReturnType<typeof import("./printEngine").startPrint> | null>(null);
    const lastCommittedPath = useRef(path);

    // Apply print opt-in / saved choice / URL overrides on mount.
    // Plain mode has no preconnect, no atom requests, and no printEngine import.
    useLayoutEffect(() => {
        const kind = printModeKind();
        if (kind === "off") {
            setPrintMode(false);
            return;
        }
        if (kind === "bake") {
            setPrintMode(true, { atoms: false });
            return;
        }
        if (kind === "baked" || kind === "proof") {
            const wantsAtoms = kind === "baked" && document.documentElement.hasAttribute("data-atoms-available");
            setPrintMode(true, { atoms: wantsAtoms, renderer: "software" });
            return;
        }
        // Live shader mode (?print=on|gpu|gpu-main, or saved "on").
        setPrintMode(true, { atoms: false, renderer: "hardware" });
    }, []);

    useLayoutEffect(() => {
        if (!enabled) return;
        const wantsAtoms = document.documentElement.hasAttribute("data-atoms");
        if (wantsAtoms && atomOrigin) preconnect(atomOrigin, { crossOrigin: "anonymous" });
        if (wantsAtoms) return nativeAtoms();
    }, [enabled, atomOrigin]);

    useLayoutEffect(() => {
        const target = canvas.current;
        if (!enabled || !target) return;
        let disposed = false;
        const loadEngine = (early ?? load()).catch(error => {
            early = null;
            if (!disposed) {
                console.warn("Live print engine failed to load; keeping monochrome proof active for retry.", error);
            }
            return null;
        });
        void loadEngine.then(mod => {
            if (!mod || disposed) return;
            try {
                const started = mod.startPrint(target);
                if (disposed) {
                    started.dispose();
                } else {
                    engine.current = started;
                    registerPrintEngine(started);
                }
            } catch (error) {
                if (disposed) return;
                console.warn("Live print unavailable; turning print mode off.", error);
                if (document.documentElement.dataset.printGl === "hardware") {
                    disablePrintMode("Print mode needs hardware graphics");
                }
            }
        });
        return () => {
            disposed = true;
            registerPrintEngine(null);
            engine.current?.dispose();
            engine.current = null;
        };
    }, [enabled]);

    // Preserve ?print= and ?stats= across internal links, keep navigation
    // client-side so the overlay stays mounted, and crossfade page changes
    // in both plain and print modes (including browser back/forward).
    useLayoutEffect(() => {
        const handleInternalLink = (event: MouseEvent) => {
            if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
                event.altKey || event.shiftKey || !(event.target instanceof Element)) return;
            const link = event.target.closest<HTMLAnchorElement>("a[href]");
            if (!link || link.origin !== location.origin ||
                link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
            const isInternalPage = link.pathname === "/" || link.pathname === "/portfolio" || link.pathname.startsWith("/case/");
            if (!isInternalPage) return;
            const current = new URLSearchParams(location.search);
            const carry = ["print", "stats"].filter(key => current.has(key));
            const next = new URLSearchParams(link.search);
            for (const key of carry) {
                if (!next.has(key)) next.set(key, current.get(key)!);
            }
            const query = next.toString();
            const targetKey = link.pathname + (query ? "?" + query : "");
            const dest = targetKey + link.hash;
            const pathChanged = link.pathname !== location.pathname;
            if (!pathChanged && !carry.length) return;
            event.preventDefault();
            if (pathChanged) {
                navigateWithTransition(link.pathname, () => router.push(dest, { scroll: false }), {
                    hash: link.hash,
                    targetKey,
                });
            } else {
                router.push(dest);
            }
        };
        const handlePopState = () => {
            handlePopStateTransition(lastCommittedPath.current, location.pathname, location.pathname + location.search);
        };
        type NavEventLike = Event & { navigationType?: string; destination?: { url: string } };
        const nav = (window as Window & {
            navigation?: {
                addEventListener: (type: "navigate", listener: (e: NavEventLike) => void) => void;
                removeEventListener: (type: "navigate", listener: (e: NavEventLike) => void) => void;
            };
        }).navigation;
        const handleNavigate = (event: NavEventLike) => {
            if (event.navigationType !== "traverse" || !event.destination?.url) return;
            const dest = new URL(event.destination.url);
            if (dest.origin !== location.origin) return;
            handlePopStateTransition(lastCommittedPath.current, dest.pathname, dest.pathname + dest.search);
        };
        document.addEventListener("click", handleInternalLink, true);
        window.addEventListener("popstate", handlePopState, true);
        nav?.addEventListener("navigate", handleNavigate);
        return () => {
            document.removeEventListener("click", handleInternalLink, true);
            window.removeEventListener("popstate", handlePopState, true);
            nav?.removeEventListener("navigate", handleNavigate);
        };
    }, [router]);

    useLayoutEffect(() => {
        engine.current?.navigate();
        lastCommittedPath.current = path;
        notifyRouteCommitted(path);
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
