// No interaction handlers. Validate alternate surfaces while their owner
// approaches the viewport; CSS chooses between them from that point on.
export function imageURL(value: string) {
    return /^url\(["']?([^"')]+)["']?\)$/.exec(value)?.[1];
}

let worker: Worker | undefined;
const pending = new Map<string, (ok: boolean) => void>();
const checked = new Map<string, Promise<boolean>>();

export function verified(url: string) {
    const known = checked.get(url);
    if (known) return known;
    const check = new Promise<boolean>(resolve => {
        try {
            if (!worker) {
                worker = new Worker(new URL("./verifyInk.worker.ts", import.meta.url));
                worker.onmessage = ({ data: { url, ok } }) => {
                    pending.get(url)?.(ok);
                    pending.delete(url);
                    if (!ok) checked.delete(url);
                };
                worker.onerror = () => {
                    for (const done of pending.values()) done(false);
                    pending.clear();
                    checked.clear();
                    worker?.terminate();
                    worker = undefined;
                };
            }
            worker.postMessage(url);
            pending.set(url, resolve);
        } catch { resolve(false); }
    });
    checked.set(url, check);
    return check;
}

export async function matchesImage(value: string, width: number, height: number) {
    const url = imageURL(value);
    if (!url || width <= 0 || height <= 0 || !await verified(url)) return false;
    const image = new Image();
    image.src = url;
    try { await image.decode(); } catch { return false; }
    return image.naturalWidth === width && image.naturalHeight === height;
}

export function clearStates(element: HTMLElement) {
    delete element.dataset.over;
    delete element.dataset.focus;
    for (const line of element.querySelectorAll("[data-ink-line]")) line.remove();
}

export const actions = "[data-ink-action], .mantine-SegmentedControl-label, .case-carousel, .ink-phrases";

export function prepareStates(el: HTMLElement, width: number, height: number, current: () => boolean) {
    const style = getComputedStyle(el);
    const hover = style.getPropertyValue("--ink-over").trim();
    const focus = style.getPropertyValue("--ink-focus").trim();
    const lines = style.getPropertyValue("--ink-lines").trim();
    if (hover) {
        const ready = matchesImage(hover, width, height);
        void ready.then(ok => { if (ok && current()) el.dataset.over = ""; });
        void (focus ? matchesImage(focus, width, height) : ready).then(ok => {
            if (ok && current()) el.dataset.focus = "";
        });
    }
    if (!lines) return;

    // The element's own text already carries the link. Add only small
    // transparent line patches. Absolute children do not affect wrapping,
    // accessible names, selection, or the hash used to reject stale ink.
    const links = el.querySelectorAll<HTMLElement>("a, .cursor-pointer");
    for (const fragment of lines.split(",")) {
        const [index, line, w, h, over, focus] = fragment.trim().split(/\s+/);
        const link = links[Number(index)];
        if (!link) continue;
        const rect = [...link.getClientRects()].filter(r => r.width && r.height)[Number(line)];
        if (!rect || Math.abs(rect.width - Number(w)) > .75 || Math.abs(rect.height - Number(h)) > 1) continue;
        const check = (value: string) => matchesImage(value, Math.round((Number(w) + 8) * 2), Math.round((Number(h) + 8) * 2));
        void Promise.all([check(over), focus ? check(focus) : true]).then(valid => {
            if (!current() || !valid.every(Boolean) || !link.isConnected) return;
            const patch = document.createElement("span");
            patch.dataset.inkLine = line;
            patch.setAttribute("aria-hidden", "true");
            patch.style.setProperty("--ink-over", over);
            if (focus) patch.style.setProperty("--ink-focus", focus);
            link.append(patch);
            const parent = patch.offsetParent;
            if (!parent) return patch.remove();
            const origin = parent.getBoundingClientRect();
            const now = [...link.getClientRects()].filter(r => r.width && r.height)[Number(line)];
            if (!now || Math.abs(now.width - rect.width) > .75) return patch.remove();
            Object.assign(patch.style, {
                left: now.x - origin.x - parent.clientLeft - 4 + "px",
                top: now.y - origin.y - parent.clientTop - 4 + "px",
                width: now.width + 8 + "px", height: now.height + 8 + "px",
            });
        });
    }
}
