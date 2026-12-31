// Pure transformations shared by the sender and its node:test checks.
export const WEBSITE = "033ebf5f-a8ae-4acb-8698-36b0bda6868d";
export const COLLECTOR = "https://visits.alexya.ng/api/";
export const REF_LIFETIME = 90 * 86400_000;
export const HOSTS = new Set(["alexya.ng", "www.alexya.ng", "alex.garden", "www.alex.garden"]);

export function canCollect(hostname: string, browser: { webdriver?: boolean }, disabled: boolean): boolean {
    return HOSTS.has(hostname) && browser.webdriver !== true && !disabled;
}

export function normalizeRef(value: string | null): string {
    return (value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
}

export function isReferralCode(value: string): boolean {
    return /^(alexya\.ng|alex\.garden)\/(portfolio|Portfolio)\/[A-Za-z0-9]{1,2}$/.test(value);
}

export function pathReferral(hostname: string, pathname: string): string {
    const code = hostname.replace(/^www\./, "") + pathname.replace(/\/$/, "");
    return isReferralCode(code) ? code : "";
}

export function currentRef(hostname: string, pathname: string, search: string): string {
    return pathReferral(hostname, pathname) || normalizeRef(new URLSearchParams(search).get("ref"));
}

export function referralPayload(application: string, human = false) {
    return { tag: application || undefined,
        data: { ...(application ? { application } : {}), ...(human ? { human: "yes" } : {}) } };
}

export function normalizePath(value: string): string {
    const path = new URL(value, "https://alexya.ng").pathname;
    return /^\/(portfolio|Portfolio)(\/[A-Za-z0-9]{1,2})?\/?$/.test(path) ? "/portfolio" : path;
}

export function normalizeUrl(value: string): string {
    const url = new URL(value, "https://alexya.ng");
    const query = new URLSearchParams();
    for (const key of ["p", "ref"]) {
        const value = url.searchParams.get(key);
        if (value !== null) {
            const normalized = key === "ref" ? normalizeRef(value) : value;
            if (key !== "ref" || normalized) query.set(key, normalized);
        }
    }
    const path = normalizePath(url.pathname);
    return path + (query.size ? `?${query}` : "");
}

export function rememberedRef(raw: string | null, now: number): string {
    try {
        const saved = JSON.parse(raw ?? "null");
        return saved && typeof saved.date === "number" && now >= saved.date && now - saved.date < REF_LIFETIME
            && typeof saved.ref === "string" ? (isReferralCode(saved.ref) ? saved.ref : normalizeRef(saved.ref)) : "";
    } catch { return ""; }
}

export type ReplayNode = {
    id: number; type: number; tagName?: string; attributes?: Record<string, string | number | boolean | null | Record<string, unknown>>;
    childNodes?: ReplayNode[]; textContent?: string;
};
export type ReplayEvent = { type: number | string; timestamp: number; data: Record<string, unknown> };

// data-print controls responsive layout and font metrics, so keep it. Only the
// rendering machinery is removed; data-replay restores native painting in CSS.
const renderAttribute = /^(data-(?:fitted|atoms(?:-.*)?|ink-ready|ink-sampling|ink-instant|flow-paused|print-flow-source|genre-print-ready|genre-print-mode|print-gl|vt-preparing|live-(?:ink|frame|frame-ready|border-hidden|svg-ready|rail-ready|flip-ready|flow-ready)))$/;
const overlayAttribute = /^(data-(?:page-print-overlay|glyph-canvas|print-(?:flow|defs|plate|still|movie|movie-ink|movie-paper|halftone-.+)))$/;
const renderStyle = /^(?:--(?:colour|live-ink|live-frame|figure-proof|fitted|ink-image|paper-x|paper-y|ink-left|ink-top))$/;
function cleanStyle(value: unknown): unknown {
    if (value && typeof value === "object") {
        return Object.fromEntries(Object.entries(value).filter(([key]) => !renderStyle.test(key)));
    }
    if (typeof value !== "string") return value;
    const declarations: string[] = [];
    let start = 0, depth = 0, quote = "";
    for (let index = 0; index <= value.length; index++) {
        const char = value[index];
        if (quote) { if (char === quote && value[index - 1] !== "\\") quote = ""; }
        else if (char === '"' || char === "'") quote = char;
        else if (char === "(") depth++;
        else if (char === ")") depth--;
        if (index === value.length || (char === ";" && !depth && !quote)) {
            const declaration = value.slice(start, index).trim();
            if (declaration && !renderStyle.test(declaration.split(":", 1)[0].trim())) declarations.push(declaration);
            start = index + 1;
        }
    }
    return declarations.join("; ");
}
export function cleanAttributes(attributes: NonNullable<ReplayNode["attributes"]>) {
    return Object.fromEntries(Object.entries(attributes).filter(([key]) => !renderAttribute.test(key)).map(([key, value]) => [key, key === "style" ? cleanStyle(value) : value]).filter(([key, value]) => !(key === "style" && value && typeof value === "object" && Object.keys(value).length === 0))) as NonNullable<ReplayNode["attributes"]>;
}

export function trackingOff(search: string, cookie: string, stored: boolean, choice?: boolean): boolean {
    if (choice !== undefined) return choice;
    const params = new URLSearchParams(search);
    const track = params.get("track"), dev = params.get("dev");
    if (track === "on") return false;
    if (track === "off") return true;
    if (dev === "off") return false;
    return dev === "on" || stored || /(?:^|;\s*)dev-panel=1(?:;|$)/.test(cookie);
}

function absoluteUrl(value: string, base: string) {
    try { return new URL(value, base).href; } catch { return value; }
}
function absoluteStyle(value: unknown, base: string): unknown {
    if (typeof value === "string") return value.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,
        (_match, double, single, bare) => `url("${absoluteUrl((double ?? single ?? bare).trim(), base).replace(/"/g, "%22")}")`);
    if (Array.isArray(value)) return value.map(item => absoluteStyle(item, base));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, absoluteStyle(item, base)]));
    return value;
}
function absoluteSrcset(value: string, base: string): string {
    // Follow srcset's URL-token/descriptor split; commas inside data URLs are
    // part of the URL, while trailing commas end descriptorless candidates.
    const result: string[] = [];
    let remaining = value.trim();
    while (remaining) {
        remaining = remaining.replace(/^[,\s]+/, "");
        if (!remaining) break;
        const token = remaining.match(/^\S+/)![0];
        remaining = remaining.slice(token.length);
        if (token.endsWith(",")) { result.push(absoluteUrl(token.replace(/,+$/, ""), base)); continue; }
        const end = remaining.indexOf(",");
        const descriptor = (end < 0 ? remaining : remaining.slice(0, end)).trim();
        result.push(absoluteUrl(token, base) + (descriptor ? " " + descriptor : ""));
        remaining = end < 0 ? "" : remaining.slice(end + 1);
    }
    return result.join(", ");
}

export function sanitizeReplay(event: ReplayEvent, blocked: Set<number>, sources = new Map<number, string>(), origin = "https://alexya.ng", omitted = new Set<number>(), nextKeptSibling?: (id: number) => number | null): ReplayEvent | null {
    function restoreSource(id: number, attributes: NonNullable<ReplayNode["attributes"]>) {
        if (typeof attributes["data-figure-src"] === "string") {
            sources.set(id, new URL(attributes["data-figure-src"], origin).href);
        }
        if (sources.has(id) && ("src" in attributes || "data-figure-src" in attributes)) {
            attributes.src = sources.get(id)!;
            // Native image must replace the live printer's transparent spacer.
            attributes["data-print-figure"] = null;
            attributes["data-figure-proof"] = null;
        }
        for (const [key, value] of Object.entries(attributes)) {
            if (typeof value === "string" && ["src", "href", "poster", "xlink:href"].includes(key)) attributes[key] = absoluteUrl(value, origin);
            else if (typeof value === "string" && key === "srcset") attributes[key] = absoluteSrcset(value, origin);
            else if (key === "style") attributes[key] = absoluteStyle(value, origin) as typeof value;
        }
        return attributes;
    }
    function clean(node: ReplayNode, parentBlocked = false): ReplayNode | null {
        const attrs = node.attributes ?? {};
        const drop = parentBlocked || omitted.has(node.id) || Object.keys(attrs).some(key => overlayAttribute.test(key)) || /(?:^|\s)genre-print-layer(?:\s|$)/.test(String(attrs.class ?? ""));
        if (drop) blocked.add(node.id);
        const children = node.childNodes?.map(child => clean(child, drop)).filter((child): child is ReplayNode => child !== null);
        if (drop) return null;
        const attributes = restoreSource(node.id, cleanAttributes(attrs));
        if (node.tagName === "html") attributes["data-replay"] = "";
        return { ...node, ...(node.attributes ? { attributes } : {}), ...(children ? { childNodes: children } : {}) };
    }
    if (event.type === 2) {
        blocked.clear(); sources.clear();
        return { ...event, data: { ...event.data, node: clean(event.data.node as ReplayNode) } };
    }
    if (event.type === 3 && event.data.source === 0) {
        type Add = { parentId: number; node: ReplayNode; nextId?: number | null };
        type Mutation = { id: number; attributes?: NonNullable<ReplayNode["attributes"]> };
        const adds = ((event.data.adds ?? []) as Add[]).flatMap(add => {
            const node = clean(add.node, blocked.has(add.parentId));
            return node ? [{ ...add, node }] : [];
        }).map(add => ({ ...add, ...(add.nextId != null && (blocked.has(add.nextId) || omitted.has(add.nextId))
            ? { nextId: nextKeptSibling?.(add.nextId) ?? null } : {}) }));
        const attributes = ((event.data.attributes ?? []) as Mutation[]).flatMap(item => {
            if (blocked.has(item.id)) return [];
            const attributes = restoreSource(item.id, cleanAttributes(item.attributes ?? {}));
            return Object.keys(attributes).length ? [{ ...item, attributes }] : [];
        });
        const texts = ((event.data.texts ?? []) as Mutation[]).filter(item => !blocked.has(item.id));
        const removes = ((event.data.removes ?? []) as Mutation[]).filter(item => !blocked.has(item.id));
        if (!adds.length && !attributes.length && !texts.length && !removes.length) return null;
        return { ...event, data: { ...event.data, adds, attributes, texts, removes } };
    }
    return event;
}

export function recordingBody(type: "record" | "heatmap", events: unknown[], timestamp: number): string {
    return JSON.stringify({ type, payload: { website: WEBSITE, events, timestamp } });
}
const bytes = (value: string) => new TextEncoder().encode(value).length;
// Umami 3.5.1's fragment envelope, measured after JSON escaping and UTF-8.
export function replayChunks(events: ReplayEvent[], firstTimestamp: number): { body: string; timestamp: number; events: number }[] {
    const chunks: { body: string; timestamp: number; events: number }[] = [];
    let pending: unknown[] = [];
    const stamp = () => firstTimestamp + chunks.length;
    let pendingBytes = 0;
    const envelopeBytes = () => bytes(recordingBody("record", [], stamp()));
    const push = (items: unknown[]) => chunks.push({ body: recordingBody("record", items, stamp()), timestamp: stamp(), events: items.length });
    const flush = () => { if (pending.length) { push(pending); pending = []; pendingBytes = 0; } };
    for (const event of events) {
        const value = JSON.stringify(event);
        const size = bytes(value);
        if (event.type === 2) flush();
        if (size + envelopeBytes() > 500000) {
            flush();
            const id = `${event.timestamp}-${firstTimestamp}-${chunks.length}`;
            const fragments: string[] = [];
            let start = 0, escapedBytes = 0;
            // Count the cost of embedding the serialized event in a JSON string
            // once. Repeatedly stringifying half-megabyte candidates here caused
            // a main-thread hitch when the human gate opened.
            for (let index = 0; index < value.length;) {
                const point = value.codePointAt(index)!;
                const width = point > 0xffff ? 2 : 1;
                const cost = point === 34 || point === 92 ? 2
                    : point < 32 || (point >= 0xd800 && point <= 0xdfff) ? 6
                    : point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
                // 100 KB headroom covers the fragment envelope and its indices.
                if (escapedBytes + cost > 400000) {
                    fragments.push(value.slice(start, index)); start = index; escapedBytes = 0;
                }
                escapedBytes += cost; index += width;
            }
            if (start < value.length) fragments.push(value.slice(start));
            fragments.forEach((value, index) => push([{
                type: "umami:rrweb-event-fragment", timestamp: event.timestamp,
                data: { id, index, total: fragments.length, value },
            }]));
        } else {
            if (pending.length >= 200 || pendingBytes + size + pending.length + envelopeBytes() > 500000) flush();
            pending.push(event); pendingBytes += size;
            if (event.type === 2) flush();
        }
    }
    flush();
    return chunks;
}


type LabelNode = { nodeType: number; textContent: string | null; childNodes: ArrayLike<LabelNode> };

export function clickLabel(element: LabelNode & Pick<Element, "getAttribute" | "querySelector">): string {
    function text(node: LabelNode): string {
        if (node.nodeType === 3) return node.textContent ?? "";
        return Array.from(node.childNodes, child => child.nodeType === 3 ? text(child) : ` ${text(child)} `).join("");
    }
    const heading = element.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"]');
    return (element.getAttribute("aria-label") || (heading && text(heading)) || text(element))
        .replace(/\s+/g, " ").trim().slice(0, 60);
}
