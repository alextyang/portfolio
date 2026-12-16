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

// The root layout always renders data-print; setPrintMode(false) is only the
// engine's startup-failure fallback so a failed engine never leaves blank paper.
export function usePagePrintMode() {
    return useSyncExternalStore(
        subscribe,
        () => document.documentElement.hasAttribute("data-print"),
        // Do not even import the poster WebGL scene until hydration resolves.
        () => null,
    );
}
