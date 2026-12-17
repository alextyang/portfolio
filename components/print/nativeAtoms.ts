import { timed } from "./printTiming";
import { inkKey } from "./inkKey";
import { actions, clearStates, imageURL, prepareStates, verified } from "./nativeStates";

// The vertical marquee rotates a horizontal print through a quarter turn.
function size(el: HTMLElement) {
    const box = el.getBoundingClientRect();
    return el.parentElement?.matches(".edge-label") ? { width: box.height, height: box.width } : box;
}

type Entry = { generation: number; near: boolean; signature?: string };

// Overlap the cold verification worker and first requests with hydration.
// No proof is replaced here. The normal geometry and decode gates still run.
if (typeof document !== "undefined" && document.documentElement.hasAttribute("data-atoms")) {
    const warm = new IntersectionObserver(records => {
        for (const { target, isIntersecting } of records) {
            if (!isIntersecting) continue;
            const url = imageURL(getComputedStyle(target).getPropertyValue("--ink-image").trim());
            if (url) void verified(url);
        }
        warm.disconnect();
    });
    for (const el of document.querySelectorAll("[data-ink]")) warm.observe(el);
}

// CSS is both the responsive image picker and the browser-sized projection
// of the manifest. Never import the full site index into a client bundle.
export function nativeAtoms() {
    if (!document.documentElement.hasAttribute("data-atoms")) return;
    const entries = new Map<HTMLElement, Entry>();
    const events = new AbortController();
    const { signal } = events;
    const reset = (el: HTMLElement) => {
        clearStates(el);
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
        const { width: w, height: h } = size(el);
        const content = inkKey(el.textContent ?? "");
        const signature = [el.dataset.ink, image, w, h, content].join(" ");
        if (signature === item.signature) return;
        item.signature = signature;
        const token = ++item.generation;
        reset(el);
        const url = imageURL(image);
        if (!w || !h || !item.near) { item.signature = undefined; return; }
        const mismatch = () => {
            // Never turn an interaction into a live print job.
            if (token === item.generation && !signal.aborted && el.isConnected &&
                !el.closest(actions) && !el.querySelector("a, .cursor-pointer")) el.dataset.inkMismatch = "";
        };
        // Fractional line-height accumulation differs across layout engines.
        // A full line break or stale copy must never be hidden by older ink.
        if (!url || text !== "k" + content || Math.abs(Number(width) - w) > 0.75 ||
            Math.abs(Number(height) - h) > Math.max(1, Math.min(3, h * 0.005))) {
            return mismatch();
        }
        if (!await verified(url)) return mismatch();
        if (token !== item.generation || signal.aborted || !el.isConnected) return;
        const ink = new Image();
        ink.src = url;
        try { await ink.decode(); } catch { return mismatch(); }
        if (token !== item.generation || signal.aborted || !el.isConnected) return;
        const now = size(el);
        if (inkKey(el.textContent ?? "") !== content || now.width !== w || now.height !== h ||
            getComputedStyle(el).getPropertyValue("--ink-image").trim() !== image) {
            return check(el);
        }
        const pad = el.matches("ul,ol") ? 32 : 8;
        if (ink.naturalWidth === Math.round((Number(width) + pad) * 2) &&
            ink.naturalHeight === Math.round((Number(height) + 8) * 2)) {
            el.dataset.inkReady = "baked";
            prepareStates(el, ink.naturalWidth, ink.naturalHeight,
                () => token === item.generation && !signal.aborted && el.isConnected);
        } else mismatch();
    }

    const boxes = new ResizeObserver(timed("atom-resize", (changes: ResizeObserverEntry[]) => {
        for (const { target } of changes) {
            const el = target as HTMLElement;
            const item = entries.get(el);
            if (item?.near || item?.signature) void check(el);
        }
    }));
    const groups = new Map<Element, boolean>();
    const near = new IntersectionObserver(timed("atom-entry", (changes: IntersectionObserverEntry[]) => {
        for (const { target, isIntersecting } of changes) {
            if (target.matches(".case-carousel")) {
                // A short first slide clips parked successors. Warm all of
                // them as one unit, not when an edge strip is clicked.
                groups.set(target, isIntersecting);
                if (isIntersecting) for (const el of target.querySelectorAll<HTMLElement>("[data-ink]")) {
                    const item = entries.get(el);
                    if (item) { item.near = true; void check(el); }
                }
                continue;
            }
            const el = target as HTMLElement, item = entries.get(el);
            if (!item) continue;
            item.near = isIntersecting;
            if (isIntersecting) void check(el);
        }
    }), { rootMargin: "100% 0px" });
    function scan() {
        for (const group of groups.keys()) if (!group.isConnected) {
            near.unobserve(group);
            groups.delete(group);
        }
        for (const el of entries.keys()) if (!el.isConnected || !el.hasAttribute("data-ink")) {
            entries.get(el)!.generation++;
            reset(el);
            near.unobserve(el);
            boxes.unobserve(el);
            entries.delete(el);
        }
        for (const el of document.querySelectorAll<HTMLElement>("[data-ink]")) {
            if (entries.has(el)) continue;
            const group = el.closest(".case-carousel");
            const warm = !!group && groups.get(group) === true;
            entries.set(el, { generation: 0, near: warm });
            if (warm) void check(el);
            if (group && !groups.has(group)) groups.set(group, false);
            near.observe(group ?? el);
            boxes.observe(el);
        }
    }
    const mutations = new MutationObserver(timed("atom-changes", (records: MutationRecord[]) => {
        for (const record of records) {
            if (record.attributeName === "data-ink") scan();
            const node = record.target;
            const owner = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-ink]");
            if (owner) void check(owner);
            if (record.type === "childList" && [...record.addedNodes, ...record.removedNodes].some(n =>
                n instanceof Element && (n.matches("[data-ink]") || n.querySelector("[data-ink]")))) return scan();
        }
    }));
    mutations.observe(document.body, { childList: true, characterData: true, subtree: true,
        attributes: true, attributeFilter: ["data-ink"] });
    const refresh = () => entries.forEach((item, el) => { if (item.near || item.signature) void check(el); });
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
