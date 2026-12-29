"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { VisitsNotice } from "../analytics/Visits";
import { PRINTER_DISPLAY_HEIGHT, PRINTER_DISPLAY_WIDTH } from "./printerArt";
import { getPrintDisableReason, togglePrintMode, usePagePrintMode, usePrintDisableReason } from "../print/printMode";
import printerOff1x from "./footer/printer-off-1x.webp";
import printerOff2x from "./footer/printer-off-2x.webp";
import printerOff3x from "./footer/printer-off-3x.webp";
import printerOn1x from "./footer/printer-on-1x.webp";
import printerOn2x from "./footer/printer-on-2x.webp";
import printerOn3x from "./footer/printer-on-3x.webp";

const FALLBACK_WIPE_MS = 240;
const NOTE_ID = "print-mode-note";

let hardwareProbe: Promise<boolean | null> | null = null;

function checkHardwareWebGL(): Promise<boolean | null> {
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
            .catch(() => {
                // Transient import error: allow a later retry and avoid reporting unsupported hardware.
                hardwareProbe = null;
                return null;
            });
    }
    return hardwareProbe;
}

export function SiteFooter() {
    const printMode = usePagePrintMode();
    const disableReason = usePrintDisableReason();

    const footerRef = useRef<HTMLElement>(null);
    const animTimerRef = useRef<number | null>(null);
    const mountedRef = useRef(true);
    const intentRef = useRef<boolean | null>(null);
    const intentGenRef = useRef(0);

    const [hardwareSupported, setHardwareSupported] = useState<boolean | null>(null);
    const [pendingOn, setPendingOn] = useState<boolean | null>(null);
    const [anim, setAnim] = useState<"to-on" | "to-off" | null>(null);

    const hardwareUnavailable = hardwareSupported === false || disableReason !== null;
    const turningOff = pendingOn === false || anim === "to-off";
    // Keep the switch enabled to turn off active software/baked/proof print or
    // finish an in-flight off sweep even when hardware GL is unavailable.
    const unsupported = hardwareUnavailable && printMode !== true && !turningOff;
    const abortPendingOn = hardwareUnavailable && pendingOn === true;
    const effectiveOn = !abortPendingOn && pendingOn !== null ? pendingOn : printMode;

    const ensureHardwareCheck = useCallback(async () => {
        if (hardwareSupported !== null) return hardwareSupported;
        const ok = await checkHardwareWebGL();
        // Only cache definitive hardware probe outcomes; keep transient null retryable.
        if (ok !== null && mountedRef.current) setHardwareSupported(ok);
        return ok;
    }, [hardwareSupported]);

    const clearFallbackAnim = useCallback(() => {
        if (animTimerRef.current !== null) {
            window.clearTimeout(animTimerRef.current);
            animTimerRef.current = null;
        }
        setAnim(null);
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            intentGenRef.current += 1;
            intentRef.current = null;
            if (animTimerRef.current !== null) {
                window.clearTimeout(animTimerRef.current);
                animTimerRef.current = null;
            }
        };
    }, []);

    useEffect(() => {
        if (!abortPendingOn) return;
        intentGenRef.current += 1;
        intentRef.current = null;
        if (animTimerRef.current !== null) {
            window.clearTimeout(animTimerRef.current);
            animTimerRef.current = null;
        }
    }, [abortPendingOn]);

    // Only probe WebGL when the footer approaches the viewport (or on first interaction).
    useEffect(() => {
        if (process.env.NEXT_PUBLIC_EDIT === "1") return;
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

    const handleToggle = async () => {
        if (process.env.NEXT_PUBLIC_EDIT === "1") return;
        if (unsupported) return;
        const baseOn = intentRef.current ?? document.documentElement.hasAttribute("data-print");
        const nextOn = !baseOn;
        const gen = ++intentGenRef.current;
        intentRef.current = nextOn;

        if (nextOn && hardwareSupported !== true) {
            const ok = await ensureHardwareCheck();
            if (!mountedRef.current || gen !== intentGenRef.current) return;
            if (ok !== true || getPrintDisableReason() !== null) {
                intentRef.current = null;
                setPendingOn(null);
                return;
            }
        }

        if (nextOn && getPrintDisableReason() !== null) {
            intentRef.current = null;
            setPendingOn(null);
            return;
        }

        setPendingOn(nextOn);
        const settle = () => {
            if (!mountedRef.current || gen !== intentGenRef.current) return;
            intentRef.current = null;
            setPendingOn(null);
        };

        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const hasViewTransitions = typeof document.startViewTransition === "function";
        if (!hasViewTransitions && !reduceMotion) {
            clearFallbackAnim();
            setAnim(nextOn ? "to-on" : "to-off");
            animTimerRef.current = window.setTimeout(() => {
                animTimerRef.current = null;
                if (mountedRef.current && gen === intentGenRef.current) setAnim(null);
            }, FALLBACK_WIPE_MS);
        } else if (anim !== null) {
            clearFallbackAnim();
        }

        togglePrintMode(nextOn, { onApplied: settle });
    };

    return (
        <footer
            ref={footerRef}
            className="site-footer relative w-full px-(--page-x-margin) py-20 sm:py-28"
        >
            <div className="relative z-3 mx-auto flex w-full max-w-(--page-width) flex-col items-center justify-center">
                <button
                    type="button"
                    data-ink-action=""
                    data-print-unavailable={unsupported ? "" : undefined}
                    data-state={effectiveOn === null ? undefined : effectiveOn ? "on" : "off"}
                    data-anim={anim ?? undefined}
                    aria-label="Print mode"
                    aria-pressed={effectiveOn === null ? undefined : effectiveOn}
                    aria-describedby={unsupported ? NOTE_ID : undefined}
                    disabled={unsupported}
                    onPointerEnter={() => { void ensureHardwareCheck(); }}
                    onFocus={() => { void ensureHardwareCheck(); }}
                    onClick={() => { void handleToggle(); }}
                    className="printer-switch flex flex-col items-center bg-transparent p-0 text-center text-(--text-copy)"
                >
                    <span className="printer-art-stack" aria-hidden="true">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                            src={printerOff1x.src}
                            srcSet={`${printerOff1x.src} 1x, ${printerOff2x.src} 2x, ${printerOff3x.src} 3x`}
                            width={PRINTER_DISPLAY_WIDTH}
                            height={PRINTER_DISPLAY_HEIGHT}
                            alt=""
                            decoding="sync"
                            loading="eager"
                            draggable={false}
                            className="printer-img printer-img-off"
                        />
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                            src={printerOn1x.src}
                            srcSet={`${printerOn1x.src} 1x, ${printerOn2x.src} 2x, ${printerOn3x.src} 3x`}
                            width={PRINTER_DISPLAY_WIDTH}
                            height={PRINTER_DISPLAY_HEIGHT}
                            alt=""
                            decoding="sync"
                            loading="eager"
                            draggable={false}
                            className="printer-img printer-img-on"
                        />
                    </span>
                </button>
                {unsupported && (
                    <p
                        id={NOTE_ID}
                        data-ink="footer-print-note"
                        className="sans small mt-2! mb-0! text-center opacity-60"
                    >
                        {disableReason ?? "Print mode needs hardware graphics"}
                    </p>
                )}
                <VisitsNotice />
            </div>
        </footer>
    );
}
