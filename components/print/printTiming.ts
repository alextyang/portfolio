// Opt-in User Timing entries for the production benchmark. Never include
// network, decoder or worker waits in a synchronous main-thread measurement.
const enabled = typeof location !== "undefined" && new URLSearchParams(location.search).get("stats") === "1";
export function timed<T extends unknown[]>(stage: string, work: (...args: T) => void) {
    if (!enabled) return work;
    return (...args: T) => {
        const start = performance.now();
        try { work(...args); }
        finally { performance.measure("print:" + stage, { start }); }
    };
}
