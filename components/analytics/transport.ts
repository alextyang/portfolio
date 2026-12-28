// Collection transport with injectable I/O for deterministic node:test checks.
export const BUFFER_BYTES = 8_000_000;
export const BUFFER_EVENTS = 4000;
export const RETRY_MS = 12_000;
const KEEPALIVE_BYTES = 60_000;
type Endpoint = "send" | "record";
type Request = { endpoint: Endpoint; body: string; events: number; memory: number; bytes: number; attempts: number; urgent: boolean; order: number };
type Options = {
    base: string;
    fetch: typeof fetch;
    enabled: () => boolean;
    hidden: () => boolean;
    cache: () => string;
    saveCache: (cache: string) => void;
    schedule: (callback: () => void, milliseconds: number) => () => void;
    onFatal: () => void;
    onDrop: () => void;
    onSuccess: () => void;
};

export function createTransport(options: Options) {
    let stopped = false, succeeded = false, startupAttempts = 0, nextOrder = 0, startupBlocked = false;
    let queue: Request[] = [];
    const active = new Set<Request>();
    let retry: Request | null = null;
    let cancelRetry: (() => void) | undefined;
    let keepaliveBytes = 0;
    const pending = () => [...active, ...queue, ...(retry ? [retry] : [])];
    const stats = () => {
        const requests = pending();
        return { bytes: requests.reduce((n, item) => n + item.memory, 0), events: requests.reduce((n, item) => n + item.events, 0), waiting: retry !== null, keepaliveBytes };
    };
    function stop() {
        stopped = true; queue = []; cancelRetry?.(); cancelRetry = undefined; retry = null;
    }
    function fatal() { stop(); options.onFatal(); }
    function dropRecordings() {
        queue = queue.filter(item => item.endpoint !== "record");
        options.onDrop();
    }
    function drain() {
        if (stopped || startupBlocked || retry || active.size || !options.enabled()) return;
        const item = queue.shift();
        if (item) void execute(item);
    }
    function failed(item: Request, transient: boolean, hidden: boolean) {
        if (stopped || startupBlocked || !options.enabled()) return;
        if (!transient) { fatal(); return; }
        if (item.attempts >= 3 || (!succeeded && startupAttempts >= 3)) {
            // A browser rejecting a lifecycle fetch (including its keepalive
            // quota) must not turn off a previously working visit.
            if (hidden) {
                if (!succeeded) { startupBlocked = true; queue = []; }
                dropRecordings(); drain();
            }
            else fatal();
            return;
        }
        // Put failed lifecycle sends back into original dispatch order. Regular
        // sends remain serial; a waiting retry is always ahead of new work.
        queue.push(item);
        if (retry) { queue.push(retry); cancelRetry?.(); }
        queue.sort((a, b) => a.order - b.order);
        retry = queue.shift()!;
        cancelRetry = options.schedule(() => {
            const next = retry; retry = null; cancelRetry = undefined;
            if (next && !stopped) {
                queue.unshift(next); drain();
            }
        }, RETRY_MS);
    }
    async function execute(item: Request) {
        if (stopped || startupBlocked || !options.enabled()) return;
        if (!succeeded && startupAttempts >= 3) {
            // An ad blocker gets at most three fetch calls for the entire load.
            // Hidden failures leave the visit alive, but cannot spend more calls.
            if (!options.hidden()) fatal();
            else { queue = []; dropRecordings(); }
            return;
        }
        if (item.endpoint === "record" && !options.cache()) { drain(); return; }
        item.attempts++; startupAttempts++;
        active.add(item);
        const hidden = item.urgent || options.hidden();
        const keepalive = item.bytes + keepaliveBytes <= KEEPALIVE_BYTES;
        if (keepalive) keepaliveBytes += item.bytes;
        let transient = true, failure = false;
        try {
            const response = await options.fetch(options.base + item.endpoint, {
                method: "POST", credentials: "omit", keepalive,
                headers: { "Content-Type": "application/json", ...(options.cache() ? { "x-umami-cache": options.cache() } : {}) }, body: item.body,
            });
            if (!response.ok) {
                failure = true; transient = response.status === 429 || response.status >= 500;
            } else {
                if (item.endpoint === "send") {
                    const result = await response.json();
                    if (typeof result.cache === "string" && !stopped && options.enabled()) options.saveCache(result.cache);
                }
                succeeded = true; startupBlocked = false;
            }
        } catch { failure = true; }
        finally {
            active.delete(item);
            if (keepalive) keepaliveBytes -= item.bytes;
        }
        if (stopped || startupBlocked || !options.enabled()) return;
        if (failure) failed(item, transient, hidden || options.hidden());
        else options.onSuccess();
        drain();
    }
    function enqueue(endpoint: Endpoint, body: string, events = 1, urgent = false): boolean {
        if (stopped || startupBlocked || !options.enabled()) return false;
        const item: Request = { endpoint, body, events, memory: body.length * 2, bytes: new TextEncoder().encode(body).length, attempts: 0, urgent, order: nextOrder++ };
        let current = stats();
        if (current.bytes + item.memory > BUFFER_BYTES || current.events + events > BUFFER_EVENTS) {
            dropRecordings(); current = stats();
            // Never admit a partial replay batch after dropping its prefix.
            if (endpoint === "record" || current.bytes + item.memory > BUFFER_BYTES || current.events + events > BUFFER_EVENTS) return false;
        }
        // Final read/heatmap sends must invoke fetch inside pagehide itself.
        // Keepalive admission is shared with all ordinary and lifecycle calls.
        // Do not jump ahead of a request already waiting for its retry.
        if (urgent && !retry && options.cache() && (succeeded || startupAttempts < 3)) void execute(item);
        else { queue.push(item); drain(); }
        return true;
    }
    return { enqueue, stats, dropRecordings, stop };
}
