import sharp from "sharp";

// 1. Bake the two-pass zero-filter CSS halftone tiles (halftone-dodge.webp +
//    halftone-burn.webp) matching plate.ts's periodic screen (17.8 deg,
//    pitch 1.5 CSS px @2x) and inverted tonal curve (gamma 1/1.15, 1.35x
//    contrast stretch, [0.03, 0.82] cut, 0.04 riso ground).
//    In pure CSS over full-bitrate grayscale video (zero CSS filters, 100%
//    Safari AVFoundation safe):
//      Pass 1 (color-dodge): A = min(1, V / (1 - S_dodge)) -> 1 iff V >= V_thr
//      Pass 2 (color-burn):  B = 1 - min(1, (1 - A) / S_burn) -> crisp dots
// 2. Bake paper-specks.webp (512x512 RGBA, 256x256 CSS px): transparent-alpha
//    bare-paper risograph speckles + subtle fiber grain for [data-print-glass]
//    so the frosted panel carries real print grain without any mix-blend-mode
//    that would break backdrop-filter blur.

const fract = x => x - Math.floor(x);
function hash12(x, y) {
    let px = fract(x * 0.1031), py = fract(y * 0.1031), pz = fract(x * 0.1031);
    const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
    px += d; py += d; pz += d;
    return fract((px + py) * pz);
}
const smoothstep = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
};

// Exact plate.ts tonal curve mapping video luminance V -> ink density d.
function dPlate(V) {
    const lightness = Math.pow(Math.max(0, Math.min(1, V)), 1 / 1.15);
    const density = 1 - lightness;
    const stretched = Math.max(0, Math.min(1, 0.5 + (density - 0.5) * 1.35));
    const cut = Math.max(0, Math.min(1, (stretched - 0.03) / (0.82 - 0.03)));
    return 0.04 + 0.96 * cut;
}

// Invert dPlate(V) = target (dPlate is monotonically decreasing in V).
function invertDPlate(target) {
    if (target <= 0.04) return 1.0;
    if (target >= 1.0) return 0.0;
    let lo = 0.0, hi = 1.0;
    for (let i = 0; i < 24; i++) {
        const mid = 0.5 * (lo + hi);
        if (dPlate(mid) > target) lo = mid;
        else hi = mid;
    }
    return 0.5 * (lo + hi);
}

const W = 256;
const dodgeBuf = Buffer.alloc(W * W * 3);
const burnBuf = Buffer.alloc(W * W * 3);
for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
        // Periodic (65, 21) over 256 raster px -> 3.748 raster px = 1.874 CSS px @2x, 17.9 deg.
        // A 3-raster-px screen (1.5 CSS px) quantises into strong diagonal beat stripes.
        const u = (65 * (x + 0.5) + 21 * (y + 0.5)) / W;
        const v = (-21 * (x + 0.5) + 65 * (y + 0.5)) / W;
        const thr = 0.5 + 0.25 * (Math.cos(2 * Math.PI * u) + Math.cos(2 * Math.PI * v));
        const jitter = (hash12(x + 7, y + 7) - 0.5) * 0.10;
        const targetD = Math.max(0.02, Math.min(0.98, thr + jitter));
        const vThr = invertDPlate(targetD);
        // color-dodge snaps V >= 1 - S_dodge to 1.0 => S_dodge = 1 - vThr.
        const sDodge = Math.max(0.02, Math.min(0.98, 1 - vThr));
        // color-burn steepens sub-threshold dots to crisp binary riso ink with
        // gentle antialiasing matching printFragment.ts's sigma=0.55 dot kernel.
        const sBurn = Math.max(0.10, Math.min(0.26, 0.16 * (1 - thr) + 0.11));
        const i = (y * W + x) * 3;
        dodgeBuf[i] = dodgeBuf[i + 1] = dodgeBuf[i + 2] = Math.round(sDodge * 255);
        burnBuf[i] = burnBuf[i + 1] = burnBuf[i + 2] = Math.round(sBurn * 255);
    }
}

await sharp(dodgeBuf, { raw: { width: W, height: W, channels: 3 } })
    .webp({ lossless: true, effort: 6 }).toFile("components/print/halftone-dodge.webp");
await sharp(burnBuf, { raw: { width: W, height: W, channels: 3 } })
    .webp({ lossless: true, effort: 6 }).toFile("components/print/halftone-burn.webp");

// Build transparent-alpha bare-paper riso speckles + subtle tooth (512x512).
const P = 512;
const raw = await sharp("components/print/paper.webp").extractChannel(0).raw().toBuffer();
const gain = raw.subarray(0, P * P);
const film = raw.subarray(P * P, 2 * P * P);

const plate = new Float32Array(P * P);
const paperGrainScale = 0.78 * 0.75;
for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
        const u = (130 * (x + 0.5) + 42 * (y + 0.5)) / P;
        const v = (-42 * (x + 0.5) + 130 * (y + 0.5)) / P;
        const threshold = 0.5 + 0.25 * (Math.cos(2 * Math.PI * u) + Math.cos(2 * Math.PI * v));
        const jitter = (hash12(x + 7, y + 7) - 0.5) * 0.12;
        const d = 0.04;
        let ink = (d + jitter) * paperGrainScale >= threshold ? 1 : 0;
        const speck = hash12(x + 71.3, y + 71.3);
        if (speck < 0.004 * paperGrainScale) ink = 1;
        plate[y * P + x] = ink * 0.8;
    }
}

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

const rgba = Buffer.alloc(P * P * 4);
for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
        const idx = y * P + x;
        let field = 0;
        for (const [dx, dy, w] of kernel) {
            const sx = (x + dx + P) & (P - 1);
            const sy = (y + dy + P) & (P - 1);
            field += w * plate[sy * P + sx];
        }
        field /= wsum;

        const thr = 0.42;
        const edge = (hash12(x * 2 + 19, y * 2 + 19) - 0.5) * 0.06;
        const ink = field > thr - 0.23 ? smoothstep(thr - 0.2, thr + 0.2, field + edge) : 0;
        const f = 1 + (film[idx] / 255 - 0.5) / 3;
        const haze = field > 0.05 ? 0.16 * smoothstep(0.05, 0.9, field) : 0;
        const layers = ink * f + haze * (1 - ink);

        // Ink optical opacity in riso blue (45, 56, 138) + subtle paper fiber variation.
        const inkAlpha = Math.max(0, Math.min(1, 1 - Math.exp(-1.55 * layers)));
        let g = 1 + (gain[idx] / 255 - 0.5) / 8;
        g = 1 + 0.75 * (g - 1);
        const toothAlpha = Math.max(0, (1 - g) * 0.55);
        const alpha = Math.min(1, inkAlpha + toothAlpha * (1 - inkAlpha));

        rgba[4 * idx] = 45;
        rgba[4 * idx + 1] = 56;
        rgba[4 * idx + 2] = 138;
        rgba[4 * idx + 3] = Math.round(alpha * 255);
    }
}

await sharp(rgba, { raw: { width: P, height: P, channels: 4 } })
    .webp({ lossless: true, effort: 6 }).toFile("components/print/paper-specks.webp");

// 3. Bake hover-tile.webp (512x512 RGB, 256x256 CSS px): exact plate.ts +
//    printFragment.ts print of --hover-bg-color rgb(232, 232, 232) so hovering
//    a CasePoster card produces the exact crisp 17.9-deg risograph micro-dot
//    highlight from the pre-optimization full-page shader.
const linear = v => ((v / 255 + 0.055) / 1.055) ** 2.4;
const srgb = v => Math.max(0, Math.min(255, Math.round(255 * (1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055))));
const uPaper = [238, 239, 243].map(linear);
const uInk = [45, 56, 138].map((v, i) => linear(v) / uPaper[i]);

const hoverLum = 232 / 255;
const hoverToe = 0.18 * (1 - smoothstep(0.86, 0.94, hoverLum));
const hoverD = 0.04 + 0.96 * hoverToe; // 0.09462 (grain = 1.0, not bare paper)

const hoverPlate = new Float32Array(P * P);
for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
        const u = (130 * (x + 0.5) + 42 * (y + 0.5)) / P;
        const v = (-42 * (x + 0.5) + 130 * (y + 0.5)) / P;
        const threshold = 0.5 + 0.25 * (Math.cos(2 * Math.PI * u) + Math.cos(2 * Math.PI * v));
        const jitter = (hash12(x + 7, y + 7) - 0.5) * 0.12;
        const ink = hoverD + jitter >= threshold ? 1 : 0;
        hoverPlate[y * P + x] = ink;
    }
}

const hoverRgb = Buffer.alloc(P * P * 3);
let sr = 0, sg = 0, sb = 0;
for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
        const idx = y * P + x;
        let field = 0;
        for (const [dx, dy, w] of kernel) {
            const sx = (x + dx + P) & (P - 1);
            const sy = (y + dy + P) & (P - 1);
            field += w * hoverPlate[sy * P + sx];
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
        const r = srgb(uPaper[0] * g * uInk[0] ** layers);
        const gr = srgb(uPaper[1] * g * uInk[1] ** layers);
        const b = srgb(uPaper[2] * g * uInk[2] ** layers);
        hoverRgb[3 * idx] = r;
        hoverRgb[3 * idx + 1] = gr;
        hoverRgb[3 * idx + 2] = b;
        sr += r; sg += gr; sb += b;
    }
}

await sharp(hoverRgb, { raw: { width: P, height: P, channels: 3 } })
    .webp({ lossless: true, effort: 6 }).toFile("components/print/hover-tile.webp");

// 4. Bake ink-film.webp (512x512 RGB, 256x256 CSS px): the riso blue at the
//    shader's base film thickness, f = 1 + (film - 0.5) / 3, exactly as
//    printFragment.ts multiplies solid ink. Screened over the halftoned video,
//    solid ink carries the same soft mottle instead of one flat colour; at
//    f = 1 it is exactly the old flat rgb(45, 56, 138).
const inkLinear = [45, 56, 138].map(linear);
const filmInk = Buffer.alloc(P * P * 3);
for (let i = 0; i < P * P; i++) {
    const f = 1 + (film[i] / 255 - 0.5) / 3;
    for (let c = 0; c < 3; c++) filmInk[3 * i + c] = srgb(uPaper[c] * (inkLinear[c] / uPaper[c]) ** f);
}
await sharp(filmInk, { raw: { width: P, height: P, channels: 3 } })
    .webp({ lossless: true, effort: 6 }).toFile("components/print/ink-film.webp");

const n = P * P;
console.log("Baked halftone-dodge.webp, halftone-burn.webp, paper-specks.webp, hover-tile.webp, ink-film.webp; hover mean RGB:",
    [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)]);
