"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
    COLLECTOR, HOSTS, RESPECT_REPLAY_PRIVACY, WEBSITE, normalizeRef, normalizeUrl,
    rememberedRef, recordingBody, replayChunks, sanitizeReplay, type ReplayEvent,
} from "./helpers";

const OFF_KEY = "visits-off";
const REF_KEY = "visits-ref";
const CACHE_KEY = "visits-cache";
const CHOICE_EVENT = "visits-choice";
let deviceOff = false;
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
    const params = new URLSearchParams(location.search);
    return deviceOff || read(OFF_KEY) === "1" || params.get("dev") === "on";
}
function applyChoice() {
    const before = off();
    const params = new URLSearchParams(location.search);
    if (params.get("dev") === "on" || params.get("track") === "off") {
        deviceOff = true; write(OFF_KEY, "1");
    } else if (params.get("track") === "on") {
        deviceOff = false; write(OFF_KEY, null);
    }
    if (before !== off()) window.dispatchEvent(new Event(CHOICE_EVENT));
}
function captureRef() {
    const params = new URLSearchParams(location.search);
    const ref = normalizeRef(params.get("ref"));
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
    const disabled = useSyncExternalStore(subscribeChoice, off, () => null);
    return (
        <div className="visits-notice sans small mt-2! mb-0! text-center opacity-60">
            {[false, true].map(value => (
                <p key={String(value)} className="sans small" style={{ visibility: disabled === value ? "visible" : "hidden" }}>
                    <span data-ink={value ? "visits-off-note" : "visits-notice"}>{value ? "Your visits aren’t recorded." : "This site records visits, including scrolling and clicks, to improve its design."}</span>{" "}
                    <button type="button" data-ink-action="" className="cursor-pointer underline underline-offset-2" onClick={() => {
                        deviceOff = !value;
                        write(OFF_KEY, deviceOff ? "1" : null);
                        window.dispatchEvent(new Event(CHOICE_EVENT));
                    }}><span data-ink={value ? "visits-undo" : "visits-choice"}>{value ? "Undo" : "Don’t record mine"}</span></button>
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
    let tail = Promise.resolve();
    let page = "", previous = document.referrer;
    let human = false, visibleSeconds = 0;
    const started = Date.now();
    let lastInput = started, lastActiveInput = 0, tickAt = started;
    let wasVisible = document.visibilityState === "visible";
    let seconds = 0, sentSeconds = -1, scroll = 0, section = "", sectionY = -Infinity;
    let replay: ReplayEvent[] = [], heldBytes = 0, heatmap: Heat[] = [];
    let lastChunk = 0, recording = false, paused = false;
    let stopRecord: (() => void) | undefined;
    let recorder: typeof import("@rrweb/record").record | undefined;
    const blocked = new Set<number>();
    const sources = new Map<number, string>();
    const omitted = new Set<number>();
    const cleanup: (() => void)[] = [];
    const privacy = RESPECT_REPLAY_PRIVACY && ((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true || navigator.doNotTrack === "1");
    const allowed = () => !ended && !collectorFailed && !off() && HOSTS.has(location.hostname) && navigator.webdriver !== true;
    const replayAllowed = () => allowed() && !privacy && Date.now() - started < 30 * 60_000;
    const listen = (target: EventTarget, name: string, fn: EventListener, options?: AddEventListenerOptions) => {
        target.addEventListener(name, fn, options);
        cleanup.push(() => target.removeEventListener(name, fn, options));
    };
    function post(endpoint: "send" | "record", body: string) {
        // Serialize /send as well as record requests: the next request always
        // carries the newest cache token, even on a fast initial navigation.
        const execute = async () => {
            if (!allowed() || (endpoint === "record" && (!human || privacy || !cache))) return;
            try {
                const response = await fetch(COLLECTOR + endpoint, {
                    method: "POST", credentials: "omit", keepalive: endpoint === "send" || new Blob([body]).size < 60000,
                    headers: { "Content-Type": "application/json", ...(cache ? { "x-umami-cache": cache } : {}) }, body,
                });
                if (!response.ok) { collectorFailed = true; discard(); return; }
                if (endpoint === "send") {
                    const result = await response.json();
                    if (typeof result.cache === "string" && allowed()) {
                        cache = result.cache; write(CACHE_KEY, cache, true);
                    }
                }
            } catch { collectorFailed = true; discard(); }
        };
        // pagehide cannot wait for an in-flight response: dispatch the final
        // small keepalive read/heatmap requests during the lifecycle event.
        if (unloading) void execute(); else tail = tail.then(execute);
    }
    function send(type: "event" | "identify", name?: string, data?: Data, url = page || normalizeUrl(location.href)) {
        if (!allowed()) return;
        post("send", JSON.stringify({ type, payload: {
            website: WEBSITE, hostname: location.hostname, screen: `${screen.width}x${screen.height}`,
            language: navigator.language, title: document.title, url, tag: application || undefined,
            ...(type === "event" ? { referrer: previous, ...(name ? { name: name.slice(0, 50) } : {}) } : {}),
            ...(data ? { data } : {}),
        } }));
    }
    function identify() {
        send("identify", undefined, { ...(application ? { application } : {}), ...(human ? { human: "yes" } : {}) });
    }
    function flush() {
        if (!allowed()) { discard(); return; }
        if (!human || privacy) return;
        if (replay.length) {
            const chunks = replayChunks(replay, Math.max(Math.floor(Date.now() / 1000), lastChunk + 1));
            replay = []; heldBytes = 0;
            for (const chunk of chunks) { lastChunk = chunk.timestamp; post("record", chunk.body); }
        }
        if (heatmap.length) {
            post("record", recordingBody("heatmap", heatmap, Math.floor(Date.now() / 1000)));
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
        if (wasVisible) {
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
    function measure() {
        const { pageH } = metrics();
        scroll = Math.max(scroll, Math.min(100, Math.round((scrollY + innerHeight) / pageH * 100)));
    }
    const headings = new IntersectionObserver(entries => {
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
        tick(); measure();
        if (sentSeconds < 0 || seconds - sentSeconds >= 5) {
            send("event", "read", { page, seconds: Math.round(seconds), scroll, section }); sentSeconds = seconds;
            if (replayAllowed()) {
                heatmap.push({ type: "scroll", url: location.origin + page, scrollPct: scroll, ...metrics(), timestamp: Date.now() });
            }
        }
        flush();
    }
    function route() {
        if (!allowed()) return;
        const next = normalizeUrl(location.href);
        application = captureRef();
        if (page === next) return;
        const first = !page;
        if (page) { leave(); previous = location.origin + page; }
        page = next; seconds = 0; sentSeconds = -1; scroll = 0; section = ""; sectionY = -Infinity;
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
        if (!recorder || !replayAllowed() || recording || document.visibilityState !== "visible") return;
        paused = false; recording = true;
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
                    const event = sanitizeReplay(raw as unknown as ReplayEvent, blocked, sources, location.origin, omitted);
                    if (!event) return;
                    // A fresh snapshot bounds memory while waiting for human input
                    // or a slow cache response. Keep only a complete replay prefix.
                    if (!human && event.type === 2) { replay = replay.filter(item => item.type === 4).slice(-1); heldBytes = 0; }
                    const size = human ? 0 : JSON.stringify(event).length * 2;
                    if (heldBytes + size > 8_000_000 || replay.length >= 4000) {
                        let latest = -1;
                        for (let i = replay.length - 1; i >= 0; i--) { if (replay[i].type === 2) { latest = i; break; } }
                        if (latest > 0) replay = replay.slice(latest);
                        heldBytes = replay.reduce((sum, item) => sum + JSON.stringify(item).length * 2, 0);
                        if (heldBytes + size > 8_000_000 || replay.length >= 4000) {
                            // Restart at a full snapshot rather than keeping mutations
                            // whose prerequisite nodes were dropped.
                            paused = true;
                            queueMicrotask(() => { stopRecord?.(); stopRecord = undefined; recording = false; });
                            return;
                        }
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
        queueMicrotask(route);
        const click = event as MouseEvent;
        if (click.isTrusted && replayAllowed()) {
            heatmap.push({ type: "click", url: location.origin + page, x: Math.round(click.clientX), y: Math.round(click.clientY), pageX: Math.round(click.pageX), pageY: Math.round(click.pageY), ...metrics(), timestamp: Date.now() });
            if (heatmap.length > 200) heatmap.shift();
        }
        const element = event.target instanceof Element ? event.target.closest('a,button,[role="button"]') : null;
        if (!element || element.closest(".visits-notice,[contenteditable]:not([contenteditable=\"false\"]),input,textarea")) return;
        const label = (element.getAttribute("aria-label") || element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60);
        const href = element.getAttribute("href");
        if (href) {
            try {
                const url = new URL(href, location.href);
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
    listen(window, "popstate", route);
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    if (navigation) listen(navigation, "currententrychange", () => { queueMicrotask(route); });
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
    if (!privacy && allowed()) {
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
        stop() { ended = true; discard(); clearInterval(timer); headings.disconnect(); cleanup.forEach(fn => fn()); },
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
            if (event?.type === "storage") deviceOff = read(OFF_KEY) === "1";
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
        else current.current?.route();
    }, [pathname, searchParams]);
    return null;
}
