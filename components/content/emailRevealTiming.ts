export const EMAIL_REVEAL_DWELL_MS = 90;
export const EMAIL_REVEAL_FIRST_HOLD_MS = 30_000;
export const EMAIL_REVEAL_REPEAT_HOLD_MS = 15_000;

export interface EmailRevealState {
    open: boolean;
    engaged: boolean;
    usedFirstHold: boolean;
    closeAt: number | null;
    waitingForView: boolean;
}

export function createEmailRevealState(): EmailRevealState {
    return {
        open: false,
        engaged: false,
        usedFirstHold: false,
        closeAt: null,
        waitingForView: false,
    };
}

export function openEmailReveal(state: EmailRevealState): EmailRevealState {
    if (state.open && state.engaged && !state.waitingForView) return state;
    return {
        ...state,
        open: true,
        engaged: true,
        waitingForView: false,
    };
}

export function enterEmailReveal(state: EmailRevealState): EmailRevealState {
    if (!state.open) return state;
    if (state.engaged && !state.waitingForView) return state;
    return {
        ...state,
        engaged: true,
        waitingForView: false,
    };
}

export function leaveEmailReveal(state: EmailRevealState, now: number): EmailRevealState {
    if (!state.open) return state;
    const holdMs = state.usedFirstHold
        ? EMAIL_REVEAL_REPEAT_HOLD_MS
        : EMAIL_REVEAL_FIRST_HOLD_MS;
    const candidate = now + holdMs;
    const nextCloseAt = state.closeAt === null ? candidate : Math.max(state.closeAt, candidate);
    return {
        ...state,
        engaged: false,
        usedFirstHold: true,
        closeAt: nextCloseAt,
        waitingForView: false,
    };
}

export function expireEmailReveal(
    state: EmailRevealState,
    now: number,
    aboveViewport: boolean,
): EmailRevealState {
    if (!state.open || state.engaged || state.closeAt === null || now < state.closeAt) {
        return state;
    }
    if (aboveViewport) {
        return {
            ...state,
            closeAt: null,
            waitingForView: true,
        };
    }
    return {
        ...state,
        open: false,
        closeAt: null,
        waitingForView: false,
    };
}

export function returnEmailRevealToView(state: EmailRevealState, now: number): EmailRevealState {
    if (!state.open || !state.waitingForView) return state;
    if (state.engaged) {
        return {
            ...state,
            waitingForView: false,
        };
    }
    const candidate = now + EMAIL_REVEAL_REPEAT_HOLD_MS;
    const nextCloseAt = state.closeAt === null ? candidate : Math.max(state.closeAt, candidate);
    return {
        ...state,
        waitingForView: false,
        closeAt: nextCloseAt,
    };
}

export function nextEmailRevealDelayMs(state: EmailRevealState, now: number): number | null {
    if (!state.open || state.engaged || state.closeAt === null) return null;
    return Math.max(0, state.closeAt - now);
}

export function isRowAboveViewport(rect: { top: number; bottom: number }): boolean {
    return rect.top < 0;
}

export function isRowInView(
    rect: { top: number; bottom: number },
    viewportHeight: number,
): boolean {
    if (viewportHeight <= 0) return false;
    return rect.top >= 0 && rect.top < viewportHeight &&
        (rect.bottom <= viewportHeight || rect.bottom - rect.top > viewportHeight);
}
