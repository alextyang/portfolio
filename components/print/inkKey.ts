// Content keys survive edits to earlier paragraphs. This is a matching
// guard, not the asset address: the latter is the full SHA-256 of the bytes.
export function inkKey(text: string) {
    let h = 2166136261;
    for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return (h >>> 0).toString(36);
}
