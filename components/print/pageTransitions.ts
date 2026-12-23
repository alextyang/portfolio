"use client";

export type PrintEngineHandle = {
    whenScreenReady: (signal?: AbortSignal) => Promise<void>;
};

export type TransitionKind = "route" | "mode-to-on" | "mode-to-off";

const ROUTE_WAIT_MS = 700;
const ENGINE_WAIT_MS = 900;
const ROUTE_READY_WAIT_MS = 650;
const MODE_READY_WAIT_MS = 900;
const GLYPH_WAIT_MS = 450;
const TRAVERSE_COALESCE_MS = 350;

let registeredEngine: PrintEngineHandle | null = null;
const engineWaiters = new Set<(engine: PrintEngineHandle) => void>();
let enginePreloader: (() => void) | null = null;

let routeWaiters = new Set<(pathname: string) => void>();
let commitEpoch = 0;
let lastCommittedPath = "";
let activeController: AbortController | null = null;
let activeTransition: ViewTransition | null = null;
let activeNavTargetPath: string | null = null;
let transitionGen = 0;
let suppressMobileVideoEntryCount = 0;
let pendingFreshScroll: { hash: string; handledByMobileEntry: boolean; active: boolean } | null = null;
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

export function notifyRouteCommitted(pathname: string) {
    commitEpoch++;
    lastCommittedPath = pathname;
    if (!routeWaiters.size) return;
    const waiters = Array.from(routeWaiters);
    routeWaiters = new Set();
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

export function isManagedFreshNavigation(): boolean {
    return !!pendingFreshScroll?.active;
}

export function markFreshMobileVideoScroll() {
    if (pendingFreshScroll?.active) {
        pendingFreshScroll.handledByMobileEntry = true;
    }
}

function prefersReducedMotion(): boolean {
    return typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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
        const timer = window.setTimeout(() => finish(null), ENGINE_WAIT_MS);
        engineWaiters.add(onEngine);
        signal.addEventListener("abort", onAbort, { once: true });
    });
}

function waitForGlyphReady(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve();
    const isReady = () => {
        const host = document.querySelector<HTMLElement>("[data-glyph-host]");
        if (!host) return true;
        if (host.dataset.glyphReady === "1") return true;
        return !host.querySelector("[data-glyph-canvas]");
    };
    if (isReady()) return Promise.resolve();
    return new Promise((resolve) => {
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            observer.disconnect();
            signal.removeEventListener("abort", finish);
            resolve();
        };
        const observer = new MutationObserver(() => {
            if (isReady()) finish();
        });
        const host = document.querySelector("[data-glyph-host]");
        if (!host) {
            finish();
            return;
        }
        observer.observe(host, {
            attributes: true,
            childList: true,
            attributeFilter: ["data-glyph-ready"],
        });
        const timer = window.setTimeout(finish, GLYPH_WAIT_MS);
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
    fromPath: string,
    beforeEpoch: number,
    signal: AbortSignal,
): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    if (commitEpoch !== beforeEpoch && (lastCommittedPath === targetPath || lastCommittedPath !== fromPath)) {
        return Promise.resolve(true);
    }
    return new Promise((resolve) => {
        let settled = false;
        const finish = (committed: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
            routeWaiters.delete(onCommit);
            resolve(committed);
        };
        const onCommit = (committed: string) => {
            if (committed === targetPath || committed !== fromPath) finish(true);
        };
        const onAbort = () => finish(false);
        const timer = window.setTimeout(() => finish(false), ROUTE_WAIT_MS);
        routeWaiters.add(onCommit);
        signal.addEventListener("abort", onAbort, { once: true });
    });
}

function applyPendingFreshScroll() {
    const pending = pendingFreshScroll;
    pendingFreshScroll = null;
    if (!pending?.active) return;

    const rawHash = pending.hash.startsWith("#") ? pending.hash.slice(1) : pending.hash;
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

    if (pending.handledByMobileEntry) {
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

function cancelActiveTransition() {
    transitionGen++;
    activeController?.abort();
    activeController = null;
    activeNavTargetPath = null;
    pendingFreshScroll = null;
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
    prepare: (signal: AbortSignal, skip: () => void) => Promise<void> | void,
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

    const kind = options?.kind ?? "route";
    if (kind !== "route") pendingFreshScroll = null;
    const root = document.documentElement;
    const skipNoop = () => {};
    if (prefersReducedMotion() || typeof document.startViewTransition !== "function") {
        delete root.dataset.vtPreparing;
        delete root.dataset.vtKind;
        delete root.dataset.vtPrinter;
        try {
            await prepare(controller.signal, skipNoop);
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
            try {
                await prepare(controller.signal, skip);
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
        if (!callbackInvoked && !controller.signal.aborted && myGen === transitionGen) {
            try {
                await prepare(controller.signal, skipNoop);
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
    options?: { hash?: string },
) {
    const fromPath = location.pathname;
    const beforeEpoch = commitEpoch;
    lastTraverse = null;
    const myScroll = { hash: options?.hash ?? "", handledByMobileEntry: false, active: true };
    pendingFreshScroll = myScroll;
    activeNavTargetPath = targetPath;
    void runSmoothTransition(async (signal, skip) => {
        const committed = waitForRouteCommit(targetPath, fromPath, beforeEpoch, signal);
        push();
        const didCommit = await committed;
        if (signal.aborted) return;
        if (!didCommit) {
            // Release native snapshot capture while retaining the old route; Next finishes naturally.
            if (pendingFreshScroll === myScroll) pendingFreshScroll = null;
            skip();
            return;
        }
        // Let sibling useLayoutEffects (e.g. MobileVideoEntry) finish before aligning scroll.
        await Promise.resolve();
        if (signal.aborted) return;
        applyPendingFreshScroll();
        await waitForPrintReady(document.documentElement.hasAttribute("data-print"), signal, ROUTE_READY_WAIT_MS);
    }, { kind: "route" }).finally(() => {
        if (pendingFreshScroll === myScroll) pendingFreshScroll = null;
    });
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
    pendingFreshScroll = null;
    const beforeEpoch = commitEpoch;
    activeNavTargetPath = targetPath;
    void runSmoothTransition(async (signal, skip) => {
        const didCommit = await waitForRouteCommit(targetPath, fromPath, beforeEpoch, signal);
        if (signal.aborted) return;
        if (!didCommit) {
            skip();
            return;
        }
        await Promise.resolve();
        if (signal.aborted) return;
        await waitForPrintReady(document.documentElement.hasAttribute("data-print"), signal, ROUTE_READY_WAIT_MS);
    }, { kind: "route" });
}

export { MODE_READY_WAIT_MS };
