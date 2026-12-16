import { printFragment } from "../media/printFragment";
import { plateFragment } from "./plate";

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
    private gridWidth = 0;
    private gridHeight = 0;
    private cell = 0;
    private width = 0;
    private height = 0;
    private dpr = 0;

    constructor(private readonly gl: GL) {
        this.parallel = gl.getExtension("KHR_parallel_shader_compile");
        // Issue all compile/link requests before querying *any* link status.
        this.passes = [composite, plateFragment, print].map(source => program(gl, source));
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
        const { handle, uniform } = this.passes[2];
        gl.useProgram(handle);
        const linear = (x: number) => ((x / 255 + 0.055) / 1.055) ** 2.4;
        const paper = [238, 239, 243].map(linear);
        gl.uniform3fv(uniform("uPaper"), paper);
        gl.uniform3fv(uniform("uInk"), [45, 56, 138].map((x, i) => linear(x) / paper[i]));
        gl.uniform1f(uniform("uSeed"), 7);
        // All passes sample texture unit zero. The default spread is zero.
        return true;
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

    resize(width: number, height: number, dpr: number) {
        const gl = this.gl;
        this.width = width;
        this.height = height;
        this.dpr = dpr;
        gl.canvas.width = Math.round(width * dpr);
        gl.canvas.height = Math.round(height * dpr);
        this.cell = Math.max(0.75, 1.5 / dpr);
        this.gridWidth = Math.ceil(width / this.cell) + 3;
        this.gridHeight = Math.ceil(height / this.cell) + 3;
        this.allocate(this.mirror, Math.ceil(this.gridWidth * this.cell * dpr), Math.ceil(this.gridHeight * this.cell * dpr));
        this.allocate(this.plate, this.gridWidth, this.gridHeight);
    }

    draw(layers: Layer[], x: number, y: number) {
        const { gl, width, height, dpr, cell, gridWidth: gw, gridHeight: gh } = this;
        const [compose, screen, paper] = this.passes;
        const ox = Math.floor(x / cell) - 1, oy = Math.floor(y / cell) - 1;
        const left = ox * cell - x, top = oy * cell - y;
        const w = gw * cell, h = gh * cell;

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.mirror, 0);
        gl.viewport(0, 0, Math.ceil(w * dpr), Math.ceil(h * dpr));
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
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.useProgram(paper.handle);
        gl.bindTexture(gl.TEXTURE_2D, this.plate);
        gl.uniform4f(paper.uniform("uRect"), left / width, 1 - (top + h) / height, w / width, h / height);
        gl.uniform2f(paper.uniform("uGrid"), gw, gh);
        gl.uniform2f(paper.uniform("uGridOrigin"), ox, oy);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    dispose() {
        for (const { handle } of this.passes) this.gl.deleteProgram(handle);
        this.gl.deleteFramebuffer(this.fbo);
        this.gl.deleteBuffer(this.quad);
        for (const texture of this.textures) this.release(texture);
    }
}
