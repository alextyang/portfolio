// Zero-dependency bridge between the homepage glyph canvas host and
// PrintLayers, so printEngine/bakedLayers never import Three.js or R3F.
export type GlyphPosterEntry = {
    id: string;
    canvas: HTMLCanvasElement;
    anchor: HTMLElement;
    poster: HTMLElement;
    version: number;
};

const entries = new Map<string, GlyphPosterEntry>();
const listeners = new Set<() => void>();

function notify() {
    for (const listener of listeners) listener();
}

export function registerGlyphPoster(
    id: string,
    source: { canvas: HTMLCanvasElement; anchor: HTMLElement; poster: HTMLElement },
) {
    const existing = entries.get(id);
    if (
        existing &&
        existing.canvas === source.canvas &&
        existing.anchor === source.anchor &&
        existing.poster === source.poster
    ) {
        return;
    }
    const version = existing ? existing.version : 0;
    entries.set(id, { id, ...source, version });
    notify();
}

export function updateGlyphPosterVersion(id: string, version: number) {
    const entry = entries.get(id);
    if (!entry || entry.version === version) return;
    entry.version = version;
    notify();
}

export function unregisterGlyphPoster(id: string) {
    if (!entries.delete(id)) return;
    notify();
}

export function getGlyphPosters(): GlyphPosterEntry[] {
    return Array.from(entries.values());
}

export function subscribeGlyphChange(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
