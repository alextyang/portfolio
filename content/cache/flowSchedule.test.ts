import assert from "node:assert/strict";
import test from "node:test";
import type * as ScheduleMod from "./flowSchedule";

const {
    BEFORE_WAIT_MS,
    CACHE_WAIT_MS,
    FLOW_SCHEDULES,
    HOLD_MS,
    REST_MS,
} = (await import(new URL("./flowSchedule.ts", import.meta.url).href)) as typeof ScheduleMod;

test("every chart run executes steps in order with no overlap except 1a/1b", () => {
    for (const [flowId, schedule] of Object.entries(FLOW_SCHEDULES)) {
        for (const run of schedule.runs) {
            for (let i = 1; i < run.steps.length; i++) {
                const prev = run.steps[i - 1];
                const cur = run.steps[i];
                const isPreloadPair = flowId === "preload" && prev.step === "1a" && cur.step === "1b";
                if (isPreloadPair) {
                    assert.equal(cur.startMs, prev.startMs, "1a and 1b must start together");
                    assert.equal(cur.endMs, prev.endMs, "1a and 1b must finish together");
                } else {
                    assert.ok(
                        cur.startMs >= prev.endMs,
                        `${flowId}/${run.id}: step ${cur.step} (${cur.startMs}ms) overlaps ${prev.step} (ends ${prev.endMs}ms)`,
                    );
                }
            }
            assert.equal(run.holdEndMs, run.activeEndMs + HOLD_MS);
            assert.equal(run.totalMs, run.holdEndMs + REST_MS);
        }
    }
});

test("Before, Phase 1, and Phase 2 have the exact required run order and wait lengths", () => {
    const initial = FLOW_SCHEDULES.initial;
    assert.equal(initial.runs.length, 1);
    assert.deepEqual(initial.runs[0].steps.map(s => s.step), ["1", "2", "3", "4"]);
    assert.equal(initial.runs[0].wait?.durationMs, BEFORE_WAIT_MS);
    assert.ok(BEFORE_WAIT_MS >= 2200 && BEFORE_WAIT_MS <= 2600);
    assert.equal(initial.runs[0].steps[3].startMs, initial.runs[0].wait?.endMs);

    const runtime = FLOW_SCHEDULES.runtime;
    assert.deepEqual(runtime.runs.map(r => r.id), ["miss", "hit"]);
    assert.deepEqual(runtime.runs.find(r => r.id === "miss")!.steps.map(s => s.step), ["1", "2", "3b", "4", "2:save", "5"]);
    assert.equal(runtime.runs.find(r => r.id === "miss")!.wait?.durationMs, CACHE_WAIT_MS);
    assert.deepEqual(runtime.runs.find(r => r.id === "hit")!.steps.map(s => s.step), ["1", "2", "3a"]);
    assert.equal(runtime.runs.find(r => r.id === "hit")!.wait, undefined);

    const preload = FLOW_SCHEDULES.preload;
    assert.deepEqual(preload.runs.map(r => r.id), ["hit", "droplet-hit", "miss"]);
    assert.deepEqual(preload.runs.find(r => r.id === "hit")!.steps.map(s => s.step), ["1a", "1b", "2", "3", "3a"]);
    assert.deepEqual(preload.runs.find(r => r.id === "miss")!.steps.map(s => s.step), ["1a", "1b", "2", "3", "3b", "4", "5b", "6", "7"]);
    assert.equal(preload.runs.find(r => r.id === "miss")!.wait?.durationMs, CACHE_WAIT_MS);
    assert.deepEqual(preload.runs.find(r => r.id === "droplet-hit")!.steps.map(s => s.step), ["1a", "1b", "2", "3", "3b", "4", "5a"]);
    assert.equal(preload.runs.find(r => r.id === "droplet-hit")!.wait, undefined);
});

test("hit runs are clearly shorter than miss runs", () => {
    const [rtMiss, rtHit] = FLOW_SCHEDULES.runtime.runs;
    assert.ok(rtHit.activeEndMs < rtMiss.activeEndMs * 0.5, "Phase 1 hit should be less than half the miss time");
    assert.ok(rtHit.totalMs < rtMiss.totalMs);

    const [p2Hit, p2Miss, p2DropletHit] = ["hit", "miss", "droplet-hit"].map(id => FLOW_SCHEDULES.preload.runs.find(r => r.id === id)!);
    assert.ok(p2Hit.activeEndMs < p2DropletHit.activeEndMs, "Browser hit should be faster than droplet hit");
    assert.ok(p2DropletHit.activeEndMs < p2Miss.activeEndMs, "Droplet hit should be faster than full miss");
    assert.ok(p2Hit.activeEndMs < p2Miss.activeEndMs * 0.4, "Browser hit should be much faster than full miss");
});

test("every step of every chart appears in at least one run", () => {
    for (const [flowId, schedule] of Object.entries(FLOW_SCHEDULES)) {
        const covered = new Set(schedule.runs.flatMap(r => r.steps.map(s => s.step)));
        for (const step of schedule.allSteps) {
            assert.ok(covered.has(step), `${flowId}: step ${step} never appears in any run`);
        }
    }
});

test("check outcomes and end rings match each run's cache result", () => {
    assert.equal(FLOW_SCHEDULES.initial.runs[0].endRing.outcome, "miss");

    const [rtMiss, rtHit] = FLOW_SCHEDULES.runtime.runs;
    assert.equal(rtMiss.steps.find(s => s.step === "2")?.outcome, "miss");
    assert.equal(rtMiss.steps.find(s => s.step === "2:save")?.save, true);
    assert.equal(rtMiss.endRing.outcome, "miss");
    assert.equal(rtHit.steps.find(s => s.step === "2")?.outcome, "hit");
    assert.equal(rtHit.endRing.outcome, "hit");

    const [p2Hit, p2Miss, p2Droplet] = ["hit", "miss", "droplet-hit"].map(id => FLOW_SCHEDULES.preload.runs.find(r => r.id === id)!);
    assert.equal(p2Hit.steps.find(s => s.step === "3")?.outcome, "hit");
    assert.equal(p2Hit.endRing.outcome, "hit");
    assert.equal(p2Miss.steps.find(s => s.step === "3")?.outcome, "miss");
    assert.equal(p2Miss.steps.find(s => s.step === "4")?.outcome, "miss");
    assert.equal(p2Miss.endRing.outcome, "miss");
    assert.equal(p2Droplet.steps.find(s => s.step === "3")?.outcome, "miss");
    assert.equal(p2Droplet.steps.find(s => s.step === "4")?.outcome, "hit");
    assert.equal(p2Droplet.endRing.outcome, "hit");
});

test("each scenario name publishes to its own literal, independently of the legend", async () => {
    const { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { applyEdits } = await import(new URL("../../scripts/edit/apply.mjs", import.meta.url).href);
    const source = readFileSync(new URL("./flowFigures.tsx", import.meta.url), "utf8");
    const originals = ["Not in the cache", "Found in the cache", "Found in browser cache", "Found in droplet cache", "Not in either cache", "Found in cache"];
    for (const original of originals) {
        const rootDir = mkdtempSync(join(tmpdir(), "flow-scenario-"));
        try {
            mkdirSync(join(rootDir, "content/cache"), { recursive: true });
            const file = join(rootDir, "content/cache/flowFigures.tsx");
            writeFileSync(file, source);
            const value = "Updated scenario name";
            const result = applyEdits({ rootDir, edits: { name: { id: "scenario-name", kind: "text", original, value } } });
            assert.equal(result.unsure.length, 0, JSON.stringify(result.unsure));
            assert.equal(result.applied.length, 1);
            assert.equal(readFileSync(file, "utf8"), source.replace(JSON.stringify(original), JSON.stringify(value)));
        } finally {
            rmSync(rootDir, { recursive: true, force: true });
        }
    }
});
