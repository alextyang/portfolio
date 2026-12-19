"use client";

export type PrintEngineHandle = {
    whenScreenReady: (signal?: AbortSignal) => Promise<void>;
};

const ROUTE_WAIT_MS = 4000;
const ENGINE_WAIT_MS = 2800;
const GLYPH_WAIT_MS = 1200;

let registeredEngine: PrintEngineHandle | null = null;
const engineWaiters = new Set<(engine: PrintEngineHandle) => void>();

let routeWaiters = new Set<(pathname: string) => void>();
let commitEpoch = 0;
let lastCommittedPath = "";
let activeController: AbortController | null = null;
let activeTransition: ViewTransition | null = null;
let transitionGen = 0;
let suppressMobileVideoEntry = false;
let lastTraverse: { path: string; at: number } | null = null;

export function registerPrintEngine(engine: PrintEngineHandle | null) {
    registeredEngine = engine;
    if (!engine) return;
    const waiters = Array.from(engineWaiters);
    engineWaiters.clear();
    for (const resolve of waiters) resolve(engine);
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
    return suppressMobileVideoEntry;
}

export function setSuppressMobileVideoEntry(suppress: boolean) {
    suppressMobileVideoEntry = suppress;
}

function nextFrames(count: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted || count <= 0) return Promise.resolve();
    return new Promise((resolve) => {
        let remaining = count;
        let handle = 0;
        let isTimer = false;
        const onAbort = () => {
            if (isTimer) clearTimeout(handle);
            else cancelAnimationFrame(handle);
            resolve();
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        const schedule = () => {
            // View Transitions suppress requestAnimationFrame while the update callback
            // promise is pending, so fall back to timers while preparing a snapshot.
            if (document.documentElement.hasAttribute("data-vt-preparing")) {
                isTimer = true;
                handle = window.setTimeout(step, 16);
            } else {
                isTimer = false;
                handle = requestAnimationFrame(step);
            }
        };
        const step = () => {
            if (signal?.aborted) return;
            remaining -= 1;
            if (remaining <= 0) {
                signal?.removeEventListener("abort", onAbort);
                resolve();
                return;
            }
            schedule();
        };
        schedule();
    });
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
        if (host) {
            observer.observe(host, {
                attributes: true,
                childList: true,
                attributeFilter: ["data-glyph-ready"],
            });
        } else {
            finish();
            return;
        }
        const timer = window.setTimeout(finish, GLYPH_WAIT_MS);
        signal.addEventListener("abort", finish, { once: true });
    });
}

export async function waitForPrintReady(expectedPrintOn: boolean, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    if (expectedPrintOn) {
        const engine = await waitForEngine(signal);
        if (signal.aborted) return;
        if (engine) await engine.whenScreenReady(signal);
        await nextFrames(2, signal);
        return;
    }
    await nextFrames(2, signal);
    if (signal.aborted) return;
    await waitForGlyphReady(signal);
    await nextFrames(1, signal);
}

function waitForRouteCommit(targetPath: string, fromPath: string, beforeEpoch: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve();
    if (commitEpoch !== beforeEpoch && (lastCommittedPath === targetPath || lastCommittedPath !== fromPath)) {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener("abort", finish);
            routeWaiters.delete(onCommit);
            resolve();
        };
        const onCommit = (committed: string) => {
            if (committed === targetPath || committed !== fromPath) finish();
        };
        const timer = window.setTimeout(finish, ROUTE_WAIT_MS);
        routeWaiters.add(onCommit);
        signal.addEventListener("abort", finish, { once: true });
    });
}

export async function runSmoothTransition(
    prepare: (signal: AbortSignal) => Promise<void> | void,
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

    const root = document.documentElement;
    if (typeof document.startViewTransition !== "function") {
        try {
            await prepare(controller.signal);
        } finally {
            if (myGen === transitionGen && activeController === controller) {
                activeController = null;
            }
        }
        return;
    }

    root.dataset.vtPreparing = "1";
    let vt: ViewTransition | null = null;
    try {
        vt = document.startViewTransition(async () => {
            try {
                await prepare(controller.signal);
            } catch {
                // Keep transition cleanup guaranteed even if a prepare step fails.
            }
        });
        activeTransition = vt;
        vt.ready.catch(() => {});
        vt.updateCallbackDone.catch(() => {});
        await vt.finished.catch(() => {});
    } catch {
        await prepare(controller.signal);
    } finally {
        if (myGen === transitionGen) {
            delete root.dataset.vtPreparing;
            if (activeTransition === vt) activeTransition = null;
            if (activeController === controller) activeController = null;
        }
    }
}

export function navigateWithTransition(targetPath: string, push: () => void) {
    const fromPath = location.pathname;
    const beforeEpoch = commitEpoch;
    void runSmoothTransition(async (signal) => {
        const committed = waitForRouteCommit(targetPath, fromPath, beforeEpoch, signal);
        push();
        await committed;
        if (signal.aborted) return;
        await waitForPrintReady(document.documentElement.hasAttribute("data-print"), signal);
    });
}

export function handlePopStateTransition(fromPath: string, explicitTarget?: string) {
    const targetPath = explicitTarget ?? location.pathname;
    if (targetPath === fromPath) return;
    const now = performance.now();
    if (lastTraverse && lastTraverse.path === targetPath && now - lastTraverse.at < 500) return;
    lastTraverse = { path: targetPath, at: now };
    const beforeEpoch = commitEpoch;
    void runSmoothTransition(async (signal) => {
        await waitForRouteCommit(targetPath, fromPath, beforeEpoch, signal);
        if (signal.aborted) return;
        await waitForPrintReady(document.documentElement.hasAttribute("data-print"), signal);
    });
}

export { nextFrames };
