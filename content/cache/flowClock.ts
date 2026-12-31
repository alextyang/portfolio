// Shared timing only: FlowAnimator owns every start, pause and resume.
export type FlowClock = { run: number; startedAt: number; pausedAt: number; playing: boolean; paused: boolean };
export const flowClocks = new WeakMap<HTMLElement, FlowClock>();
const listeners = new Set<() => void>();
export function notifyFlowClock() { for (const listener of listeners) listener(); }
export function subscribeFlowClock(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
