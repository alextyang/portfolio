import * as THREE from "three";
import type { PosterGlyphTextureSource } from "./posterGlyphCanvasHost";

// Adapted directly from emotion-visualizer's deployed look.js and emotion.html:
// p64 (64x64 LED panel), smooth motion (frame blending), round LEDs, glow, soft diffuser, all amounts = 1.
const VIDEO_SRC = "/experiments/emotion-s1.mp4";
const CANVAS_SIZE = 384; // 6px per LED cell on a 64x64 matrix: crisp at 300px CSS and 2.25x faster
const SOURCE_FPS = 12;
const TARGET_FPS = 16;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;

const VS = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 res;
float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(
    mix(hash(i), hash(i + vec2(1, 0)), f.x),
    mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x),
    f.y
  );
}
`;

const SCENE = HEAD + `
uniform sampler2D A, B;
uniform float mixAB;
uniform vec2 src;
void main() {
  vec2 p = (gl_FragCoord.xy / res - .5) * vec2(res.x / res.y, 1.);
  float ca = res.x / res.y, sa = src.x / src.y, h = ca > sa ? 1. : ca / sa;
  vec2 q = vec2(p.x / (h * sa), p.y / h) + .5;
  vec3 col = vec3(0.);
  if (q.x >= 0. && q.x <= 1. && q.y >= 0. && q.y <= 1.) {
    q.y = 1. - q.y;
    col = mix(texture(A, q).rgb, texture(B, q).rgb, mixAB);
  }
  o = vec4(col, 1.);
}`;

const PANEL = HEAD + `
uniform sampler2D T;
uniform float grid, downMix, mask, fill, maskMix;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec3 sharp = texture(T, uv).rgb, col = sharp;
  float side = min(res.x, res.y), g = grid > 0. ? grid : (mask >= 4. ? 64. : 0.);
  vec2 pc = (gl_FragCoord.xy - res * .5) / side;
  vec2 cell = vec2(0.), f = vec2(0.);
  if (g > 0.) {
    cell = floor(pc * g);
    f = fract(pc * g) - .5;
    if (grid > 0.) {
      vec3 acc = vec3(0.);
      for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) {
        vec2 sp = ((cell + (vec2(i, j) + .5) / 4.) / g) * side + res * .5;
        acc += texture(T, sp / res).rgb;
      }
      col = mix(sharp, acc / 16., downMix);
    }
  }
  float m = 1.;
  if (mask >= 4.) {
    float d = mask == 4. ? length(f) * 2. : max(abs(f.x), abs(f.y)) * 2.;
    m = (1. - smoothstep(fill - .1, fill, d)) * step(abs(pc.x), .5) * step(abs(pc.y), .5);
  }
  o = vec4(col * mix(1., m, maskMix), 1.);
}`;

const COPY = HEAD + `
uniform sampler2D S;
void main() { o = vec4(texture(S, gl_FragCoord.xy / res).rgb, 1.); }`;

const BLUR = HEAD + `
uniform sampler2D S;
uniform vec2 dir;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec3 c = texture(S, uv).rgb * .2270270;
  c += (texture(S, uv + dir * 1.3846154).rgb + texture(S, uv - dir * 1.3846154).rgb) * .3162162;
  c += (texture(S, uv + dir * 3.2307692).rgb + texture(S, uv - dir * 3.2307692).rgb) * .0702703;
  o = vec4(c, 1.);
}`;

const FINAL = HEAD + `
uniform sampler2D P, G;
uniform float blur, bloom, thr, diffuse, halo, trans, lift;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec3 p = texture(P, uv).rgb, g = texture(G, uv).rgb;
  vec3 col = mix(p, g, clamp(diffuse * .9 + blur, 0., 1.));
  col += g * halo + max(g - thr, 0.) / max(1. - thr, .1) * bloom;
  col += g * lift * .5;
  col *= trans;
  col = col / (1. + max(col - 1., 0.));
  o = vec4(clamp(col, 0., 1.), 1.);
}`;

// Exact resolved look parameters from emotion.html + look.js:
// downscale=p64, motion=smooth, mask=round, blur=glow, material=soft, all amounts=1.
const LOOK_PARAMS = {
    grid: 64,
    downMix: 1,
    mask: 4,
    fill: 0.8,
    maskMix: 1,
    blur: 0.12,
    bloom: 0.7,
    thr: 0.3,
    radius: 1.5,
    diffuse: 0.7,
    halo: 0.2,
    trans: 1,
    lift: 0.04,
} as const;

type GLProgram = {
    program: WebGLProgram;
    uniforms: Record<string, WebGLUniformLocation | null>;
};

type GLTarget = {
    texture: WebGLTexture;
    framebuffer: WebGLFramebuffer;
    width: number;
    height: number;
};

function createProgram(gl: WebGL2RenderingContext, fsSource: string): GLProgram | null {
    const program = gl.createProgram();
    if (!program) return null;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    if (!vs || !fs) {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        gl.deleteProgram(program);
        return null;
    }
    gl.shaderSource(vs, VS);
    gl.compileShader(vs);
    gl.shaderSource(fs, fsSource);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS) || !gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        gl.deleteProgram(program);
        return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return null;
    }
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
        const info = gl.getActiveUniform(program, i);
        if (info) uniforms[info.name] = gl.getUniformLocation(program, info.name);
    }
    return { program, uniforms };
}

function createTexture(gl: WebGL2RenderingContext, width: number, height: number, useHalf: boolean): WebGLTexture | null {
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        useHalf ? gl.RGBA16F : gl.RGBA8,
        width,
        height,
        0,
        gl.RGBA,
        useHalf ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
        null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
}

function createTarget(gl: WebGL2RenderingContext, width: number, height: number, useHalf: boolean): GLTarget | null {
    const texture = createTexture(gl, width, height, useHalf);
    const framebuffer = gl.createFramebuffer();
    if (!texture || !framebuffer) {
        if (texture) gl.deleteTexture(texture);
        if (framebuffer) gl.deleteFramebuffer(framebuffer);
        return null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, framebuffer, width, height };
}

export type EmotionController = {
    source: PosterGlyphTextureSource;
    attachElement: (el: Element | null) => void;
    dispose: () => void;
};

export function createEmotionController(): EmotionController | null {
    if (typeof document === "undefined" || typeof window === "undefined") return null;

    const glCanvas = document.createElement("canvas");
    glCanvas.width = CANVAS_SIZE;
    glCanvas.height = CANVAS_SIZE;
    const gl = glCanvas.getContext("webgl2", {
        antialias: false,
        alpha: false,
        depth: false,
        stencil: false,
        powerPreference: "low-power",
        preserveDrawingBuffer: false,
    });
    if (!gl) return null;

    const outputCanvas = document.createElement("canvas");
    outputCanvas.width = CANVAS_SIZE;
    outputCanvas.height = CANVAS_SIZE;
    const outputCtx = outputCanvas.getContext("2d");
    if (!outputCtx) return null;

    const useHalf = !!gl.getExtension("EXT_color_buffer_float");
    const programs = {
        scene: createProgram(gl, SCENE),
        panel: createProgram(gl, PANEL),
        copy: createProgram(gl, COPY),
        blur: createProgram(gl, BLUR),
        final: createProgram(gl, FINAL),
    };
    if (!programs.scene || !programs.panel || !programs.copy || !programs.blur || !programs.final) {
        Object.values(programs).forEach((p) => { if (p) gl.deleteProgram(p.program); });
        return null;
    }

    const q = Math.max(2, Math.round(CANVAS_SIZE / 4));
    const targets = {
        scene: createTarget(gl, CANVAS_SIZE, CANVAS_SIZE, useHalf),
        panel: createTarget(gl, CANVAS_SIZE, CANVAS_SIZE, useHalf),
        g1: createTarget(gl, q, q, useHalf),
        g2: createTarget(gl, q, q, useHalf),
    };
    let texA = createTexture(gl, 2, 2, false);
    let texB = createTexture(gl, 2, 2, false);
    if (!targets.scene || !targets.panel || !targets.g1 || !targets.g2 || !texA || !texB) {
        Object.values(programs).forEach((p) => { if (p) gl.deleteProgram(p.program); });
        Object.values(targets).forEach((t) => {
            if (!t) return;
            gl.deleteFramebuffer(t.framebuffer);
            gl.deleteTexture(t.texture);
        });
        if (texA) gl.deleteTexture(texA);
        if (texB) gl.deleteTexture(texB);
        return null;
    }

    const runPass = (
        prog: GLProgram,
        out: GLTarget | null,
        uniforms: Record<string, number | [number, number]>,
        textures: Record<string, WebGLTexture>,
    ) => {
        gl.useProgram(prog.program);
        gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.framebuffer : null);
        const w = out ? out.width : CANVAS_SIZE;
        const h = out ? out.height : CANVAS_SIZE;
        gl.viewport(0, 0, w, h);
        gl.uniform2f(prog.uniforms.res, w, h);
        let unit = 0;
        for (const [name, tex] of Object.entries(textures)) {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.uniform1i(prog.uniforms[name], unit++);
        }
        for (const [name, val] of Object.entries(uniforms)) {
            const loc = prog.uniforms[name];
            if (!loc) continue;
            if (typeof val === "number") gl.uniform1f(loc, val);
            else gl.uniform2f(loc, val[0], val[1]);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const texture = new THREE.CanvasTexture(outputCanvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;

    const video = document.createElement("video");
    video.src = VIDEO_SRC;
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = "auto";
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.setAttribute("aria-hidden", "true");
    video.className = "pointer-events-none absolute h-px w-px overflow-hidden opacity-0";

    const wakeListeners = new Set<() => void>();
    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = reducedMotionQuery.matches;
    let isElementVisible = true;
    let isDocumentVisible = !document.hidden;
    let disposed = false;
    let contextLost = false;
    let hasFirstFrame = false;
    let hasUploadedFrame = false;
    let version = 0;
    let timerId = 0;
    let lastDrawMs = Number.NEGATIVE_INFINITY;
    let lastFrameArrivedMs = 0;
    let lastMediaFrameKey = -1;
    let srcWidth = 320;
    let srcHeight = 320;
    let intersectionObserver: IntersectionObserver | null = null;
    let attachedHost: Element | null = null;
    const hasRVFC = typeof video.requestVideoFrameCallback === "function";
    let rvfcHandle = 0;

    const notifyWake = () => {
        for (const wake of wakeListeners) wake();
    };

    const clearTimer = () => {
        if (timerId !== 0) {
            window.clearTimeout(timerId);
            timerId = 0;
        }
    };

    const canAnimate = () =>
        !disposed && !contextLost && isElementVisible && isDocumentVisible && !reducedMotion && wakeListeners.size > 0;

    const uploadVideoFrame = (now: number, force = false) => {
        if (disposed || contextLost || video.readyState < 2) return false;
        const w = video.videoWidth || srcWidth;
        const h = video.videoHeight || srcHeight;
        srcWidth = w;
        srcHeight = h;

        const mediaFrameKey = Math.floor((video.currentTime || 0) * SOURCE_FPS + 0.001);
        if (!force && hasUploadedFrame && mediaFrameKey === lastMediaFrameKey) return false;

        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
        try {
            if (!hasUploadedFrame || force) {
                gl.bindTexture(gl.TEXTURE_2D, texA);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
                gl.bindTexture(gl.TEXTURE_2D, texB);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
                hasUploadedFrame = true;
            } else {
                const prev = texA;
                texA = texB;
                texB = prev;
                gl.bindTexture(gl.TEXTURE_2D, texB);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
            }
        } catch {
            return false;
        }
        lastMediaFrameKey = mediaFrameKey;
        lastFrameArrivedMs = now;
        return true;
    };

    const renderLookPasses = (now: number, mixOverride?: number) => {
        if (disposed || contextLost || !hasUploadedFrame) return false;
        const mixAB = mixOverride ?? Math.min(1, Math.max(0, (now - lastFrameArrivedMs) / (1000 / SOURCE_FPS)));
        const r = Math.max(LOOK_PARAMS.radius, 1 + LOOK_PARAMS.diffuse * 3);

        runPass(programs.scene!, targets.scene!, { mixAB, src: [srcWidth, srcHeight] }, { A: texA!, B: texB! });
        runPass(
            programs.panel!,
            targets.panel!,
            {
                grid: LOOK_PARAMS.grid,
                downMix: LOOK_PARAMS.downMix,
                mask: LOOK_PARAMS.mask,
                fill: LOOK_PARAMS.fill,
                maskMix: LOOK_PARAMS.maskMix,
            },
            { T: targets.scene!.texture },
        );
        runPass(programs.copy!, targets.g1!, {}, { S: targets.panel!.texture });
        for (let i = 0; i < 2; i++) {
            runPass(programs.blur!, targets.g2!, { dir: [(r * (1 + i)) / targets.g1!.width, 0] }, { S: targets.g1!.texture });
            runPass(programs.blur!, targets.g1!, { dir: [0, (r * (1 + i)) / targets.g1!.height] }, { S: targets.g2!.texture });
        }
        runPass(
            programs.final!,
            null,
            {
                blur: LOOK_PARAMS.blur,
                bloom: LOOK_PARAMS.bloom,
                thr: LOOK_PARAMS.thr,
                diffuse: LOOK_PARAMS.diffuse,
                halo: LOOK_PARAMS.halo,
                trans: LOOK_PARAMS.trans,
                lift: LOOK_PARAMS.lift,
            },
            { P: targets.panel!.texture, G: targets.g1!.texture },
        );

        outputCtx.drawImage(glCanvas, 0, 0);
        texture.needsUpdate = true;
        hasFirstFrame = true;
        version += 1;
        lastDrawMs = now;
        return true;
    };

    const scheduleNext = () => {
        clearTimer();
        if (!canAnimate()) return;
        const elapsed = performance.now() - lastDrawMs;
        const delay = Number.isFinite(elapsed) ? Math.max(16, Math.min(FRAME_INTERVAL_MS, FRAME_INTERVAL_MS - elapsed)) : 16;
        timerId = window.setTimeout(() => {
            timerId = 0;
            if (!canAnimate()) return;
            notifyWake();
        }, delay);
    };

    const syncPlayback = () => {
        if (disposed) return;
        const shouldPlay = !contextLost && isElementVisible && isDocumentVisible && !reducedMotion;
        if (shouldPlay) {
            if (video.paused) {
                void video.play().catch(() => {
                    // Autoplay may wait until readyState advances or gesture; frame 0 still renders.
                });
            }
            if (timerId === 0) scheduleNext();
        } else {
            clearTimer();
            if (!video.paused) video.pause();
        }
    };

    const drawInitialIfReady = () => {
        if (disposed || hasFirstFrame || video.readyState < 2) return;
        const now = performance.now();
        if (uploadVideoFrame(now, true) && renderLookPasses(now, 1)) {
            notifyWake();
        }
    };

    const onVideoReady = () => {
        drawInitialIfReady();
        syncPlayback();
    };

    const onSeeked = () => {
        if (disposed || video.readyState < 2) return;
        const now = performance.now();
        if (uploadVideoFrame(now, true) && renderLookPasses(now, 1)) {
            notifyWake();
        }
    };

    const onVideoFrame = () => {
        if (disposed) return;
        const now = performance.now();
        rvfcHandle = video.requestVideoFrameCallback(onVideoFrame);
        if (!hasFirstFrame || canAnimate()) {
            uploadVideoFrame(now, false);
            if (!hasFirstFrame || now - lastDrawMs >= FRAME_INTERVAL_MS - 1) {
                notifyWake();
            }
        }
    };

    const consumeFrame = (now: number) => {
        if (disposed || contextLost) return;
        if (!hasFirstFrame) {
            drawInitialIfReady();
            return;
        }
        if (!canAnimate()) {
            clearTimer();
            return;
        }
        if (!hasRVFC) {
            uploadVideoFrame(now, false);
        }
        if (now - lastDrawMs >= FRAME_INTERVAL_MS - 1) {
            renderLookPasses(now);
        }
        if (timerId === 0) scheduleNext();
    };

    const handleVisibilityChange = () => {
        isDocumentVisible = !document.hidden;
        syncPlayback();
    };

    const handleReducedMotionChange = (event: MediaQueryListEvent) => {
        reducedMotion = event.matches;
        syncPlayback();
        if (reducedMotion && video.readyState >= 2) {
            const now = performance.now();
            if (uploadVideoFrame(now, true) && renderLookPasses(now, 1)) {
                notifyWake();
            }
        }
    };

    const handleContextLost = (event: Event) => {
        event.preventDefault();
        contextLost = true;
        clearTimer();
    };

    const handleContextRestored = () => {
        contextLost = false;
        syncPlayback();
    };

    video.addEventListener("loadeddata", onVideoReady);
    video.addEventListener("canplay", onVideoReady);
    video.addEventListener("seeked", onSeeked);
    if (hasRVFC) rvfcHandle = video.requestVideoFrameCallback(onVideoFrame);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    reducedMotionQuery.addEventListener("change", handleReducedMotionChange);
    glCanvas.addEventListener("webglcontextlost", handleContextLost);
    glCanvas.addEventListener("webglcontextrestored", handleContextRestored);

    const source: PosterGlyphTextureSource = {
        getTexture: () => (disposed || !hasFirstFrame ? null : texture),
        getVersion: () => version,
        subscribeWake: (wake: () => void) => {
            if (disposed) return () => {};
            wakeListeners.add(wake);
            if (hasFirstFrame) {
                texture.needsUpdate = true;
                wake();
            }
            syncPlayback();
            return () => {
                wakeListeners.delete(wake);
                syncPlayback();
            };
        },
        onFrameConsumed: consumeFrame,
    };

    const attachElement = (el: Element | null) => {
        if (intersectionObserver) {
            intersectionObserver.disconnect();
            intersectionObserver = null;
        }
        if (attachedHost && video.parentElement === attachedHost) {
            attachedHost.removeChild(video);
        }
        attachedHost = el;
        if (!el || disposed) return;
        el.appendChild(video);

        if (typeof IntersectionObserver !== "undefined") {
            const rect = el.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                isElementVisible =
                    rect.bottom > 0 &&
                    rect.right > 0 &&
                    rect.top < window.innerHeight &&
                    rect.left < window.innerWidth;
            }
            intersectionObserver = new IntersectionObserver((entries) => {
                const entry = entries[entries.length - 1];
                if (!entry) return;
                isElementVisible = entry.isIntersecting;
                syncPlayback();
            }, { rootMargin: "80px" });
            intersectionObserver.observe(el);
        }
        syncPlayback();
    };

    const dispose = () => {
        if (disposed) return;
        disposed = true;
        clearTimer();
        wakeListeners.clear();
        intersectionObserver?.disconnect();
        intersectionObserver = null;
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        reducedMotionQuery.removeEventListener("change", handleReducedMotionChange);
        glCanvas.removeEventListener("webglcontextlost", handleContextLost);
        glCanvas.removeEventListener("webglcontextrestored", handleContextRestored);
        video.removeEventListener("loadeddata", onVideoReady);
        video.removeEventListener("canplay", onVideoReady);
        video.removeEventListener("seeked", onSeeked);
        if (hasRVFC && rvfcHandle && typeof video.cancelVideoFrameCallback === "function") {
            video.cancelVideoFrameCallback(rvfcHandle);
        }
        video.pause();
        video.removeAttribute("src");
        video.load();
        if (video.parentElement) video.parentElement.removeChild(video);
        texture.dispose();
        Object.values(programs).forEach((p) => { if (p) gl.deleteProgram(p.program); });
        Object.values(targets).forEach((t) => {
            if (!t) return;
            gl.deleteFramebuffer(t.framebuffer);
            gl.deleteTexture(t.texture);
        });
        if (texA) gl.deleteTexture(texA);
        if (texB) gl.deleteTexture(texB);
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        glCanvas.width = 0;
        glCanvas.height = 0;
        outputCanvas.width = 0;
        outputCanvas.height = 0;
    };

    return { source, attachElement, dispose };
}
