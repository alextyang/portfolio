// Shared final cell size (in 3x canvas pixels) for posters that stop hover at fine glyphs
// (genre-project, campfire, party-game, emotion). Center Centre posters keep full reveal.
export const GLYPH_HOVER_FINE_CELL_SIZE = 6;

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
