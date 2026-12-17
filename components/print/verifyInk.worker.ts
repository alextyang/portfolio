// State assets are immutable and CORS-enabled. Warm the HTTP cache and
// check the content address off-main-thread before a broken response can
// get anywhere near a CSS surface. No work is scheduled by hover or pan.
async function verify(url: string) {
    const digest = /\/([a-f0-9]{64})\.webp$/.exec(url)?.[1];
    if (!digest) return false;
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return false;
    const bytes = await response.arrayBuffer();
    const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(sum, x => x.toString(16).padStart(2, "0")).join("") === digest;
}

self.onmessage = async ({ data: url }: MessageEvent<string>) => {
    const ok = await verify(url).catch(() => false);
    self.postMessage({ url, ok });
};

export {};
