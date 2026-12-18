"use client";

import { useSyncExternalStore } from "react";

const change = "page-print-mode";

export type PrintOverride = "gpu" | "gpu-main" | "cpu" | "proof" | "off" | null;

// Explicit URL override (?print=gpu|gpu-main|cpu|no-gpu|proof|off) so every
// rendering tier and fallback can be inspected directly in any browser.
export function printOverride(): PrintOverride {
    if (typeof location === "undefined") return null;
    const value = new URLSearchParams(location.search).get("print");
    if (value === "no-gpu" || value === "software" || value === "cpu") return "cpu";
    if (value === "gpu" || value === "gpu-main" || value === "proof" || value === "off") return value;
    return null;
}

function subscribe(onChange: () => void) {
    window.addEventListener(change, onChange);
    return () => window.removeEventListener(change, onChange);
}

export function setPrintMode(enabled: boolean) {
    const root = document.documentElement;
    if (enabled === root.hasAttribute("data-print")) return;
    if (enabled) root.dataset.print = "1";
    else {
        delete root.dataset.print;
        delete root.dataset.printGl;
    }
    window.dispatchEvent(new Event(change));
}

// Print mode and live hardware availability are independent. A failed or
// demoted renderer keeps the same document, plates and interactive atoms.
export function usePagePrintMode() {
    return useSyncExternalStore(
        subscribe,
        () => document.documentElement.hasAttribute("data-print"),
        // Do not even import the poster WebGL scene until hydration resolves.
        () => null,
    );
}

type Renderer = "hardware" | "software";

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
