import sharp from "sharp";

// Decode the shader's paper gain plane AND reconstruct the bare-paper
// risograph print specks and micro-haze from plate.ts + printFragment.ts
// into a single seamlessly periodic 512x512 (256x256 CSS px) tile.
const width = 512;
const raw = await sharp("components/print/paper.webp").extractChannel(0).raw().toBuffer();
const gain = raw.subarray(0, width * width);
const film = raw.subarray(width * width, 2 * width * width);

const fract = x => x - Math.floor(x);
function hash12(x, y) {
    let px = fract(x * 0.1031), py = fract(y * 0.1031), pz = fract(x * 0.1031);
    const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
    px += d; py += d; pz += d;
    return fract((px + py) * pz);
}
const linear = v => ((v / 255 + 0.055) / 1.055) ** 2.4;
const srgb = v => Math.max(0, Math.min(255, Math.round(255 * (1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055))));
const smoothstep = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
};

// Periodic 17.9-degree bare-paper screen + specks (matching plate.ts).
const plate = new Float32Array(width * width);
const paperGrainScale = 0.78 * 0.75;
for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
        const u = (130 * (x + 0.5) + 42 * (y + 0.5)) / width;
        const v = (-42 * (x + 0.5) + 130 * (y + 0.5)) / width;
        const threshold = 0.5 + 0.25 * (Math.cos(2 * Math.PI * u) + Math.cos(2 * Math.PI * v));
        const jitter = (hash12(x + 7, y + 7) - 0.5) * 0.12;
        const d = 0.04;
        let ink = (d + jitter) * paperGrainScale >= threshold ? 1 : 0;
        const speck = hash12(x + 71.3, y + 71.3);
        if (speck < 0.004 * paperGrainScale) ink = 1;
        plate[y * width + x] = ink * 0.8;
    }
}

// 5x5 Gaussian reconstruction (sigma = 0.55) matching printFragment.ts inkField().
const sigma = 0.55, k = 1 / (2 * sigma * sigma);
const kernel = [];
let wsum = 0;
for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
        const w = Math.exp(-(dx * dx + dy * dy) * k);
        kernel.push([dx, dy, w]);
        wsum += w;
    }
}

const uPaper = [238, 239, 243].map(linear);
const uInk = [45, 56, 138].map((v, i) => linear(v) / uPaper[i]);
const rgb = Buffer.alloc(width * width * 3);

for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        let field = 0;
        for (const [dx, dy, w] of kernel) {
            const sx = (x + dx + width) & (width - 1);
            const sy = (y + dy + width) & (width - 1);
            field += w * plate[sy * width + sx];
        }
        field /= wsum;

        const thr = 0.42;
        const edge = (hash12(x * 2 + 19, y * 2 + 19) - 0.5) * 0.06;
        const ink = field > thr - 0.23 ? smoothstep(thr - 0.2, thr + 0.2, field + edge) : 0;
        const f = 1 + (film[idx] / 255 - 0.5) / 3;
        const haze = field > 0.05 ? 0.16 * smoothstep(0.05, 0.9, field) : 0;
        const layers = ink * f + haze * (1 - ink);

        let g = 1 + (gain[idx] / 255 - 0.5) / 8;
        g = 1 + 0.75 * (g - 1);
        g = g + 0.22 * (1 - g);
        for (let c = 0; c < 3; c++) {
            rgb[3 * idx + c] = srgb(uPaper[c] * g * uInk[c] ** layers);
        }
    }
}

await sharp(rgb, { raw: { width, height: width, channels: 3 } })
    .webp({ lossless: true, effort: 6 }).toFile("components/print/paper-tile.webp");
