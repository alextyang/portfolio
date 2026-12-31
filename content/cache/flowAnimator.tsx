"use client";

import { useEffect, useRef } from "react";
import { flowClocks, notifyFlowClock } from "./flowClock";

const RESTART_AFTER_PAUSE_MS = 1500;

/* Drives a single Cache flowchart's CSS timeline with at most ONE attribute write
   per run (`data-run`) plus `data-flow-paused` on pause/resume. Never writes inline
   styles, never touches text/fields, and never re-renders while playing. */
export function FlowAnimator({ runDurations, startDelayMs = 400 }: { runDurations: number[]; startDelayMs?: number }) {
    const markerRef = useRef<HTMLSpanElement | null>(null);
    const durationsKey = runDurations.join(",");

    useEffect(() => {
        const host = markerRef.current?.closest<HTMLElement>(".cf-flow");
        if (!host) return;
        const durations = durationsKey.split(",").map(Number).filter(n => n > 0);
        if (durations.length === 0) return;

        const root = document.documentElement;
        const reducedMq = window.matchMedia("(prefers-reduced-motion: reduce)");

        let inView = false;
        let reduced = reducedMq.matches;
        const printBlocked = () => root.hasAttribute("data-print") && root.dataset.printGl !== "hardware";
        let printMode = printBlocked();
        let editorBlocked = root.hasAttribute("data-edit-rotation-blocked");
        let fieldFocused = false;
        let tabHidden = document.hidden;

        let runIndex = 0;
        let parity: "a" | "b" = "a";
        let playing = false;
        let paused = false;
        let pausedAt = 0;
        let runEndsAt = 0;
        let remainingMs = 0;
        let timer: number | undefined;
        const clock = { run: 0, startedAt: 0, pausedAt: 0, playing: false, paused: false };
        flowClocks.set(host, clock);
        const publish = () => {
            Object.assign(clock, { run: runIndex, playing, paused, pausedAt: paused ? pausedAt : 0 });
            notifyFlowClock();
        };

        const clearTimer = () => {
            if (timer !== undefined) {
                window.clearTimeout(timer);
                timer = undefined;
            }
        };

        const isEditingBlocked = () => editorBlocked || fieldFocused;
        const canRun = () => inView && !reduced && !printMode && !tabHidden && !isEditingBlocked() && !root.hasAttribute("data-vt-preparing");

        const stopToRest = () => {
            clearTimer();
            playing = false;
            paused = false;
            host.removeAttribute("data-run");
            host.removeAttribute("data-flow-paused");
            publish();
        };

        const startRun = (index: number) => {
            clearTimer();
            runIndex = index % durations.length;
            parity = parity === "a" ? "b" : "a";
            const dur = durations[runIndex];
            playing = true;
            paused = false;
            clock.startedAt = performance.now();
            runEndsAt = clock.startedAt + dur;
            host.removeAttribute("data-flow-paused");
            host.setAttribute("data-run", `${runIndex}${parity}`);
            publish();
            timer = window.setTimeout(() => {
                if (!canRun()) return;
                startRun((runIndex + 1) % durations.length);
            }, dur);
        };

        const scheduleInitialStart = () => {
            if (playing || timer !== undefined || !canRun()) return;
            timer = window.setTimeout(() => {
                timer = undefined;
                if (canRun()) startRun(runIndex);
            }, startDelayMs);
        };

        const pause = () => {
            clearTimer();
            if (!playing || paused) return;
            paused = true;
            pausedAt = performance.now();
            remainingMs = Math.max(0, runEndsAt - pausedAt);
            host.setAttribute("data-flow-paused", "");
            publish();
        };

        const sync = () => {
            // These modes remove the CSS timeline, so remaining time is no longer valid.
            if (printMode || reduced || isEditingBlocked()) {
                stopToRest();
                return;
            }
            if (!canRun()) {
                pause();
                return;
            }
            if (!playing) {
                scheduleInitialStart();
                return;
            }
            if (paused) {
                const awayMs = performance.now() - pausedAt;
                if (awayMs > RESTART_AFTER_PAUSE_MS || remainingMs < 50) {
                    startRun(runIndex);
                } else {
                    clock.startedAt += awayMs;
                    paused = false;
                    runEndsAt = performance.now() + remainingMs;
                    host.removeAttribute("data-flow-paused");
                    publish();
                    timer = window.setTimeout(() => {
                        if (!canRun()) return;
                        startRun((runIndex + 1) % durations.length);
                    }, remainingMs);
                }
            }
        };

        const io = new IntersectionObserver(
            entries => {
                const entry = entries[entries.length - 1];
                if (!entry) return;
                const rootH = entry.rootBounds?.height || window.innerHeight || 1;
                inView = entry.isIntersecting && (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= rootH * 0.5);
                sync();
            },
            { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] },
        );
        io.observe(host);

        const mo = new MutationObserver(() => {
            printMode = printBlocked();
            editorBlocked = root.hasAttribute("data-edit-rotation-blocked");
            sync();
        });
        mo.observe(root, { attributes: true, attributeFilter: ["data-print", "data-print-gl", "data-vt-preparing", "data-edit-rotation-blocked"] });

        const onVisibility = () => {
            tabHidden = document.hidden;
            sync();
        };
        document.addEventListener("visibilitychange", onVisibility);

        const onReduced = (event: MediaQueryListEvent) => {
            reduced = event.matches;
            sync();
        };
        reducedMq.addEventListener("change", onReduced);

        const onFocusIn = (event: FocusEvent) => {
            const target = event.target as HTMLElement | null;
            if (target?.closest("[data-edit-field], [contenteditable]")) {
                fieldFocused = true;
                sync();
            }
        };
        const onFocusOut = () => {
            window.queueMicrotask(() => {
                const active = document.activeElement as HTMLElement | null;
                fieldFocused = Boolean(active && host.contains(active) && active.closest("[data-edit-field], [contenteditable]"));
                sync();
            });
        };
        host.addEventListener("focusin", onFocusIn);
        host.addEventListener("focusout", onFocusOut);

        return () => {
            io.disconnect();
            mo.disconnect();
            document.removeEventListener("visibilitychange", onVisibility);
            reducedMq.removeEventListener("change", onReduced);
            host.removeEventListener("focusin", onFocusIn);
            host.removeEventListener("focusout", onFocusOut);
            stopToRest();
            flowClocks.delete(host);
        };
    }, [durationsKey, startDelayMs]);

    return <span ref={markerRef} style={{ display: "none" }} aria-hidden />;
}
