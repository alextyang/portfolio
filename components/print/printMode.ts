"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
    window.addEventListener("popstate", onChange);
    return () => window.removeEventListener("popstate", onChange);
}

export function usePagePrintMode() {
    return useSyncExternalStore(
        subscribe,
        () => window.location.pathname === "/" && new URLSearchParams(window.location.search).get("print") === "1",
        () => false,
    );
}
