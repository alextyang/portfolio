"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PrinterArtB } from "./printerArt";
import { togglePrintMode, usePagePrintMode } from "../print/printMode";

const ANIMATION_MS = 900;
const NOTE_ID = "print-mode-note";

let hardwareProbe: Promise<boolean> | null = null;

function checkHardwareWebGL(): Promise<boolean> {
    if (!hardwareProbe) {
        hardwareProbe = import("../print/printGL")
            .then(({ probe }) => {
                const result = probe(document.createElement("canvas"));
                if (result?.gl) {
                    result.gl.getExtension("WEBGL_lose_context")?.loseContext();
                    return true;
                }
                return false;
            })
            .catch(() => false);
    }
    return hardwareProbe;
}

export function SiteFooter() {
    const printMode = usePagePrintMode();
    const isOn = printMode === true;

    const footerRef = useRef<HTMLElement>(null);
    const timerRef = useRef<number | null>(null);
    const mountedRef = useRef(true);

    const [hardwareSupported, setHardwareSupported] = useState<boolean | null>(null);
    const [printing, setPrinting] = useState(false);

    const ensureHardwareCheck = useCallback(async () => {
        if (hardwareSupported !== null) return hardwareSupported;
        const ok = await checkHardwareWebGL();
        if (mountedRef.current) setHardwareSupported(ok);
        return ok;
    }, [hardwareSupported]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (timerRef.current !== null) {
                window.clearTimeout(timerRef.current);
                timerRef.current = null;
            }
        };
    }, []);

    // Only probe WebGL when the footer approaches the viewport (or on first interaction).
    useEffect(() => {
        const el = footerRef.current;
        if (!el || hardwareSupported !== null) return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    observer.disconnect();
                    void ensureHardwareCheck();
                }
            },
            { rootMargin: "200px 0px" },
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [ensureHardwareCheck, hardwareSupported]);

    const unsupported = hardwareSupported === false;

    const handleToggle = async () => {
        if (printing || unsupported) return;
        const ok = await ensureHardwareCheck();
        if (!ok || !mountedRef.current) return;

        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (reduceMotion) {
            togglePrintMode();
            return;
        }

        setPrinting(true);
        timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            if (!mountedRef.current) return;
            setPrinting(false);
            togglePrintMode();
        }, ANIMATION_MS);
    };

    const label = isOn ? "Print mode: on" : "Print mode: off";

    return (
        <footer
            ref={footerRef}
            className="site-footer relative w-full px-(--page-x-margin) pt-16 pb-14"
        >
            <div className="site-footer-rule relative z-3 mx-auto flex w-full max-w-(--page-width) flex-col items-start gap-6 border-t border-black/15 pt-8 sm:flex-row sm:items-end sm:justify-between">
                <div className="flex flex-col items-start">
                    <button
                        type="button"
                        data-ink-action=""
                        data-print-unavailable={unsupported ? "" : undefined}
                        data-printing={printing ? "true" : undefined}
                        aria-pressed={isOn}
                        aria-describedby={unsupported ? NOTE_ID : undefined}
                        disabled={unsupported}
                        onPointerEnter={() => { void ensureHardwareCheck(); }}
                        onFocus={() => { void ensureHardwareCheck(); }}
                        onClick={() => { void handleToggle(); }}
                        className="printer-switch flex flex-col items-start gap-2 bg-transparent p-0 text-left text-(--text-copy)"
                    >
                        <PrinterArtB className="-ml-[30px] block h-auto w-[192px] sm:-ml-[34px] sm:w-[220px]" />
                        <span
                            data-ink={isOn ? "footer-print-on" : "footer-print-off"}
                            className="sans small"
                        >
                            {label}
                        </span>
                    </button>
                    {unsupported && (
                        <p
                            id={NOTE_ID}
                            data-ink="footer-print-note"
                            className="sans small mt-1! mb-0! opacity-60"
                        >
                            Print mode needs hardware graphics
                        </p>
                    )}
                </div>

                <p
                    data-ink="footer-copyright"
                    className="sans small m-0! opacity-60"
                >
                    © 2026 Alexander Yang
                </p>
            </div>
        </footer>
    );
}
