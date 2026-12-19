"use client";

import { useSyncExternalStore } from "react";

const change = "page-print-mode";

export type PrintOverride = "on" | "baked" | "gpu" | "gpu-main" | "cpu" | "proof" | "off" | null;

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

// Single source of truth for whether print mode should be active.
// T-03 will consult the saved localStorage choice when printOverride() is null.
export function printRequested(): boolean {
    if (process.env.NEXT_PUBLIC_BAKE_PRINT === "1") return true;
    const override = printOverride();
    return override !== null && override !== "off";
}

function subscribe(onChange: () => void) {
    window.addEventListener(change, onChange);
    return () => window.removeEventListener(change, onChange);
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
        const wantsAtoms = options?.atoms ?? (printOverride() !== "proof" && root.hasAttribute("data-atoms-available"));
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
