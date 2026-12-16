"use client";

import { useSyncExternalStore } from "react";

const change = "page-print-mode";

function subscribe(onChange: () => void) {
    window.addEventListener(change, onChange);
    return () => window.removeEventListener(change, onChange);
}

export function setPrintMode(enabled: boolean) {
    const root = document.documentElement;
    if (enabled === root.hasAttribute("data-print")) return;
    if (enabled) root.dataset.print = "1";
    else delete root.dataset.print;
    window.dispatchEvent(new Event(change));
}

// The head script owns the initial snapshot. Reapply explicit overrides on
// client navigations; a Link with no flag keeps the current in-memory mode.
export function applyPrintQuery(value: string | null) {
    if (value !== "0" && value !== "1") return;
    try {
        if (value === "1") localStorage.setItem("print-mode", "1");
        else localStorage.removeItem("print-mode");
    } catch { /* Private storage may be unavailable. */ }
    setPrintMode(value === "1");
}

export function usePagePrintMode() {
    return useSyncExternalStore(
        subscribe,
        () => document.documentElement.hasAttribute("data-print"),
        // Do not even import the poster WebGL scene until hydration resolves.
        () => null,
    );
}
