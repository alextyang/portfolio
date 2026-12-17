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
    void main() {
        vec2 d = max(abs(vUv - 0.5) * uSize - (uSize * 0.5 - uRadius), 0.0);
        if (dot(d, d) > uRadius * uRadius) discard;
        gl_FragColor = texture2D(uTexture, uCrop.xy + vUv * uCrop.zw) * uOpacity;
    }
`;
const print = "#define PAGE_PRINT\n" + printFragment.replace("#include <colorspace_fragment>", `
    vec3 c = gl_FragColor.rgb;
    gl_FragColor.rgb = mix(12.92 * c, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055,
                           step(vec3(0.0031308), c));
`);

type GL = WebGLRenderingContext | WebGL2RenderingContext;
export type MediaBox = { rect: DOMRect; radius: number; tone?: number; baked?: HTMLImageElement };
export type Layer = {
    texture: WebGLTexture;
    rect: DOMRect;
    opacity?: number;
    radius?: number;
    crop?: [number, number, number, number];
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

export function getGL(canvas: HTMLCanvasElement) {
    const options = { alpha: false, antialias: false, depth: false, stencil: false };
    for (const name of ["webgl2", "webgl"] as const) {
        try {
            const gl = canvas.getContext(name, options) as GL | null;
            if (gl) return gl;
        } catch { /* Context creation can also throw under a browser GPU policy. */ }
    }
    return null;
}

export class PrintGL {
    private readonly passes;
    private readonly parallel;
    private readonly quad;
    private readonly fbo;
    private readonly mirror;
    private readonly plate;
    private readonly textures = new Set<WebGLTexture>();
    private coverage?: { texture: WebGLTexture; image: HTMLImageElement };
    private soft?: { texture: WebGLTexture; width: number; height: number };
    private gridWidth = 0;
    private gridHeight = 0;
    private grainPasses?: [Pass, Pass];
    private grainDisabled = false;
    private lastView = "";
    private grain?: { texture: WebGLTexture; width: number; height: number; view: string };

    constructor(private readonly gl: GL) {
        this.parallel = gl.getExtension("KHR_parallel_shader_compile");
        // Issue all compile/link requests before querying *any* link status.
        this.passes = [composite, plateFragment, print, "#define RISO_SOFT\n" + risoFragment,
            risoFragment, "#define RISO_READ\n" + risoFragment]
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
        this.mirror = this.texture();
        this.plate = this.texture(gl.NEAREST);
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
        this.initPaper(this.passes[2]);
        this.initPaper(this.passes[4]);
        gl.uniform1i(this.passes[4].uniform("uSoft"), 2);
        this.initPaper(this.passes[5]);
        return true;
    }

    private initPaper({ handle, uniform }: Pass) {
        const gl = this.gl;
        gl.useProgram(handle);
        const linear = (x: number) => ((x / 255 + 0.055) / 1.055) ** 2.4;
        const paper = [238, 239, 243].map(linear);
        gl.uniform3fv(uniform("uPaper"), paper);
        gl.uniform3fv(uniform("uInk"), [45, 56, 138].map((x, i) => linear(x) / paper[i]));
        gl.uniform1f(uniform("uSeed"), PAPER_SEED);
    }

    dropGrain() {
        if (this.grain) this.release(this.grain.texture);
        this.grain = undefined;
        this.lastView = "";
    }

    // Cache only the two position-dependent factors, never a video frame.
    // RG32F preserves the shader floats. Cap the extra target at 40 MiB;
    // other sizes, WebGL 1 and unsupported drivers use the ordinary pass.
    private livePaper(rect: number[], ox: number, oy: number) {
        const { gl, parallel, gridWidth: gw, gridHeight: gh } = this;
        const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
        if (this.grainDisabled || !("RG32F" in gl) || width * height * 8 > 40 * 1024 * 1024) return;
        // vUv depends on the exact crop, including sub-cell scroll phase.
        // Wait for a repeated view, so moving the viewport needs no prepass.
        const view = [width, height, gw, gh, ox, oy, ...rect].join(",");
        if (this.lastView !== view) {
            this.lastView = view;
            return;
        }
        if (!this.grainPasses) {
            if (!gl.getExtension("EXT_color_buffer_float")) {
                this.grainDisabled = true;
                return;
            }
            this.grainPasses = [
                program(gl, "#define WRITE_GRAIN\n" + print),
                program(gl, "#define READ_GRAIN\n" + print),
            ];
            gl.flush();
        }
        const [write, read] = this.grainPasses;
        if (this.grain?.view === view) return read;
        // A scroll changes phase and origin but not usually target size.
        // Refill the existing storage instead of allocating it on each stop.
        if (!this.grain || this.grain.width !== width || this.grain.height !== height) {
            if (parallel && this.grainPasses.some(p => !gl.getProgramParameter(p.handle, parallel.COMPLETION_STATUS_KHR))) return;
            if (this.grainPasses.some(p => !gl.getProgramParameter(p.handle, gl.LINK_STATUS))) {
                this.grainDisabled = true;
                return;
            }
            if (this.grain) this.release(this.grain.texture);
            const texture = this.texture(gl.NEAREST);
            this.grain = { texture, width, height, view: "" };
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, width, height, 0, gl.RG, gl.FLOAT, null);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                this.dropGrain();
                this.grainDisabled = true;
                return;
            }
            this.initPaper(read);
            gl.uniform2f(read.uniform("uResolution"), width, height);
            gl.uniform1i(read.uniform("uGrain"), 1);
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.activeTexture(gl.TEXTURE0);
        } else {
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.grain.texture, 0);
        }
        gl.viewport(0, 0, width, height);
        gl.useProgram(write.handle);
        gl.uniform4fv(write.uniform("uRect"), rect);
        gl.uniform2f(write.uniform("uGrid"), gw, gh);
        gl.uniform2f(write.uniform("uGridOrigin"), ox, oy);
        gl.uniform1f(write.uniform("uSeed"), PAPER_SEED);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        this.grain.view = view;
        return read;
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

    video(texture: WebGLTexture, source: HTMLVideoElement) {
        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        return source.videoWidth * source.videoHeight * 4;
    }

    // Skip the normal print where a media pass will cover it. Leave the
    // corners and enough room for the normal paper reconstruction kernel.
    private edges(width: number, height: number, inset: number, box?: MediaBox,
        x = 0, y = 0, scale = 1, flip = false) {
        const gl = this.gl;
        let x0 = inset, y0 = inset, x1 = width - inset, y1 = height - inset;
        if (box) {
            const pad = box.radius * scale + 12;
            x0 = Math.max(0, Math.ceil((box.rect.left - x) * scale + pad));
            x1 = Math.min(width, Math.floor((box.rect.right - x) * scale - pad));
            y0 = Math.max(0, Math.ceil((box.rect.top - y) * scale + pad));
            y1 = Math.min(height, Math.floor((box.rect.bottom - y) * scale - pad));
            if (flip) [y0, y1] = [height - y1, height - y0];
        }
        if ((!inset && !box) || x1 <= x0 || y1 <= y0) {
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

    private riso(source: Layer, media: MediaBox, crop: DOMRect, d: number) {
        const { gl } = this;
        const [, , , blur, live, baked] = this.passes;
        const ink = media.baked ? baked : live;
        const { rect: box, radius } = media;
        const x = Math.round(crop.x * d), y = Math.round(crop.y * d);
        const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
        const x0 = Math.max(x, Math.floor(box.left * d)), y0 = Math.max(y, Math.floor(box.top * d));
        const x1 = Math.min(x + width, Math.ceil(box.right * d)), y1 = Math.min(y + height, Math.ceil(box.bottom * d));
        if (x1 <= x0 || y1 <= y0) return 0;
        let uploaded = 0;
        const bindPass = ({ handle, uniform }: Pass) => {
            gl.useProgram(handle);
            gl.uniform4f(uniform("uRect"), 0, 0, 1, 1);
            const r = source.rect;
            gl.uniform4f(uniform("uSource"), r.x * d, r.y * d, r.width * d, r.height * d);
            gl.uniform4f(uniform("uBox"), box.x * d, box.y * d, box.width * d, box.height * d);
            gl.uniform1f(uniform("uTone"), media.tone ?? 0);
        };
        if (media.baked) {
            // Already covered: one texture read and the same paper stage.
            const image = media.baked;
            if (this.coverage?.image !== image) {
                const texture = this.coverage?.texture ?? this.texture(gl.NEAREST);
                gl.bindTexture(gl.TEXTURE_2D, texture);
                if ("R8" in gl) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image);
                else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
                uploaded = image.naturalWidth * image.naturalHeight * ("R8" in gl ? 1 : 4);
                this.coverage = { texture, image };
            } else gl.bindTexture(gl.TEXTURE_2D, this.coverage.texture);
            bindPass(ink);
            gl.uniform4f(ink.uniform("uSource"), Math.round(box.x * d), Math.round(box.y * d),
                image.naturalWidth, image.naturalHeight);
        } else {
            // Include the 18 px ring plus bilinear neighbours. A partial repaint
            // computes the same 4x4 blocks as a full band. Only storage is reused.
            const sx = Math.floor((x0 - 20) / 4), sy = Math.floor((y0 - 20) / 4);
            const sw = Math.ceil((x1 + 20) / 4) - sx, sh = Math.ceil((y1 + 20) / 4) - sy;
            const soft = this.soft ??= { texture: this.texture(), width: 0, height: 0 };
            if (sw > soft.width || sh > soft.height) {
                soft.width = Math.max(sw, soft.width);
                soft.height = Math.max(sh, soft.height);
                this.allocate(soft.texture, soft.width, soft.height);
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, soft.texture, 0);
            gl.viewport(0, 0, sw, sh);
            gl.bindTexture(gl.TEXTURE_2D, source.texture);
            bindPass(blur);
            gl.uniform2f(blur.uniform("uSoftOrigin"), sx * 4, sy * 4);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, width, height);
            gl.activeTexture(gl.TEXTURE2); // Unit 1 belongs to the homepage grain cache.
            gl.bindTexture(gl.TEXTURE_2D, soft.texture);
            gl.activeTexture(gl.TEXTURE0);
            bindPass(ink);
            gl.uniform2f(ink.uniform("uSoftOrigin"), sx * 4, sy * 4);
            gl.uniform2f(ink.uniform("uSoftRes"), soft.width * 4, soft.height * 4);
        }
        gl.uniform2f(ink.uniform("uOutput"), x, y + height);
        gl.uniform1f(ink.uniform("uRadius"), radius * d);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x0 - x, y + height - y1, x1 - x0, y1 - y0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disable(gl.SCISSOR_TEST);
        return uploaded;
    }

    // Inputs and output are in document CSS pixels. Leave six cells on
    // either side of the crop for the radius-two unsharp mask, Gaussian
    // reconstruction and warp. One cell is 1.5 device pixels: aligning both
    // grid edges to EVEN cells also locks the source sample phase across
    // bands, sub-band repaints and idle strips.
    draw(layers: Layer[], rect: DOMRect, dpr: number, canvas: HTMLCanvasElement,
        { x = 0, y = 0, fullVideo, figures, video }: {
            x?: number; y?: number; fullVideo?: boolean; figures?: MediaBox[]; video?: MediaBox;
        } = {}) {
        const { gl } = this;
        const [compose, screen, normalPaper] = this.passes;
        const cell = 1.5 / dpr;
        const ox = 2 * Math.floor(rect.x / (2 * cell)) - 6;
        const oy = 2 * Math.floor(rect.y / (2 * cell)) - 6;
        const gw = 2 * Math.ceil(rect.width / (2 * cell)) + 14;
        const gh = 2 * Math.ceil(rect.height / (2 * cell)) + 14;
        const left = ox * cell, top = oy * cell;
        const w = gw * cell, h = gh * cell;
        const width = Math.round(rect.width * dpr), height = Math.round(rect.height * dpr);
        if (gl.canvas.width !== width) gl.canvas.width = width;
        if (gl.canvas.height !== height) gl.canvas.height = height;
        if (this.gridWidth !== gw || this.gridHeight !== gh) {
            this.gridWidth = gw;
            this.gridHeight = gh;
            this.allocate(this.mirror, gw * 1.5, gh * 1.5);
            this.allocate(this.plate, gw, gh);
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.mirror, 0);
        gl.viewport(0, 0, gw * 1.5, gh * 1.5);
        gl.clearColor(1, 1, 1, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.useProgram(compose.handle);
        const u = compose.uniform;
        for (const { texture, rect, opacity = 1, radius = 0, crop } of layers) {
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.uniform4f(u("uRect"), (rect.x - left) / w, (rect.y - top) / h, rect.width / w, rect.height / h);
            gl.uniform4fv(u("uCrop"), crop ?? [0, 0, 1, 1]);
            gl.uniform2f(u("uSize"), rect.width, rect.height);
            gl.uniform1f(u("uRadius"), radius);
            gl.uniform1f(u("uOpacity"), opacity);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        gl.disable(gl.BLEND);

        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.plate, 0);
        gl.viewport(0, 0, gw, gh);
        gl.useProgram(screen.handle);
        gl.bindTexture(gl.TEXTURE_2D, this.mirror);
        gl.uniform4f(screen.uniform("uRect"), 0, 0, 1, 1);
        gl.uniform2f(screen.uniform("uGrid"), gw, gh);
        gl.uniform2f(screen.uniform("uGridOrigin"), ox, oy);
        // The plate also needs its grid margin and the reconstruction kernel.
        const edge = video ? Math.ceil(video.radius * dpr) + 2 : 0;
        const still = figures?.find(f => f.baked);
        this.edges(gw, gh, edge ? Math.ceil((edge + 24) / 1.5) : 0, still, left, top, 1 / cell);

        // Crop in the final viewport, not by clamping the kernel at a seam.
        const crop = [(left - rect.x) / rect.width, 1 - (top - rect.y + h) / rect.height, w / rect.width, h / rect.height];
        const paper = (fullVideo && this.livePaper(crop, ox, oy)) || normalPaper;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.useProgram(paper.handle);
        gl.bindTexture(gl.TEXTURE_2D, this.plate);
        gl.uniform4fv(paper.uniform("uRect"), crop);
        gl.uniform2f(paper.uniform("uGrid"), gw, gh);
        gl.uniform2f(paper.uniform("uGridOrigin"), ox, oy);
        this.edges(width, height, edge, still, rect.x, rect.y, dpr, true);

        // Native and unmatched stills use the toned band. Live outputs
        // keep sampling the 1:1 composite, including the video crop.
        let uploaded = 0;
        for (const figure of figures ?? []) uploaded += this.riso(layers[0], figure, rect, dpr);
        if (video) this.riso({ texture: this.mirror, rect: new DOMRect(left, top, w, h) }, video, rect, dpr);

        // GPU canvas-to-canvas copy, before the WebGL drawing buffer is
        // discarded. No readPixels, encoding or async bitmap lifetime/races.
        canvas.getContext("2d", { alpha: false })!.drawImage(gl.canvas, x, y);
        return uploaded;
    }

    dispose() {
        for (const { handle } of this.passes) this.gl.deleteProgram(handle);
        for (const { handle } of this.grainPasses ?? []) this.gl.deleteProgram(handle);
        this.gl.deleteFramebuffer(this.fbo);
        this.gl.deleteBuffer(this.quad);
        for (const texture of this.textures) this.release(texture);
    }
}
