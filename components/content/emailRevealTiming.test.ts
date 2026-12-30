import assert from "node:assert/strict";
import test from "node:test";
import {
    createEmailRevealState,
    EMAIL_REVEAL_DWELL_MS,
    EMAIL_REVEAL_FIRST_HOLD_MS,
    EMAIL_REVEAL_REPEAT_HOLD_MS,
    enterEmailReveal,
    expireEmailReveal,
    isRowAboveViewport,
    isRowInView,
    leaveEmailReveal,
    nextEmailRevealDelayMs,
    openEmailReveal,
    returnEmailRevealToView,
// @ts-expect-error Node strip-types requires the source extension; the app uses bundler resolution.
} from "./emailRevealTiming.ts";

test("timing constants match dwell, first hold, and repeat hold durations", () => {
    assert.equal(EMAIL_REVEAL_DWELL_MS, 90);
    assert.equal(EMAIL_REVEAL_FIRST_HOLD_MS, 30_000);
    assert.equal(EMAIL_REVEAL_REPEAT_HOLD_MS, 15_000);
});

test("first hover stays open while engaged and counts down 30s after leaving", () => {
    let state = createEmailRevealState();
    assert.equal(state.open, false);
    assert.equal(nextEmailRevealDelayMs(state, 0), null);

    state = openEmailReveal(state);
    assert.equal(state.open, true);
    assert.equal(state.engaged, true);
    assert.equal(state.closeAt, null);
    assert.equal(nextEmailRevealDelayMs(state, 1_000), null);

    state = leaveEmailReveal(state, 2_000);
    assert.equal(state.open, true);
    assert.equal(state.engaged, false);
    assert.equal(state.usedFirstHold, true);
    assert.equal(state.closeAt, 32_000);
    assert.equal(nextEmailRevealDelayMs(state, 2_000), 30_000);

    // Not yet expired before 30s.
    assert.equal(expireEmailReveal(state, 31_999, false), state);

    // Closes cleanly at 30s when in view.
    const closed = expireEmailReveal(state, 32_000, false);
    assert.equal(closed.open, false);
    assert.equal(closed.closeAt, null);
    assert.equal(closed.usedFirstHold, true);
});

test("later hover never shortens remaining time from the first 30s grant", () => {
    let state = openEmailReveal(createEmailRevealState());
    state = leaveEmailReveal(state, 1_000); // closeAt = 31_000 (30s)

    // Re-hover 5s later (25s left) and leave after 1s: 6_000 + 15_000 = 21_000 < 31_000.
    state = enterEmailReveal(state);
    assert.equal(state.engaged, true);
    assert.equal(state.closeAt, 31_000);
    assert.equal(nextEmailRevealDelayMs(state, 5_500), null);

    state = leaveEmailReveal(state, 6_000);
    assert.equal(state.closeAt, 31_000);
    assert.equal(nextEmailRevealDelayMs(state, 6_000), 25_000);
});

test("later hover extends deadline to now + 15s when less than 15s remains", () => {
    let state = openEmailReveal(createEmailRevealState());
    state = leaveEmailReveal(state, 1_000); // closeAt = 31_000

    // Re-hover with 10s left and leave at 22_000 -> closeAt becomes 37_000.
    state = enterEmailReveal(state);
    state = leaveEmailReveal(state, 22_000);
    assert.equal(state.closeAt, 37_000);
    assert.equal(nextEmailRevealDelayMs(state, 22_000), 15_000);
});

test("staying hovered past closeAt keeps the row open and grants 15s after leaving", () => {
    let state = openEmailReveal(createEmailRevealState());
    state = leaveEmailReveal(state, 1_000); // closeAt = 31_000

    state = enterEmailReveal(state);
    assert.equal(expireEmailReveal(state, 40_000, false), state);

    state = leaveEmailReveal(state, 40_000);
    assert.equal(state.open, true);
    assert.equal(state.closeAt, 55_000);
});

test("reopening after closing grants 15s on subsequent leave", () => {
    let state = openEmailReveal(createEmailRevealState());
    state = leaveEmailReveal(state, 1_000);
    state = expireEmailReveal(state, 31_000, false);
    assert.equal(state.open, false);

    state = openEmailReveal(state);
    assert.equal(state.open, true);
    assert.equal(state.engaged, true);

    state = leaveEmailReveal(state, 50_000);
    assert.equal(state.closeAt, 65_000);
    assert.equal(nextEmailRevealDelayMs(state, 50_000), 15_000);
});

test("off-screen row stays open when time expires, then grants 15s once back in view", () => {
    let state = openEmailReveal(createEmailRevealState());
    state = leaveEmailReveal(state, 1_000); // closeAt = 31_000

    // Time expires while scrolled past the row (above viewport).
    state = expireEmailReveal(state, 31_000, true);
    assert.equal(state.open, true);
    assert.equal(state.waitingForView, true);
    assert.equal(state.closeAt, null);
    assert.equal(nextEmailRevealDelayMs(state, 60_000), null);

    // Scrolling back into view at 90_000 grants 15s more.
    state = returnEmailRevealToView(state, 90_000);
    assert.equal(state.open, true);
    assert.equal(state.waitingForView, false);
    assert.equal(state.closeAt, 105_000);
    assert.equal(nextEmailRevealDelayMs(state, 90_000), 15_000);

    // If scrolled back down before 105_000, it defers again instead of shifting content.
    state = expireEmailReveal(state, 105_000, true);
    assert.equal(state.open, true);
    assert.equal(state.waitingForView, true);

    // Back in view and left in view -> closes after 15s.
    state = returnEmailRevealToView(state, 120_000);
    state = expireEmailReveal(state, 135_000, false);
    assert.equal(state.open, false);
});

test("viewport helpers classify above-viewport and in-view row rects", () => {
    assert.equal(isRowAboveViewport({ top: -40, bottom: -4 }), true);
    assert.equal(isRowAboveViewport({ top: -10, bottom: 26 }), true);
    assert.equal(isRowAboveViewport({ top: 0, bottom: 36 }), false);
    assert.equal(isRowAboveViewport({ top: 200, bottom: 236 }), false);

    assert.equal(isRowInView({ top: -1, bottom: 35 }, 900), false);
    assert.equal(isRowInView({ top: 0, bottom: 36 }, 900), true);
    assert.equal(isRowInView({ top: 864, bottom: 900 }, 900), true);
    assert.equal(isRowInView({ top: 880, bottom: 916 }, 900), false);
    assert.equal(isRowInView({ top: 0, bottom: 36 }, 24), true);
});
