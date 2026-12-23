import { printFragment } from "../media/printFragment";
import { plateFragment } from "./plate";
import { PAPER_SEED, risoFragment } from "./riso";

// The first two targets store the top row at v=0. Only the final screen
// quad is flipped (by the shared print shader), never the uploaded pixels.
const vertex = /* glsl */ `
    attribute vec2 aUnit;
    varying vec2 vUv;
    uniform vec4 uRect;
    void main() {
        vUv = aUnit;
        gl_Position = vec4((uRect.xy + vUv * uRect.zw) * 2.0 - 1.0, 0.0, 1.0);
    }
`;
const composite = /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uTexture;
    uniform vec4 uCrop;
    uniform vec2 uSize;
    uniform float uRadius;
    uniform float uOpacity;
    uniform float uDpr;
    uniform vec4 uWindow;
    void main() {
        vec2 p = (vUv - uWindow.xy) / uWindow.zw;
        vec2 d = max(abs(p - 0.5) * uSize - (uSize * 0.5 - uRadius), 0.0);
        float mask = uRadius > 0.0 ? clamp(0.5 - (length(d) - uRadius) * uDpr, 0.0, 1.0) : 1.0;
        if (mask <= 0.0) discard;
        gl_FragColor = texture2D(uTexture, uCrop.xy + vUv * uCrop.zw) * (uOpacity * mask);
    }
`;
// Linear-paired symmetric separable gaussian, sigma 4 texels (exact equivalent
// of the 25-tap -12..12 kernel on a LINEAR-filtered texture, with 0 exp() calls).
const blurFragment = /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uTexture;
    uniform vec2 uStep;
    void main() {
        vec4 sum = texture2D(uTexture, vUv) * 0.09990836;
        sum += (texture2D(uTexture, vUv + uStep * 1.47657965) + texture2D(uTexture, vUv - uStep * 1.47657965)) * 0.18500332;
        sum += (texture2D(uTexture, vUv + uStep * 3.44552954) + texture2D(uTexture, vUv - uStep * 3.44552954)) * 0.13601227;
        sum += (texture2D(uTexture, vUv + uStep * 5.41489885) + texture2D(uTexture, vUv - uStep * 5.41489885)) * 0.07817687;
        sum += (texture2D(uTexture, vUv + uStep * 7.38491214) + texture2D(uTexture, vUv - uStep * 7.38491214)) * 0.03512782;
        sum += (texture2D(uTexture, vUv + uStep * 9.35577489) + texture2D(uTexture, vUv - uStep * 9.35577489)) * 0.01233833;
        sum += (texture2D(uTexture, vUv + uStep * 11.32766830) + texture2D(uTexture, vUv - uStep * 11.32766830)) * 0.00338721;
        gl_FragColor = sum;
    }
`;
const print = "#define PAGE_PRINT\nuniform bool uAtom;\nuniform bool uForeground;\nuniform highp vec3 uPaperSrgb;\nuniform lowp sampler2D uMask;\n" + printFragment.replace("#include <colorspace_fragment>", `
    // Same reconstructed dots, film and pinholes, without paper. Space 64
    // palette entries by optical opacity: 16 turned the smooth film mottle
    // of solid ink into hard-edged darker patches; 64 matches continuous
    // ink by eye at about half its lossless size.
    // Convert the selected ink back to premultiplied sRGB over mean paper.
    if (uAtom) {
        if (layers <= 0.0) {
            gl_FragColor = vec4(0.0);
            return;
        }
        float a = floor(63.0 * (1.0 - exp(-1.72 * layers)) / 0.89 + 0.5) / 63.0;
        a = clamp(a, 0.0, 1.0);
        if (a <= 0.0) {
            gl_FragColor = vec4(0.0);
            return;
        }
        float level = -log(1.0 - 0.89 * a) / 1.72;
        vec3 rgb = 1.055 * pow(uPaper * pow(uInk, vec3(level)), vec3(1.0/2.4)) - 0.055;
        gl_FragColor = vec4(clamp(rgb - (1.0 - a) * uPaperSrgb, vec3(0.0), vec3(a)), a);
        return;
    }
    vec3 c = gl_FragColor.rgb;
    gl_FragColor.rgb = mix(12.92 * c, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055,
                           step(vec3(0.0031308), c));
    // The DOM mirror already carries the poster key, the panel's actual
    // paper opacity and the antialiased edge. Key by coverage, never colour:
    // a white panel and an empty margin have identical RGB.
    if (uForeground) gl_FragColor *= texture2D(uMask, vec2(vUv.x, 1.0 - vUv.y)).a;
`);

type GL = WebGLRenderingContext | WebGL2RenderingContext;
export type MediaBox = { rect: DOMRect; radius: number; tone?: number; baked?: HTMLImageElement; native?: boolean };
export type Layer = {
    texture: WebGLTexture;
    rect: DOMRect;
    opacity?: number;
    radius?: number;
    crop?: [number, number, number, number];
    // Round corners of a larger box than the (clipped) layer: where that box
    // lies in this layer's unit square, and its size in CSS pixels.
    window?: [number, number, number, number];
    size?: [number, number];
};

function program(gl: GL, fragment: string) {
    const handle = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(handle, shader);
        gl.deleteShader(shader);
    }
    gl.bindAttribLocation(handle, 0, "aUnit");
    gl.linkProgram(handle);
    const locations = new Map<string, WebGLUniformLocation | null>();
    return {
        handle,
        uniform(name: string) {
            if (!locations.has(name)) locations.set(name, gl.getUniformLocation(handle, name));
            return locations.get(name)!;
        },
    };
}

type Pass = ReturnType<typeof program>;

// Top half: expanded paper gain. Bottom half: expanded base film.
// Use floor/fract rather than viewport UVs, including on negative gutters.
const sharedPaper = /* glsl */ `
    #define SHARED_PAPER
    uniform highp sampler2D uAtlas;
    highp vec2 paperFactors(highp vec2 p) {
        highp vec2 uv = fract((floor(p) + 0.5) / 512.0) * vec2(1.0, 0.5);
        highp vec2 f = vec2(texture2D(uAtlas, uv).r, texture2D(uAtlas, uv + vec2(0.0, 0.5)).r);
        return 1.0 + (f - 0.5) / vec2(8.0, 3.0);
    }
`;

// The probe is the only context a rejected adapter may see. Never link
// programs, upload pixels or retry with relaxed attributes on software.
export function probe(canvas: HTMLCanvasElement | OffscreenCanvas) {
    const options = { alpha: true, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true };
    for (const name of ["webgl2", "webgl"] as const) {
        try {
            const gl = canvas.getContext(name, options) as GL | null;
            if (!gl || gl.isContextLost()) continue;
            const info = gl.getExtension("WEBGL_debug_renderer_info");
            const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) as string;
            if (!renderer || /swiftshader|llvmpipe|softpipe|\bwarp\b|basic render|software|swrast|lavapipe/i.test(renderer)) {
                gl.getExtension("WEBGL_lose_context")?.loseContext();
                return { renderer };
            }
            return { gl, renderer };
        } catch { /* Context creation can also throw under a browser GPU policy. */ }
    }
    return null;
}

type Target = { mirror: WebGLTexture; plate: WebGLTexture; gw: number; gh: number; bytes: number; mirrorKey?: string };

const MAX_TARGET_POOL_BYTES = 32 * 1024 * 1024;
const LARGE_ATOM_PIXELS = 1024 * 1024;

export class PrintGL {
    private readonly passes;
    private readonly parallel;
    private readonly quad;
    private readonly fbo;
    private readonly textures = new Set<WebGLTexture>();
    private readonly targets = new Map<string, Target>();
    private targetBytes = 0;
    private readonly atomTarget: Target;
    private coverage?: { texture: WebGLTexture; image: HTMLImageElement };
    private blurTargets?: { a: WebGLTexture; b: WebGLTexture; width: number; height: number; key?: string };
    constructor(private readonly gl: GL, readonly atlas?: HTMLImageElement | ImageBitmap) {
        this.parallel = gl.getExtension("KHR_parallel_shader_compile");
        // Issue all compile/link requests before querying *any* link status.
        const paper = atlas ? sharedPaper : "";
        this.passes = [composite, plateFragment, paper + print, paper + risoFragment, paper + "#define RISO_READ\n" + risoFragment, blurFragment]
            .map(source => program(gl, source));
        gl.flush();
        this.quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        this.fbo = gl.createFramebuffer();
        this.atomTarget = { mirror: this.texture(), plate: this.texture(gl.NEAREST), gw: 0, gh: 0, bytes: 0 };
        if (atlas) {
            gl.activeTexture(gl.TEXTURE1);
            this.texture(gl.NEAREST);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
            gl.activeTexture(gl.TEXTURE0);
        }
    }

    ready() {
        const { gl, parallel } = this;
        if (parallel && this.passes.some(({ handle }) =>
            !gl.getProgramParameter(handle, parallel.COMPLETION_STATUS_KHR))) return false;
        for (const { handle } of this.passes) {
            if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
                throw new Error(gl.getProgramInfoLog(handle) || "Page print shader link failed");
            }
        }
        this.initPaper(this.passes[2], true);
        this.initPaper(this.passes[3], false);
        this.initPaper(this.passes[4], false);
        return true;
    }

    private initPaper({ handle, uniform }: Pass, withPaperSrgb: boolean) {
        const gl = this.gl;
        gl.useProgram(handle);
        const linear = (x: number) => ((x / 255 + 0.055) / 1.055) ** 2.4;
        const paper = [238, 239, 243].map(linear);
        gl.uniform3fv(uniform("uPaper"), paper);
        if (withPaperSrgb) {
            gl.uniform3fv(uniform("uPaperSrgb"), paper.map(c => 1.055 * (c ** (1 / 2.4)) - 0.055));
        }
        gl.uniform3fv(uniform("uInk"), [45, 56, 138].map((x, i) => linear(x) / paper[i]));
        gl.uniform1f(uniform("uSeed"), PAPER_SEED);
        if (this.atlas) gl.uniform1i(uniform("uAtlas"), 1);
    }

    texture(filter: number = this.gl.LINEAR) {
        const gl = this.gl;
        const texture = gl.createTexture()!;
        this.textures.add(texture);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return texture;
    }

    release(texture: WebGLTexture) {
        this.textures.delete(texture);
        this.gl.deleteTexture(texture);
    }

    allocate(texture: WebGLTexture, width: number, height: number) {
        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }

    patch(texture: WebGLTexture, x: number, y: number, canvas: HTMLCanvasElement) {
        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        return canvas.width * canvas.height * 4;
    }

    upload(texture: WebGLTexture, source: TexImageSource) {
        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        // Always use texImage2D on video/canvas: on WebKit texSubImage2D on a
        // hardware video surface can force a CPU copy instead of zero-copy.
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    }

    private getTargets(gw: number, gh: number, ephemeral: boolean) {
        if (ephemeral) {
            const t = this.atomTarget;
            if (t.gw !== gw || t.gh !== gh) {
                this.allocate(t.mirror, gw, gh);
                this.allocate(t.plate, gw, gh);
                t.gw = gw;
                t.gh = gh;
                t.bytes = gw * gh * 8;
                t.mirrorKey = undefined;
            }
            return t;
        }
        const key = `${gw}x${gh}`;
        const existing = this.targets.get(key);
        if (existing) {
            this.targets.delete(key);
            this.targets.set(key, existing);
            return existing;
        }
        const bytes = gw * gh * 8;
        while (this.targets.size > 0 && (this.targets.size >= 4 || this.targetBytes + bytes > MAX_TARGET_POOL_BYTES)) {
            const oldestKey = this.targets.keys().next().value!;
            const oldest = this.targets.get(oldestKey)!;
            this.targets.delete(oldestKey);
            this.targetBytes -= oldest.bytes;
            this.release(oldest.mirror);
            this.release(oldest.plate);
        }
        const mirror = this.texture();
        const plate = this.texture(this.gl.NEAREST);
        this.allocate(mirror, gw, gh);
        this.allocate(plate, gw, gh);
        const created: Target = { mirror, plate, gw, gh, bytes };
        this.targets.set(key, created);
        this.targetBytes += bytes;
        return created;
    }

    // Skip the normal print where a media pass or empty frame hole covers it.
    // Leave corners and enough room for the normal paper reconstruction kernel.
    private edges(width: number, height: number, inset: number, box?: MediaBox,
        x = 0, y = 0, scale = 1, flip = false, hole?: DOMRect, holePad = 0) {
        const gl = this.gl;
        let x0 = inset, y0 = inset, x1 = width - inset, y1 = height - inset;
        if (box) {
            const pad = box.radius * scale + 12;
            x0 = Math.max(0, Math.ceil((box.rect.left - x) * scale + pad));
            x1 = Math.min(width, Math.floor((box.rect.right - x) * scale - pad));
            y0 = Math.max(0, Math.ceil((box.rect.top - y) * scale + pad));
            y1 = Math.min(height, Math.floor((box.rect.bottom - y) * scale - pad));
            if (flip) [y0, y1] = [height - y1, height - y0];
        } else if (hole) {
            x0 = Math.max(0, Math.ceil((hole.left - x) * scale + holePad));
            x1 = Math.min(width, Math.floor((hole.right - x) * scale - holePad));
            y0 = Math.max(0, Math.ceil((hole.top - y) * scale + holePad));
            y1 = Math.min(height, Math.floor((hole.bottom - y) * scale - holePad));
            if (flip) [y0, y1] = [height - y1, height - y0];
        }
        if ((!inset && !box && !hole) || x1 <= x0 || y1 <= y0) {
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            return;
        }
        gl.enable(gl.SCISSOR_TEST);
        const strip = (x: number, y: number, w: number, h: number) => {
            if (!w || !h) return;
            gl.scissor(x, y, w, h);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
        strip(0, 0, width, y0);
        strip(0, y1, width, height - y1);
        strip(0, y0, x0, y1 - y0);
        strip(x1, y0, width - x1, y1 - y0);
        gl.disable(gl.SCISSOR_TEST);
    }

    private riso(source: Layer, media: MediaBox, crop: DOMRect, d: number, outW: number, outH: number, colourMix = 0) {
        const { gl } = this;
        const [, , , live, baked] = this.passes;
        const ink = media.baked ? baked : live;
        const { rect: box, radius } = media;
        const x = Math.round(crop.x * d), y = Math.round(crop.y * d);
        const x0 = Math.max(x, Math.floor(box.left * d)), y0 = Math.max(y, Math.floor(box.top * d));
        const x1 = Math.min(x + outW, Math.ceil(box.right * d)), y1 = Math.min(y + outH, Math.ceil(box.bottom * d));
        if (x1 <= x0 || y1 <= y0) return 0;
        let uploaded = 0;
        const bindPass = ({ handle, uniform }: Pass) => {
            gl.useProgram(handle);
            gl.uniform4f(uniform("uRect"), 0, 0, 1, 1);
            const r = source.rect;
            gl.uniform4f(uniform("uSource"), r.x * d, r.y * d, r.width * d, r.height * d);
            gl.uniform4f(uniform("uBox"), box.x * d, box.y * d, box.width * d, box.height * d);
            gl.uniform1f(uniform("uTone"), media.tone ?? 0);
            gl.uniform1f(uniform("uColourMix"), colourMix);
        };
        if (media.baked) {
            // Already covered: one texture read and the same paper stage.
            const image = media.baked;
            const exact = Math.abs(image.naturalWidth - Math.round(box.width * d)) <= 1
                && Math.abs(image.naturalHeight - Math.round(box.height * d)) <= 1;
            const filter = exact ? gl.NEAREST : gl.LINEAR;
            if (this.coverage?.image !== image) {
                const texture = this.coverage?.texture ?? this.texture(filter);
                gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
                if ("R8" in gl) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image);
                else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
                uploaded = image.naturalWidth * image.naturalHeight * ("R8" in gl ? 1 : 4);
                this.coverage = { texture, image };
            } else {
                gl.bindTexture(gl.TEXTURE_2D, this.coverage.texture);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
            }
            bindPass(ink);
            gl.uniform4f(ink.uniform("uSource"), box.x * d, box.y * d, box.width * d, box.height * d);
        } else {
            gl.bindTexture(gl.TEXTURE_2D, source.texture);
            bindPass(ink);
        }
        gl.uniform2f(ink.uniform("uOutput"), x, y + outH);
        gl.uniform1f(ink.uniform("uRadius"), radius * d);
        gl.enable(gl.BLEND);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x0 - x, y + outH - y1, x1 - x0, y1 - y0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.BLEND);
        return uploaded;
    }

    private compose(layers: Layer[], left: number, top: number, w: number, h: number, dpr = 1) {
        const { gl } = this;
        const u = this.passes[0].uniform;
        for (const { texture, rect, opacity = 1, radius = 0, crop, window, size } of layers) {
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.uniform4f(u("uRect"), (rect.x - left) / w, (rect.y - top) / h, rect.width / w, rect.height / h);
            gl.uniform4fv(u("uCrop"), crop ?? [0, 0, 1, 1]);
            gl.uniform4fv(u("uWindow"), window ?? [0, 0, 1, 1]);
            gl.uniform2f(u("uSize"), size?.[0] ?? rect.width, size?.[1] ?? rect.height);
            gl.uniform1f(u("uRadius"), radius);
            gl.uniform1f(u("uOpacity"), opacity);
            gl.uniform1f(u("uDpr"), dpr);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
    }

    // Blur what sits behind a frosted panel, like CSS backdrop-filter, at a
    // quarter of the blur radius per texel: the sharp sources are composed
    // once into a small target, then blurred in two separable passes. The
    // cost scales with the panel's area / (sigma/4)^2, never the viewport's
    // pixels. The edge is clamped, as in the CSS backdrop. Returns the
    // texture to composite over `area` (document CSS px) with linear filtering.
    backdrop(sources: Layer[], area: DOMRect, sigma: number, key?: string) {
        const { gl } = this;
        const width = Math.max(1, Math.ceil(area.width * 4 / sigma));
        const height = Math.max(1, Math.ceil(area.height * 4 / sigma));
        let t = this.blurTargets;
        if (!t) t = this.blurTargets = { a: this.texture(), b: this.texture(), width: 0, height: 0 };
        if (t.width !== width || t.height !== height) {
            this.allocate(t.a, width, height);
            this.allocate(t.b, width, height);
            t.width = width;
            t.height = height;
            t.key = undefined;
        } else if (key !== undefined && t.key === key) {
            return t.a;
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        gl.viewport(0, 0, width, height);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.a, 0);
        gl.clearColor(1, 1, 1, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.useProgram(this.passes[0].handle);
        this.compose(sources, area.x, area.y, area.width, area.height, 4 / sigma);
        gl.disable(gl.BLEND);
        const blur = this.passes[5];
        gl.useProgram(blur.handle);
        gl.uniform4f(blur.uniform("uRect"), 0, 0, 1, 1);
        const run = (from: WebGLTexture, to: WebGLTexture, x: number, y: number) => {
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0);
            gl.bindTexture(gl.TEXTURE_2D, from);
            gl.uniform2f(blur.uniform("uStep"), x, y);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
        run(t.a, t.b, 1 / width, 0);
        run(t.b, t.a, 0, 1 / height);
        t.key = key;
        return t.a;
    }

    // One plate cell per raster pixel. Snap in document space, not relative
    // to the band or dirty box. Six extra texels cover the unsharp mask,
    // reconstruction and warp on each side of every crop.
    draw(layers: Layer[], rect: DOMRect, dpr: number, canvas: HTMLCanvasElement | null,
        { x = 0, y = 0, figures, video, foreground = false, atom = false, pool = false, hole, mirrorKey, colourMix = 0 }: {
            x?: number; y?: number; foreground?: boolean; atom?: boolean; pool?: boolean;
            figures?: MediaBox[]; video?: MediaBox; hole?: DOMRect; mirrorKey?: string; colourMix?: number;
        } = {}) {
        const { gl } = this;
        const [compose, screen, paper] = this.passes;
        const width = Math.round(rect.width * dpr), height = Math.round(rect.height * dpr);
        if (canvas) {
            if (gl.canvas.width < width) gl.canvas.width = width;
            if (gl.canvas.height < height) gl.canvas.height = height;
        } else {
            if (gl.canvas.width !== width) gl.canvas.width = width;
            if (gl.canvas.height !== height) gl.canvas.height = height;
        }

        // Fast path for a pre-baked .riso-W.png plate: one texture read + live
        // paper.webp atlas + antialiased rounded corners (T-31), skipping
        // mirror/compose/screen/paper passes completely.
        if (figures?.length === 1 && figures[0].baked && !video && !foreground && !atom &&
            Math.abs(figures[0].rect.x - rect.x) < 0.5 && Math.abs(figures[0].rect.y - rect.y) < 0.5 &&
            Math.abs(figures[0].rect.width - rect.width) < 0.5 && Math.abs(figures[0].rect.height - rect.height) < 0.5) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, width, height);
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(0, 0, width, height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.disable(gl.SCISSOR_TEST);
            const uploaded = this.riso(layers[0], figures[0], rect, dpr, width, height);
            if (canvas) {
                const ctx = canvas.getContext("2d", { alpha: true })!;
                ctx.clearRect(x, y, width, height);
                ctx.drawImage(gl.canvas, 0, gl.canvas.height - height, width, height, x, y, width, height);
            }
            return uploaded;
        }

        // Fast path for a standalone uncropped opaque live case video: sample
        // the uploaded video texture directly in riso() and skip the mirror,
        // compose, screen, and paper passes entirely.
        if (video && !figures?.length && !foreground && !atom && !hole && layers.length === 1 &&
            (layers[0].opacity ?? 1) >= 1 &&
            (!layers[0].crop || (layers[0].crop[0] === 0 && layers[0].crop[1] === 0 && layers[0].crop[2] === 1 && layers[0].crop[3] === 1)) &&
            Math.abs(layers[0].rect.x - video.rect.x) < 0.5 && Math.abs(layers[0].rect.y - video.rect.y) < 0.5 &&
            Math.abs(layers[0].rect.width - video.rect.width) < 0.5 && Math.abs(layers[0].rect.height - video.rect.height) < 0.5) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, width, height);
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(0, 0, width, height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.disable(gl.SCISSOR_TEST);
            this.riso(layers[0], video, rect, dpr, width, height, colourMix);
            if (canvas) {
                const ctx = canvas.getContext("2d", { alpha: true })!;
                ctx.clearRect(x, y, width, height);
                ctx.drawImage(gl.canvas, 0, gl.canvas.height - height, width, height, x, y, width, height);
            }
            return 0;
        }

        const margin = 6;
        const ox = Math.round(rect.x * dpr) - margin, oy = Math.round(rect.y * dpr) - margin;
        const gw = width + 2 * margin, gh = height + 2 * margin;
        const left = ox / dpr, top = oy / dpr;
        const w = gw / dpr, h = gh / dpr;
        const target = this.getTargets(gw, gh, atom && !pool);
        const standaloneVideo = !!video && !figures?.length && !foreground && !atom && !hole;
        const reuseMirror = !atom && !video && !figures?.length && !foreground &&
            mirrorKey !== undefined && target.mirrorKey === mirrorKey;

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        if (!reuseMirror) {
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.mirror, 0);
            gl.viewport(0, 0, gw, gh);
            gl.clearColor(1, 1, 1, foreground ? 0 : 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.enable(gl.BLEND);
            gl.useProgram(compose.handle);
            this.compose(layers, left, top, w, h, dpr);
            gl.disable(gl.BLEND);
            target.mirrorKey = (!atom && !video && !figures?.length && !foreground) ? mirrorKey : undefined;
        }

        // Case videos cover their whole rounded box via riso(); clearing the
        // target avoids opaque corner rings or stale pixels on reused canvases.
        if (standaloneVideo) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, width, height);
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(0, 0, width, height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.disable(gl.SCISSOR_TEST);
            this.riso({ texture: target.mirror, rect: new DOMRect(left, top, w, h) }, video, rect, dpr, width, height, colourMix);
            if (canvas) {
                const ctx = canvas.getContext("2d", { alpha: true })!;
                ctx.clearRect(x, y, width, height);
                ctx.drawImage(gl.canvas, 0, gl.canvas.height - height, width, height, x, y, width, height);
            }
            return 0;
        }

        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.plate, 0);
        gl.viewport(0, 0, gw, gh);
        gl.useProgram(screen.handle);
        gl.bindTexture(gl.TEXTURE_2D, target.mirror);
        gl.uniform4f(screen.uniform("uRect"), 0, 0, 1, 1);
        gl.uniform1i(screen.uniform("uAtom"), Number(atom));
        gl.uniform2f(screen.uniform("uGrid"), gw, gh);
        gl.uniform2f(screen.uniform("uGridOrigin"), ox, oy);
        // The plate also needs its grid margin and the reconstruction kernel.
        const edge = video ? Math.ceil(video.radius * dpr) + 2 : 0;
        const still = figures?.find(f => f.baked);
        this.edges(gw, gh, edge ? edge + 24 : 0, still, left, top, dpr, false, hole, 4);

        // Crop in the final viewport, not by clamping the kernel at a seam.
        const crop = [-margin / width, -margin / height, gw / width, gh / height];
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, width, height);
        if (hole || video) {
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(0, 0, width, height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.disable(gl.SCISSOR_TEST);
        }
        gl.useProgram(paper.handle);
        gl.bindTexture(gl.TEXTURE_2D, target.plate);
        gl.uniform1i(paper.uniform("uAtom"), Number(atom));
        gl.uniform1i(paper.uniform("uForeground"), Number(foreground));
        if (foreground) {
            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, target.mirror);
            gl.uniform1i(paper.uniform("uMask"), 2);
            gl.activeTexture(gl.TEXTURE0);
        }
        gl.uniform4fv(paper.uniform("uRect"), crop);
        gl.uniform2f(paper.uniform("uGrid"), gw, gh);
        gl.uniform2f(paper.uniform("uGridOrigin"), ox, oy);
        if (atom) gl.disable(gl.DITHER);
        this.edges(width, height, edge, still, rect.x, rect.y, dpr, true, hole, 0);

        if (atom) gl.enable(gl.DITHER);

        // Native and unmatched stills use the toned band. Live outputs
        // keep sampling the 1:1 composite, including the video crop.
        let uploaded = 0;
        for (const figure of figures ?? []) if (!figure.native) uploaded += this.riso(layers[0], figure, rect, dpr, width, height);
        if (video) this.riso({ texture: target.mirror, rect: new DOMRect(left, top, w, h) }, video, rect, dpr, width, height, colourMix);

        // GPU canvas-to-canvas copy, before the WebGL drawing buffer is
        // discarded. No readPixels, encoding or async bitmap lifetime/races.
        if (canvas) {
            const needsAlpha = foreground || atom || !!video;
            const ctx = canvas.getContext("2d", { alpha: needsAlpha })!;
            if (needsAlpha) ctx.clearRect(x, y, width, height);
            ctx.drawImage(gl.canvas, 0, gl.canvas.height - height, width, height, x, y, width, height);
        }
        return uploaded;
    }

    // Reclaim stale full-viewport targets and oversized drawing/scratch buffers
    // on viewport resize (never per individual atom draw).
    trimViewport(vw: number, vh: number) {
        const { gl } = this;
        const targetW = Math.max(1, vw) + 12;
        const targetH = Math.max(1, vh) + 12;
        for (const [key, t] of Array.from(this.targets.entries())) {
            const exact = t.gw === targetW && t.gh === targetH;
            if (!exact && (t.gw > targetW || t.gh > targetH || t.bytes > 8 * 1024 * 1024)) {
                this.targets.delete(key);
                this.targetBytes -= t.bytes;
                this.release(t.mirror);
                this.release(t.plate);
            }
        }
        if (this.blurTargets && (this.blurTargets.width > Math.ceil(vw / 2) || this.blurTargets.height > Math.ceil(vh / 2))) {
            this.release(this.blurTargets.a);
            this.release(this.blurTargets.b);
            this.blurTargets = undefined;
        }
        if (this.atomTarget.gw > targetW || this.atomTarget.gh > targetH ||
            this.atomTarget.gw * this.atomTarget.gh > LARGE_ATOM_PIXELS) {
            this.allocate(this.atomTarget.mirror, 1, 1);
            this.allocate(this.atomTarget.plate, 1, 1);
            this.atomTarget.gw = 1;
            this.atomTarget.gh = 1;
            this.atomTarget.bytes = 8;
            this.atomTarget.mirrorKey = undefined;
        }
        const safeW = Math.max(1, vw);
        const safeH = Math.max(1, vh);
        if (gl.canvas.width * gl.canvas.height > safeW * safeH * 1.25) {
            gl.canvas.width = safeW;
            gl.canvas.height = safeH;
        }
    }

    // Release page-scoped pools and oversized scratch targets on navigation.
    trim() {
        const { gl } = this;
        for (const t of this.targets.values()) {
            this.release(t.mirror);
            this.release(t.plate);
        }
        this.targets.clear();
        this.targetBytes = 0;
        if (this.coverage) {
            this.release(this.coverage.texture);
            this.coverage = undefined;
        }
        if (this.blurTargets) {
            this.release(this.blurTargets.a);
            this.release(this.blurTargets.b);
            this.blurTargets = undefined;
        }
        if (this.atomTarget.gw * this.atomTarget.gh > LARGE_ATOM_PIXELS) {
            this.allocate(this.atomTarget.mirror, 1, 1);
            this.allocate(this.atomTarget.plate, 1, 1);
            this.atomTarget.gw = 1;
            this.atomTarget.gh = 1;
            this.atomTarget.bytes = 8;
        }
        this.atomTarget.mirrorKey = undefined;
        gl.canvas.width = 1;
        gl.canvas.height = 1;
    }

    dispose() {
        for (const { handle } of this.passes) this.gl.deleteProgram(handle);
        this.gl.deleteFramebuffer(this.fbo);
        this.gl.deleteBuffer(this.quad);
        this.targets.clear();
        this.targetBytes = 0;
        this.coverage = undefined;
        this.blurTargets = undefined;
        for (const texture of this.textures) this.release(texture);
        this.gl.canvas.width = 0;
        this.gl.canvas.height = 0;
    }
}
