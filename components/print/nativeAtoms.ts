import { inkKey } from "./inkKey";

type Entry = { generation: number; near: boolean; signature?: string };

// CSS is both the responsive image picker and the browser-sized projection
// of the manifest. Never import the full site index into a client bundle.
export function nativeAtoms() {
    if (!document.documentElement.hasAttribute("data-atoms")) return;
    const entries = new Map<HTMLElement, Entry>();
    const events = new AbortController();
    const { signal } = events;
    const reset = (el: HTMLElement) => {
        delete el.dataset.inkReady;
        delete el.dataset.inkMismatch;
        el.style.removeProperty("--live-ink");
    };
    async function check(el: HTMLElement): Promise<void> {
        const item = entries.get(el);
        if (!item || !el.isConnected) return;
        const style = getComputedStyle(el);
        const image = style.getPropertyValue("--ink-image").trim();
        const [width, height, text] = style.getPropertyValue("--ink-box").trim().split(/\s+/);
        const { width: w, height: h } = el.getBoundingClientRect();
        const content = inkKey(el.textContent ?? "");
        const signature = [el.dataset.ink, image, w, h, content].join(" ");
        if (signature === item.signature) return;
        item.signature = signature;
        const token = ++item.generation;
        reset(el);
        const url = /^url\(["']?([^"')]+)["']?\)$/.exec(image)?.[1];
        if (!w || !h || !item.near) { item.signature = undefined; return; }
        // Fractional line-height accumulation differs across layout engines.
        // A full line break or stale copy must never be hidden by older ink.
        if (!url || text !== content || Math.abs(Number(width) - w) > 0.75 ||
            Math.abs(Number(height) - h) > Math.max(1, Math.min(3, h * 0.005))) {
            el.dataset.inkMismatch = "";
            return;
        }
        const ink = new Image();
        ink.src = url;
        try { await ink.decode(); } catch { return; }
        if (token !== item.generation || signal.aborted || !el.isConnected) return;
        const now = el.getBoundingClientRect();
        if (inkKey(el.textContent ?? "") !== content || now.width !== w || now.height !== h ||
            getComputedStyle(el).getPropertyValue("--ink-image").trim() !== image) {
            return check(el);
        }
        const pad = el.matches("ul,ol") ? 32 : 8;
        if (ink.naturalWidth === Math.round((Number(width) + pad) * 2) &&
            ink.naturalHeight === Math.round((Number(height) + 8) * 2)) el.dataset.inkReady = "baked";
    }

    const boxes = new ResizeObserver(changes => {
        for (const { target } of changes) void check(target as HTMLElement);
    });
    const near = new IntersectionObserver(changes => {
        for (const { target, isIntersecting } of changes) {
            const el = target as HTMLElement, item = entries.get(el);
            if (!item) continue;
            item.near = isIntersecting;
            if (isIntersecting) void check(el);
        }
    }, { rootMargin: "100% 0px" });
    function scan() {
        for (const el of entries.keys()) if (!el.isConnected || !el.hasAttribute("data-ink")) {
            entries.get(el)!.generation++;
            reset(el);
            near.unobserve(el);
            boxes.unobserve(el);
            entries.delete(el);
        }
        for (const el of document.querySelectorAll<HTMLElement>("[data-ink]")) {
            if (entries.has(el)) continue;
            entries.set(el, { generation: 0, near: false });
            near.observe(el);
            boxes.observe(el);
        }
    }
    const mutations = new MutationObserver(records => {
        for (const record of records) {
            if (record.attributeName === "data-ink") scan();
            const node = record.target;
            const owner = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-ink]");
            if (owner) void check(owner);
            if (record.type === "childList" && [...record.addedNodes, ...record.removedNodes].some(n =>
                n instanceof Element && (n.matches("[data-ink]") || n.querySelector("[data-ink]")))) return scan();
        }
    });
    mutations.observe(document.body, { childList: true, characterData: true, subtree: true,
        attributes: true, attributeFilter: ["data-ink"] });
    const refresh = () => entries.forEach((_, el) => void check(el));
    window.addEventListener("resize", refresh, { signal });
    document.fonts.addEventListener("loadingdone", refresh, { signal });
    void document.fonts.ready.then(() => { if (!signal.aborted) scan(); });
    return () => {
        events.abort();
        mutations.disconnect();
        near.disconnect();
        boxes.disconnect();
        entries.forEach((_, el) => reset(el));
    };
}
