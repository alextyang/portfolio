import assert from "node:assert/strict";
import test from "node:test";
import {
    computeGlowAlpha,
    GLOW_SNAP_GAP_MS,
    INNER_GLOW_SIGMA,
    OUTER_GLOW_SIGMA,
    verticalGlowWeight,
// @ts-expect-error Node strip-types requires the source extension; the app uses bundler resolution.
} from "./campfireGlow.ts";

test("campfire glow sigmas stay ordered with tight inner and wider outer spread", () => {
    assert.ok(INNER_GLOW_SIGMA > 1.5 && INNER_GLOW_SIGMA < 3.5);
    assert.ok(OUTER_GLOW_SIGMA > INNER_GLOW_SIGMA * 2);
});

test("vertical glow shaping is strongest around body/base and softer above", () => {
    const top = verticalGlowWeight(0.1);
    const upperTips = verticalGlowWeight(0.3);
    const body = verticalGlowWeight(0.6);
    const base = verticalGlowWeight(0.8);
    assert.ok(base >= body);
    assert.ok(body > upperTips);
    assert.ok(upperTips > top);
    assert.ok(top > 0.2 && base <= 1.0);
});

test("temporal smoothing alpha damps 16 fps frames and snaps on first frame or seek gap", () => {
    assert.equal(computeGlowAlpha(false, 16), 1);
    assert.equal(computeGlowAlpha(true, 0), 1);
    assert.equal(computeGlowAlpha(true, GLOW_SNAP_GAP_MS), 1);

    const alpha16fps = computeGlowAlpha(true, 62.5);
    assert.ok(alpha16fps > 0.1 && alpha16fps < 0.22, `expected damped 16fps alpha, got ${alpha16fps}`);
    assert.ok(computeGlowAlpha(true, 125) > alpha16fps);
});
