import { PageMirror } from "./pageMirror";
import { mirrorAtom } from "./atomPrinter";
import { place, RASTER } from "./printBands";
import type { Printer } from "./livePrinter";
import { flowClocks, subscribeFlowClock } from "../../content/cache/flowClock";
import {
    FLOW_SCHEDULES, RUN_FADE_MS, flowLayoutChange, flowPrintInterval, flowPrintDeadline, clampFlow, flowFrame, flowDirty,
    type FlowId, type FlowGeometry, type FlowMark, type FlowRect,
} from "../../content/cache/flowSchedule";

const INK = "rgb(45,56,138)", PAPER = "rgb(237,238,242)";
type Pictures = { ahead: HTMLCanvasElement; reached: HTMLCanvasElement; geometry: FlowGeometry };
type Entry = {
    canvas: HTMLCanvasElement; source: HTMLCanvasElement; mix: HTMLCanvasElement; patches: Map<string, HTMLCanvasElement>;
    layout: { width: number; height: number; text: string };
    rest?: HTMLCanvasElement; fromRest: boolean; fadeAt: number;
    deadline: number; interval: number; costs: number[]; refresh: boolean;
    pictures: Map<number, Pictures>; mirror: PageMirror; rect: DOMRect;
    run: number; startedAt: number; marks: FlowMark[]; lastDraw: number;
    previous?: HTMLCanvasElement; visible: boolean; failed: boolean;
};

// Only samples the animator's clock. Captures run in budgeted idle slices, never
// on the animation frame that flips data-run. No moving text is laid out again.
export class FlowPrinter {
    private entries = new Map<HTMLElement, Entry>();
    private queue = new Set<HTMLElement>();
    private raf = 0;
    private idle = 0;
    private disposed = false;
    private draws = 0;
    private failures = 0;
    private times: number[] = [];
    private unsubscribe: () => void;
    private resize: ResizeObserver;
    private mutations: MutationObserver;
    private intersection: IntersectionObserver;
    private rootObserver: MutationObserver;

    constructor(private gpu: Printer, private host: HTMLElement, private onReady?: () => void) {
        this.unsubscribe = subscribeFlowClock(() => { this.wake(); this.scheduleIdle(); });
        this.resize = new ResizeObserver(records => {
            for (const record of records) this.invalidate(record.target as HTMLElement);
        });
        this.mutations = new MutationObserver(records => {
            for (const record of records) {
                const el = record.target instanceof Element ? record.target : record.target.parentElement;
                const board = el?.closest<HTMLElement>(".cf-flow");
                if (board) this.invalidate(board);
            }
        });
        this.intersection = new IntersectionObserver(records => {
            for (const record of records) {
                const board = record.target as HTMLElement, entry = this.entries.get(board);
                if (!entry) continue;
                entry.visible = record.isIntersecting;
                if (!entry.visible) {
                    this.releasePictures(board, entry);
                    entry.mirror.dispose(); entry.mirror.canvas.width = 0;
                }
                else this.queue.add(board);
            }
            this.scheduleIdle(); this.wake();
        }, { rootMargin: "120px" });
        this.rootObserver = new MutationObserver(() => { this.wake(); this.scheduleIdle(); });
        this.rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-vt-preparing"] });
        document.fonts.addEventListener("loadingdone", this.fontsChanged);
        window.addEventListener("resize", this.invalidateAll);
        window.visualViewport?.addEventListener("resize", this.invalidateAll);
    }

    get metrics() {
        const sorted = [...this.times].sort((a, b) => a - b);
        return { boards: this.entries.size, sources: [...this.entries.values()].map(e => e.pictures.size), failures: this.failures, draws: this.draws, frames: sorted.length,
            medianMs: sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0, maxMs: sorted.at(-1) ?? 0 };
    }
    get pendingCount() { return this.queue.size; }
    hasInViewPending() { return [...this.queue].some(board => this.entries.get(board)?.visible); }
    hasNearBoards() { return [...this.entries.values()].some(entry => entry.visible); }

    scan(isVisible: (el: Element) => boolean) {
        const active = new Set<HTMLElement>();
        this.mutations.disconnect();
        for (const board of document.querySelectorAll<HTMLElement>(".cf-flow")) {
            if (!isVisible(board) || board.closest("[inert]")) continue;
            active.add(board);
            this.mutations.observe(board, { childList: true, characterData: true, subtree: true });
            if (this.entries.has(board)) { this.invalidate(board); continue; }
            const canvas = document.createElement("canvas");
            canvas.dataset.printFlow = ""; canvas.setAttribute("aria-hidden", "true");
            canvas.hidden = true; this.host.append(canvas);
            const rect = board.getBoundingClientRect();
            this.entries.set(board, { canvas, source: document.createElement("canvas"), mix: document.createElement("canvas"), patches: new Map(),
                layout: { width: rect.width, height: rect.height, text: board.textContent ?? "" }, fromRest: true, fadeAt: 0, deadline: -Infinity, interval: 0, costs: [], refresh: false,
                pictures: new Map(), mirror: new PageMirror(() => this.invalidate(board, true), undefined, true),
                rect, run: -1, startedAt: -1, marks: [], lastDraw: -Infinity,
                visible: rect.bottom > -120 && rect.top < innerHeight + 120, failed: false });
            this.resize.observe(board);
            this.intersection.observe(board);
            this.queue.add(board);
        }
        for (const [board, entry] of this.entries) if (!active.has(board) || !board.isConnected) {
            this.remove(board, entry);
        }
        this.scheduleIdle(); this.wake();
    }

    private invalidateAll = () => { for (const board of this.entries.keys()) this.invalidate(board); };
    private fontsChanged = () => { for (const board of this.entries.keys()) this.invalidate(board, true); };
    private position(board: HTMLElement, entry: Entry) {
        const box = board.getBoundingClientRect();
        const left = `${box.left + scrollX - 4}px`;
        const top = `${box.top + scrollY - 4}px`;
        if (entry.canvas.style.left !== left) entry.canvas.style.left = left;
        if (entry.canvas.style.top !== top) entry.canvas.style.top = top;
    }
    private invalidate(board: HTMLElement, force = false) {
        const entry = this.entries.get(board);
        if (!entry) return;
        const box = board.getBoundingClientRect();
        const layout = { width: box.width, height: box.height, text: board.textContent ?? "" };
        const change = flowLayoutChange(entry.layout, layout);
        this.position(board, entry);
        if (change === "move" && !force) return;
        entry.layout = layout;
        if (change === "resize") this.releasePictures(board, entry);
        else {
            for (const pics of entry.pictures.values()) { pics.ahead.width = 0; pics.reached.width = 0; }
            entry.pictures.clear();
            if (entry.rest) entry.rest.width = 0;
            entry.rest = undefined; entry.refresh = true;
        }
        entry.failed = false;
        this.queue.add(board); this.scheduleIdle(); this.wake();
    }
    private hide(board: HTMLElement, entry: Entry) {
        if (board.hasAttribute("data-live-flow-ready")) delete board.dataset.liveFlowReady;
        if (!entry.canvas.hidden) entry.canvas.hidden = true;
        entry.fromRest = true;
    }
    private releasePictures(board: HTMLElement, entry: Entry) {
        this.hide(board, entry);
        for (const pics of entry.pictures.values()) { pics.ahead.width = 0; pics.reached.width = 0; }
        entry.pictures.clear();
        if (entry.previous) entry.previous.width = 0;
        entry.previous = undefined; entry.marks = []; entry.run = -1;
        entry.source.width = 0; entry.mix.width = 0; entry.canvas.width = 0;
        if (entry.rest) entry.rest.width = 0; entry.rest = undefined;
        for (const patch of entry.patches.values()) patch.width = 0; entry.patches.clear();
    }
    private scheduleIdle() {
        if (this.idle || this.disposed || document.documentElement.hasAttribute("data-vt-preparing")) return;
        const drain = (budget: number) => {
            this.idle = 0;
            this.step(performance.now() + budget, true);
            if (this.hasInViewPending()) this.scheduleIdle();
        };
        this.idle = typeof requestIdleCallback === "function"
            ? requestIdleCallback(deadline => drain(Math.max(1, deadline.timeRemaining())))
            : window.setTimeout(() => drain(4), 32);
    }
    step(deadlineMs: number, inViewOnly = false) {
        if (document.documentElement.hasAttribute("data-vt-preparing")) return false;
        let work = false;
        for (const board of this.queue) {
            const entry = this.entries.get(board);
            if (!entry || !board.isConnected) { this.queue.delete(board); continue; }
            if (!entry.visible && inViewOnly) continue;
            if (!entry.visible || entry.failed) { this.queue.delete(board); continue; }
            if (work && performance.now() >= deadlineMs) break;
            const schedule = FLOW_SCHEDULES[board.dataset.flow as FlowId];
            if (!schedule) { this.queue.delete(board); continue; }
            const current = flowClocks.get(board)?.run ?? 0;
            const wanted = new Set([current, (current + 1) % schedule.runs.length]);
            for (const [index, pics] of entry.pictures) if (!wanted.has(index)) {
                pics.ahead.width = 0; pics.reached.width = 0; entry.pictures.delete(index);
            }
            const index = [...wanted].find(index => !entry.pictures.has(index));
            if (index === undefined) { this.queue.delete(board); continue; }
            try {
                const pictures = this.capture(board, entry, index);
                if (pictures) entry.pictures.set(index, pictures);
                else {
                    this.queue.delete(board);
                    void entry.mirror.imagesReady().then(() => {
                        if (!this.disposed && this.entries.get(board) === entry && entry.visible) {
                            this.queue.add(board); this.scheduleIdle();
                        }
                    }).catch(() => { this.failures++; entry.failed = true; this.hide(board, entry); });
                }
            } catch { this.failures++; entry.failed = true; this.hide(board, entry); this.queue.delete(board); }
            work = true; this.wake();
        }
        return work;
    }

    private capture(board: HTMLElement, entry: Entry, run: number): Pictures | undefined {
        const box = board.getBoundingClientRect();
        if (!entry.pictures.size) entry.rect = new DOMRect(Math.round((box.left + scrollX - 4) * 2) / 2,
            Math.round((box.top + scrollY - 4) * 2) / 2, Math.round((box.width + 8) * 2) / 2, Math.round((box.height + 8) * 2) / 2);
        const capture = (phase: string) => {
            board.dataset.printFlowSource = phase === "rest" ? phase : `${run}-${phase}`;
            const { src } = mirrorAtom(board, entry.mirror, box, entry.rect);
            const copy = document.createElement("canvas"); copy.width = src.width; copy.height = src.height;
            copy.getContext("2d")!.drawImage(src, 0, 0);
            return copy;
        };
        let ahead: HTMLCanvasElement | undefined, reached: HTMLCanvasElement | undefined;
        try {
            if (!entry.rest) entry.rest = capture("rest");
            ahead = capture("ahead"); reached = capture("reached");
        } finally {
            delete board.dataset.printFlowSource;
        }
        if (entry.mirror.loading) { ahead.width = 0; reached.width = 0; entry.rest!.width = 0; entry.rest = undefined; return; }
        const local = (el: Element): FlowRect => {
            const r = el.getBoundingClientRect();
            return { x: r.left - box.left + 4, y: r.top - box.top + 4, width: r.width, height: r.height };
        };
        const visible = (el: Element) => el.getBoundingClientRect().width > 0;
        const geometry: FlowGeometry = { steps: {}, targets: {} };
        for (const pill of board.querySelectorAll<HTMLElement>(".cf-step[data-flow-step]")) {
            if (!visible(pill)) continue;
            const id = pill.dataset.flowStep!;
            const wrap = pill.closest<HTMLElement>(".cf-arrow-wrap")!;
            const rect = local(wrap), check = wrap.classList.contains("cf-check-arrow");
            const vertical = wrap.classList.contains("is-y");
            const reverse = wrap.dataset.dir === "left" || wrap.dataset.dir === "up";
            const from: [number, number] = vertical ? [rect.x + rect.width / 2, rect.y] : [rect.x, rect.y + rect.height / 2];
            const to: [number, number] = vertical ? [from[0], rect.y + rect.height] : [rect.x + rect.width, from[1]];
            const labels = [...board.querySelectorAll<HTMLElement>(".cf-label-text[data-flow-step]")]
                .filter(label => visible(label) && label.dataset.flowStep!.split(",").includes(id));
            geometry.steps[id] = { rects: [local(pill), ...labels.map(local)], from: reverse ? to : from, to: reverse ? from : to, check };
        }
        for (const el of board.querySelectorAll<HTMLElement>("[data-flow-target]")) if (visible(el)) geometry.targets[el.dataset.flowTarget!] = local(el);
        const track = board.querySelector(`.cf-scenario[data-r${run}] .cf-scenario-track`);
        if (track) geometry.track = local(track);
        place(entry.canvas, new DOMRect(box.left + scrollX - 4, box.top + scrollY - 4, entry.rect.width, entry.rect.height), RASTER);
        return { ahead, reached, geometry };
    }

    private wake() {
        if (this.raf || this.disposed) return;
        this.raf = requestAnimationFrame(this.tick);
    }
    private tick = () => {
        this.raf = 0;
        if (this.disposed) return;
        const now = performance.now();
        let active = false;
        for (const [board, entry] of this.entries) {
            if (!board.isConnected) { this.remove(board, entry); continue; }
            const clock = flowClocks.get(board);
            if (!clock?.playing || document.documentElement.hasAttribute("data-vt-preparing")) { this.hide(board, entry); continue; }
            if (!entry.visible || clock.paused || document.hidden || entry.failed) continue;
            const pictures = entry.pictures.get(clock.run);
            if (!pictures) { this.queue.add(board); this.scheduleIdle(); continue; }
            const run = FLOW_SCHEDULES[board.dataset.flow as FlowId].runs[clock.run];
            const time = now - clock.startedAt;
            const marks = flowFrame(run, time, pictures.geometry);
            const changedRun = entry.run !== clock.run || entry.startedAt !== clock.startedAt || entry.fromRest || entry.refresh;
            if (changedRun || time <= run.totalMs) active = true;
            const whole = changedRun || !!entry.previous;
            const costs = [...entry.costs].sort((a, b) => a - b);
            const interval = flowPrintInterval(costs[Math.floor(costs.length / 2)] ?? 0, whole);
            if (entry.interval !== interval) { entry.deadline = entry.lastDraw + interval; entry.interval = interval; }
            const deadline = flowPrintDeadline(now, entry.deadline, interval);
            if (deadline === undefined) { active = true; continue; }
            const t0 = performance.now();
            if (changedRun) {
                if (entry.previous) entry.previous.width = 0;
                entry.previous = undefined;
                if (entry.fromRest && entry.rest) {
                    entry.previous = document.createElement("canvas"); entry.previous.width = entry.rest.width; entry.previous.height = entry.rest.height;
                    entry.previous.getContext("2d")!.drawImage(entry.rest, 0, 0);
                } else if (entry.run >= 0 && entry.source.width) {
                    entry.previous = document.createElement("canvas");
                    entry.previous.width = entry.source.width; entry.previous.height = entry.source.height;
                    entry.previous.getContext("2d")!.drawImage(entry.source, 0, 0);
                }
                entry.fadeAt = entry.fromRest || entry.refresh ? now : clock.startedAt;
                entry.fromRest = false; entry.refresh = false;
                entry.run = clock.run; entry.startedAt = clock.startedAt;
                this.queue.add(board); this.scheduleIdle();
            }
            const fadeTime = now - entry.fadeAt;
            const fading = !!entry.previous && fadeTime < RUN_FADE_MS;
            const full = changedRun || fading || !!entry.previous;
            const dirty = full ? [{ x: 0, y: 0, width: entry.rect.width, height: entry.rect.height }]
                : flowDirty(entry.marks, marks, entry.rect.width, entry.rect.height);
            if (!dirty.length) continue;
            if (fading) active = true;
            const source = entry.source;
            if (source.width !== pictures.ahead.width || source.height !== pictures.ahead.height) {
                source.width = pictures.ahead.width; source.height = pictures.ahead.height;
            }
            const ctx = source.getContext("2d")!;
            // Clip before restoring the plate: untouched source pixels stay resident.
            ctx.save(); ctx.resetTransform();
            ctx.beginPath();
            for (const r of dirty) ctx.rect(r.x * RASTER, r.y * RASTER, r.width * RASTER, r.height * RASTER);
            ctx.clip(); ctx.clearRect(0, 0, source.width, source.height);
            ctx.drawImage(pictures.ahead, 0, 0);
            ctx.scale(RASTER, RASTER);
            // Dot is below every pill, including outlined pills not yet reached.
            for (const mark of marks) if (mark.kind !== "reached") {
                const r = mark.rect;
                ctx.globalAlpha = mark.alpha; ctx.fillStyle = INK; ctx.strokeStyle = INK;
                ctx.beginPath();
                if (mark.kind === "dot") {
                    ctx.arc(r.x + 6, r.y + 6, 5, 0, Math.PI * 2); ctx.fill();
                    ctx.strokeStyle = PAPER; ctx.lineWidth = 1.5; ctx.stroke();
                } else if (mark.kind === "ring") { ctx.roundRect(r.x, r.y, r.width, r.height, 5); ctx.lineWidth = 1.5; ctx.stroke(); }
                else ctx.fillRect(r.x, r.y, r.width, r.height);
            }
            ctx.globalAlpha = 1;
            for (const g of Object.values(pictures.geometry.steps)) for (const r of g.rects) {
                ctx.clearRect(r.x, r.y, r.width, r.height);
                ctx.drawImage(pictures.ahead, r.x * 2, r.y * 2, r.width * 2, r.height * 2, r.x, r.y, r.width, r.height);
            }
            for (const mark of marks) if (mark.kind === "reached") {
                const r = mark.rect;
                ctx.clearRect(r.x, r.y, r.width, r.height);
                ctx.globalAlpha = 1 - mark.alpha;
                ctx.drawImage(pictures.ahead, r.x * 2, r.y * 2, r.width * 2, r.height * 2, r.x, r.y, r.width, r.height);
                ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = mark.alpha;
                ctx.drawImage(pictures.reached, r.x * 2, r.y * 2, r.width * 2, r.height * 2, r.x, r.y, r.width, r.height);
                ctx.globalCompositeOperation = "source-over";
            }
            ctx.restore(); ctx.resetTransform(); ctx.globalAlpha = 1;
            if (fading) {
                const mix = entry.mix;
                if (mix.width !== source.width || mix.height !== source.height) { mix.width = source.width; mix.height = source.height; }
                mix.getContext("2d")!.clearRect(0, 0, mix.width, mix.height);
                mix.getContext("2d")!.drawImage(source, 0, 0);
                ctx.clearRect(0, 0, source.width, source.height);
                ctx.globalAlpha = 1 - clampFlow(fadeTime / RUN_FADE_MS); ctx.drawImage(entry.previous!, 0, 0);
                ctx.globalCompositeOperation = "lighter";
                ctx.globalAlpha = clampFlow(fadeTime / RUN_FADE_MS); ctx.drawImage(mix, 0, 0);
                ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
            }
            else if (entry.previous) { entry.previous.width = 0; entry.previous = undefined; }
            let ok = true;
            for (const r of dirty) {
                // Include surrounding source pixels for the shader's reconstruction taps.
                const sx = Math.max(0, r.x - 8), sy = Math.max(0, r.y - 8);
                const sw = Math.min(entry.rect.width, r.x + r.width + 8) - sx;
                const sh = Math.min(entry.rect.height, r.y + r.height + 8) - sy;
                // Bucket buffers keep changing packet bounds from reallocating backing stores.
                const pw = 2 ** Math.ceil(Math.log2(Math.max(32, sw * 2))), ph = 2 ** Math.ceil(Math.log2(Math.max(32, sh * 2)));
                const key = `${pw}:${ph}`;
                let patch = entry.patches.get(key);
                if (!patch) {
                    if (entry.patches.size >= 8) { const first = entry.patches.keys().next().value!; entry.patches.get(first)!.width = 0; entry.patches.delete(first); }
                    patch = document.createElement("canvas"); patch.width = pw; patch.height = ph; entry.patches.set(key, patch);
                }
                const pc = patch.getContext("2d")!;
                pc.clearRect(0, 0, pw, ph);
                pc.drawImage(source, sx * 2, sy * 2, sw * 2, sh * 2, 0, 0, sw * 2, sh * 2);
                const rect = new DOMRect(entry.rect.x + r.x, entry.rect.y + r.y, r.width, r.height);
                ok = this.gpu.draw({ rect, dpr: RASTER, x: Math.round(r.x * 2), y: Math.round(r.y * 2),
                    layers: [{ rect: new DOMRect(entry.rect.x + sx, entry.rect.y + sy, pw / 2, ph / 2), source: patch }], atom: true }, entry.canvas) && ok;
                this.draws++;
            }
            if (!ok) { entry.failed = true; this.hide(board, entry); continue; }
            entry.marks = marks; entry.lastDraw = now; entry.deadline = deadline;
            if (!full) { entry.costs.push(performance.now() - t0); if (entry.costs.length > 60) entry.costs.shift(); }
            this.times.push(performance.now() - t0); if (this.times.length > 600) this.times.shift();
            if (!board.hasAttribute("data-live-flow-ready")) { board.dataset.liveFlowReady = "1"; entry.canvas.hidden = false; this.onReady?.(); }
        }
        if (active) this.wake();
    };

    private remove(board: HTMLElement, entry: Entry) {
        this.releasePictures(board, entry); entry.canvas.remove(); entry.mirror.dispose();
        this.resize.unobserve(board); this.intersection.unobserve(board);
        this.entries.delete(board); this.queue.delete(board);
    }
    dispose() {
        this.disposed = true; cancelAnimationFrame(this.raf);
        if (typeof cancelIdleCallback === "function") cancelIdleCallback(this.idle); else clearTimeout(this.idle);
        this.unsubscribe(); this.resize.disconnect(); this.intersection.disconnect(); this.mutations.disconnect(); this.rootObserver.disconnect();
        document.fonts.removeEventListener("loadingdone", this.fontsChanged); window.removeEventListener("resize", this.invalidateAll);
        window.visualViewport?.removeEventListener("resize", this.invalidateAll);
        for (const [board, entry] of this.entries) this.remove(board, entry);
    }
}
