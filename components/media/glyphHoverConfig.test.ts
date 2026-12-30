import assert from "node:assert/strict";
import test from "node:test";
import {
    GLYPH_HOVER_FINE_CELL_SIZE,
    GLYPH_HOVER_REDDIT_STEPS,
    glyphHoverProgress,
// @ts-expect-error Node strip-types requires the source extension; the app uses bundler resolution.
} from "./glyphHoverConfig.ts";

test("GLYPH_HOVER_FINE_CELL_SIZE matches the 4-screen-px fine stop at 2x", () => {
    assert.equal(GLYPH_HOVER_FINE_CELL_SIZE, 6);
});

test("GLYPH_HOVER_REDDIT_STEPS steps down cleanly from 16 to a 3x-aligned fine size above 6", () => {
    const steps = [
        GLYPH_HOVER_REDDIT_STEPS.mediumCellSize,
        GLYPH_HOVER_REDDIT_STEPS.mediumFineCellSize,
        GLYPH_HOVER_REDDIT_STEPS.hoveredCellSize,
    ];
    for (let i = 0; i < steps.length; i++) {
        assert.ok(steps[i] < 16 && steps[i] > GLYPH_HOVER_FINE_CELL_SIZE);
        if (i > 0) {
            assert.ok(steps[i] < steps[i - 1]);
        }
    }
    assert.equal(GLYPH_HOVER_REDDIT_STEPS.hoveredCellSize % 3, 0);
});

test("glyphHoverProgress preserves Center Centre timing verbatim when showGlyphOnHover is false", () => {
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        assert.equal(
            glyphHoverProgress(p, false, 0.6),
            2.4 * (0.4 * p + 0.6 * p * p * p),
        );
    }
});

test("glyphHoverProgress eases smoothly and completes phase 3 right at progress = 1 when showGlyphOnHover is true", () => {
    const stagger = 0.6;
    const expectedEnd = 0.8 + stagger + (1 - stagger) * 0.25; // 1.5
    assert.equal(glyphHoverProgress(0, true, stagger), 0);
    assert.ok(Math.abs(glyphHoverProgress(1, true, stagger) - expectedEnd) < 1e-12);

    let prev = -1;
    for (let i = 0; i <= 20; i++) {
        const v = glyphHoverProgress(i / 20, true, stagger);
        assert.ok(v > prev, `expected strictly increasing curve at step ${i}`);
        prev = v;
    }

    // Eased end: final 10% step moves less than middle 10% step (no abrupt slam into end)
    const midDelta = glyphHoverProgress(0.55, true, stagger) - glyphHoverProgress(0.45, true, stagger);
    const endDelta = glyphHoverProgress(1.0, true, stagger) - glyphHoverProgress(0.9, true, stagger);
    assert.ok(endDelta < midDelta * 0.5, `expected eased end (${endDelta}) < half mid speed (${midDelta})`);
});
