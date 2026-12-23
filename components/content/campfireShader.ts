import * as THREE from "three";
import type { PosterGlyphTextureSource } from "./posterGlyphCanvasHost";

// Adapted directly from Random Reddit Stories Campfire (bf9be83: fire-shader.js & Campfire.js)
// with UI/title/button paths omitted and fitted to a centered square poster frame.
const VIDEO_SRC = "/experiments/campfire-loop.mp4";
const CANVAS_SIZE = 510; // exact 3px per cell (170x170) for crisp pixel art with lower fill cost
const LOGICAL_SIZE = 300;
const SOURCE_ASPECT = 1280 / 536;
const SOURCE_BLACK_POINT = 0.018;
const SOURCE_EDGE_FADE = 1.0;
const SOURCE_OFFSET_Y = 25.5;
const SOURCE_SCALE = 1.12;
const TARGET_FPS = 16;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;

const VERTEX_SHADER = /* glsl */ `
  attribute vec2 aPosition;
  uniform sampler2D uVideo;
  uniform float uTime;
  varying vec2 vUv;
  varying float vFireFlicker;
  varying float vGlowOpacity;

  float luma(vec2 uv) {
    return dot(texture2D(uVideo, uv).rgb, vec3(.299, .587, .114));
  }

  void main() {
    vUv = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
    float energy = luma(vec2(.4, .35)) * .5 + luma(vec2(.6, .5)) * .5;
    float pulse = .055 * sin(uTime * 5.3) + .025 * sin(uTime * 13.7);
    vFireFlicker = (.78 + energy * .75) * (1.0 + pulse);
    vGlowOpacity = mix(.50, .75, smoothstep(.25, .85, pulse / .08));
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uVideo;
  uniform sampler2D uGrain;
  uniform float uLightMode;
  uniform vec2 uResolution;
  uniform float uFireY;
  uniform vec2 uImageSize;
  uniform vec2 uContentSize;
  uniform float uContentY;
  uniform float uCellSize;
  uniform float uTime;
  uniform float uBlackPoint;
  uniform float uEdgeFade;
  varying vec2 vUv;
  varying float vFireFlicker;
  varying float vGlowOpacity;

  float bayer2(vec2 p) {
    p = mod(floor(p), 2.0);
    return 2.0 * p.x + 3.0 * p.y - 4.0 * p.x * p.y;
  }

  float ordered(vec2 cell) {
    return (bayer2(cell) * 4.0 + bayer2(floor(cell / 2.0)) + .5) / 16.0;
  }

  vec3 paint(float index) {
    if (index < .5) return vec3(0.0);
    if (index < 1.5) return vec3(.10, .038, .016);
    if (index < 2.5) return vec3(.25, .09, .027);
    if (index < 3.5) return vec3(.47, .18, .055);
    if (index < 4.5) return vec3(.72, .34, .10);
    if (index < 5.5) return vec3(.90, .56, .23);
    if (index < 6.5) return vec3(1.0, .79, .47);
    return vec3(1.0, .94, .76);
  }

  float light(vec2 uv) {
    vec3 c = texture2D(uVideo, clamp(uv, 0.0, 1.0)).rgb;
    return dot(c, vec3(.299, .587, .114));
  }

  vec3 pixelArt(vec2 cell, vec2 uv) {
    vec2 offset = vec2(.425) / uContentSize;
    float value = (light(uv + offset) + light(uv - offset)
      + light(uv + vec2(offset.x, -offset.y))
      + light(uv + vec2(-offset.x, offset.y))) * .25;
    if (uEdgeFade != 0.0) {
      vec2 edge = min(uv, 1.0 - uv);
      float feather = smoothstep(.02, .20, edge.x) * smoothstep(.03, .19, edge.y);
      float width = mix(.46, .25, smoothstep(.20, .70, uv.y));
      vec2 foreground = (uv - vec2(.5, .36)) / vec2(width, .47);
      float field = 1.0 - smoothstep(.72, 1.08, length(foreground));
      value *= mix(1.0, feather * field, uEdgeFade);
    }
    if (value <= uBlackPoint) return vec3(0.0);
    float tick = floor(uTime * 8.0);
    float grain = texture2D(uGrain, (mod(cell + vec2(tick * 7.0, tick * 13.0), 32.0) + .5) / 32.0).r - .5;
    value = clamp(value + grain * .025 * smoothstep(.008, .08, value), 0.0, 1.0);
    float level = clamp(pow(max(value - uBlackPoint, 0.0), .58) * 1.15, 0.0, 1.0) * 7.0;
    return paint(floor(level) + step(ordered(cell), fract(level)));
  }

  // Exact CSS filter: invert(1) hue-rotate(180deg) matching reddit.alex.garden light mode.
  vec3 applyLightModeFilter(vec3 c) {
    vec3 inv = clamp(vec3(1.0) - c, 0.0, 1.0);
    vec3 rot = vec3(
      -0.574 * inv.r + 1.430 * inv.g + 0.144 * inv.b,
       0.426 * inv.r + 0.430 * inv.g + 0.144 * inv.b,
       0.426 * inv.r + 1.430 * inv.g - 0.856 * inv.b
    );
    return clamp(rot, 0.0, 1.0);
  }

  void main() {
    vec2 screen = vUv * uResolution;
    vec2 p = screen - vec2(uResolution.x * .5, uResolution.y - uFireY);
    vec2 cell = floor(p / uCellSize);
    vec2 point = (cell + .5) * uCellSize;
    vec2 uv = (point - vec2(0.0, uContentY)) / uContentSize + .5;

    float flicker = vFireFlicker;
    vec2 doc = vec2(point.x + uResolution.x * .5, uFireY - point.y);
    vec2 pixelScreen = vec2(doc.x, uResolution.y - doc.y);
    vec2 warp = vec2(
      sin(pixelScreen.y * .021176470588 + uTime * .35) + .45 * sin(pixelScreen.y * .050588235294 - uTime * .22),
      sin(pixelScreen.x * .017647058824 - uTime * .28) + .35 * sin(pixelScreen.x * .043529411765 + uTime * .19)
    ) * (15.3 * (uCellSize / 1.7));
    vec2 haloPoint = point + warp + vec2(0.0, uImageSize.y * .14);
    vec2 spread = uResolution * vec2(.44, .42);
    float wide = exp(-dot(haloPoint / spread, haloPoint / spread) * 1.45);
    vec2 closeSpread = vec2(110.5, 76.5) * (uCellSize / 1.7);
    float close = exp(-dot(haloPoint / closeSpread, haloPoint / closeSpread) * 1.2);
    float edgePad = uResolution.x * (uLightMode > 0.5 ? 0.16 : 0.10);
    float edgeDist = min(min(doc.x, uResolution.x - doc.x), min(doc.y, uResolution.y - doc.y));
    float fade = smoothstep(0.0, edgePad, edgeDist);
    float haloFlicker = mix(.90, flicker, .35);
    float glowLevel = clamp((wide * .078 + close * .024) * haloFlicker * fade * 6.7, 0.0, 1.0);
    vec2 haloCell = floor((point + warp) / uCellSize);
    float peakFalloff = wide * wide * wide * wide;
    float haloOpacity = .48 + .24 * (vGlowOpacity - .50) * peakFalloff;
    vec3 glow = paint(step(ordered(haloCell), glowLevel)) * haloOpacity;

    vec3 ink = vec3(0.0);
    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
      ink = pixelArt(cell, uv);
      ink = clamp(ink * mix(1.0, 2.2, uLightMode), 0.0, 1.0);
    }

    vec3 color = max(ink, glow);
    if (uLightMode > 0.5) {
      color = applyLightModeFilter(color);
    }
    gl_FragColor = vec4(color, 1.0);
  }
`;

// Deterministic 32x32 well-dispersed noise texture matching Campfire's nearest-neighbor grain sampler.
function buildGrainBytes(size = 32): Uint8Array {
    const out = new Uint8Array(size * size);
    const a1 = 0.7548776662466927;
    const a2 = 0.5698402909980532;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const v = (0.5 + a1 * (x * 7 + y) + a2 * (y * 11 + x * 3)) % 1;
            const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
            const j = h - Math.floor(h);
            out[y * size + x] = Math.round(((v * 0.7 + j * 0.3)) * 255);
        }
    }
    return out;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

function createSquareLayout(size: number) {
    // Fit the campfire prominently inside the square with room above for the rising sparks and amber halo.
    const contentWidth = size * SOURCE_SCALE * 1.18;
    const contentHeight = contentWidth / SOURCE_ASPECT;
    const imageHeight = size * (1 / (16 / 9));
    const offsetScale = size / 255;
    const contentY = -SOURCE_OFFSET_Y * offsetScale * 0.35 + contentHeight * (SOURCE_SCALE - 1) * 0.5;
    const fireY = size * 0.56;
    const cellSize = size * (1.7 / LOGICAL_SIZE);
    return {
        imageWidth: size,
        imageHeight,
        contentWidth,
        contentHeight,
        contentY,
        fireY,
        cellSize,
    };
}

export type CampfireController = {
    lightSource: PosterGlyphTextureSource;
    darkSource: PosterGlyphTextureSource;
    attachElement: (el: Element | null) => void;
    dispose: () => void;
};

export function createCampfireController(): CampfireController | null {
    if (typeof document === "undefined" || typeof window === "undefined") return null;

    const glCanvas = document.createElement("canvas");
    glCanvas.width = CANVAS_SIZE;
    glCanvas.height = CANVAS_SIZE;
    const gl = glCanvas.getContext("webgl", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "low-power",
        preserveDrawingBuffer: false,
    });
    if (!gl) return null;

    const lightCanvas = document.createElement("canvas");
    lightCanvas.width = CANVAS_SIZE;
    lightCanvas.height = CANVAS_SIZE;
    const lightCtx = lightCanvas.getContext("2d");

    const darkCanvas = document.createElement("canvas");
    darkCanvas.width = CANVAS_SIZE;
    darkCanvas.height = CANVAS_SIZE;
    const darkCtx = darkCanvas.getContext("2d");

    if (!lightCtx || !darkCtx) return null;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        return null;
    }

    const program = gl.createProgram();
    if (!program) {
        gl.deleteShader(vs);
        gl.deleteShader(fs);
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

    const quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const aPosition = gl.getAttribLocation(program, "aPosition");
    const uVideo = gl.getUniformLocation(program, "uVideo");
    const uGrain = gl.getUniformLocation(program, "uGrain");
    const uLightMode = gl.getUniformLocation(program, "uLightMode");
    const uResolution = gl.getUniformLocation(program, "uResolution");
    const uFireY = gl.getUniformLocation(program, "uFireY");
    const uImageSize = gl.getUniformLocation(program, "uImageSize");
    const uContentSize = gl.getUniformLocation(program, "uContentSize");
    const uContentY = gl.getUniformLocation(program, "uContentY");
    const uCellSize = gl.getUniformLocation(program, "uCellSize");
    const uTime = gl.getUniformLocation(program, "uTime");
    const uBlackPoint = gl.getUniformLocation(program, "uBlackPoint");
    const uEdgeFade = gl.getUniformLocation(program, "uEdgeFade");

    const videoTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, videoTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

    const grainTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, grainTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 32, 32, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, buildGrainBytes(32));

    const layout = createSquareLayout(CANVAS_SIZE);

    const makeCanvasTexture = (canvas: HTMLCanvasElement) => {
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        return tex;
    };

    const lightTex = makeCanvasTexture(lightCanvas);
    const darkTex = makeCanvasTexture(darkCanvas);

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
    let version = 0;
    let timerId = 0;
    let lastDrawMs = Number.NEGATIVE_INFINITY;
    let intersectionObserver: IntersectionObserver | null = null;
    let attachedHost: Element | null = null;

    const hasRVFC = typeof video.requestVideoFrameCallback === "function";
    let rvfcHandle = 0;
    let presentedTime = 0;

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

    const renderFrame = (timeSec: number) => {
        if (disposed || contextLost || video.readyState < 2) return false;
        gl.viewport(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        gl.useProgram(program);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, videoTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
        try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        } catch {
            return false;
        }

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, grainTex);

        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
        gl.enableVertexAttribArray(aPosition);
        gl.vertexAttribPointer(aPosition, 2, gl.FLOAT, false, 0, 0);

        gl.uniform1i(uVideo, 0);
        gl.uniform1i(uGrain, 1);
        gl.uniform2f(uResolution, CANVAS_SIZE, CANVAS_SIZE);
        gl.uniform1f(uFireY, layout.fireY);
        gl.uniform2f(uImageSize, layout.imageWidth, layout.imageHeight);
        gl.uniform2f(uContentSize, layout.contentWidth, layout.contentHeight);
        gl.uniform1f(uContentY, layout.contentY);
        gl.uniform1f(uCellSize, layout.cellSize);
        gl.uniform1f(uTime, timeSec);
        gl.uniform1f(uBlackPoint, SOURCE_BLACK_POINT);
        gl.uniform1f(uEdgeFade, SOURCE_EDGE_FADE);

        // Pass 1: authentic dark glowing fire (revealed on hover).
        gl.uniform1f(uLightMode, 0.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        darkCtx.drawImage(glCanvas, 0, 0);

        // Pass 2: authentic light mode fire (shown behind glyphs at rest).
        gl.uniform1f(uLightMode, 1.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        lightCtx.drawImage(glCanvas, 0, 0);

        darkTex.needsUpdate = true;
        lightTex.needsUpdate = true;
        hasFirstFrame = true;
        version += 1;
        lastDrawMs = performance.now();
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
        const t = reducedMotion ? 0 : (hasRVFC ? presentedTime : video.currentTime || 0);
        if (renderFrame(t)) {
            notifyWake();
        }
    };

    const onVideoReady = () => {
        drawInitialIfReady();
        syncPlayback();
    };

    const onSeeked = () => {
        if (disposed || video.readyState < 2) return;
        presentedTime = video.currentTime || 0;
        if (renderFrame(reducedMotion ? 0 : presentedTime)) {
            notifyWake();
        }
    };

    const onVideoFrame = (_now: number, metadata: VideoFrameCallbackMetadata) => {
        if (disposed) return;
        if (Number.isFinite(metadata.mediaTime)) {
            presentedTime = metadata.mediaTime;
        }
        rvfcHandle = video.requestVideoFrameCallback(onVideoFrame);
        if (!hasFirstFrame || (canAnimate() && performance.now() - lastDrawMs >= FRAME_INTERVAL_MS - 1)) {
            notifyWake();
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
        if (now - lastDrawMs >= FRAME_INTERVAL_MS - 1) {
            const t = hasRVFC ? presentedTime : (video.currentTime || 0);
            renderFrame(t);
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
        if (reducedMotion && video.readyState >= 2 && renderFrame(0)) {
            notifyWake();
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

    const makeSource = (getTex: () => THREE.CanvasTexture): PosterGlyphTextureSource => ({
        getTexture: () => (disposed || !hasFirstFrame ? null : getTex()),
        getVersion: () => version,
        subscribeWake: (wake: () => void) => {
            if (disposed) return () => {};
            wakeListeners.add(wake);
            if (hasFirstFrame) {
                getTex().needsUpdate = true;
                wake();
            }
            syncPlayback();
            return () => {
                wakeListeners.delete(wake);
                syncPlayback();
            };
        },
        onFrameConsumed: consumeFrame,
    });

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
        lightTex.dispose();
        darkTex.dispose();
        gl.deleteTexture(videoTex);
        gl.deleteTexture(grainTex);
        gl.deleteBuffer(quadBuffer);
        gl.deleteProgram(program);
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        glCanvas.width = 0;
        glCanvas.height = 0;
        lightCanvas.width = 0;
        lightCanvas.height = 0;
        darkCanvas.width = 0;
        darkCanvas.height = 0;
    };

    return {
        lightSource: makeSource(() => lightTex),
        darkSource: makeSource(() => darkTex),
        attachElement,
        dispose,
    };
}
