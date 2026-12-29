"use client";

import { useSyncExternalStore } from "react";
import {
    MODE_READY_WAIT_MS,
    preloadPrintEngine,
    pushSuppressMobileVideoEntry,
    runSmoothTransition,
    waitForPrintReady,
} from "./pageTransitions";

const change = "page-print-mode";
const reasonChange = "page-print-reason";
const STORAGE_KEY = "print-mode";

let disableReason: string | null = null;

export type PrintOverride = "on" | "baked" | "gpu" | "gpu-main" | "cpu" | "proof" | "off" | null;
export type PrintModeKind = "off" | "live" | "baked" | "proof" | "bake";

// Explicit URL override (?print=on|baked|gpu|gpu-main|cpu|no-gpu|software|proof|off).
export function printOverride(): PrintOverride {
    if (typeof location === "undefined") return null;
    const value = new URLSearchParams(location.search).get("print");
    if (value === "no-gpu" || value === "software" || value === "cpu") return "cpu";
    if (
        value === "on" ||
        value === "baked" ||
        value === "gpu" ||
        value === "gpu-main" ||
        value === "proof" ||
        value === "off"
    ) {
        return value;
    }
    return null;
}

export function savedPrintMode(): "on" | "off" | null {
    if (typeof localStorage === "undefined") return null;
    try {
        const value = localStorage.getItem(STORAGE_KEY);
        return value === "on" || value === "off" ? value : null;
    } catch {
        return null;
    }
}

export function savePrintMode(enabled: boolean) {
    if (typeof localStorage === "undefined") return;
    try {
        localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
    } catch {
        // Ignore storage errors (private mode / blocked storage).
    }
}

// Single source of truth for which print mode should be active.
// An explicit ?print= URL value wins over the saved choice, then the host default.
export function printModeKind(): PrintModeKind {
    if (process.env.NEXT_PUBLIC_EDIT === "1") return "off";
    if (process.env.NEXT_PUBLIC_BAKE_PRINT === "1") return "bake";
    const override = printOverride();
    if (override === "baked" || override === "cpu") return "baked";
    if (override === "proof") return "proof";
    if (override === "off") return "off";
    if (override === "on" || override === "gpu" || override === "gpu-main") return "live";
    const saved = savedPrintMode();
    if (saved !== null) return saved === "on" ? "live" : "off";
    const host = typeof location === "undefined" ? "" : location.hostname;
    return host === "alex.garden" || host === "www.alex.garden" ? "live" : "off";
}

export function printRequested(): boolean {
    return printModeKind() !== "off";
}

function subscribe(onChange: () => void) {
    window.addEventListener(change, onChange);
    return () => window.removeEventListener(change, onChange);
}

function subscribeReason(onChange: () => void) {
    window.addEventListener(reasonChange, onChange);
    return () => window.removeEventListener(reasonChange, onChange);
}

export function getPrintDisableReason(): string | null {
    return disableReason;
}

export function setPrintDisableReason(reason: string | null) {
    if (disableReason === reason) return;
    disableReason = reason;
    if (typeof window !== "undefined") window.dispatchEvent(new Event(reasonChange));
}

export function usePrintDisableReason(): string | null {
    return useSyncExternalStore(subscribeReason, getPrintDisableReason, () => null);
}

type Renderer = "hardware" | "software";

export function setPrintMode(enabled: boolean, options?: { renderer?: Renderer; atoms?: boolean }) {
    const root = document.documentElement;
    let changed = false;

    if (enabled) {
        if (!root.hasAttribute("data-print")) {
            root.dataset.print = "1";
            changed = true;
        }
        const wantsAtoms = options?.atoms ?? (printModeKind() === "baked" && root.hasAttribute("data-atoms-available"));
        if (wantsAtoms && !root.hasAttribute("data-atoms")) {
            root.dataset.atoms = "";
            changed = true;
        } else if (!wantsAtoms && root.hasAttribute("data-atoms")) {
            delete root.dataset.atoms;
            changed = true;
        }
        if (options?.renderer && root.dataset.printGl !== options.renderer) {
            root.dataset.printGl = options.renderer;
            changed = true;
        }
    } else {
        if (root.hasAttribute("data-print")) {
            delete root.dataset.print;
            changed = true;
        }
        if (root.hasAttribute("data-print-gl")) {
            delete root.dataset.printGl;
            changed = true;
        }
        if (root.hasAttribute("data-atoms")) {
            delete root.dataset.atoms;
            changed = true;
        }
    }

    if (changed) window.dispatchEvent(new Event(change));
}

// Turn print off after a runtime failure (no hardware GL, context loss, or
// sustained slow frames) and expose the reason for the footer switch note.
// When an automatic fallback collapses the mobile print video spacer, re-anchor
// visible content around the surviving header (clamped at 0) without moving a new route.
export function disablePrintMode(reason: string) {
    const hadVideoEntry = typeof document !== "undefined" && !!document.querySelector("[data-video-entry]");
    const originPath = typeof location !== "undefined" ? location.pathname : "";
    const anchor = hadVideoEntry ? document.getElementById("landing-header-container") : null;
    const beforeTop = anchor ? anchor.getBoundingClientRect().top : null;

    setPrintDisableReason(reason);
    setPrintMode(false);

    if (!hadVideoEntry || !anchor || beforeTop === null) return;
    const reanchor = () => {
        if (location.pathname !== originPath || !anchor.isConnected) return;
        const afterTop = anchor.getBoundingClientRect().top;
        const delta = afterTop - beforeTop;
        if (Math.abs(delta) > 0.5) {
            window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior: "instant" });
        }
    };
    reanchor();
    queueMicrotask(() => {
        if (location.pathname !== originPath || !anchor.isConnected) return;
        if (document.querySelector("[data-video-entry]")) {
            window.setTimeout(reanchor, 0);
            return;
        }
        reanchor();
    });
}

export function persistPrintMode(enabled: boolean) {
    savePrintMode(enabled);
    if (typeof location !== "undefined" && typeof history !== "undefined") {
        const params = new URLSearchParams(location.search);
        if (params.has("print")) {
            params.delete("print");
            const query = params.toString();
            history.replaceState(history.state, "", location.pathname + (query ? "?" + query : "") + location.hash);
        }
    }
}

// Toggle print mode from the footer switch, persisting the choice on this device.
// Turning print on activates the live hardware WebGL shader without atoms and starts
// loading the engine immediately alongside the outgoing snapshot. Runs inside a View
// Transition (when supported and motion is allowed) so plain/print and the printer
// icon transition concurrently, keeping the footer switch anchored across height changes.
export function togglePrintMode(next?: boolean, options?: { onApplied?: () => void }) {
    if (process.env.NEXT_PUBLIC_EDIT === "1") return;
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const enabled = next ?? !root.hasAttribute("data-print");
    if (enabled) preloadPrintEngine();

    let notified = false;
    const notifyApplied = () => {
        if (notified) return;
        notified = true;
        options?.onApplied?.();
    };
    const applyState = () => {
        persistPrintMode(enabled);
        if (enabled) {
            setPrintDisableReason(null);
            setPrintMode(true, { renderer: "hardware", atoms: false });
        } else {
            setPrintMode(false);
        }
        notifyApplied();
    };

    const reanchorFooter = (anchor: HTMLElement | null, beforeTop: number | null) => {
        if (!anchor || beforeTop === null || !anchor.isConnected) return;
        const afterTop = anchor.getBoundingClientRect().top;
        const delta = afterTop - beforeTop;
        if (Math.abs(delta) > 0.5) {
            window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior: "instant" });
        }
    };

    const isHomeMobileVideoToggle = () =>
        window.matchMedia("(max-width: 639px)").matches &&
        !!document.querySelector("[data-home-page]") &&
        !["resume", "contact"].includes(new URLSearchParams(location.search).get("p") ?? "");

    void runSmoothTransition(
        async (signal) => {
            if (signal.aborted) return;
            const anchor = document.querySelector<HTMLElement>(".site-footer");
            const beforeTop = anchor?.getBoundingClientRect().top ?? null;
            const hadVideoEntry = !!document.querySelector("[data-video-entry]");
            const needsMobileVideoCheck = isHomeMobileVideoToggle() && hadVideoEntry !== enabled;
            const releaseSuppress = pushSuppressMobileVideoEntry();
            try {
                applyState();
                reanchorFooter(anchor, beforeTop);
                await Promise.resolve();
                if (signal.aborted) return;
                reanchorFooter(anchor, beforeTop);
                if (needsMobileVideoCheck && !!document.querySelector("[data-video-entry]") === hadVideoEntry) {
                    await new Promise<void>((resolve) => {
                        const timer = window.setTimeout(resolve, 0);
                        signal.addEventListener("abort", () => {
                            clearTimeout(timer);
                            resolve();
                        }, { once: true });
                    });
                    if (signal.aborted) return;
                    reanchorFooter(anchor, beforeTop);
                }
                if (document.documentElement.hasAttribute("data-vt-preparing")) {
                    await waitForPrintReady(enabled, signal, MODE_READY_WAIT_MS);
                    if (!signal.aborted) reanchorFooter(anchor, beforeTop);
                }
            } finally {
                releaseSuppress();
            }
        },
        { kind: enabled ? "mode-to-on" : "mode-to-off", includePrinter: true },
    ).finally(notifyApplied);
}

// Print mode and live hardware availability are independent. A failed or
// demoted renderer keeps the same document, plates and interactive atoms.
export function usePagePrintMode() {
    return useSyncExternalStore(
        subscribe,
        () => document.documentElement.hasAttribute("data-print"),
        // Wait for hydration so plain and ?print=on both avoid mismatches.
        () => null,
    );
}

export function setPrintRenderer(renderer: Renderer) {
    const root = document.documentElement;
    if (root.dataset.printGl === renderer) return;
    root.dataset.printGl = renderer;
    window.dispatchEvent(new Event(change));
}

// The server's data-print flag alone doesn't tell us which movie to load.
// Wait for linked shaders, or a definitive fallback, before mounting a player.
function rendererSnapshot() {
    const root = document.documentElement;
    if (!root.hasAttribute("data-print")) return "off";
    const renderer = root.dataset.printGl;
    return renderer === "hardware" || renderer === "software" ? renderer : null;
}

export function usePagePrintRenderer() {
    return useSyncExternalStore(subscribe, rendererSnapshot, () => null);
}
