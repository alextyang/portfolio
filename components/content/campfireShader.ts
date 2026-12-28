import type * as THREE from "three";
import type { PosterGlyphTextureSource } from "./posterGlyphCanvasHost";

// Adapted directly from Random Reddit Stories Campfire (bf9be83: fire-shader.js & Campfire.js)
// with UI/title/button paths omitted and fitted to a centered square poster frame.
const VIDEO_SRC = new URL("./experiments/campfire-loop.mp4", import.meta.url).href;
const CANVAS_SIZE = 510; // exact 3px per cell (170x170) for crisp pixel art with lower fill cost
const LOGICAL_SIZE = 300;
const SOURCE_ASPECT = 1280 / 536;
const SOURCE_BLACK_POINT = 0.018;
const SOURCE_EDGE_FADE = 1.0;
const SOURCE_OFFSET_Y = 25.5;
const SOURCE_SCALE = 1.12;
const TARGET_FPS = 16;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
const INITIAL_SEEK_TIMEOUT_MS = 1500;
const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|software|subzero/i;

// Exact 32x32 single-channel bytes from randomredd.it/fires/blue-noise.png.
const GRAIN_B64 =
    "1ETDWevVOPjCQtmM5x6kKv4LpnM0Ano6EovM8rua+18McveHE063awKkdBK/addThGbaUPS+0FXc" +
    "tkl9KnQZqVO2HzyvliKA51ot/EOWCOm6MpgUiGEilW4xnQbmRo7efuWU02bjwzaPy66FXLI5chrN" +
    "RrDlPaX5Dupg1Ktmxy1CAVwqewhU9A9MH+IPz/aJp135KWsJvEuExCCJOg/sobr/nsbxQKVsudt3" +
    "nTVnIEvbA3vAnNh24DioT736elYfZINMGrGI1iiXPGLzu3+ZwTOT4hxPjSwVZ/AAbiuylNE3E9Vu" +
    "LlsM/X4ZyQFJ2A3xcFWvQOxfsM2ZgNCg3UkL8KnjkLzpnMRNtOpXj7AvXqQj1BF1xQT4NVMaP18c" +
    "x4hxJlxGBjx3H2gwn3Ek+3fhQ72D/58piG+k3730kuY4U72WyfaKq+/Si+EK10KcF8WNBWMzTt26" +
    "QQ2FK3IJe577AzV8G2kpWA1EqVK5g9BmUCnyrM+TFlvu0mKzSNS3IWfP7U2z3sWVtPl8IewzBbPm" +
    "o3hXDehuqiiYGP2lMVrcQ6oSYpsKRHA0Fchql1v4gDcZyj67fzvOTnm+WByO7g54i+LRLv5/zuRZ" +
    "oDnYG8NKmmrcjif6GorzAuQ5fslsosMnc5K7XheoIon0CK2JbSev9QBMpmHGoy5qkdeuBks0+VY5" +
    "AUmH6UBouE154j7O6xOEXrbkdQpV0rdHHmDz2ZMVrcyi8ijBnNsRyCtgFp9WvjvVHTCYQd5/EOqn" +
    "eSu4ZYLoT2rWdQtUMITrl7T+ezCUaZ/8gr/uI55kNstRnQ5EwR6VEDaqjeNsqUIBckXaDufFCEVa" +
    "EmuxTvyOBe6F0/0vdO25YfxHxBb3XdjAIKeGTChzzKjWjDXKG2++PyNsV6jaPYPLBCp2tCSBM5BZ" +
    "zWT4tY3pJT71AoXgq1TcpbwHiheyIk+g6pJQ0KLyFOU3Bp06Xwt8Up7BXD0mlRN660XPXZvxetNj" +
    "POAJaEeub7h+2x3wmrzfbRftds36YzKSJPdxBcc3EbocrX0ty4cn9U3CcEjSFC6ySIqhCkez31Wi" +
    "vzHmWpZw+oxY8ZrnA1ijD48vqnlbk/8e1TK/cYwA0RiCS4sjrt1KLMYQP2PA2Tpn0/sH6EHGgWSr" +
    "VuUh8z53YNq3ZfU9CaNp2Xi4HZF177AhUoe5Jd0EO+8WhmKbyK/+OAzReMmGwBuUUv+mSiwUgsqg" +
    "Nm2XVKd0kbVGwi8QUSaYphVRIF72Q+MHNIDI3plAXeEY8MIR98os1wfgc+2PfORF75HftS19rcxt" +
    "7AxltvYAdrE/YYZIHWhQgaFBrNYDa7GBMaEEb5sZV5AlrFEyfcdKkM4l4bWZ6Kz9JmUYWTvEJA==";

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
  uniform float uDusk;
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
    if (uDusk > .5) {
      if (index < 1.5) return vec3(.055, .036, .13);
      if (index < 2.5) return vec3(.14, .08, .31);
      if (index < 3.5) return vec3(.29, .15, .56);
      if (index < 4.5) return vec3(.49, .27, .80);
      if (index < 5.5) return vec3(.69, .47, .95);
      if (index < 6.5) return vec3(.88, .74, 1.0);
      return vec3(.98, .94, 1.0);
    }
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

    vec3 ink = vec3(0.0);
    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
      ink = pixelArt(cell, uv);
    }
    // The glyphs sample the fire alone. Only the dark reveal gets the halo.
    if (uLightMode > 0.5) {
      gl_FragColor = vec4(applyLightModeFilter(clamp(ink * 2.2, 0.0, 1.0)), 1.0);
      return;
    }

    float flicker = vFireFlicker;
    vec2 doc = vec2(point.x + uResolution.x * .5, uFireY - point.y);
    vec2 pixelScreen = vec2(doc.x, uResolution.y - doc.y);
    vec2 warp = vec2(
      sin(pixelScreen.y * .021176470588 + uTime * .35) + .45 * sin(pixelScreen.y * .050588235294 - uTime * .22),
      sin(pixelScreen.x * .017647058824 - uTime * .28) + .35 * sin(pixelScreen.x * .043529411765 + uTime * .19)
    ) * (15.3 * (uCellSize / 1.7));
    vec2 haloPoint = point + warp + vec2(0.0, uImageSize.y * .08);
    vec2 spread = uResolution * vec2(.44, .42);
    float wide = exp(-dot(haloPoint / spread, haloPoint / spread) * 1.45);
    vec2 closeSpread = vec2(110.5, 76.5) * (uCellSize / 1.7);
    float close = exp(-dot(haloPoint / closeSpread, haloPoint / closeSpread) * 1.2);
    float edgePad = uResolution.x * 0.06;
    float edgeDist = min(min(doc.x, uResolution.x - doc.x), min(doc.y, uResolution.y - doc.y));
    float fade = smoothstep(0.0, edgePad, edgeDist);
    float haloFlicker = mix(.90, flicker, .35);
    float glowLevel = clamp((wide * .088 + close * .034) * haloFlicker * fade * 8.2, 0.0, 1.0);
    vec2 haloCell = floor((point + warp) / uCellSize);
    float peakFalloff = wide * wide * wide * wide;
    float haloIdx = 1.0 + step(0.55, glowLevel) * step(ordered(haloCell + vec2(5.0, 9.0)), clamp((glowLevel - 0.35) * 1.2, 0.0, 1.0));
    float haloOpacity = .76 + .20 * (vGlowOpacity - .50) * peakFalloff;
    vec3 glow = paint(step(ordered(haloCell), glowLevel) * haloIdx) * haloOpacity;
    gl_FragColor = vec4(max(ink, glow), 1.0);
  }
`;

function decodeGrainBytes(): Uint8Array {
    const bin = atob(GRAIN_B64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function isSoftwareRenderer(gl: WebGLRenderingContext): boolean {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? "") : String(gl.getParameter(gl.RENDERER) ?? "");
    return SOFTWARE_RENDERER_RE.test(renderer);
}

function releaseContext(gl: WebGLRenderingContext, canvas: HTMLCanvasElement) {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.width = 0;
    canvas.height = 0;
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
    const contentWidth = size * SOURCE_SCALE * 1.18;
    const contentHeight = contentWidth / SOURCE_ASPECT;
    const imageHeight = size * (1 / (16 / 9));
    const offsetScale = size / 255;
    const contentY = -SOURCE_OFFSET_Y * offsetScale * 0.35 + contentHeight * (SOURCE_SCALE - 1) * 0.5;
    const fireY = size * 0.56;
    const cellSize = size * (1.7 / LOGICAL_SIZE);
    return { imageWidth: size, imageHeight, contentWidth, contentHeight, contentY, fireY, cellSize };
}

export type CampfirePalette = "ember" | "dusk";

export type CampfireControllerOptions = {
    three?: typeof THREE;
    palette?: CampfirePalette;
    startOffsetSec?: number;
    videoId?: string;
    onContextLost?: () => void;
};

export type CampfireController = {
    lightSource: PosterGlyphTextureSource;
    frameCanvas: HTMLCanvasElement;
    darkSource: PosterGlyphTextureSource;
    attachElement: (el: Element | null) => void;
    dispose: () => void;
};

export function createCampfireController(options?: CampfireControllerOptions): CampfireController | null {
    if (typeof document === "undefined" || typeof window === "undefined") return null;

    const palette: CampfirePalette = options?.palette ?? "ember";
    const isDusk = palette === "dusk";
    const startOffsetSec = Math.max(0, options?.startOffsetSec ?? 0);
    const videoId = options?.videoId ?? (isDusk ? "party-game" : "campfire");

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
        failIfMajorPerformanceCaveat: true,
    });
    if (!gl) return null;
    if (gl.isContextLost() || isSoftwareRenderer(gl)) {
        releaseContext(gl, glCanvas);
        return null;
    }

    const lightCanvas = document.createElement("canvas");
    lightCanvas.width = CANVAS_SIZE;
    lightCanvas.height = CANVAS_SIZE;
    const lightCtx = lightCanvas.getContext("2d");
    const darkCanvas = document.createElement("canvas");
    darkCanvas.width = CANVAS_SIZE;
    darkCanvas.height = CANVAS_SIZE;
    const darkCtx = darkCanvas.getContext("2d");
    if (!lightCtx || !darkCtx) {
        releaseContext(gl, glCanvas);
        lightCanvas.width = 0;
        lightCanvas.height = 0;
        darkCanvas.width = 0;
        darkCanvas.height = 0;
        return null;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const program = vs && fs ? gl.createProgram() : null;
    if (!vs || !fs || !program) {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        if (program) gl.deleteProgram(program);
        releaseContext(gl, glCanvas);
        return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        releaseContext(gl, glCanvas);
        return null;
    }

    const quadBuffer = gl.createBuffer();
    const videoTex = gl.createTexture();
    const grainTex = gl.createTexture();
    if (!quadBuffer || !videoTex || !grainTex) {
        if (quadBuffer) gl.deleteBuffer(quadBuffer);
        if (videoTex) gl.deleteTexture(videoTex);
        if (grainTex) gl.deleteTexture(grainTex);
        gl.deleteProgram(program);
        releaseContext(gl, glCanvas);
        return null;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const aPosition = gl.getAttribLocation(program, "aPosition");
    const uVideo = gl.getUniformLocation(program, "uVideo");
    const uGrain = gl.getUniformLocation(program, "uGrain");
    const uLightMode = gl.getUniformLocation(program, "uLightMode");
    const uDusk = gl.getUniformLocation(program, "uDusk");
    const uResolution = gl.getUniformLocation(program, "uResolution");
    const uFireY = gl.getUniformLocation(program, "uFireY");
    const uImageSize = gl.getUniformLocation(program, "uImageSize");
    const uContentSize = gl.getUniformLocation(program, "uContentSize");
    const uContentY = gl.getUniformLocation(program, "uContentY");
    const uCellSize = gl.getUniformLocation(program, "uCellSize");
    const uTime = gl.getUniformLocation(program, "uTime");
    const uBlackPoint = gl.getUniformLocation(program, "uBlackPoint");
    const uEdgeFade = gl.getUniformLocation(program, "uEdgeFade");

    gl.bindTexture(gl.TEXTURE_2D, videoTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

    gl.bindTexture(gl.TEXTURE_2D, grainTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 32, 32, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, decodeGrainBytes());

    const layout = createSquareLayout(CANVAS_SIZE);

    const makeCanvasTexture = (canvas: HTMLCanvasElement) => {
        const three = options?.three;
        if (!three) return null;
        const tex = new three.CanvasTexture(canvas);
        tex.colorSpace = three.SRGBColorSpace;
        tex.minFilter = three.LinearFilter;
        tex.magFilter = three.LinearFilter;
        tex.generateMipmaps = false;
        tex.wrapS = three.ClampToEdgeWrapping;
        tex.wrapT = three.ClampToEdgeWrapping;
        return tex;
    };

    const lightTex = makeCanvasTexture(lightCanvas);
    const darkTex = makeCanvasTexture(darkCanvas);

    // Mount under document.body (outside [data-home-page]) so print media queries never pick it up.
    const video = document.createElement("video");
    video.src = VIDEO_SRC;
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = "auto";
    video.dataset.experimentVideo = videoId;
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.setAttribute("aria-hidden", "true");
    video.style.cssText = "position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;";
    document.body.appendChild(video);

    const wakeListeners = new Set<() => void>();
    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = reducedMotionQuery.matches;
    let isElementVisible = false;
    let isDocumentVisible = !document.hidden;
    let disposed = false;
    let lost = false;
    let autoplayBlocked = false;
    let hasFirstFrame = false;
    let version = 0;
    let timerId = 0;
    let offsetTimeoutId = 0;
    let lastDrawMs = Number.NEGATIVE_INFINITY;
    let glowElapsedSec = startOffsetSec;
    let lastGlowTickMs: number | null = null;
    let offsetState: "done" | "pending" | "seeking" = startOffsetSec > 0 ? "pending" : "done";
    let intersectionObserver: IntersectionObserver | null = null;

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

    const clearOffsetTimeout = () => {
        if (offsetTimeoutId !== 0) {
            window.clearTimeout(offsetTimeoutId);
            offsetTimeoutId = 0;
        }
    };

    const clearOffsetHold = () => {
        clearOffsetTimeout();
        offsetState = "done";
    };

    const resetPlayback = () => {
        clearTimer();
        clearOffsetTimeout();
        lastGlowTickMs = null;
    };

    const applyInitialOffset = () => {
        if (offsetState !== "pending" || disposed || lost || video.readyState < 1) return;
        offsetState = "seeking";
        try {
            video.currentTime = startOffsetSec;
        } catch {
            clearOffsetHold();
            return;
        }
        if (Math.abs(video.currentTime - startOffsetSec) < 0.05 && !video.seeking) clearOffsetHold();
    };

    const canPlayVideo = () =>
        !disposed && !lost && isElementVisible && isDocumentVisible && !reducedMotion && wakeListeners.size > 0;

    const canAnimate = () =>
        canPlayVideo() && !video.paused && !autoplayBlocked && offsetState === "done";

    const renderFrame = (timeSec: number) => {
        if (disposed || lost || video.readyState < 2) return false;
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
        gl.uniform1f(uDusk, isDusk ? 1.0 : 0.0);
        gl.uniform2f(uResolution, CANVAS_SIZE, CANVAS_SIZE);
        gl.uniform1f(uFireY, layout.fireY);
        gl.uniform2f(uImageSize, layout.imageWidth, layout.imageHeight);
        gl.uniform2f(uContentSize, layout.contentWidth, layout.contentHeight);
        gl.uniform1f(uContentY, layout.contentY);
        gl.uniform1f(uCellSize, layout.cellSize);
        gl.uniform1f(uTime, timeSec);
        gl.uniform1f(uBlackPoint, SOURCE_BLACK_POINT);
        gl.uniform1f(uEdgeFade, SOURCE_EDGE_FADE);

        gl.uniform1f(uLightMode, 0.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        darkCtx.drawImage(glCanvas, 0, 0);

        gl.uniform1f(uLightMode, 1.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        lightCtx.drawImage(glCanvas, 0, 0);

        if (darkTex) darkTex.needsUpdate = true;
        if (lightTex) lightTex.needsUpdate = true;
        hasFirstFrame = true;
        version += 1;
        lastDrawMs = performance.now();
        return true;
    };

    const scheduleNext = () => {
        clearTimer();
        if (!canAnimate()) {
            lastGlowTickMs = null;
            return;
        }
        const elapsed = performance.now() - lastDrawMs;
        const delay = Number.isFinite(elapsed) ? Math.max(16, Math.min(FRAME_INTERVAL_MS, FRAME_INTERVAL_MS - elapsed)) : 16;
        timerId = window.setTimeout(() => {
            timerId = 0;
            if (!canAnimate()) {
                lastGlowTickMs = null;
                return;
            }
            notifyWake();
        }, delay);
    };

    const onPlaybackActive = () => {
        applyInitialOffset();
        if (offsetState !== "done" && offsetTimeoutId === 0 && !video.paused) {
            offsetTimeoutId = window.setTimeout(() => {
                offsetTimeoutId = 0;
                if (disposed || lost || offsetState === "done") return;
                offsetState = "done";
                if (video.readyState >= 2 && renderFrame(glowElapsedSec)) notifyWake();
                if (canAnimate() && timerId === 0) scheduleNext();
            }, INITIAL_SEEK_TIMEOUT_MS);
        }
        if (canAnimate() && timerId === 0) scheduleNext();
    };

    const syncPlayback = (fromGesture = false) => {
        if (disposed || lost) return;
        if (!canPlayVideo()) {
            resetPlayback();
            if (!video.paused) video.pause();
            return;
        }
        if (autoplayBlocked && !fromGesture) {
            resetPlayback();
            return;
        }
        if (video.paused) {
            void video.play().then(() => {
                if (disposed || lost) return;
                autoplayBlocked = false;
                onPlaybackActive();
            }).catch((err: unknown) => {
                if (disposed || lost) return;
                if (err instanceof DOMException && err.name === "NotAllowedError") {
                    autoplayBlocked = true;
                }
                resetPlayback();
            });
        } else {
            onPlaybackActive();
        }
    };

    const onVideoPlaying = () => {
        if (disposed || lost) return;
        autoplayBlocked = false;
        onPlaybackActive();
    };

    const onVideoPaused = resetPlayback;

    const onVideoReady = () => {
        if (disposed || lost) return;
        applyInitialOffset();
        if (offsetState === "done" && !hasFirstFrame && video.readyState >= 2 && renderFrame(glowElapsedSec)) notifyWake();
        syncPlayback();
    };

    const onSeeked = () => {
        if (disposed || lost) return;
        const wasPendingOffset = offsetState !== "done";
        if (wasPendingOffset) clearOffsetHold();
        if (video.readyState >= 2 && renderFrame(glowElapsedSec)) notifyWake();
        if (wasPendingOffset) syncPlayback();
    };

    const onVideoFrame = () => {
        if (disposed || lost) return;
        rvfcHandle = video.requestVideoFrameCallback(onVideoFrame);
        if (offsetState !== "done") return;
        if (!hasFirstFrame || (canAnimate() && performance.now() - lastDrawMs >= FRAME_INTERVAL_MS - 1)) {
            notifyWake();
        }
    };

    const consumeFrame = (now: number) => {
        if (disposed || lost || offsetState !== "done") return;
        if (!hasFirstFrame) {
            if (video.readyState >= 2) renderFrame(glowElapsedSec);
            return;
        }
        if (!canAnimate()) {
            clearTimer();
            lastGlowTickMs = null;
            return;
        }
        if (now - lastDrawMs >= FRAME_INTERVAL_MS - 1) {
            if (lastGlowTickMs !== null) {
                glowElapsedSec += Math.min(Math.max(0, (now - lastGlowTickMs) / 1000), 0.1);
            }
            lastGlowTickMs = now;
            renderFrame(glowElapsedSec);
        }
        if (timerId === 0) scheduleNext();
    };

    const onGesture = () => {
        if (autoplayBlocked && canPlayVideo()) {
            syncPlayback(true);
        }
    };

    const handleVisibilityChange = () => {
        isDocumentVisible = !document.hidden;
        syncPlayback();
    };

    const handleReducedMotionChange = (event: MediaQueryListEvent) => {
        reducedMotion = event.matches;
        syncPlayback();
    };

    const dispose = () => {
        if (disposed) return;
        disposed = true;
        resetPlayback();
        wakeListeners.clear();
        intersectionObserver?.disconnect();
        intersectionObserver = null;
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        document.removeEventListener("pointerdown", onGesture);
        document.removeEventListener("keydown", onGesture);
        reducedMotionQuery.removeEventListener("change", handleReducedMotionChange);
        glCanvas.removeEventListener("webglcontextlost", handleContextLost);
        if (startOffsetSec > 0) video.removeEventListener("loadedmetadata", onVideoReady);
        video.removeEventListener("loadeddata", onVideoReady);
        video.removeEventListener("canplay", onVideoReady);
        video.removeEventListener("seeked", onSeeked);
        video.removeEventListener("playing", onVideoPlaying);
        video.removeEventListener("pause", onVideoPaused);
        if (hasRVFC && rvfcHandle && typeof video.cancelVideoFrameCallback === "function") {
            video.cancelVideoFrameCallback(rvfcHandle);
        }
        video.pause();
        video.removeAttribute("src");
        video.load();
        video.remove();
        lightTex?.dispose();
        darkTex?.dispose();
        if (!lost) {
            gl.deleteTexture(videoTex);
            gl.deleteTexture(grainTex);
            gl.deleteBuffer(quadBuffer);
            gl.deleteProgram(program);
            releaseContext(gl, glCanvas);
        } else {
            glCanvas.width = 0;
            glCanvas.height = 0;
        }
        lightCanvas.width = 0;
        lightCanvas.height = 0;
        darkCanvas.width = 0;
        darkCanvas.height = 0;
    };

    // Permanent clean static fallback on context loss: never reuse invalid GL handles.
    const handleContextLost = (event: Event) => {
        event.preventDefault();
        if (lost || disposed) return;
        lost = true;
        dispose();
        options?.onContextLost?.();
    };

    if (startOffsetSec > 0) {
        video.addEventListener("loadedmetadata", onVideoReady);
        applyInitialOffset();
    }
    video.addEventListener("loadeddata", onVideoReady);
    video.addEventListener("canplay", onVideoReady);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("playing", onVideoPlaying);
    video.addEventListener("pause", onVideoPaused);
    if (hasRVFC) rvfcHandle = video.requestVideoFrameCallback(onVideoFrame);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("pointerdown", onGesture, { passive: true });
    document.addEventListener("keydown", onGesture);
    reducedMotionQuery.addEventListener("change", handleReducedMotionChange);
    glCanvas.addEventListener("webglcontextlost", handleContextLost);

    const makeSource = (getTex: () => THREE.CanvasTexture | null): PosterGlyphTextureSource => ({
        getTexture: () => (disposed || lost || !hasFirstFrame ? null : getTex()),
        getVersion: () => version,
        subscribeWake: (wake: () => void) => {
            if (disposed || lost) return () => {};
            wakeListeners.add(wake);
            if (hasFirstFrame) {
                const tex = getTex();
                if (tex) tex.needsUpdate = true;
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
        intersectionObserver?.disconnect();
        intersectionObserver = null;
        if (!el || disposed || lost) return;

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
            }, { rootMargin: options?.three ? "80px" : "0px" });
            intersectionObserver.observe(el);
        } else {
            isElementVisible = true;
        }
        syncPlayback();
    };

    return {
        frameCanvas: lightCanvas,
        lightSource: makeSource(() => lightTex),
        darkSource: makeSource(() => darkTex),
        attachElement,
        dispose,
    };
}
