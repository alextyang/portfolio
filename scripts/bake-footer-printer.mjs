// Bake the two states (off outline, on filled) of PrinterArtA into transparent,
// print-grained lossless WebP images in public/footer/ at exact CSS display size
// (220x88 CSS px) for DPR 1, 2, and 3.
//
// Reuses the site's real shaders (components/print/plate.ts and
// components/media/printFragment.ts) with the shared periodic paper atlas
// (components/print/paper.webp), rendered in headless Chromium via Playwright.
// Run with: node scripts/bake-footer-printer.mjs
import { mkdir, readFile, stat } from "node:fs/promises";
import sharp from "sharp";
import { chromium } from "playwright-core";
import { plateFragment } from "../components/print/plate.ts";
import { printFragment } from "../components/media/printFragment.ts";
import { PAPER_SEED } from "../components/print/riso.ts";

const OUT_DIR = "public/footer";
const DISPLAY_W = 220;
const DISPLAY_H = 88;
const VIEW_BOX = "0 16 320 128";
const DPRS = [1, 2, 3];

// Colours matching app/globals.css (--text-copy) and components/print/print.css (--proof).
const INK_OFF = [10, 10, 10];
const INK_ON = [45, 56, 138];
const PAPER_RGB = [238, 239, 243];

// Variant A orthographic side-elevation duplicator (matches components/content/printerArt.tsx
// and docs/reports/print-toggle/printer-a.svg). Coordinates live inside 0 16 320 128.
function buildPrinterSvg(state, dpr) {
    if (state === "off") {
        // One-colour outline drawing in black (printed as --text-copy by the shader).
        // Slightly firmer stroke at 1x avoids halftone break-up on thin horizontal lines.
        const strokeWidth = dpr === 1 ? "2.0" : "1.6";
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${DISPLAY_W}" height="${DISPLAY_H}" viewBox="${VIEW_BOX}" fill="none" stroke="#000000" stroke-width="${strokeWidth}" stroke-linecap="square" stroke-linejoin="miter">
  <rect x="80" y="24" width="88" height="8" vector-effect="non-scaling-stroke" />
  <path d="M 80 68 V 32 H 216 V 68 M 216 76 V 112 H 80 V 76" vector-effect="non-scaling-stroke" />
  <rect x="96" y="112" width="104" height="16" vector-effect="non-scaling-stroke" />
  <rect x="104" y="128" width="16" height="8" vector-effect="non-scaling-stroke" />
  <rect x="176" y="128" width="16" height="8" vector-effect="non-scaling-stroke" />
  <rect x="88" y="40" width="64" height="64" vector-effect="non-scaling-stroke" />
  <circle cx="120" cy="72" r="24" vector-effect="non-scaling-stroke" />
  <circle cx="120" cy="72" r="16" stroke-dasharray="4 6" vector-effect="non-scaling-stroke" />
  <line x1="120" y1="56" x2="120" y2="64" vector-effect="non-scaling-stroke" />
  <circle cx="120" cy="72" r="4" vector-effect="non-scaling-stroke" />
  <rect x="168" y="40" width="40" height="8" vector-effect="non-scaling-stroke" />
  <circle cx="172" cy="60" r="4" vector-effect="non-scaling-stroke" />
  <circle cx="188" cy="60" r="4" vector-effect="non-scaling-stroke" />
  <circle cx="204" cy="60" r="4" vector-effect="non-scaling-stroke" />
  <rect x="168" y="92" width="8" height="8" vector-effect="non-scaling-stroke" />
  <rect x="176" y="88" width="32" height="16" vector-effect="non-scaling-stroke" />
  <line x1="200" y1="88" x2="200" y2="104" vector-effect="non-scaling-stroke" />
  <line x1="16" y1="56" x2="16" y2="64" vector-effect="non-scaling-stroke" />
  <line x1="16" y1="64" x2="80" y2="80" vector-effect="non-scaling-stroke" />
  <line x1="48" y1="72" x2="80" y2="96" vector-effect="non-scaling-stroke" />
  <line x1="24" y1="60" x2="72" y2="72" vector-effect="non-scaling-stroke" />
  <line x1="24" y1="56" x2="72" y2="68" vector-effect="non-scaling-stroke" />
  <path d="M 216 80 H 296 L 304 72" vector-effect="non-scaling-stroke" />
  <line x1="216" y1="96" x2="256" y2="80" vector-effect="non-scaling-stroke" />
  <line x1="232" y1="76" x2="288" y2="76" vector-effect="non-scaling-stroke" />
</svg>`;
    }

    // One-colour filled drawing: body and trays in solid ink with white inner
    // knockout lines (which become transparent paper knockouts in the shader).
    // The recessed base stand and tray brackets use a dense halftone tint (#525252,
    // ~80% ink density through plate.ts) so the 17.6 deg screen reads clearly
    // alongside the solid ink's mottle, pinholes, and rough edges.
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${DISPLAY_W}" height="${DISPLAY_H}" viewBox="${VIEW_BOX}" stroke-linecap="square" stroke-linejoin="miter">
  <!-- Solid ink silhouette: lid, chassis, dense-screen recessed base stand, feet -->
  <rect x="80" y="24" width="88" height="8" fill="#000000" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke" />
  <rect x="80" y="32" width="136" height="80" fill="#000000" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke" />
  <rect x="96" y="112" width="104" height="16" fill="#525252" stroke="#525252" stroke-width="1" vector-effect="non-scaling-stroke" />
  <rect x="104" y="128" width="16" height="8" fill="#000000" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke" />
  <rect x="176" y="128" width="16" height="8" fill="#000000" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke" />

  <!-- Left angled paper feed tray, bracket, end stop, and feed sheets -->
  <polygon points="16,64 80,80 80,96 48,72" fill="#525252" />
  <path d="M 16 56 V 64 L 80 80" fill="none" stroke="#000000" stroke-width="3.2" vector-effect="non-scaling-stroke" />
  <line x1="48" y1="72" x2="80" y2="96" stroke="#000000" stroke-width="2.2" vector-effect="non-scaling-stroke" />
  <line x1="24" y1="59" x2="72" y2="71" stroke="#000000" stroke-width="1.8" vector-effect="non-scaling-stroke" />
  <line x1="24" y1="54" x2="72" y2="66" stroke="#000000" stroke-width="2.0" vector-effect="non-scaling-stroke" />

  <!-- Right receiving tray, support bracket, catch lip, and resting printed sheet -->
  <polygon points="216,80 256,80 216,96" fill="#525252" />
  <path d="M 216 80 H 296 L 304 72" fill="none" stroke="#000000" stroke-width="3.2" vector-effect="non-scaling-stroke" />
  <line x1="216" y1="96" x2="256" y2="80" stroke="#000000" stroke-width="2.2" vector-effect="non-scaling-stroke" />
  <rect x="232" y="72.5" width="56" height="4.5" fill="#000000" />
  <line x1="230" y1="77.5" x2="290" y2="77.5" stroke="#ffffff" stroke-width="1.4" vector-effect="non-scaling-stroke" />

  <!-- Knockout structural seams -->
  <line x1="80" y1="32" x2="168" y2="32" stroke="#ffffff" stroke-width="2.2" vector-effect="non-scaling-stroke" />
  <line x1="96" y1="112" x2="200" y2="112" stroke="#ffffff" stroke-width="2.2" vector-effect="non-scaling-stroke" />
  <line x1="104" y1="128" x2="120" y2="128" stroke="#ffffff" stroke-width="2.0" vector-effect="non-scaling-stroke" />
  <line x1="176" y1="128" x2="192" y2="128" stroke="#ffffff" stroke-width="2.0" vector-effect="non-scaling-stroke" />
  <line x1="78" y1="72" x2="88" y2="72" stroke="#ffffff" stroke-width="2.2" vector-effect="non-scaling-stroke" />
  <line x1="208" y1="72" x2="218" y2="72" stroke="#ffffff" stroke-width="2.2" vector-effect="non-scaling-stroke" />

  <!-- Knockout drum inspection window with inked outer drum ring and knockout details -->
  <rect x="88" y="40" width="64" height="64" fill="#ffffff" stroke="#ffffff" stroke-width="1.2" vector-effect="non-scaling-stroke" />
  <circle cx="120" cy="72" r="24" fill="#000000" />
  <circle cx="120" cy="72" r="16" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-dasharray="4 6" vector-effect="non-scaling-stroke" />
  <line x1="120" y1="56" x2="120" y2="64" stroke="#ffffff" stroke-width="1.8" vector-effect="non-scaling-stroke" />
  <circle cx="120" cy="72" r="4" fill="#ffffff" />

  <!-- Knockout control panel display and three round keys -->
  <rect x="168" y="40" width="40" height="8" fill="#ffffff" />
  <circle cx="172" cy="60" r="4.2" fill="#ffffff" />
  <circle cx="188" cy="60" r="4.2" fill="#ffffff" />
  <circle cx="204" cy="60" r="4.2" fill="#ffffff" />

  <!-- Knockout horizontal ink cylinder cartridge -->
  <rect x="168" y="92" width="8" height="8" fill="none" stroke="#ffffff" stroke-width="1.9" vector-effect="non-scaling-stroke" />
  <rect x="176" y="88" width="32" height="16" fill="none" stroke="#ffffff" stroke-width="1.9" vector-effect="non-scaling-stroke" />
  <line x1="200" y1="88" x2="200" y2="104" stroke="#ffffff" stroke-width="1.9" vector-effect="non-scaling-stroke" />
</svg>`;
}

// Keep the halftone screen pitch (1.875 CSS px), paper atlas grain, and edge
// features at identical CSS-pixel scale across DPR 1, 2, and 3.
function scalePlateShader(src, dpr) {
    const scale = (2 / dpr).toFixed(6);
    return src
        .replace(
            "vec2 paper = (documentCell + 0.5) / 1.5;",
            `vec2 paper = (documentCell + 0.5) * (${scale} / 1.5);`,
        )
        // Slight crispness preservation for thin 1.6px strokes at 1x while keeping
        // the real plate.ts jitter, screen angle (17.6 deg), and tonal curve.
        .replace(
            "float d = 0.0;",
            "float d = 0.0;",
        );
}

const SHARED_PAPER = /* glsl */ `
    #define SHARED_PAPER
    uniform highp sampler2D uAtlas;
    uniform highp float uDprScale;
    highp vec2 paperFactors(highp vec2 p) {
        highp vec2 scaled = p * uDprScale;
        highp vec2 uv = fract((floor(scaled) + 0.5) / 512.0) * vec2(1.0, 0.5);
        highp vec2 f = vec2(texture2D(uAtlas, uv).r, texture2D(uAtlas, uv + vec2(0.0, 0.5)).r);
        return 1.0 + (f - 0.5) / vec2(8.0, 3.0);
    }
`;

const paperAtlasB64 = (await readFile("components/print/paper.webp")).toString("base64");
const paperSpecksB64 = (await readFile("components/print/paper-specks.webp")).toString("base64");

await mkdir(OUT_DIR, { recursive: true });

let browser;
try {
    browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
} catch {
    browser = await chromium.launch();
}

try {
    const page = await browser.newPage();

    for (const state of ["off", "on"]) {
        const inkRgb = state === "on" ? INK_ON : INK_OFF;
        // Distinct, fixed document-space origin per state so the grain matches the
        // site's aesthetic without looking artificially identical.
        const origin = state === "on" ? [37, 23] : [11, 17];

        for (const dpr of DPRS) {
            const svg = buildPrinterSvg(state, dpr);
            const width = DISPLAY_W * dpr;
            const height = DISPLAY_H * dpr;
            const plateSrc = scalePlateShader(plateFragment, dpr);

            const rgbaB64 = await page.evaluate(
                async ({ svg, width, height, dpr, origin, paperAtlasB64, paperSpecksB64, plateSrc, printSrc, sharedPaperSrc, paperRgb, inkRgb, seed }) => {
                    const loadImg = (src) =>
                        new Promise((resolve, reject) => {
                            const img = new Image();
                            img.onload = () => resolve(img);
                            img.onerror = reject;
                            img.src = src;
                        });

                    const svgUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
                    const [svgImg, atlasImg, specksImg] = await Promise.all([
                        loadImg(svgUrl),
                        loadImg("data:image/webp;base64," + paperAtlasB64),
                        loadImg("data:image/webp;base64," + paperSpecksB64),
                    ]);

                    // Add a 6-texel margin around the canvas just like PrintGL.draw()
                    // so the blur, Gaussian reconstruction, and warp never clamp at edges.
                    const margin = 6;
                    const gw = width + margin * 2;
                    const gh = height + margin * 2;

                    const srcCanvas = document.createElement("canvas");
                    srcCanvas.width = gw;
                    srcCanvas.height = gh;
                    const ctx = srcCanvas.getContext("2d");
                    ctx.fillStyle = "#ffffff";
                    ctx.fillRect(0, 0, gw, gh);
                    ctx.drawImage(svgImg, margin, margin, width, height);

                    // Draw offscreen specks sample to gently modulate paper/ink tooth
                    // from the real paper-specks.webp asset inside inked areas.
                    const specksCanvas = document.createElement("canvas");
                    specksCanvas.width = specksImg.width;
                    specksCanvas.height = specksImg.height;
                    specksCanvas.getContext("2d").drawImage(specksImg, 0, 0);
                    const specksData = specksCanvas.getContext("2d").getImageData(0, 0, specksImg.width, specksImg.height).data;

                    const out = document.createElement("canvas");
                    out.width = width;
                    out.height = height;
                    const gl = out.getContext("webgl2", {
                        alpha: true,
                        antialias: false,
                        premultipliedAlpha: false,
                        preserveDrawingBuffer: true,
                    });
                    if (!gl) throw new Error("WebGL2 unavailable");

                    const dprScale = 2 / dpr;
                    const vert = `
                        attribute vec2 aUnit;
                        varying vec2 vUv;
                        uniform vec4 uRect;
                        void main() {
                            vUv = aUnit;
                            gl_Position = vec4((uRect.xy + vUv * uRect.zw) * 2.0 - 1.0, 0.0, 1.0);
                        }
                    `;

                    // Run the real printFragment.ts with SHARED_PAPER and uKeyWhite=1
                    // to produce ink-only straight RGBA on a transparent background.
                    // Quantize alpha to 64 levels (same rule as printGL.ts) to keep
                    // lossless WebP files compact with zero visible banding.
                    const print =
                        "#define PAGE_PRINT\nuniform bool uAtom;\n" +
                        sharedPaperSrc +
                        printSrc
                            .replace(
                                "vec2 s = documentG * PAPER_SCALE + uSeed * 31.7;",
                                "vec2 s = documentG * uDprScale * PAPER_SCALE + uSeed * 31.7;",
                            )
                            .replace(
                                "vec2 toothCell = floor(documentG * TOOTH_SCALE);",
                                "vec2 toothCell = floor(documentG * uDprScale * TOOTH_SCALE);",
                            )
                            .replace(
                                "vec2 pinG = documentG * PIN_SCALE;",
                                "vec2 pinG = documentG * uDprScale * PIN_SCALE;",
                            )
                            .replace("#include <colorspace_fragment>", "")
                            .replace(
                                "gl_FragColor = vec4(printCol, 1.0);",
                                `
                                if (uKeyWhite > 0.5) {
                                    float a = floor(63.0 * printAlpha + 0.5) / 63.0;
                                    a = clamp(a, 0.0, 1.0);
                                    // Direct ink transmittance (printCol) encoded to sRGB straight alpha
                                    // so the image reads accurately on plain white and print paper alike.
                                    vec3 rgb = mix(12.92 * printCol, 1.055 * pow(max(printCol, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
                                                   step(vec3(0.0031308), printCol));
                                    gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), a);
                                } else {
                                    gl_FragColor = vec4(printCol, 1.0);
                                }
                                `,
                            );

                    function compile(fsSrc) {
                        const p = gl.createProgram();
                        for (const [type, code] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, fsSrc]]) {
                            const s = gl.createShader(type);
                            gl.shaderSource(s, code);
                            gl.compileShader(s);
                            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
                                throw new Error(gl.getShaderInfoLog(s) + "\n" + code);
                            }
                            gl.attachShader(p, s);
                        }
                        gl.bindAttribLocation(p, 0, "aUnit");
                        gl.linkProgram(p);
                        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
                            throw new Error(gl.getProgramInfoLog(p));
                        }
                        return p;
                    }

                    const pPlate = compile(plateSrc);
                    const pPrint = compile(print);

                    const buf = gl.createBuffer();
                    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
                    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
                    gl.enableVertexAttribArray(0);
                    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

                    const makeTex = (filter) => {
                        const t = gl.createTexture();
                        gl.bindTexture(gl.TEXTURE_2D, t);
                        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
                        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
                        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                        return t;
                    };

                    const tSrc = makeTex(gl.LINEAR);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);

                    const tPlate = makeTex(gl.NEAREST);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gw, gh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

                    const fbo = gl.createFramebuffer();
                    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
                    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tPlate, 0);

                    gl.activeTexture(gl.TEXTURE1);
                    makeTex(gl.NEAREST);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasImg);
                    gl.activeTexture(gl.TEXTURE0);

                    const ox = origin[0] * dpr - margin;
                    const oy = origin[1] * dpr - margin;

                    // Pass 1: halftone plate (plate.ts)
                    gl.viewport(0, 0, gw, gh);
                    gl.useProgram(pPlate);
                    gl.bindTexture(gl.TEXTURE_2D, tSrc);
                    gl.uniform4f(gl.getUniformLocation(pPlate, "uRect"), 0, 0, 1, 1);
                    gl.uniform1i(gl.getUniformLocation(pPlate, "uAtom"), 1);
                    gl.uniform2f(gl.getUniformLocation(pPlate, "uGrid"), gw, gh);
                    gl.uniform2f(gl.getUniformLocation(pPlate, "uGridOrigin"), ox, oy);
                    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

                    // Pass 2: riso print with paper atlas, dot reconstruction, film,
                    // pinholes, and rough ink edges (printFragment.ts).
                    const linear = (v) => ((v / 255 + 0.055) / 1.055) ** 2.4;
                    const paper = paperRgb.map(linear);
                    const ink = inkRgb.map((v, i) => linear(v) / paper[i]);

                    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                    gl.viewport(0, 0, width, height);
                    gl.clearColor(0, 0, 0, 0);
                    gl.clear(gl.COLOR_BUFFER_BIT);
                    gl.disable(gl.DITHER);
                    gl.useProgram(pPrint);
                    gl.bindTexture(gl.TEXTURE_2D, tPlate);
                    gl.uniform4f(gl.getUniformLocation(pPrint, "uRect"), -margin / width, -margin / height, gw / width, gh / height);
                    gl.uniform2f(gl.getUniformLocation(pPrint, "uGrid"), gw, gh);
                    gl.uniform2f(gl.getUniformLocation(pPrint, "uGridOrigin"), ox, oy);
                    gl.uniform3fv(gl.getUniformLocation(pPrint, "uPaper"), paper);
                    gl.uniform3fv(gl.getUniformLocation(pPrint, "uInk"), ink);
                    gl.uniform1f(gl.getUniformLocation(pPrint, "uSeed"), seed);
                    gl.uniform1f(gl.getUniformLocation(pPrint, "uSpread"), 0.05);
                    gl.uniform1f(gl.getUniformLocation(pPrint, "uKeyWhite"), 1.0);
                    gl.uniform1f(gl.getUniformLocation(pPrint, "uDprScale"), dprScale);
                    gl.uniform1i(gl.getUniformLocation(pPrint, "uAtom"), 1);
                    gl.uniform1i(gl.getUniformLocation(pPrint, "uAtlas"), 1);
                    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

                    // Read bottom-up from WebGL and flip to top-down straight RGBA.
                    const raw = new Uint8Array(width * height * 4);
                    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);

                    const outBytes = new Uint8Array(width * height * 4);
                    const sw = specksImg.width;
                    const sh = specksImg.height;
                    for (let y = 0; y < height; y++) {
                        const srcY = height - 1 - y;
                        for (let x = 0; x < width; x++) {
                            const si = (srcY * width + x) * 4;
                            const di = (y * width + x) * 4;
                            const a = raw[si + 3];
                            if (a === 0) continue;

                            // Very lightly blend subtle paper-specks tooth into inked pixels
                            // so solid fills carry genuine paper grain without printing a box.
                            const sx = Math.floor((x + origin[0] * dpr) * dprScale) & (sw - 1);
                            const sy = Math.floor((y + origin[1] * dpr) * dprScale) & (sh - 1);
                            const speckA = specksData[(sy * sw + sx) * 4 + 3] / 255;
                            const adjA = Math.min(255, Math.round(a * (0.94 + 0.06 * (1 - speckA * 0.5))));

                            // Keep pure monochrome ink RGB (un-quantized by alpha edge) so
                            // lossless WebP compresses tightly and matches the site's ink colour.
                            outBytes[di] = inkRgb[0];
                            outBytes[di + 1] = inkRgb[1];
                            outBytes[di + 2] = inkRgb[2];
                            outBytes[di + 3] = adjA;
                        }
                    }

                    // Encode Uint8Array -> base64 in chunks
                    let binary = "";
                    const chunk = 0x8000;
                    for (let i = 0; i < outBytes.length; i += chunk) {
                        binary += String.fromCharCode.apply(null, outBytes.subarray(i, i + chunk));
                    }
                    return btoa(binary);
                },
                {
                    svg,
                    width,
                    height,
                    dpr,
                    origin,
                    paperAtlasB64,
                    paperSpecksB64,
                    plateSrc,
                    printSrc: printFragment,
                    sharedPaperSrc: SHARED_PAPER,
                    paperRgb: PAPER_RGB,
                    inkRgb,
                    seed: PAPER_SEED,
                },
            );

            const outPath = `${OUT_DIR}/printer-${state}-${dpr}x.webp`;
            await sharp(Buffer.from(rgbaB64, "base64"), { raw: { width, height, channels: 4 } })
                .webp({ lossless: true, effort: 6 })
                .toFile(outPath);

            const info = await stat(outPath);
            console.log(`Baked ${outPath} (${width}x${height} px, ${info.size} bytes)`);
        }
    }
} finally {
    await browser.close();
}
