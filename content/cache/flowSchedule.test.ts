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
    assert.deepEqual(runtime.runs[0].steps.map(s => s.step), ["1", "2", "3b", "4", "2:save", "5"]);
    assert.equal(runtime.runs[0].wait?.durationMs, CACHE_WAIT_MS);
    assert.deepEqual(runtime.runs[1].steps.map(s => s.step), ["1", "2", "3a"]);
    assert.equal(runtime.runs[1].wait, undefined);

    const preload = FLOW_SCHEDULES.preload;
    assert.deepEqual(preload.runs.map(r => r.id), ["hit", "miss", "droplet-hit"]);
    assert.deepEqual(preload.runs[0].steps.map(s => s.step), ["1a", "1b", "2", "3", "3a"]);
    assert.deepEqual(preload.runs[1].steps.map(s => s.step), ["1a", "1b", "2", "3", "3b", "4", "5b", "6", "7"]);
    assert.equal(preload.runs[1].wait?.durationMs, CACHE_WAIT_MS);
    assert.deepEqual(preload.runs[2].steps.map(s => s.step), ["1a", "1b", "2", "3", "3b", "4", "5a"]);
    assert.equal(preload.runs[2].wait, undefined);
});

test("hit runs are clearly shorter than miss runs", () => {
    const [rtMiss, rtHit] = FLOW_SCHEDULES.runtime.runs;
    assert.ok(rtHit.activeEndMs < rtMiss.activeEndMs * 0.5, "Phase 1 hit should be less than half the miss time");
    assert.ok(rtHit.totalMs < rtMiss.totalMs);

    const [p2Hit, p2Miss, p2DropletHit] = FLOW_SCHEDULES.preload.runs;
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

    const [p2Hit, p2Miss, p2Droplet] = FLOW_SCHEDULES.preload.runs;
    assert.equal(p2Hit.steps.find(s => s.step === "3")?.outcome, "hit");
    assert.equal(p2Hit.endRing.outcome, "hit");
    assert.equal(p2Miss.steps.find(s => s.step === "3")?.outcome, "miss");
    assert.equal(p2Miss.steps.find(s => s.step === "4")?.outcome, "miss");
    assert.equal(p2Miss.endRing.outcome, "miss");
    assert.equal(p2Droplet.steps.find(s => s.step === "3")?.outcome, "miss");
    assert.equal(p2Droplet.steps.find(s => s.step === "4")?.outcome, "hit");
    assert.equal(p2Droplet.endRing.outcome, "hit");
});
