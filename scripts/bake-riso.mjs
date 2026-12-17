// npm run bake:riso (Node 22.13+, Playwright WebKit installed).
import { readFile, writeFile } from "node:fs/promises";
import { webkit } from "playwright-core";
import sharp from "sharp";
import { figureTone, PAPER_SEED, risoFragment } from "../components/print/riso.ts";
import { makePlateRenderer } from "./riso-gl.mjs";

// Content-box raster widths, not viewport widths. Measured at 390 / 430 /
// 768 / 1024 / 1280 / 1440 CSS px. Many layouts have identical caps.
const full = [708, 788, 1464, 1912];
const carousel = [580, 660, 1292];
const pair = [708, 788, 936, 1064, 1066];
const columns = [334, 374, 712, 905, 1020, 1028];
const layouts = {
    "email-calendar": full,
    "eta-demo-edit-popup": [708, 788, 1171, 1332, 1335, 1464],
    "calendar-sot-sheet-win": columns,
    "email-scheduling-checklist": columns,
    "highlighted-template-doc": [330, 370, 708, 792],
    "stripo-editor": columns,
    "ac-automation": columns.map(w => w - 4),
    "metrics-example1": [...pair, 1292],
    "metrics-example2": [...pair, 1292],
    "backlog-redesign": [...pair, 1464],
    "backlog-footer": [...pair, 1464],
};

// A 24-raster-pixel perimeter is enough for the page's normal sharpen and
// reconstruction kernels, even at rounded corners. Save it ONCE per source
// at native sample spacing, with the vertical strips turned clockwise.
// No color conversion: changing the profile can flip a dot on the keyline.
async function bakeRim(source, src, widths) {
    const { data, info } = await sharp(source, { ignoreIcc: true }).raw().toBuffer({ resolveWithObject: true });
    const { width: w, height: h, channels } = info;
    const t = Math.ceil(24 * w / Math.min(...widths)) + 4;
    const width = Math.max(w, h), height = 4 * t;
    if (2 * t >= Math.min(w, h)) throw Error("Perimeter exceeds image: " + src);
    const pixels = Buffer.alloc(width * height * channels);
    for (let j = 0; j < t; j++) {
        data.copy(pixels, j * width * channels, j * w * channels, (j + 1) * w * channels);
        data.copy(pixels, (j + t) * width * channels, (h - t + j) * w * channels, (h - t + j + 1) * w * channels);
        for (let i = 0; i < h; i++) {
            for (let c = 0; c < channels; c++) {
                const dst = ((j + 2 * t) * width + h - 1 - i) * channels + c;
                const at = (i * w + j) * channels + c;
                pixels[dst] = data[at];
                pixels[dst + t * width * channels] = data[at + (w - t) * channels];
            }
        }
    }
    const png = await sharp(pixels, { raw: { width, height, channels } }).png({ compressionLevel: 9 }).toBuffer();
    // Carry only PNG colour chunks, never EXIF or other private metadata.
    // Copy complete chunks (including CRC) after the signature and IHDR.
    const chunks = [];
    let wide = false;
    for (let i = 8; i < source.length;) {
        const end = i + source.readUInt32BE(i) + 12;
        const key = source.toString("ascii", i + 4, i + 8);
        if (key === "cICP") wide = source[i + 8] === 12; // Display P3 primaries
        if (["iCCP", "gAMA", "cHRM", "sRGB", "cICP"].includes(key)) chunks.push(source.subarray(i, end));
        i = end;
    }
    const output = Buffer.concat([png.subarray(0, 33), ...chunks, png.subarray(33)]);
    await writeFile("public" + src.replace(".png", ".riso-edge.png"), output);
    return { wide, bytes: output.length };
}

const browser = await webkit.launch();
let count = 0, bytes = 0;
const manifest = {};
try {
    const page = await browser.newPage();
    await page.evaluate("window.render = (" + makePlateRenderer + ")(" +
        JSON.stringify({ shader: risoFragment, seed: PAPER_SEED }) + ")");
    for (const group of ["emails", "cache"]) {
        const code = await readFile("content/" + group + "/figures.tsx", "utf8");
        for (const [tag, src, name] of code.matchAll(/<CaseImage\b[^>]*?\bsrc="(\/case\/\w+\/([\w-]+)\.png)"[^>]*?>/g)) {
            const tone = /\bdark\b/.test(tag) ? "reverse" : "paper";
            const widths = group === "cache" ? full : layouts[name] ?? carousel;
            const source = await readFile("public" + src);
            await page.evaluate(async data => {
                window.photo = new Image();
                window.photo.src = "data:image/png;base64," + data;
                await window.photo.decode();
            }, source.toString("base64"));
            for (const width of widths) {
                const content = await page.evaluate(({ width, tone }) => {
                    const { photo } = window;
                    const height = Math.round(width * photo.naturalHeight / photo.naturalWidth);
                    const canvas = document.createElement("canvas");
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext("2d");
                    ctx.imageSmoothingQuality = "high";
                    // WebKit can silently ignore ctx.filter. Tone the raw source in GLSL.
                    ctx.drawImage(photo, 0, 0, width, height);
                    return window.render(canvas, width, height, tone).toDataURL().split(",")[1];
                }, { width, tone: figureTone(tone) });
                const target = "public" + src.replace(".png", ".riso-" + width + ".png");
                const info = await sharp(Buffer.from(content, "base64")).toColourspace("b-w")
                    .png({ compressionLevel: 9 }).toFile(target);
                bytes += info.size;
                count++;
            }
            const rim = await bakeRim(source, src, widths);
            bytes += rim.bytes;
            manifest[src] = { tone, widths, wide: rim.wide };
            console.log(name, widths.join(" "), bytes);
        }
    }
    if (!count) throw Error("No case images found");
    await writeFile("components/print/risoSizes.json", JSON.stringify(manifest, null, 2) + "\n");
    console.log(count + " plates + " + Object.keys(manifest).length + " rims, " + bytes + " bytes");
} finally {
    await browser.close();
}
