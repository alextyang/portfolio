import sharp from "sharp";

// A CSS background cannot read the two-plane shader atlas. Decode the gain
// plane once, at build time, with the same transform as NativeMedia.
const width = 512;
const gain = await sharp("components/print/paper.webp")
    .extract({ left: 0, top: 0, width, height: width }).extractChannel(0).raw().toBuffer();
const rgb = Buffer.alloc(width * width * 3);
const paper = [237, 238, 242];
for (const [i, byte] of gain.entries()) {
    const g = (1 + 0.75 * (byte / 255 - 0.5) / 8) ** (1 / 2.4);
    for (const [c, value] of paper.entries()) rgb[3 * i + c] = Math.round((value + 14.025) * g - 14.025);
}
await sharp(rgb, { raw: { width, height: width, channels: 3 } })
    .webp({ lossless: true, effort: 6 }).toFile("components/print/paper-tile.webp");
