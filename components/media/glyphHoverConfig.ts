// Shared final cell size (in 3x canvas pixels) for Genre Project and Emotion,
// which step 16 -> 11 -> 8 -> 6. Center Centre posters keep full reveal.
export const GLYPH_HOVER_FINE_CELL_SIZE = 6;

// Hover cell-size steps (in 3x canvas pixels) for the two Reddit posters
// (campfire, party-game): 16 -> 13 -> 11 -> 9 (9 = 3 CSS px = 6 device px at 2x, 9 at 3x).
export const GLYPH_HOVER_REDDIT_STEPS = {
    mediumCellSize: 13,
    mediumFineCellSize: 11,
    hoveredCellSize: 9,
} as const;

export function glyphHoverProgress(
    progress: number,
    showGlyphOnHover: boolean,
    stagger = 0.6,
): number {
    if (!showGlyphOnHover) {
        return 2.4 * (0.4 * progress + 0.6 * progress * progress * progress);
    }
    const maxGlyphProgress = 0.8 + stagger + (1 - stagger) * 0.25;
    const eased = 0.25 * progress + 0.75 * (3 * progress * progress - 2 * progress * progress * progress);
    return maxGlyphProgress * eased;
}
