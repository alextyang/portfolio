// Bake the 12 video clock glyphs (0-9, :, en-dash) in Atkinson Hyperlegible Next
// across 4 distinct risograph variants (4 rows x 12 columns) through the print
// shader (plate.ts + printFragment.ts uAtom=true) with slightly softened noise
// into a single lossless WebP sprite: components/print/clock-glyphs.webp.
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { chromium } from "playwright-core";
import { plateFragment } from "../components/print/plate.ts";
import { printFragment } from "../components/media/printFragment.ts";
import { PAPER_SEED } from "../components/print/riso.ts";

const GLYPHS = "0123456789:\u2013";
const VARIANTS = 4;
const CELL_W = 12; // CSS px per glyph cell (24 raster px @2x)
const CELL_H = 18; // CSS px height (36 raster px @2x)
const DPR = 2;

const fontB64 = (await readFile("app/fonts/atkinson-hyperlegible-next-normal.woff2")).toString("base64");
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
try {
    const page = await browser.newPage();
    const pngB64 = await page.evaluate(async ({ glyphs, variants, cellW, cellH, dpr, fontB64, plateSrc, printSrc, seed }) => {
        const face = new FontFace("AtkinsonClock", `url(data:font/woff2;base64,${fontB64})`, { weight: "200 800" });
        await face.load();
        document.fonts.add(face);

        const w = glyphs.length * cellW * dpr;
        const rowH = cellH * dpr;
        const h = rowH * variants;
        const src = document.createElement("canvas");
        src.width = w;
        src.height = rowH;
        const ctx = src.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, rowH);
        ctx.scale(dpr, dpr);
        // Bake at dark copy ink (matching static text atoms) so strokes stay solid;
        // .case-video-time-ink applies quiet caption opacity in CSS.
        ctx.fillStyle = "rgb(20, 20, 20)";
        ctx.font = "325 14px AtkinsonClock, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (let i = 0; i < glyphs.length; i++) {
            ctx.fillText(glyphs[i], i * cellW + cellW / 2, cellH / 2 + 0.5);
        }

        const out = document.createElement("canvas");
        out.width = w;
        out.height = h;
        const gl = out.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
        if (!gl) throw new Error("WebGL2 unavailable");

        const vert = `attribute vec2 aUnit; varying vec2 vUv; void main() { vUv = aUnit; gl_Position = vec4(aUnit * 2.0 - 1.0, 0.0, 1.0); }`;
        // Slightly reduce edge jitter and stray halo specks on small 14px clock digits
        // while preserving organic risograph ink texture and variant phase diversity.
        const tunedPlate = plateSrc
            .replace("float jitter = (hash12(documentCell + 7.0) - 0.5) * 0.12;",
                     "float jitter = (hash12(documentCell + 7.0) - 0.5) * 0.07;")
            .replace("ink = max(ink, 1.0 - step(0.004 * grain, vec2(speck)));",
                     "ink = max(ink, 1.0 - step(0.0012 * grain, vec2(speck)));");

        const print = "#define PAGE_PRINT\nuniform bool uAtom;\nuniform bool uForeground;\nuniform lowp sampler2D uMask;\n" +
            printSrc.replace("#include <colorspace_fragment>", `
                if (uAtom) {
                    float a = floor(15.0 * (1.0 - exp(-1.72 * layers)) / 0.89 + 0.5) / 15.0;
                    a = clamp(a, 0.0, 1.0);
                    float level = -log(1.0 - 0.89 * a) / 1.72;
                    vec3 base = 1.055 * pow(uPaper, vec3(1.0/2.4)) - 0.055;
                    vec3 rgb = 1.055 * pow(uPaper * pow(uInk, vec3(level)), vec3(1.0/2.4)) - 0.055;
                    gl_FragColor = vec4(clamp(rgb - (1.0 - a) * base, vec3(0.0), vec3(a)), a);
                    return;
                }
            `);

        function compile(fsSrc) {
            const p = gl.createProgram();
            for (const [type, code] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, fsSrc]]) {
                const s = gl.createShader(type);
                gl.shaderSource(s, code);
                gl.compileShader(s);
                if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
                gl.attachShader(p, s);
            }
            gl.bindAttribLocation(p, 0, "aUnit");
            gl.linkProgram(p);
            if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
            return p;
        }
        const pPlate = compile(tunedPlate);
        const pPrint = compile(print);

        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        const tex = (filter) => {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            return t;
        };
        const tSrc = tex(gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);

        const tPlate = tex(gl.NEAREST);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, rowH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tPlate, 0);

        const linear = x => ((x / 255 + 0.055) / 1.055) ** 2.4;
        const paper = [238, 239, 243].map(linear);
        const ink = [45, 56, 138].map((x, i) => linear(x) / paper[i]);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.disable(gl.DITHER);

        // Render each variant row with a distinct screen/grain origin and paper seed.
        // Variant 0 is at the top of the output PNG (WebGL y = (variants - 1 - v) * rowH).
        const offsets = [
            [0, 0],
            [41, 29],
            [89, 67],
            [137, 113],
        ];
        for (let v = 0; v < variants; v++) {
            const [ox, oy] = offsets[v];
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.viewport(0, 0, w, rowH);
            gl.useProgram(pPlate);
            gl.bindTexture(gl.TEXTURE_2D, tSrc);
            gl.uniform1i(gl.getUniformLocation(pPlate, "uAtom"), 1);
            gl.uniform2f(gl.getUniformLocation(pPlate, "uGrid"), w, rowH);
            gl.uniform2f(gl.getUniformLocation(pPlate, "uGridOrigin"), ox, oy);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            const destY = (variants - 1 - v) * rowH;
            gl.viewport(0, destY, w, rowH);
            gl.useProgram(pPrint);
            gl.bindTexture(gl.TEXTURE_2D, tPlate);
            gl.uniform3fv(gl.getUniformLocation(pPrint, "uPaper"), paper);
            gl.uniform3fv(gl.getUniformLocation(pPrint, "uInk"), ink);
            gl.uniform1f(gl.getUniformLocation(pPrint, "uSeed"), seed + v * 19.7);
            gl.uniform1f(gl.getUniformLocation(pPrint, "uSpread"), 0.05);
            gl.uniform1i(gl.getUniformLocation(pPrint, "uAtom"), 1);
            gl.uniform1i(gl.getUniformLocation(pPrint, "uForeground"), 0);
            gl.uniform2f(gl.getUniformLocation(pPrint, "uGrid"), w, rowH);
            gl.uniform2f(gl.getUniformLocation(pPrint, "uGridOrigin"), ox, oy);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        return out.toDataURL("image/png").split(",")[1];
    }, { glyphs: GLYPHS, variants: VARIANTS, cellW: CELL_W, cellH: CELL_H, dpr: DPR, fontB64, plateSrc: plateFragment, printSrc: printFragment, seed: PAPER_SEED });

    const info = await sharp(Buffer.from(pngB64, "base64"))
        .webp({ lossless: true, effort: 6 })
        .toFile("components/print/clock-glyphs.webp");
    console.log("Baked components/print/clock-glyphs.webp:", info);
} finally {
    await browser.close();
}
