import assert from "node:assert/strict";
import test from "node:test";
import type * as Schedule from "./flowSchedule";
const { FLOW_SCHEDULES, flowFrame, flowDirty, flowEase, PILL_FADE_MS, ARRIVAL_RING_MS, END_RING_MS, INSTANT_STEP_MS, flowLayoutChange, flowPrintInterval, flowPrintDeadline } =
    await import(new URL("./flowSchedule.ts", import.meta.url).href) as typeof Schedule;

for (const schedule of Object.values(FLOW_SCHEDULES)) for (const run of schedule.runs) {
    const geometry: Schedule.FlowGeometry = {
        steps: Object.fromEntries(schedule.allSteps.map((id, i) => [id, {
            rects: [{ x: 20 + i * 30, y: 20, width: 20, height: 15 }],
            from: [10, 50], to: [200, 50], check: id === "2" || id === "3" || id === "4",
        }])),
        targets: Object.fromEntries([...run.arrivals.map(a => a.target), run.endRing.target, run.wait?.target ?? ""].map(id => [id, { x: 30, y: 100, width: 120, height: 50 }])),
        track: { x: 10, y: 5, width: 100, height: 3 },
    };
    test(`${schedule.id}/${run.id}: reached pills, packets, rings, waiting and idle frames`, () => {
        for (const step of run.steps.filter(s => !s.save)) {
            const before = flowFrame(run, step.startMs - 1, geometry);
            assert.ok(!before.some(mark => mark.key === `step:${step.step}:0`));
            const middle = flowFrame(run, step.startMs + PILL_FADE_MS / 2, geometry);
            assert.equal(middle.find(mark => mark.key === `step:${step.step}:0`)?.alpha, .5);
            assert.equal(middle.some(mark => mark.key === `dot:${step.step}`), !(geometry.steps[step.step].check && step.durationMs === INSTANT_STEP_MS));
        }
        const stableAt = Math.max(run.activeEndMs + END_RING_MS, ...run.arrivals.map(a => a.atMs + ARRIVAL_RING_MS));
        const hold = flowFrame(run, stableAt + 1, geometry);
        assert.ok(!hold.some(mark => mark.kind === "dot" || mark.key.startsWith("arrival:")));
        assert.equal(hold.find(mark => mark.key === "end")?.alpha, 1);
        assert.deepEqual(flowDirty(hold.filter(m => m.key !== "track"), flowFrame(run, run.holdEndMs, geometry).filter(m => m.key !== "track"), 500, 500), []);
        assert.equal(flowFrame(run, run.totalMs / 2, geometry).find(m => m.key === "track")?.rect.width, 50);
        assert.deepEqual(flowDirty(flowFrame(run, run.totalMs, geometry), flowFrame(run, run.totalMs + 100, geometry), 500, 500), []);
        if (run.wait) {
            const middle = flowFrame(run, run.wait.startMs + run.wait.durationMs / 2, geometry);
            assert.equal(middle.find(mark => mark.key === "wait")?.rect.width, 54);
        }
    });
}
test("dirty patches cover departed marks and land on raster pixels", () => {
    const before: Schedule.FlowMark[] = [{ key: "dot", kind: "dot", alpha: 1, rect: { x: 10.13, y: 20.2, width: 12, height: 12 } }];
    const after: Schedule.FlowMark[] = [{ ...before[0], rect: { ...before[0].rect, x: 55.27 } }];
    const dirty = flowDirty(before, after, 100, 100);
    for (const mark of [...before, ...after]) assert.ok(dirty.some(r => r.x <= mark.rect.x && r.x + r.width >= mark.rect.x + mark.rect.width && r.y <= mark.rect.y && r.y + r.height >= mark.rect.y + mark.rect.height));
    for (const r of dirty) for (const n of Object.values(r)) assert.equal(n * 2, Math.round(n * 2));
    assert.deepEqual(flowDirty(after, after, 100, 100), []);
    assert.ok(flowDirty(after, [], 100, 100).length);
});
test("packet easing is continuous and monotone with exact endpoints", () => {
    assert.ok(flowEase(0) < .00001);
    assert.ok(flowEase(1) > .99999);
    for (let i = 1; i <= 100; i++) assert.ok(flowEase(i / 100) >= flowEase((i - 1) / 100));
});

test("same-size scans and resize notifications preserve captures; content and dimensions invalidate", () => {
    const layout = { width: 500, height: 320, text: "Chart" };
    assert.equal(flowLayoutChange(layout, { ...layout }), "move");
    assert.equal(flowLayoutChange(layout, { ...layout, text: "Edited chart" }), "capture");
    assert.equal(flowLayoutChange(layout, { ...layout, width: 320 }), "resize");
});
test("print deadlines sustain 60 or 30 fps on jittered refreshes and cap fast displays", () => {
    for (const hz of [60, 120]) for (const cost of [1, 4]) {
        const interval = flowPrintInterval(cost, false);
        let deadline = -Infinity, frames = 0;
        for (let i = 0; i < hz * 10; i++) {
            const now = i * 1000 / hz + (i % 3) * .2;
            const next = flowPrintDeadline(now, deadline, interval);
            if (next !== undefined) { frames++; deadline = next; }
        }
        assert.ok(Math.abs(frames / 10 - (cost < 3 ? 60 : 30)) < 1, `${hz}Hz / ${cost}ms: ${frames}`);
    }
    assert.equal(flowPrintInterval(1, true), 1000 / 30);
});
test("hold track changes repaint only its advancing edge", () => {
    const mark: Schedule.FlowMark = { key: "track", kind: "bar", alpha: 1, rect: { x: 20, y: 10, width: 100, height: 3 } };
    const dirty = flowDirty([mark], [{ ...mark, rect: { ...mark.rect, width: 101 } }], 500, 500);
    assert.equal(dirty.length, 1);
    assert.equal(dirty[0].width, 17);
});
