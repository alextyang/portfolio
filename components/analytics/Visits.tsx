"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
    COLLECTOR, HOSTS, WEBSITE, canCollect, clickLabel, currentRef, normalizePath, normalizeUrl, referralPayload,
    trackingOff, rememberedRef, recordingBody, replayChunks, sanitizeReplay, type ReplayEvent,
} from "./helpers";

import { BUFFER_BYTES, BUFFER_EVENTS, createTransport } from "./transport";

const OFF_KEY = "visits-off";
const REF_KEY = "visits-ref";
const CACHE_KEY = "visits-cache";
const CHOICE_EVENT = "visits-choice";
let deviceChoice: boolean | undefined;
let appliedChoice: string | undefined;
// DevPanelGate removes ?dev before effects run. Capture it before hydration;
// explicit choices remain effective for this document, including blocked storage.
const landingChoice = typeof location === "undefined" ? "" : location.search;
function choiceSearch() {
    const params = new URLSearchParams(landingChoice);
    for (const [key, value] of new URLSearchParams(location.search)) params.set(key, value);
    return params.toString();
}
function read(key: string, session = false): string | null {
    try { return (session ? sessionStorage : localStorage).getItem(key); } catch { return null; }
}
function write(key: string, value: string | null, session = false) {
    try {
        const storage = session ? sessionStorage : localStorage;
        if (value === null) storage.removeItem(key); else storage.setItem(key, value);
    } catch { /* Storage may be blocked. The in-memory choice still takes effect. */ }
}
function off() {
    let cookie = "";
    try { cookie = document.cookie; } catch { /* Cookies may be unavailable. */ }
    return trackingOff(choiceSearch(), cookie, read(OFF_KEY) === "1", deviceChoice);
}
function applyChoice() {
    const params = new URLSearchParams(choiceSearch());
    const key = JSON.stringify([params.get("track"), params.get("dev")]);
    if (key !== appliedChoice) {
        appliedChoice = key;
        if (params.get("track") === "on") write(OFF_KEY, null);
        else if (params.get("track") === "off") write(OFF_KEY, "1");
        else if (params.get("dev") === "off") write(OFF_KEY, null);
        else if (params.get("dev") === "on") write(OFF_KEY, "1");
    }
    // The earlier dev gate can change storage without issuing an event.
    window.dispatchEvent(new Event(CHOICE_EVENT));
}
function captureRef() {
    const ref = currentRef(location.hostname, location.pathname, location.search);
    if (ref) { write(REF_KEY, JSON.stringify({ ref, date: Date.now() })); return ref; }
    return rememberedRef(read(REF_KEY), Date.now());
}
function subscribeChoice(callback: (event: Event) => void) {
    window.addEventListener(CHOICE_EVENT, callback);
    window.addEventListener("storage", callback);
    return () => {
        window.removeEventListener(CHOICE_EVENT, callback);
        window.removeEventListener("storage", callback);
    };
}

export function VisitsNotice() {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const disabled = useSyncExternalStore(subscribeChoice, off, () => null);
    const [editView, setEditView] = useState<0 | 1>(0);

    useEffect(() => {
        if (!editing) return;
        const onEditNotice = (event: Event) => {
            const idx = (event as CustomEvent<{ index: 0 | 1 }>).detail?.index;
            if (idx === 0 || idx === 1) setEditView(idx);
        };
        window.addEventListener("edit:visits-notice", onEditNotice);
        return () => window.removeEventListener("edit:visits-notice", onEditNotice);
    }, [editing]);

    const effectiveDisabled = editing ? editView === 1 : disabled;

    return (
        <div
            data-edit-visits-view={editing ? editView : undefined}
            className="visits-notice sans small mt-2! mb-0! text-center opacity-60"
        >
            {[false, true].map(value => (
                <p key={String(value)} data-ink={value ? "visits-off-note" : "visits-notice"} className="sans small" style={{ visibility: effectiveDisabled === value ? "visible" : "hidden" }}>
                    <span>{value ? "Your visits aren’t recorded." : "This site records visits, including scrolling and clicks, to improve its design."}</span>{" "}
                    <button type="button" data-ink-action="" className="cursor-pointer underline underline-offset-2" onClick={() => {
                        if (editing) return;
                        deviceChoice = !value;
                        write(OFF_KEY, deviceChoice ? "1" : null);
                        window.dispatchEvent(new Event(CHOICE_EVENT));
                    }}><span>{value ? "Undo" : "Don’t record mine"}</span></button>
                </p>
            ))}
        </div>
    );
}

type Data = Record<string, string | number>;
type Heat = Record<string, string | number>;
const REPLAY_OMIT = "[data-page-print-overlay],[data-print-plate],[data-print-still],[data-print-movie],[data-print-defs],[data-glyph-canvas],.genre-print-layer";
const INPUTS = ["pointermove", "pointerdown", "touchstart", "wheel", "scroll", "keydown"] as const;

function createVisit(initialRef: string) {
    let application = initialRef;
    let cache = read(CACHE_KEY, true) ?? "";
    let ended = false, collectorFailed = false, unloading = false;
    let page = "", pageTitle = document.title, previous = document.referrer, departing = false;
    let human = false, visibleSeconds = 0;
    const started = Date.now();
    let lastInput = started, lastActiveInput = 0, tickAt = started;
    let wasVisible = document.visibilityState === "visible";
    let seconds = 0, sentSeconds = -1, scroll = 0, section = "", sectionY = -Infinity;
    let replay: ReplayEvent[] = [], heldBytes = 0, heatmap: Heat[] = [];
    let lastChunk = 0, recording = false, paused = false;
    let backpressured = false, awaitingSnapshot = false;
    let stopRecord: (() => void) | undefined;
    let recorder: typeof import("@rrweb/record").record | undefined;
    const blocked = new Set<number>();
    const sources = new Map<number, string>();
    const omitted = new Set<number>();
    const cleanup: (() => void)[] = [];
    const allowed = () => !ended && !collectorFailed && canCollect(location.hostname, navigator, off());
    const replayAllowed = () => allowed() && Date.now() - started < 30 * 60_000;
    const listen = (target: EventTarget, name: string, fn: EventListener, options?: AddEventListenerOptions) => {
        target.addEventListener(name, fn, options);
        cleanup.push(() => target.removeEventListener(name, fn, options));
    };
    const transport = createTransport({
        base: COLLECTOR, fetch: (...args) => fetch(...args), enabled: allowed,
        hidden: () => unloading || document.visibilityState === "hidden",
        cache: () => cache,
        saveCache(value) { cache = value; write(CACHE_KEY, value, true); },
        schedule(callback, milliseconds) {
            const id = window.setTimeout(callback, milliseconds);
            return () => window.clearTimeout(id);
        },
        onFatal() { collectorFailed = true; discard(); },
        onDrop() {
            // Queued mutations may refer to nodes in a dropped chunk. Restart
            // from a complete snapshot after a request succeeds again.
            backpressured = true; paused = true; discard();
        },
        onSuccess() {
            if (backpressured) {
                backpressured = false;
                if (document.visibilityState === "visible" && Date.now() - lastInput < 60_000) beginRecording();
            }
        },
    });
    function post(endpoint: "send" | "record", body: string, events = 1) {
        if (endpoint === "record" && !human) return false;
        return transport.enqueue(endpoint, body, events, unloading);
    }
    function send(type: "event" | "identify", name?: string, data?: Data, url = page || normalizeUrl(location.href)) {
        if (!allowed()) return;
        post("send", JSON.stringify({ type, payload: {
            website: WEBSITE, hostname: location.hostname, screen: `${screen.width}x${screen.height}`,
            language: navigator.language, title: pageTitle, url, tag: referralPayload(application).tag,
            ...(type === "event" ? { referrer: previous, ...(name ? { name: name.slice(0, 50) } : {}) } : {}),
            ...(data ? { data } : {}),
        } }));
    }
    function identify() {
        send("identify", undefined, referralPayload(application, human).data);
    }
    function flush() {
        if (!allowed()) { discard(); return; }
        if (!human) return;
        if (replay.length) {
            const chunks = replayChunks(replay, Math.max(Math.floor(Date.now() / 1000), lastChunk + 1));
            replay = []; heldBytes = 0;
            for (const chunk of chunks) { lastChunk = chunk.timestamp; if (!post("record", chunk.body, chunk.events)) break; }
        }
        if (heatmap.length) {
            post("record", recordingBody("heatmap", heatmap, Math.floor(Date.now() / 1000)), heatmap.length);
            heatmap = [];
        }
    }
    function discard() {
        replay = []; heatmap = []; heldBytes = 0;
        stopRecord?.(); stopRecord = undefined; recording = false;
    }
    function confirmHuman() {
        if (human || !replayAllowed()) return;
        human = true; identify(); flush();
    }
    function tick() {
        const now = Date.now();
        const delta = Math.max(0, now - tickAt);
        if (wasVisible && !departing) {
            visibleSeconds += delta / 1000;
            seconds += Math.max(0, Math.min(now, lastActiveInput + 30_000) - tickAt) / 1000;
        }
        tickAt = now; wasVisible = document.visibilityState === "visible";
        if (visibleSeconds >= 10) confirmHuman();
        if (recording && (now - lastInput >= 60_000 || document.visibilityState === "hidden" || !replayAllowed())) {
            stopRecord?.(); stopRecord = undefined; recording = false; paused = true; flush();
        }
    }
    function metrics() {
        const root = document.documentElement;
        return { pageW: Math.max(root.scrollWidth, innerWidth), pageH: Math.max(root.scrollHeight, innerHeight), viewportW: innerWidth, viewportH: innerHeight };
    }
    let pageMetrics = metrics();
    const pagePath = () => normalizePath(page || location.href);
    function measure() {
        if (departing || (page && pagePath() !== normalizePath(location.pathname))) return;
        pageMetrics = metrics();
        const { pageH } = pageMetrics;
        scroll = Math.max(scroll, Math.min(100, Math.round((scrollY + innerHeight) / pageH * 100)));
    }
    const headings = new IntersectionObserver(entries => {
        if (departing || (page && pagePath() !== normalizePath(location.pathname))) return;
        for (const entry of entries) {
            const y = entry.boundingClientRect.top + scrollY;
            if (entry.isIntersecting && y >= sectionY) {
                sectionY = y; section = (entry.target.textContent ?? "").trim().slice(0, 120);
            }
        }
    });
    function observeHeadings() {
        headings.disconnect();
        document.querySelectorAll("h1,h2,h3").forEach(heading => headings.observe(heading));
    }
    function leave() {
        if (!page) return;
        if (!departing) { tick(); measure(); }
        if (sentSeconds < 0 || seconds - sentSeconds >= 5) {
            send("event", "read", { page, seconds: Math.round(seconds), scroll, section }); sentSeconds = seconds;
            if (replayAllowed()) {
                heatmap.push({ type: "scroll", url: location.origin + page, scrollPct: scroll, ...pageMetrics, timestamp: Date.now() });
            }
        }
        flush();
    }
    function prepareLeave() {
        if (!page || departing) return;
        // These are the leaving document's last measurements. A later commit
        // or scroll restoration must never sample its replacement's geometry.
        tick(); measure(); departing = true; headings.disconnect();
    }
    function signalRoute() {
        if (page && pagePath() !== normalizePath(location.pathname)) prepareLeave();
        else { departing = false; route(); }
    }
    function route(committedPath?: string) {
        if (!allowed()) return;
        if (committedPath !== undefined) committedPath = normalizePath(committedPath);
        if (page && pagePath() !== normalizePath(location.pathname) && committedPath !== normalizePath(location.pathname)) { prepareLeave(); return; }
        const next = normalizeUrl(location.href);
        application = captureRef() || application;
        if (page === next) { if (committedPath) observeHeadings(); return; }
        const first = !page;
        if (page) {
            if (pagePath() !== normalizePath(location.pathname)) prepareLeave();
            leave(); previous = location.origin + page;
        }
        page = next; pageTitle = document.title; departing = false; tickAt = Date.now();
        seconds = 0; sentSeconds = -1; scroll = 0; section = ""; sectionY = -Infinity;
        send("event");
        if (first) {
            if (application) identify();
            send("event", "landing", {
                mode: document.documentElement.hasAttribute("data-print") ? "print" : "plain",
                theme: document.documentElement.getAttribute("data-mantine-color-scheme") ?? "light",
                viewport: `${innerWidth}x${innerHeight}`,
            });
        }
        if (recorder && recording) recorder.addCustomEvent("url-change", { url: location.origin + page });
        measure(); observeHeadings();
    }
    function beginRecording() {
        const pending = transport.stats();
        if (backpressured && !pending.waiting && pending.events === 0) backpressured = false;
        if (!recorder || !replayAllowed() || backpressured || recording || document.visibilityState !== "visible") return;
        paused = false; recording = true; awaitingSnapshot = false;
        try {
            stopRecord = recorder({
                emit(raw) {
                    if (!replayAllowed()) return;
                    // rrweb replaces blocked roots with bare size placeholders.
                    // Map their IDs before sanitizing so those placeholders cannot
                    // become ordinary flow boxes and move the replay's layout.
                    if (raw.type === 2) {
                        omitted.clear();
                        document.querySelectorAll(REPLAY_OMIT).forEach(element => {
                            const id = recorder!.mirror.getId(element);
                            if (id >= 0) omitted.add(id);
                        });
                    } else if (raw.type === 3 && raw.data.source === 0) {
                        for (const add of raw.data.adds) {
                            const node = recorder!.mirror.getNode(add.node.id);
                            if (node instanceof Element && node.matches(REPLAY_OMIT)) omitted.add(add.node.id);
                        }
                    }
                    const event = sanitizeReplay(raw as unknown as ReplayEvent, blocked, sources, location.href, omitted, id => {
                        let node = recorder!.mirror.getNode(id)?.nextSibling;
                        while (node) {
                            const nextId = recorder!.mirror.getId(node);
                            const hidden = node instanceof Element && !!node.closest(REPLAY_OMIT);
                            if (nextId >= 0 && !blocked.has(nextId) && !omitted.has(nextId) && !hidden) return nextId;
                            node = node.nextSibling;
                        }
                        return null;
                    });
                    if (!event || (awaitingSnapshot && event.type !== 2 && event.type !== 4)) return;
                    // A fresh snapshot bounds memory while waiting for human input
                    // or a slow cache response. Keep only a complete replay prefix.
                    if (!human && event.type === 2) { replay = replay.filter(item => item.type === 4).slice(-1); heldBytes = replay.reduce((n, item) => n + JSON.stringify(item).length * 2, 0); awaitingSnapshot = false; }
                    const size = JSON.stringify(event).length * 2;
                    const pending = transport.stats();
                    if (heldBytes + pending.bytes + size > BUFFER_BYTES || replay.length + pending.events >= BUFFER_EVENTS) {
                        if (!human) {
                            // Do not retain mutations after throwing away their
                            // base. Retake a complete snapshot in the next turn.
                            replay = replay.filter(item => item.type === 4).slice(-1);
                            heldBytes = replay.reduce((n, item) => n + JSON.stringify(item).length * 2, 0);
                            if (event.type !== 2 && !awaitingSnapshot) {
                                awaitingSnapshot = true;
                                queueMicrotask(() => { if (recording && !human && replayAllowed()) { try { recorder?.takeFullSnapshot(); } catch { /* Recording is optional. */ } } });
                            }
                            return;
                        }
                        transport.dropRecordings();
                        // emit can run synchronously before rrweb returns its stop
                        // function, so complete teardown after that call returns.
                        queueMicrotask(() => { stopRecord?.(); stopRecord = undefined; recording = false; });
                        return;
                    }
                    replay.push(event); heldBytes += size;
                    if (human && replay.length >= 100) flush();
                },
                blockSelector: REPLAY_OMIT,
                maskAllInputs: true,
                // Contenteditable text is input too; mask it and omit key payloads.
                maskTextSelector: '[contenteditable]:not([contenteditable="false"])',
                inlineStylesheet: true,
                slimDOMOptions: { script: true, comment: true, headMetaDescKeywords: true, headMetaSocial: true, headMetaRobots: true, headMetaHttpEquiv: true, headMetaAuthorship: true, headMetaVerification: true },
                recordCanvas: false, recordCrossOriginIframes: false, checkoutEveryNms: 30000,
            });
        } catch { recording = false; }
    }
    function input(event: Event) {
        if (!event.isTrusted) return;
        tick(); lastInput = Date.now(); lastActiveInput = lastInput; confirmHuman();
        if (paused && replayAllowed()) beginRecording();
    }
    for (const name of INPUTS) listen(document, name, input, { passive: true, capture: true });
    listen(window, "scroll", () => { measure(); }, { passive: true });
    listen(document, "click", event => {
        if (!allowed()) return;
        // homePageClient passes history.state (__NA), which Next 16 explicitly
        // bypasses in its history adapter. Read the URL after its click handler
        // as a fallback, without replacing either global history method.
        queueMicrotask(signalRoute);
        const click = event as MouseEvent;
        if (click.isTrusted && replayAllowed()) {
            heatmap.push({ type: "click", url: location.origin + page, x: Math.round(click.clientX), y: Math.round(click.clientY), pageX: Math.round(click.pageX), pageY: Math.round(click.pageY), ...metrics(), timestamp: Date.now() });
            if (heatmap.length > 200) heatmap.shift();
        }
        const element = event.target instanceof Element ? event.target.closest('a,button,[role="button"]') : null;
        if (!element || element.closest(".visits-notice,[contenteditable]:not([contenteditable=\"false\"]),input,textarea")) return;
        const label = clickLabel(element);
        const href = element.getAttribute("href");
        if (href) {
            try {
                const url = new URL(href, location.href);
                if (url.origin === location.origin && normalizePath(url.href) !== pagePath() && !/\.[a-z0-9]+$/i.test(url.pathname) && !element.hasAttribute("download") && element.getAttribute("target") !== "_blank" && !click.metaKey && !click.ctrlKey && !click.shiftKey && !click.altKey) prepareLeave();
                if (url.pathname === "/AlexanderYang_Resume.pdf" && url.host === location.host) {
                    send("event", element.hasAttribute("download") ? "download-resume" : "open-resume"); return;
                }
                if (url.protocol === "mailto:") { send("event", "email"); return; }
                if (/^https?:$/.test(url.protocol) && url.host !== location.host) {
                    send("event", "outbound", { to: url.host + url.pathname }); return;
                }
            } catch { /* Not a URL. Fall back to the visible control label. */ }
        }
        if (label) send("event", "click", { label });
    }, { capture: true, passive: true });
    let printOn = document.documentElement.hasAttribute("data-print");
    listen(window, "page-print-mode", () => {
        const on = document.documentElement.hasAttribute("data-print");
        if (on !== printOn) { printOn = on; send("event", "print-mode", { on: on ? "yes" : "no" }); }
        route();
    });
    listen(window, "popstate", signalRoute);
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    if (navigation) listen(navigation, "currententrychange", () => { queueMicrotask(signalRoute); });
    listen(window, "pagehide", () => { unloading = true; leave(); });
    listen(window, "pageshow", () => { unloading = false; tickAt = Date.now(); if (paused && Date.now() - lastInput < 60_000) beginRecording(); });
    listen(document, "visibilitychange", () => {
        if (document.visibilityState === "hidden") { unloading = true; leave(); unloading = false; }
        else { tick(); tickAt = Date.now(); if (Date.now() - lastInput < 60_000) beginRecording(); }
    });
    listen(window, "storage", () => { if (off()) discard(); });
    listen(window, CHOICE_EVENT, () => { if (off()) discard(); });
    const timer = window.setInterval(() => { tick(); flush(); }, 2000);
    route();
    if (allowed()) {
        void import("@rrweb/record").then(module => {
            if (!replayAllowed()) return;
            recorder = module.record;
            // Do the initial DOM walk in another idle slot, after module evaluation.
            if ("requestIdleCallback" in window) {
                const id = window.requestIdleCallback(() => beginRecording(), { timeout: 3000 });
                cleanup.push(() => window.cancelIdleCallback(id));
            } else {
                const id = setTimeout(beginRecording, 0); cleanup.push(() => clearTimeout(id));
            }
        }).catch(() => {});
    }
    return {
        route,
        stop() { ended = true; transport.stop(); discard(); clearInterval(timer); headings.disconnect(); cleanup.forEach(fn => fn()); },
    };
}

export function Visits() {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const current = useRef<ReturnType<typeof createVisit> | null>(null);
    useEffect(() => {
        applyChoice();
        const application = captureRef(); // Capture the landing ref before idle/navigation.
        let cancelled = false;
        const start = () => {
            if (!current.current && !cancelled && !off() && HOSTS.has(location.hostname) && navigator.webdriver !== true) current.current = createVisit(application);
        };
        const idle = "requestIdleCallback" in window;
        const id = idle ? window.requestIdleCallback(start, { timeout: 2000 }) : window.setTimeout(start, 0);
        const choice = (event?: Event) => {
            if (event?.type === "storage") deviceChoice = undefined;
            if (off()) { current.current?.stop(); current.current = null; }
            else if (!current.current) start();
        };
        const unsubscribe = subscribeChoice(choice);
        return () => {
            cancelled = true;
            if (idle) window.cancelIdleCallback(id); else clearTimeout(id);
            unsubscribe(); current.current?.stop(); current.current = null;
        };
    }, []);
    useEffect(() => {
        applyChoice();
        if (off()) { current.current?.stop(); current.current = null; }
        else current.current?.route(pathname);
    }, [pathname, searchParams]);
    return null;
}
