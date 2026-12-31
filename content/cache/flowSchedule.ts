/* Pure animation schedules for the Cache case-study flowcharts.
   Both the server-rendered flowchart markup (inline CSS custom properties) and the
   unit tests consume these timelines so CSS runs the entire motion sequence with
   only a single `data-run` attribute flip per run. */

export type FlowId = "initial" | "runtime" | "preload";
export type FlowKind = "every" | "preload" | "hit" | "miss";
export type LegendKind = FlowKind | "added";
export type Outcome = "hit" | "miss";

export type StepTiming = {
    step: string;
    startMs: number;
    durationMs: number;
    endMs: number;
    /** For check steps (2, 3, 4) and return steps (3a/5, 5a/7), whether this run hits or misses. */
    outcome?: Outcome;
    /** True when this is a secondary save-to-cache dip on a check arrow (Phase 1 miss). */
    save?: boolean;
};

export type ArrivalTiming = {
    /** Target identifier: "box:0", "app:1", "cache:1", etc. */
    target: string;
    atMs: number;
    /** Optional override colour tone ("hit" = green, "miss" = amber); defaults to target role colour. */
    tone?: Outcome;
};

export type WaitTiming = {
    /** Target Airtable node identifier, e.g. "app:2" or "app:3". */
    target: string;
    startMs: number;
    durationMs: number;
    endMs: number;
};

export type EndRingTiming = {
    /** Browser Client JS node identifier, e.g. "app:1" or "app:0". */
    target: string;
    atMs: number;
    outcome: Outcome;
};

export type FlowRun = {
    id: string;
    steps: StepTiming[];
    arrivals: ArrivalTiming[];
    wait?: WaitTiming;
    endRing: EndRingTiming;
    legendKinds: LegendKind[];
    activeEndMs: number;
    holdEndMs: number;
    totalMs: number;
};

export type FlowSchedule = {
    id: FlowId;
    allSteps: string[];
    runs: FlowRun[];
};

export const START_DELAY_MS = 400;
export const HOP_MS = 620;
export const CHECK_MS = 620;
export const CHECK_HALF_MS = 280;
export const CHECK_RETURN_OFFSET_MS = 340;
export const SAVE_MS = 380;
export const INSTANT_STEP_MS = 260;
export const STEP_GAP_MS = 80;
export const BEFORE_WAIT_MS = 2400;
export const CACHE_WAIT_MS = 1400;
export const HOLD_MS = 1400;
export const REST_MS = 800;

function makeStep(step: string, startMs: number, durationMs: number, extra?: { outcome?: Outcome; save?: boolean }): StepTiming {
    return {
        step,
        startMs,
        durationMs,
        endMs: startMs + durationMs,
        ...extra,
    };
}

function finalizeRun(
    id: string,
    steps: StepTiming[],
    arrivals: ArrivalTiming[],
    endRing: EndRingTiming,
    legendKinds: LegendKind[],
    wait?: WaitTiming,
): FlowRun {
    const activeEndMs = Math.max(
        ...steps.map(s => s.endMs),
        wait ? wait.endMs : 0,
        endRing.atMs,
    );
    const holdEndMs = activeEndMs + HOLD_MS;
    const totalMs = holdEndMs + REST_MS;
    return { id, steps, arrivals, wait, endRing, legendKinds, activeEndMs, holdEndMs, totalMs };
}

function buildInitial(): FlowSchedule {
    const s1 = makeStep("1", 0, HOP_MS);
    const s2 = makeStep("2", s1.endMs + STEP_GAP_MS, HOP_MS);
    const s3 = makeStep("3", s2.endMs + STEP_GAP_MS, HOP_MS);
    const wait: WaitTiming = {
        target: "app:2",
        startMs: s3.endMs,
        durationMs: BEFORE_WAIT_MS,
        endMs: s3.endMs + BEFORE_WAIT_MS,
    };
    const s4 = makeStep("4", wait.endMs, HOP_MS);

    const run = finalizeRun(
        "wait",
        [s1, s2, s3, s4],
        [
            { target: "box:0", atMs: s1.endMs },
            { target: "app:1", atMs: s2.endMs },
            { target: "box:2", atMs: s3.endMs },
        ],
        { target: "app:1", atMs: s4.endMs, outcome: "miss" },
        ["every"],
        wait,
    );

    return {
        id: "initial",
        allSteps: ["1", "2", "3", "4"],
        runs: [run],
    };
}

function buildRuntime(): FlowSchedule {
    // Run 0: Miss first (1 -> 2 miss -> 3b -> wait 1.4s -> 4 -> save into cache -> 5)
    const m1 = makeStep("1", 0, HOP_MS);
    const m2 = makeStep("2", m1.endMs + STEP_GAP_MS, CHECK_MS, { outcome: "miss" });
    const m3b = makeStep("3b", m2.endMs + STEP_GAP_MS, HOP_MS);
    const wait: WaitTiming = {
        target: "app:2",
        startMs: m3b.endMs,
        durationMs: CACHE_WAIT_MS,
        endMs: m3b.endMs + CACHE_WAIT_MS,
    };
    const m4 = makeStep("4", wait.endMs, HOP_MS);
    const mSave = makeStep("2:save", m4.endMs + STEP_GAP_MS, SAVE_MS, { outcome: "hit", save: true });
    const m5 = makeStep("5", mSave.endMs + STEP_GAP_MS, HOP_MS, { outcome: "miss" });

    const missRun = finalizeRun(
        "miss",
        [m1, m2, m3b, m4, mSave, m5],
        [
            { target: "app:1", atMs: m1.endMs },
            { target: "cache:1", atMs: m2.startMs + CHECK_HALF_MS, tone: "miss" },
            { target: "box:2", atMs: m3b.endMs },
            { target: "app:1", atMs: m4.endMs },
            { target: "cache:1", atMs: mSave.endMs, tone: "hit" },
        ],
        { target: "app:0", atMs: m5.endMs, outcome: "miss" },
        ["every", "miss", "added"],
        wait,
    );

    // Run 1: Hit (1 -> 2 hit -> 3a)
    const h1 = makeStep("1", 0, HOP_MS);
    const h2 = makeStep("2", h1.endMs + STEP_GAP_MS, CHECK_MS, { outcome: "hit" });
    const h3a = makeStep("3a", h2.endMs + STEP_GAP_MS, HOP_MS, { outcome: "hit" });

    const hitRun = finalizeRun(
        "hit",
        [h1, h2, h3a],
        [
            { target: "app:1", atMs: h1.endMs },
            { target: "cache:1", atMs: h2.startMs + CHECK_HALF_MS, tone: "hit" },
        ],
        { target: "app:0", atMs: h3a.endMs, outcome: "hit" },
        ["every", "hit", "added"],
    );

    return {
        id: "runtime",
        allSteps: ["1", "2", "3a", "3b", "4", "5"],
        runs: [missRun, hitRun],
    };
}

function buildPreload(): FlowSchedule {
    // Run 0: Browser hit first (1a + 1b together -> 2 -> 3 hit -> 3a)
    const b1a = makeStep("1a", 0, HOP_MS);
    const b1b = makeStep("1b", 0, HOP_MS);
    const b2 = makeStep("2", b1a.endMs + STEP_GAP_MS, HOP_MS);
    const b3 = makeStep("3", b2.endMs + STEP_GAP_MS, CHECK_MS, { outcome: "hit" });
    const b3a = makeStep("3a", b3.endMs, INSTANT_STEP_MS, { outcome: "hit" });

    const browserHitRun = finalizeRun(
        "hit",
        [b1a, b1b, b2, b3, b3a],
        [
            { target: "box:0", atMs: b1a.endMs },
            { target: "cache:1", atMs: b1b.endMs },
            { target: "app:1", atMs: b2.endMs },
            { target: "cache:1", atMs: b3.startMs + CHECK_HALF_MS, tone: "hit" },
        ],
        { target: "app:1", atMs: b3.endMs, outcome: "hit" },
        ["every", "preload", "hit", "added"],
    );

    // Run 2: Full miss (1a + 1b -> 2 -> 3 miss -> 3b -> 4 miss -> 5b -> wait 1.4s -> 6 -> 7)
    const m1a = makeStep("1a", 0, HOP_MS);
    const m1b = makeStep("1b", 0, HOP_MS);
    const m2 = makeStep("2", m1a.endMs + STEP_GAP_MS, HOP_MS);
    const m3 = makeStep("3", m2.endMs + STEP_GAP_MS, CHECK_MS, { outcome: "miss" });
    const m3b = makeStep("3b", m3.endMs + STEP_GAP_MS, HOP_MS);
    const m4 = makeStep("4", m3b.endMs + STEP_GAP_MS, CHECK_MS, { outcome: "miss" });
    const m5b = makeStep("5b", m4.endMs + STEP_GAP_MS, HOP_MS);
    const wait: WaitTiming = {
        target: "app:3",
        startMs: m5b.endMs,
        durationMs: CACHE_WAIT_MS,
        endMs: m5b.endMs + CACHE_WAIT_MS,
    };
    const m6 = makeStep("6", wait.endMs, HOP_MS);
    const m7 = makeStep("7", m6.endMs + STEP_GAP_MS, HOP_MS, { outcome: "miss" });

    const missRun = finalizeRun(
        "miss",
        [m1a, m1b, m2, m3, m3b, m4, m5b, m6, m7],
        [
            { target: "box:0", atMs: m1a.endMs },
            { target: "cache:1", atMs: m1b.endMs },
            { target: "app:1", atMs: m2.endMs },
            { target: "cache:1", atMs: m3.startMs + CHECK_HALF_MS, tone: "miss" },
            { target: "app:2", atMs: m3b.endMs },
            { target: "cache:2", atMs: m4.startMs + CHECK_HALF_MS, tone: "miss" },
            { target: "box:3", atMs: m5b.endMs },
            { target: "app:2", atMs: m6.endMs },
        ],
        { target: "app:1", atMs: m7.endMs, outcome: "miss" },
        ["every", "preload", "miss", "added"],
        wait,
    );

    // Run 1: Droplet hit (1a + 1b -> 2 -> 3 miss -> 3b -> 4 hit -> 5a)
    const d1a = makeStep("1a", 0, HOP_MS);
    const d1b = makeStep("1b", 0, HOP_MS);
    const d2 = makeStep("2", d1a.endMs + STEP_GAP_MS, HOP_MS);
    const d3 = makeStep("3", d2.endMs + STEP_GAP_MS, CHECK_MS, { outcome: "miss" });
    const d3b = makeStep("3b", d3.endMs + STEP_GAP_MS, HOP_MS);
    const d4 = makeStep("4", d3b.endMs + STEP_GAP_MS, CHECK_MS, { outcome: "hit" });
    const d5a = makeStep("5a", d4.endMs + STEP_GAP_MS, HOP_MS, { outcome: "hit" });

    const dropletHitRun = finalizeRun(
        "droplet-hit",
        [d1a, d1b, d2, d3, d3b, d4, d5a],
        [
            { target: "box:0", atMs: d1a.endMs },
            { target: "cache:1", atMs: d1b.endMs },
            { target: "app:1", atMs: d2.endMs },
            { target: "cache:1", atMs: d3.startMs + CHECK_HALF_MS, tone: "miss" },
            { target: "app:2", atMs: d3b.endMs },
            { target: "cache:2", atMs: d4.startMs + CHECK_HALF_MS, tone: "hit" },
        ],
        { target: "app:1", atMs: d5a.endMs, outcome: "hit" },
        ["every", "preload", "hit", "miss", "added"],
    );

    return {
        id: "preload",
        allSteps: ["1a", "1b", "2", "3", "3a", "3b", "4", "5a", "5b", "6", "7"],
        runs: [browserHitRun, dropletHitRun, missRun],
    };
}

export const FLOW_SCHEDULES: Record<FlowId, FlowSchedule> = {
    initial: buildInitial(),
    runtime: buildRuntime(),
    preload: buildPreload(),
};

// Shared motion constants and the same cubic Bezier as the plain packet timeline.
export const PILL_FADE_MS = 220;
export const RUN_FADE_MS = 350;
export const ARRIVAL_RING_MS = 740;
export const END_RING_MS = 160;
export const clampFlow = (t: number) => Math.max(0, Math.min(1, t));
export function flowEase(progress: number) {
    const x = clampFlow(progress);
    const curve = (t: number, a: number, b: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
    let lo = 0, hi = 1;
    for (let i = 0; i < 18; i++) {
        const mid = (lo + hi) / 2;
        if (curve(mid, .45, .25) < x) lo = mid; else hi = mid;
    }
    return curve((lo + hi) / 2, .05, 1);
}

export type FlowRect = { x: number; y: number; width: number; height: number };
export type FlowMark = { key: string; rect: FlowRect; alpha: number; kind: "reached" | "dot" | "ring" | "bar" };
export type FlowGeometry = {
    steps: Record<string, { rects: FlowRect[]; from: [number, number]; to: [number, number]; check: boolean }>;
    targets: Record<string, FlowRect>;
    track?: FlowRect;
};
export function flowFrame(run: FlowRun, time: number, geometry: FlowGeometry): FlowMark[] {
    const marks: FlowMark[] = [];
    for (const step of run.steps) {
        const g = geometry.steps[step.step.replace(":save", "")];
        if (!g) continue;
        if (!step.save && time >= step.startMs) g.rects.forEach((rect, i) => marks.push({
            key: `step:${step.step}:${i}`, rect, kind: "reached", alpha: clampFlow((time - step.startMs) / PILL_FADE_MS),
        }));
        let p = -1;
        if (time >= step.startMs && time < step.endMs) {
            const t = time - step.startMs;
            if (g.check && !step.save) {
                if (t < CHECK_HALF_MS) p = flowEase(t / CHECK_HALF_MS);
                else if (t >= CHECK_RETURN_OFFSET_MS) p = 1 - flowEase((t - CHECK_RETURN_OFFSET_MS) / CHECK_HALF_MS);
            } else p = flowEase(t / step.durationMs);
        }
        if (p >= 0 && !(g.check && step.durationMs === INSTANT_STEP_MS)) {
            const x = g.from[0] + (g.to[0] - g.from[0]) * p;
            const y = g.from[1] + (g.to[1] - g.from[1]) * p;
            marks.push({ key: `dot:${step.step}`, rect: { x: x - 6, y: y - 6, width: 12, height: 12 }, kind: "dot", alpha: 1 });
        }
    }
    run.arrivals.forEach((arrival, i) => {
        const rect = geometry.targets[arrival.target];
        const p = (time - arrival.atMs) / ARRIVAL_RING_MS;
        if (rect && p >= 0 && p < 1) {
            const grow = 2 + 7 * p;
            marks.push({ key: `arrival:${i}`, rect: { x: rect.x - grow, y: rect.y - grow, width: rect.width + 2 * grow, height: rect.height + 2 * grow }, kind: "ring", alpha: .75 * (1 - p) });
        }
    });
    const end = geometry.targets[run.endRing.target];
    if (end && time >= run.endRing.atMs) marks.push({ key: "end", rect: { x: end.x - 4, y: end.y - 4, width: end.width + 8, height: end.height + 8 }, kind: "ring", alpha: clampFlow((time - run.endRing.atMs) / END_RING_MS) });
    if (run.wait && time >= run.wait.startMs && time < run.wait.endMs) {
        const rect = geometry.targets[run.wait.target];
        if (rect) marks.push({ key: "wait", rect: { x: rect.x + 6, y: rect.y + rect.height - 5, width: (rect.width - 12) * clampFlow((time - run.wait.startMs) / run.wait.durationMs), height: 3 }, kind: "bar", alpha: 1 });
    }
    if (geometry.track) marks.push({ key: "track", rect: { ...geometry.track, width: Math.round(geometry.track.width * clampFlow(time / run.totalMs) * 2) / 2 }, kind: "bar", alpha: 1 });
    return marks;
}

// Whole raster pixels with a reconstruction gutter; changed old bounds clear trails.
export function flowDirty(before: FlowMark[], after: FlowMark[], width: number, height: number): FlowRect[] {
    const changed: FlowRect[] = [];
    const old = new Map(before.map(mark => [mark.key, mark]));
    for (const mark of after) {
        const previous = old.get(mark.key);
        old.delete(mark.key);
        if (JSON.stringify(previous) === JSON.stringify(mark)) continue;
        if (previous && mark.key === "track") {
            const x = mark.rect.x + Math.min(previous.rect.width, mark.rect.width);
            changed.push({ ...mark.rect, x, width: Math.abs(mark.rect.width - previous.rect.width) });
        } else {
            if (previous) changed.push(previous.rect);
            changed.push(mark.rect);
        }
    }
    changed.push(...Array.from(old.values(), mark => mark.rect));
    const rects = changed.map(r => {
        const x = Math.max(0, Math.floor((r.x - 8) * 2) / 2), y = Math.max(0, Math.floor((r.y - 8) * 2) / 2);
        return { x, y, width: Math.min(width, Math.ceil((r.x + r.width + 8) * 2) / 2) - x, height: Math.min(height, Math.ceil((r.y + r.height + 8) * 2) / 2) - y };
    }).filter(r => r.width > 0 && r.height > 0);
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        if (a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y) {
            rects[i] = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.max(a.x + a.width, b.x + b.width) - Math.min(a.x, b.x), height: Math.max(a.y + a.height, b.y + b.height) - Math.min(a.y, b.y) };
            rects.splice(j, 1); i = -1; break;
        }
    }
    return rects;
}

/** Position changes preserve captures and their paper origin. */
export function flowLayoutChange(before: { width: number; height: number; text: string }, after: { width: number; height: number; text: string }) {
    if (before.width !== after.width || before.height !== after.height) return "resize";
    return before.text === after.text ? "move" : "capture";
}
export function flowPrintInterval(medianMs: number, whole: boolean) {
    return 1000 / (!whole && medianMs < 3 ? 60 : 30);
}
/** Keep a deadline rather than rounding every interval up to the next refresh. */
export function flowPrintDeadline(now: number, deadline: number, interval: number) {
    return now + 2 < deadline ? undefined : Math.max(deadline + interval, now + interval - 2);
}
