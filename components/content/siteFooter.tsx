"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PRINTER_DISPLAY_HEIGHT, PRINTER_DISPLAY_WIDTH } from "./printerArt";
import { togglePrintMode, usePagePrintMode, usePrintDisableReason } from "../print/printMode";
import printerOff1x from "./footer/printer-off-1x.webp";
import printerOff2x from "./footer/printer-off-2x.webp";
import printerOff3x from "./footer/printer-off-3x.webp";
import printerOn1x from "./footer/printer-on-1x.webp";
import printerOn2x from "./footer/printer-on-2x.webp";
import printerOn3x from "./footer/printer-on-3x.webp";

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
    const disableReason = usePrintDisableReason();
    const isOn = printMode === true;

    const footerRef = useRef<HTMLElement>(null);
    const timerRef = useRef<number | null>(null);
    const mountedRef = useRef(true);

    const [hardwareSupported, setHardwareSupported] = useState<boolean | null>(null);
    const [anim, setAnim] = useState<"to-on" | "to-off" | null>(null);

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

    const unsupported = hardwareSupported === false || disableReason !== null;

    const handleToggle = async () => {
        if (anim !== null || unsupported) return;
        const ok = await ensureHardwareCheck();
        if (!ok || !mountedRef.current) return;

        const nextOn = !document.documentElement.hasAttribute("data-print");
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (reduceMotion) {
            togglePrintMode(nextOn);
            return;
        }

        setAnim(nextOn ? "to-on" : "to-off");
        timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            if (!mountedRef.current) return;
            togglePrintMode(nextOn);
            setAnim(null);
        }, ANIMATION_MS);
    };

    const label = isOn ? "Print mode: on" : "Print mode: off";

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
                    data-state={isOn ? "on" : "off"}
                    data-anim={anim ?? undefined}
                    aria-pressed={isOn}
                    aria-describedby={unsupported ? NOTE_ID : undefined}
                    disabled={unsupported}
                    onPointerEnter={() => { void ensureHardwareCheck(); }}
                    onFocus={() => { void ensureHardwareCheck(); }}
                    onClick={() => { void handleToggle(); }}
                    className="printer-switch flex flex-col items-center gap-3 bg-transparent p-0 text-center text-(--text-copy)"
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
                    <span
                        data-ink={isOn ? "footer-print-on" : "footer-print-off"}
                        className="printer-label sans small"
                    >
                        {label}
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
            </div>
        </footer>
    );
}
