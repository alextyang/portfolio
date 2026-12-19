import { readFile } from "node:fs/promises";
import { figureTone, PAPER_SEED, risoFragment } from "../components/print/riso.ts";
import { inkTables } from "../components/print/inkTables.ts";
import { makePlateRenderer } from "./riso-gl.mjs";

// Render the same sharp screen and tone as bake:riso, but store already
// tinted transmittance. Panning needs no enormous SVG filter surface.
export async function bakePlates(browser, sources, encode) {
    const page = await browser.newPage();
    const plates = {};
    try {
        await page.evaluate("window.render = (" + makePlateRenderer + ")(" +
            JSON.stringify({ shader: risoFragment, seed: PAPER_SEED }) + ")");
        await page.evaluate(tables => {
            window.tint = tables.map(table => {
                const entries = table.split(" ").map(Number);
                return Uint8ClampedArray.from({ length: 256 }, (_, i) => {
                    const n = 64 * i / 255, j = Math.floor(n);
                    return 255 * (entries[j] + (n - j) * (entries[Math.min(64, j + 1)] - entries[j]));
                });
            });
        }, inkTables);
        for (const [src, { width, height, tone, fits }] of sources) {
            const source = await readFile("public" + src);
            await page.evaluate(async ({ data, width, height }) => {
                const img = window.photo = new Image();
                img.src = "data:image/png;base64," + data;
                await img.decode();
                if (img.naturalWidth !== width || img.naturalHeight !== height) throw Error("Stale intrinsic size");
            }, { data: source.toString("base64"), width, height });
            const print = async w => {
                const h = Math.round(w * height / width);
                const png = await page.evaluate(({ w, h, tone }) => {
                    const canvas = document.createElement("canvas");
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext("2d", { willReadFrequently: true });
                    ctx.imageSmoothingQuality = "high";
                    ctx.drawImage(window.photo, 0, 0, w, h);
                    ctx.drawImage(window.render(canvas, w, h, tone), 0, 0);
                    const image = ctx.getImageData(0, 0, w, h);
                    const [r, g, b] = window.tint;
                    for (let i = 0; i < image.data.length; i += 4) {
                        const level = image.data[i];
                        image.data[i] = r[level];
                        image.data[i + 1] = g[level];
                        image.data[i + 2] = b[level];
                    }
                    ctx.putImageData(image, 0, 0);
                    return canvas.toDataURL().split(",")[1];
                }, { w, h, tone: figureTone(tone) });
                return [w, h, await encode(png)];
            };
            // Zoom shows the colour original at native size, so no native print.
            const slides = {};
            for (const w of fits) slides[w] = await print(w);
            plates[src] = { tone, slides };
            console.log(src, width, height, tone, fits.size, "slide widths");
        }
        return plates;
    } finally {
        await page.close();
    }
}
