// Bake the two states (off outline, on filled) of PrinterArtA into transparent,
// print-grained lossless WebP images in components/content/footer/ at exact CSS
// display size (220x88 CSS px) for DPR 1, 2, and 3.
//
// Served via Next.js static imports from /_next/static/media/ (already allowed
// by Cloudflare's path rule).
//
// Reuses the site's real shaders (components/print/plate.ts and
// components/media/printFragment.ts) with the shared periodic paper atlas
// (components/print/paper.webp) and components/print/paper-specks.webp:
//   - Thin strokes and solid ink fills bypass the halftone threshold so lines
//     (especially the feed/receiving trays) stay continuous — never beaded or
//     dashed — while still receiving rough edges, film mottle, paper-tooth
//     dropouts, and pinholes from printFragment.ts.
//   - Only tinted areas in the "on" state (recessed base stand and tray
//     brackets) run through plate.ts's 17.6 deg halftone screen (1.875 CSS px
//     pitch across all DPRs).
//
// Run with: node scripts/bake-footer-printer.mjs
import { mkdir, readFile, stat } from "node:fs/promises";
import sharp from "sharp";
import { chromium } from "playwright-core";
import { plateFragment } from "../components/print/plate.ts";
import { printFragment } from "../components/media/printFragment.ts";
import { PAPER_SEED } from "../components/print/riso.ts";

const OUT_DIR = "components/content/footer";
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
//
// We split the "on" drawing into two explicit layers so there is zero ambiguity
// between tinted halftone fills and solid/stroke ink:
//   - tint:   recessed base stand and left/right tray support wedges (halftoned)
//   - solid:  body, lid, feet, drum, trays, sheets (solid ink with grain)
//   - knock:  white knockout details/seams cut out of both layers
function buildSvgs(state, dpr) {
    if (state === "off") {
        // Keep the Swiss-modernist line weight so the twin feed sheets and resting
        // sheet stay crisply separated even at 1x (no halftone screen is applied to
        // strokes, so thin lines stay completely continuous).
        const strokeWidth = dpr === 1 ? "1.35" : "1.65";
        const solid = `<svg xmlns="http://www.w3.org/2000/svg" width="${DISPLAY_W}" height="${DISPLAY_H}" viewBox="${VIEW_BOX}" fill="none" stroke="#000000" stroke-width="${strokeWidth}" stroke-linecap="square" stroke-linejoin="miter">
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
        return { tint: null, solid };
    }

    // Tinted areas only (halftoned at 17.6 deg, 1.875 CSS px pitch via plate.ts).
    const tint = `<svg xmlns="http://www.w3.org/2000/svg" width="${DISPLAY_W}" height="${DISPLAY_H}" viewBox="${VIEW_BOX}" stroke-linecap="square" stroke-linejoin="miter">
  <rect x="96" y="112" width="104" height="16" fill="#525252" />
  <polygon points="16,64 80,80 80,96 48,72" fill="#525252" />
  <polygon points="216,80 256,80 216,96" fill="#525252" />
</svg>`;

    // Solid body, trays, sheets, and inner white knockouts (no halftone dots inside strokes).
    const solid = `<svg xmlns="http://www.w3.org/2000/svg" width="${DISPLAY_W}" height="${DISPLAY_H}" viewBox="${VIEW_BOX}" stroke-linecap="square" stroke-linejoin="miter">
  <!-- Solid ink silhouette: lid, chassis, feet -->
  <rect x="80" y="24" width="88" height="8" fill="#000000" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke" />
  <rect x="80" y="32" width="136" height="80" fill="#000000" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke" />
  <rect x="104" y="128" width="16" height="8" fill="#000000" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke" />
  <rect x="176" y="128" width="16" height="8" fill="#000000" stroke="#000000" stroke-width="1" vector-effect="non-scaling-stroke" />

  <!-- Left angled paper feed tray, end stop, strut, and feed sheets -->
  <path d="M 16 56 V 64 L 80 80" fill="none" stroke="#000000" stroke-width="2.6" vector-effect="non-scaling-stroke" />
  <line x1="48" y1="72" x2="80" y2="96" stroke="#000000" stroke-width="1.8" vector-effect="non-scaling-stroke" />
  <line x1="24" y1="59" x2="72" y2="71" stroke="#000000" stroke-width="1.4" vector-effect="non-scaling-stroke" />
  <line x1="24" y1="54.5" x2="72" y2="66.5" stroke="#000000" stroke-width="1.5" vector-effect="non-scaling-stroke" />

  <!-- Right receiving tray, strut, catch lip, and resting printed sheet -->
  <path d="M 216 80 H 296 L 304 72" fill="none" stroke="#000000" stroke-width="2.6" vector-effect="non-scaling-stroke" />
  <line x1="216" y1="96" x2="256" y2="80" stroke="#000000" stroke-width="1.8" vector-effect="non-scaling-stroke" />
  <rect x="232" y="72" width="56" height="4.5" fill="#000000" />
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

    return { tint, solid };
}

function scalePlateShader(src, dpr) {
    const scale = (2 / dpr).toFixed(6);
    return src.replace(
        "vec2 paper = (documentCell + 0.5) / 1.5;",
        `vec2 paper = (documentCell + 0.5) * (${scale} / 1.5);`,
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

// Solid-ink plate pass: converts thin strokes and solid fills straight to
// continuous ink coverage (R = density, no periodic halftone screen), so thin
// horizontal or angled tray lines never break into beads or dashes. Edge wobble,
// film mottle, paper-tooth dropouts, and pinholes are applied by printFragment.ts.
const SOLID_PLATE_SHADER = /* glsl */ `
    precision highp float;
    uniform sampler2D uMirror;
    uniform vec2 uGrid;
    void main() {
        vec2 centre = gl_FragCoord.xy / uGrid;
        vec3 rgb = texture2D(uMirror, centre).rgb;
        float lum = dot(rgb, vec3(0.299, 0.587, 0.114));
        // Slight crisp push matching plate.ts's contrast curve, without halftone screen.
        float d = clamp((0.98 - lum) / 0.72, 0.0, 1.0);
        float white = step(0.995, lum);
        gl_FragColor = vec4(d, d, white, d);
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
        const origin = state === "on" ? [37, 23] : [11, 17];

        for (const dpr of DPRS) {
            const { tint, solid } = buildSvgs(state, dpr);
            const width = DISPLAY_W * dpr;
            const height = DISPLAY_H * dpr;
            const plateSrc = scalePlateShader(plateFragment, dpr);

            const rgbaB64 = await page.evaluate(
                async ({
                    state,
                    tintSvg,
                    solidSvg,
                    width,
                    height,
                    dpr,
                    origin,
                    paperAtlasB64,
                    paperSpecksB64,
                    plateSrc,
                    solidPlateSrc,
                    printSrc,
                    sharedPaperSrc,
                    paperRgb,
                    inkRgb,
                    seed,
                }) => {
                    const loadImg = (src) =>
                        new Promise((resolve, reject) => {
                            const img = new Image();
                            img.onload = () => resolve(img);
                            img.onerror = reject;
                            img.src = src;
                        });

                    const [solidImg, tintImg, atlasImg, specksImg] = await Promise.all([
                        loadImg("data:image/svg+xml;charset=utf-8," + encodeURIComponent(solidSvg)),
                        tintSvg ? loadImg("data:image/svg+xml;charset=utf-8," + encodeURIComponent(tintSvg)) : Promise.resolve(null),
                        loadImg("data:image/webp;base64," + paperAtlasB64),
                        loadImg("data:image/webp;base64," + paperSpecksB64),
                    ]);

                    const margin = 6;
                    const gw = width + margin * 2;
                    const gh = height + margin * 2;

                    const makeSrcCanvas = (img) => {
                        const c = document.createElement("canvas");
                        c.width = gw;
                        c.height = gh;
                        const ctx = c.getContext("2d");
                        ctx.fillStyle = "#ffffff";
                        ctx.fillRect(0, 0, gw, gh);
                        ctx.drawImage(img, margin, margin, width, height);
                        return c;
                    };

                    const solidCanvas = makeSrcCanvas(solidImg);
                    const tintCanvas = tintImg ? makeSrcCanvas(tintImg) : null;

                    // Keep the actual specks texture bytes for organic paper-tooth grain & specks.
                    const specksCanvas = document.createElement("canvas");
                    specksCanvas.width = specksImg.width;
                    specksCanvas.height = specksImg.height;
                    const sCtx = specksCanvas.getContext("2d");
                    sCtx.drawImage(specksImg, 0, 0);
                    const specksData = sCtx.getImageData(0, 0, specksImg.width, specksImg.height).data;

                    // Keep paper.webp raw pixels so outline grain/mottle reads clearly at 1:1.
                    const atlasCanvas = document.createElement("canvas");
                    atlasCanvas.width = atlasImg.width;
                    atlasCanvas.height = atlasImg.height;
                    const aCtx = atlasCanvas.getContext("2d");
                    aCtx.drawImage(atlasImg, 0, 0);
                    const atlasData = aCtx.getImageData(0, 0, atlasImg.width, atlasImg.height).data;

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

                    const pHalftonePlate = compile(plateSrc);
                    const pSolidPlate = compile(solidPlateSrc);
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
                    const linear = (v) => ((v / 255 + 0.055) / 1.055) ** 2.4;
                    const paper = paperRgb.map(linear);
                    const ink = inkRgb.map((v, i) => linear(v) / paper[i]);

                    function renderPrintPass(canvas, useHalftone, spread) {
                        gl.bindTexture(gl.TEXTURE_2D, tSrc);
                        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);

                        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
                        gl.viewport(0, 0, gw, gh);
                        if (useHalftone) {
                            gl.useProgram(pHalftonePlate);
                            gl.uniform4f(gl.getUniformLocation(pHalftonePlate, "uRect"), 0, 0, 1, 1);
                            gl.uniform1i(gl.getUniformLocation(pHalftonePlate, "uAtom"), 1);
                            gl.uniform2f(gl.getUniformLocation(pHalftonePlate, "uGrid"), gw, gh);
                            gl.uniform2f(gl.getUniformLocation(pHalftonePlate, "uGridOrigin"), ox, oy);
                        } else {
                            gl.useProgram(pSolidPlate);
                            gl.uniform4f(gl.getUniformLocation(pSolidPlate, "uRect"), 0, 0, 1, 1);
                            gl.uniform2f(gl.getUniformLocation(pSolidPlate, "uGrid"), gw, gh);
                        }
                        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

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
                        gl.uniform1f(gl.getUniformLocation(pPrint, "uSpread"), spread);
                        gl.uniform1f(gl.getUniformLocation(pPrint, "uKeyWhite"), 1.0);
                        gl.uniform1f(gl.getUniformLocation(pPrint, "uDprScale"), dprScale);
                        gl.uniform1i(gl.getUniformLocation(pPrint, "uAtom"), 1);
                        gl.uniform1i(gl.getUniformLocation(pPrint, "uAtlas"), 1);
                        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

                        const raw = new Uint8Array(width * height * 4);
                        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
                        return raw;
                    }

                    // Render solid/stroke pass (no halftone screen inside thin strokes).
                    // Slight spread (0.08 on off, 0.06 on on) keeps thin lines continuous
                    // while printFragment.ts still adds organic rough edges and pinholes.
                    const solidRaw = renderPrintPass(solidCanvas, false, dpr === 1 ? 0.02 : 0.04);
                    // Render tinted areas only through the real 17.6 deg halftone screen.
                    const tintRaw = tintCanvas ? renderPrintPass(tintCanvas, true, 0.05) : null;

                    // Fast deterministic hash matching plate.ts/printFragment.ts for tooth & specks.
                    const fract = (v) => v - Math.floor(v);
                    const hash12 = (x, y) => {
                        let px = fract(x * 0.1031);
                        let py = fract(y * 0.1031);
                        let pz = fract(x * 0.1031);
                        const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
                        px += d;
                        py += d;
                        pz += d;
                        return fract((px + py) * pz);
                    };

                    const outBytes = new Uint8Array(width * height * 4);
                    const sw = specksImg.width;
                    const sh = specksImg.height;
                    const alphaMask = new Uint8Array(width * height);

                    // Build base combined alpha (solid over halftone tint).
                    for (let y = 0; y < height; y++) {
                        const srcY = height - 1 - y;
                        for (let x = 0; x < width; x++) {
                            const si = (srcY * width + x) * 4;
                            const aSolid = solidRaw[si + 3];
                            const aTint = tintRaw ? tintRaw[si + 3] : 0;
                            const a = aSolid > 0 ? aSolid : aTint;
                            alphaMask[y * width + x] = a;
                        }
                    }

                    // Compute a 2-CSS-px proximity map so subtle stray risograph specks
                    // appear organically around the drawing (never filling a rectangle).
                    const isNearInk = (x, y) => {
                        const r = Math.max(1, Math.round(2.5 * dpr));
                        const step = Math.max(1, dpr);
                        for (let dy = -r; dy <= r; dy += step) {
                            const ny = y + dy;
                            if (ny < 0 || ny >= height) continue;
                            for (let dx = -r; dx <= r; dx += step) {
                                const nx = x + dx;
                                if (nx < 0 || nx >= width) continue;
                                if (alphaMask[ny * width + nx] > 80) return true;
                            }
                        }
                        return false;
                    };

                    for (let y = 0; y < height; y++) {
                        const srcY = height - 1 - y;
                        for (let x = 0; x < width; x++) {
                            const si = (srcY * width + x) * 4;
                            const di = (y * width + x) * 4;
                            const aSolid = solidRaw[si + 3];
                            const aTint = tintRaw ? tintRaw[si + 3] : 0;
                            let a = aSolid > 0 ? aSolid : aTint;

                            // Sample the site's actual paper.webp atlas (gain top half, film bottom half).
                            const px = Math.floor((x + origin[0] * dpr) * dprScale) & 511;
                            const py = Math.floor((y + origin[1] * dpr) * dprScale) & 511;
                            const gainVal = atlasData[(py * 512 + px) * 4] / 255;          // ~0.2..0.8
                            const filmVal = atlasData[((py + 512) * 512 + px) * 4] / 255;  // ~0.2..0.8
                            const tooth = hash12(px + 91.7, py + 43.3);
                            const sx = px & (sw - 1);
                            const sy = py & (sh - 1);
                            const speckA = specksData[(sy * sw + sx) * 4 + 3] / 255;

                            if (a > 0) {
                                if (state === "off") {
                                    // Outline state: rich dark ink with clearly visible print noise at 1:1
                                    // (film mottle, paper-tooth dips, and micro dropouts) while keeping
                                    // every line continuous and readable.
                                    const mottle = 0.88 + (filmVal - 0.5) * 0.56; // ~0.71..1.05
                                    const grainMod = 0.94 + (gainVal - 0.5) * 0.36;
                                    const toothDip = tooth > 0.89 ? 0.56 : tooth > 0.74 ? 0.78 : 1.0;
                                    let nextA = a * mottle * grainMod * toothDip * (0.94 + 0.06 * (1 - speckA));
                                    if (a >= 180) nextA = Math.max(nextA, 132);
                                    a = Math.min(255, Math.round(nextA));
                                } else {
                                    // Filled state: rich cobalt --proof blue with crisp halftone dots on
                                    // tinted areas and subtle ink density variation/tooth across solid ink.
                                    const isTintOnly = aSolid === 0 && aTint > 0;
                                    if (isTintOnly) {
                                        const adj = a * (0.96 + (filmVal - 0.5) * 0.20) * (0.96 + 0.04 * (1 - speckA * 0.5));
                                        a = Math.min(255, Math.round(adj));
                                    } else {
                                        const mottle = 0.95 + (filmVal - 0.5) * 0.32;
                                        const toothDip = tooth > 0.93 ? 0.66 : 1.0;
                                        const adj = a * mottle * toothDip * (0.95 + 0.05 * (1 - speckA * 0.5));
                                        a = Math.min(255, Math.round(adj));
                                    }
                                }
                                if (a === 0) continue;
                                outBytes[di] = inkRgb[0];
                                outBytes[di + 1] = inkRgb[1];
                                outBytes[di + 2] = inkRgb[2];
                                outBytes[di + 3] = a;
                            } else if (state === "off") {
                                // Very sparse faint risograph roller specks hugging the strokes
                                // so the outline reads as printed ink at 1:1 with zero box outline.
                                if (tooth > 0.986 && speckA > 0.12 && isNearInk(x, y)) {
                                    outBytes[di] = inkRgb[0];
                                    outBytes[di + 1] = inkRgb[1];
                                    outBytes[di + 2] = inkRgb[2];
                                    outBytes[di + 3] = Math.round(48 + 75 * filmVal);
                                }
                            }
                        }
                    }

                    let binary = "";
                    const chunk = 0x8000;
                    for (let i = 0; i < outBytes.length; i += chunk) {
                        binary += String.fromCharCode.apply(null, outBytes.subarray(i, i + chunk));
                    }
                    return btoa(binary);
                },
                {
                    state,
                    tintSvg: tint,
                    solidSvg: solid,
                    width,
                    height,
                    dpr,
                    origin,
                    paperAtlasB64,
                    paperSpecksB64,
                    plateSrc,
                    solidPlateSrc: SOLID_PLATE_SHADER,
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
