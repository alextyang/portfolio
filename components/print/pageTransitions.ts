"use client";

export type PrintEngineHandle = {
    whenScreenReady: (signal?: AbortSignal) => Promise<void>;
};

export type TransitionKind = "route" | "mode-to-on" | "mode-to-off";

const ROUTE_WAIT_MS = 700;
const ENGINE_WAIT_MS = 900;
const ROUTE_READY_WAIT_MS = 650;
const MODE_READY_WAIT_MS = 900;
const GLYPH_WAIT_MS = 150;
const TRAVERSE_COALESCE_MS = 350;
const PLAIN_REVEAL_MS = 150;

type PendingFreshNav = {
    targetPath: string;
    targetKey: string;
    hash: string;
    pushed: boolean;
    handledByMobileEntry: boolean;
    consumed: boolean;
};

let registeredEngine: PrintEngineHandle | null = null;
const engineWaiters = new Set<(engine: PrintEngineHandle) => void>();
let enginePreloader: (() => void) | null = null;

const routeWaiters = new Set<(pathname: string) => void>();
let commitEpoch = 0;
let lastCommittedPath = "";
let activeController: AbortController | null = null;
let activeTransition: ViewTransition | null = null;
let activeNavTargetPath: string | null = null;
let transitionGen = 0;
let suppressMobileVideoEntryCount = 0;
let pendingFreshNav: PendingFreshNav | null = null;
let lastTraverse: { key: string; fromPath: string; at: number } | null = null;

export function registerPrintEngine(engine: PrintEngineHandle | null) {
    registeredEngine = engine;
    if (!engine) return;
    const waiters = Array.from(engineWaiters);
    engineWaiters.clear();
    for (const resolve of waiters) resolve(engine);
}

export function registerPrintEnginePreloader(preloader: (() => void) | null) {
    enginePreloader = preloader;
}

export function preloadPrintEngine() {
    enginePreloader?.();
}

function prefersReducedMotion(): boolean {
    return typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function pulsePlainIncomingReveal() {
    if (typeof document === "undefined" || prefersReducedMotion()) return;
    const root = document.documentElement;
    if (root.hasAttribute("data-print") || root.hasAttribute("data-vt-preparing")) return;
    const target = document.querySelector<HTMLElement>("[data-case-page], #page-content-container");
    if (!target || typeof target.animate !== "function") return;
    target.animate(
        [{ opacity: 0.92 }, { opacity: 1 }],
        { duration: PLAIN_REVEAL_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
}

function applyFreshScroll(nav: PendingFreshNav) {
    const rawHash = nav.hash.startsWith("#") ? nav.hash.slice(1) : nav.hash;
    if (rawHash) {
        let decoded = rawHash;
        try {
            decoded = decodeURIComponent(rawHash);
        } catch {
            // Keep raw hash if malformed.
        }
        const target = document.getElementById(decoded) ?? document.getElementsByName(decoded)[0];
        if (target) {
            target.scrollIntoView({ behavior: "instant" });
            return;
        }
    }

    if (nav.handledByMobileEntry) {
        const spacer = document.querySelector<HTMLElement>("[data-video-entry][data-entered]");
        if (spacer) {
            const expectedTop = Math.max(0, spacer.offsetHeight - 28);
            if (Math.abs(window.scrollY - expectedTop) > 1) {
                window.scrollTo({ top: expectedTop, left: 0, behavior: "instant" });
            }
            return;
        }
    }

    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
}

export function notifyRouteCommitted(pathname: string) {
    const prevPath = lastCommittedPath;
    const isRouteSwap = commitEpoch > 0 && prevPath !== pathname;
    commitEpoch++;
    lastCommittedPath = pathname;

    const nav = pendingFreshNav;
    if (nav && nav.pushed && !nav.consumed && nav.targetPath === pathname) {
        // Defer one microtask so sibling useLayoutEffects (e.g. MobileVideoEntry)
        // finish before we finalize scroll, ahead of waitForPrintReady() snapshots.
        queueMicrotask(() => {
            if (pendingFreshNav !== nav || nav.consumed) return;
            nav.consumed = true;
            pendingFreshNav = null;
            applyFreshScroll(nav);
            pulsePlainIncomingReveal();
        });
    } else if (!nav && isRouteSwap && typeof document !== "undefined" && !document.documentElement.hasAttribute("data-vt-preparing")) {
        queueMicrotask(() => pulsePlainIncomingReveal());
    }

    if (!routeWaiters.size) return;
    // Keep listeners registered so unrelated commits never drop a pending exact-target waiter;
    // each listener removes itself in finish() on match, abort, or timeout.
    const waiters = Array.from(routeWaiters);
    for (const resolve of waiters) resolve(pathname);
}

export function shouldSuppressMobileVideoEntry() {
    return suppressMobileVideoEntryCount > 0;
}

export function pushSuppressMobileVideoEntry(): () => void {
    suppressMobileVideoEntryCount += 1;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        suppressMobileVideoEntryCount = Math.max(0, suppressMobileVideoEntryCount - 1);
    };
}

export function isManagedFreshNavigation(pathname?: string): boolean {
    if (!pendingFreshNav?.pushed || pendingFreshNav.consumed) return false;
    return !pathname || pendingFreshNav.targetPath === pathname;
}

export function markFreshMobileVideoScroll() {
    if (pendingFreshNav?.pushed && !pendingFreshNav.consumed) {
        pendingFreshNav.handledByMobileEntry = true;
    }
}

function isPrinterIconVisible(): boolean {
    const icon = document.querySelector<HTMLElement>(".printer-art-stack");
    if (!icon || !icon.isConnected) return false;
    const rect = icon.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
}

function withTimeoutSignal(parent: AbortSignal, timeoutMs: number): { signal: AbortSignal; cleanup: () => void } {
    const scoped = new AbortController();
    const onParentAbort = () => scoped.abort();
    if (parent.aborted) {
        scoped.abort();
        return { signal: scoped.signal, cleanup: () => {} };
    }
    parent.addEventListener("abort", onParentAbort, { once: true });
    const timer = window.setTimeout(() => scoped.abort(), timeoutMs);
    return {
        signal: scoped.signal,
        cleanup: () => {
            clearTimeout(timer);
            parent.removeEventListener("abort", onParentAbort);
        },
    };
}

function waitForEngine(signal: AbortSignal): Promise<PrintEngineHandle | null> {
    if (registeredEngine) return Promise.resolve(registeredEngine);
    if (signal.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
        let settled = false;
        let timer = 0;
        const finish = (engine: PrintEngineHandle | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
            engineWaiters.delete(onEngine);
            resolve(engine);
        };
        const onEngine = (engine: PrintEngineHandle) => finish(engine);
        const onAbort = () => finish(null);
        timer = window.setTimeout(() => finish(null), ENGINE_WAIT_MS);
        engineWaiters.add(onEngine);
        signal.addEventListener("abort", onAbort, { once: true });
    });
}

function areVisiblePostersReady(host: HTMLElement): boolean {
    if (host.dataset.glyphReady === "1") return true;
    if (!host.querySelector("[data-glyph-canvas]")) return true;
    const posters = host.querySelectorAll<HTMLElement>("[data-glyph-poster]");
    for (const poster of posters) {
        const rect = poster.getBoundingClientRect();
        if (
            rect.width <= 0 ||
            rect.height <= 0 ||
            rect.bottom <= 0 ||
            rect.top >= window.innerHeight ||
            rect.right <= 0 ||
            rect.left >= window.innerWidth
        ) {
            continue;
        }
        const img = poster.querySelector("img");
        if (img && !img.classList.contains("opacity-0")) return false;
    }
    return true;
}

function waitForGlyphReady(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve();
    const host = document.querySelector<HTMLElement>("[data-glyph-host]");
    if (!host || areVisiblePostersReady(host)) return Promise.resolve();
    return new Promise((resolve) => {
        let settled = false;
        let timer = 0;
        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            observer.disconnect();
            signal.removeEventListener("abort", finish);
            resolve();
        };
        const observer = new MutationObserver(() => {
            if (!host.isConnected || areVisiblePostersReady(host)) finish();
        });
        observer.observe(host, {
            attributes: true,
            childList: true,
            subtree: true,
            attributeFilter: ["data-glyph-ready", "class"],
        });
        timer = window.setTimeout(finish, GLYPH_WAIT_MS);
        signal.addEventListener("abort", finish, { once: true });
    });
}

export async function waitForPrintReady(
    expectedPrintOn: boolean,
    parentSignal: AbortSignal,
    budgetMs = ROUTE_READY_WAIT_MS,
): Promise<void> {
    if (parentSignal.aborted) return;
    const { signal, cleanup } = withTimeoutSignal(parentSignal, budgetMs);
    try {
        if (expectedPrintOn) {
            const engine = await waitForEngine(signal);
            if (signal.aborted) return;
            if (engine) await engine.whenScreenReady(signal);
            return;
        }
        await waitForGlyphReady(signal);
    } finally {
        cleanup();
    }
}

function waitForRouteCommit(
    targetPath: string,
    beforeEpoch: number,
    signal: AbortSignal,
): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    if (commitEpoch !== beforeEpoch && lastCommittedPath === targetPath) {
        return Promise.resolve(true);
    }
    return new Promise((resolve) => {
        let settled = false;
        let timer = 0;
        const finish = (committed: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
            routeWaiters.delete(onCommit);
            resolve(committed);
        };
        const onCommit = (committed: string) => {
            if (committed === targetPath) finish(true);
        };
        const onAbort = () => finish(false);
        timer = window.setTimeout(() => finish(false), ROUTE_WAIT_MS);
        routeWaiters.add(onCommit);
        signal.addEventListener("abort", onAbort, { once: true });
    });
}

function cancelActiveTransition() {
    transitionGen++;
    activeController?.abort();
    activeController = null;
    activeNavTargetPath = null;
    lastTraverse = null;
    if (activeTransition) {
        try {
            activeTransition.skipTransition();
        } catch {
            // Already finished or skipped.
        }
        activeTransition = null;
    }
    if (typeof document !== "undefined") {
        const root = document.documentElement;
        delete root.dataset.vtPreparing;
        delete root.dataset.vtKind;
        delete root.dataset.vtPrinter;
    }
}

export async function runSmoothTransition(
    prepare: (signal: AbortSignal, skip: () => void, isCurrent: () => boolean) => Promise<void> | void,
    options?: { kind?: TransitionKind; includePrinter?: boolean },
): Promise<void> {
    if (typeof document === "undefined") return;
    const myGen = ++transitionGen;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    if (activeTransition) {
        try {
            activeTransition.skipTransition();
        } catch {
            // Already finished or skipped.
        }
        activeTransition = null;
    }

    const isCurrent = () => myGen === transitionGen && !controller.signal.aborted;
    const kind = options?.kind ?? "route";
    const root = document.documentElement;
    const skipNoop = () => {};
    if (prefersReducedMotion() || typeof document.startViewTransition !== "function") {
        delete root.dataset.vtPreparing;
        delete root.dataset.vtKind;
        delete root.dataset.vtPrinter;
        try {
            if (isCurrent()) await prepare(controller.signal, skipNoop, isCurrent);
        } finally {
            if (myGen === transitionGen && activeController === controller) {
                activeController = null;
                activeNavTargetPath = null;
            }
        }
        return;
    }

    const includePrinter = !!options?.includePrinter && isPrinterIconVisible();
    root.dataset.vtKind = kind;
    if (includePrinter) root.dataset.vtPrinter = "1";
    else delete root.dataset.vtPrinter;
    root.dataset.vtPreparing = "1";

    let vt: ViewTransition | null = null;
    let callbackInvoked = false;
    const skip = () => {
        if (!vt) return;
        try {
            vt.skipTransition();
        } catch {
            // Already finished or skipped.
        }
    };

    try {
        vt = document.startViewTransition(async () => {
            callbackInvoked = true;
            if (!isCurrent()) return;
            try {
                await prepare(controller.signal, skip, isCurrent);
            } catch {
                // Keep transition cleanup guaranteed even if a prepare step fails.
            }
        });
        activeTransition = vt;
        vt.ready.catch(() => {});
        vt.updateCallbackDone.catch(() => {});
        await vt.finished.catch(() => {});
    } catch {
        // Never rerun prepare/push if the callback already ran or was superseded.
        if (!callbackInvoked && isCurrent()) {
            try {
                await prepare(controller.signal, skipNoop, isCurrent);
            } catch {
                // Keep transition cleanup guaranteed.
            }
        }
    } finally {
        if (myGen === transitionGen) {
            delete root.dataset.vtPreparing;
            delete root.dataset.vtKind;
            delete root.dataset.vtPrinter;
            if (activeTransition === vt) activeTransition = null;
            if (activeController === controller) activeController = null;
            activeNavTargetPath = null;
        }
    }
}

export function navigateWithTransition(
    targetPath: string,
    push: () => void,
    options?: { hash?: string; targetKey?: string },
) {
    const hash = options?.hash ?? "";
    const targetKey = options?.targetKey ?? targetPath;

    // Coalesce repeated clicks for the exact same already-pushed pending route
    // so Next never receives a duplicate history push.
    if (
        pendingFreshNav &&
        pendingFreshNav.pushed &&
        !pendingFreshNav.consumed &&
        pendingFreshNav.targetKey === targetKey
    ) {
        pendingFreshNav.hash = hash;
        return;
    }

    const beforeEpoch = commitEpoch;
    lastTraverse = null;
    activeNavTargetPath = targetPath;
    void runSmoothTransition(async (signal, skip, isCurrent) => {
        // Guard against skipped/superseded callbacks running before push.
        if (!isCurrent() || signal.aborted) return;
        pendingFreshNav = {
            targetPath,
            targetKey,
            hash,
            pushed: true,
            handledByMobileEntry: false,
            consumed: false,
        };
        const committed = waitForRouteCommit(targetPath, beforeEpoch, signal);
        push();
        const didCommit = await committed;
        if (!isCurrent() || signal.aborted) return;
        if (!didCommit) {
            // Release native snapshot capture while retaining the old route;
            // pendingFreshNav stays armed for the late matching notifyRouteCommitted.
            lastTraverse = null;
            skip();
            return;
        }
        // Let notifyRouteCommitted's microtask finalize scroll before printing readiness.
        await Promise.resolve();
        if (!isCurrent() || signal.aborted) return;
        await waitForPrintReady(document.documentElement.hasAttribute("data-print"), signal, ROUTE_READY_WAIT_MS);
    }, { kind: "route" });
}

export function handlePopStateTransition(
    fromPath: string,
    explicitTargetPath?: string,
    explicitTargetKey?: string,
) {
    const targetPath = explicitTargetPath ?? location.pathname;
    const targetKey = explicitTargetKey ?? (location.pathname + location.search);
    if (targetPath === fromPath) {
        if (activeNavTargetPath !== null && activeNavTargetPath !== targetPath) {
            cancelActiveTransition();
        }
        if (pendingFreshNav && pendingFreshNav.targetPath !== targetPath) {
            pendingFreshNav = null;
        }
        return;
    }
    const now = performance.now();
    if (
        lastTraverse &&
        lastTraverse.key === targetKey &&
        lastTraverse.fromPath === fromPath &&
        now - lastTraverse.at < TRAVERSE_COALESCE_MS
    ) {
        return;
    }
    lastTraverse = { key: targetKey, fromPath, at: now };
    pendingFreshNav = null;
    const beforeEpoch = commitEpoch;
    activeNavTargetPath = targetPath;
    void runSmoothTransition(async (signal, skip, isCurrent) => {
        if (!isCurrent() || signal.aborted) return;
        const didCommit = await waitForRouteCommit(targetPath, beforeEpoch, signal);
        if (!isCurrent() || signal.aborted) return;
        if (!didCommit) {
            lastTraverse = null;
            skip();
            return;
        }
        await Promise.resolve();
        if (!isCurrent() || signal.aborted) return;
        await waitForPrintReady(document.documentElement.hasAttribute("data-print"), signal, ROUTE_READY_WAIT_MS);
    }, { kind: "route" });
}

export { MODE_READY_WAIT_MS };
