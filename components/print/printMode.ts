"use client";

import { useSyncExternalStore } from "react";
import {
    nextFrames,
    runSmoothTransition,
    setSuppressMobileVideoEntry,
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
// An explicit ?print= URL value wins over the saved localStorage choice.
export function printModeKind(): PrintModeKind {
    if (process.env.NEXT_PUBLIC_BAKE_PRINT === "1") return "bake";
    const override = printOverride();
    if (override === "baked" || override === "cpu") return "baked";
    if (override === "proof") return "proof";
    if (override === "off") return "off";
    if (override === "on" || override === "gpu" || override === "gpu-main") return "live";
    return savedPrintMode() === "on" ? "live" : "off";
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
export function disablePrintMode(reason: string) {
    setPrintDisableReason(reason);
    setPrintMode(false);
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
// Turning print on activates the live hardware WebGL shader without atoms.
// Runs inside a View Transition so plain and print crossfade with no blank frame
// or unprinted flash, and keeps the footer switch anchored on mobile.
export function togglePrintMode(next?: boolean, options?: { onApplied?: () => void }) {
    const root = document.documentElement;
    const enabled = next ?? !root.hasAttribute("data-print");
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

    if (typeof document === "undefined" || typeof document.startViewTransition !== "function") {
        applyState();
        return;
    }

    void runSmoothTransition(async (signal) => {
        const anchor = document.querySelector<HTMLElement>(".site-footer");
        const beforeTop = anchor?.getBoundingClientRect().top ?? null;
        setSuppressMobileVideoEntry(true);
        try {
            applyState();
            await nextFrames(2, signal);
            if (anchor && beforeTop !== null && anchor.isConnected) {
                const afterTop = anchor.getBoundingClientRect().top;
                const delta = afterTop - beforeTop;
                if (Math.abs(delta) > 0.5) {
                    window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior: "instant" });
                }
            }
            await waitForPrintReady(enabled, signal);
        } finally {
            setSuppressMobileVideoEntry(false);
        }
    }).finally(notifyApplied);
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
