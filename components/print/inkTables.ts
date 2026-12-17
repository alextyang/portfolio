export const paper = [238, 239, 243], blue = [45, 56, 138];
export const linear = (v: number) => ((v / 255 + 0.055) / 1.055) ** 2.4;
export const srgb = (v: number) => 255 * (1.055 * v ** (1 / 2.4) - 0.055);

// The PNG is 1 - coverage/1.04, not linear opacity. Convert to sRGB
// transmittance before multiplying it into paper. Keep the native image
// and its decoder: no full-size pixel loop, readback or GPU texture upload.
export const inkTables = paper.map((base, channel) => {
    const ink = linear(blue[channel]) / linear(base);
    return Array.from({ length: 65 }, (_, i) =>
        (srgb(linear(base) * ink ** ((1 - i / 64) * 1.04)) / base).toFixed(6)
    ).join(" ");
});
