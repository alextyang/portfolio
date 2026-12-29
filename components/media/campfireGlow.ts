import * as THREE from "three";

export const GLOW_GRID_SIZE = 48;
export const GLOW_SMOOTH_TAU_MS = 380;
export const GLOW_SNAP_GAP_MS = 450;

// Exact sigmas of 3-pass separable box blurs with radii 2 and 7 on a 48x48 grid.
export const INNER_GLOW_SIGMA = Math.sqrt(6);
export const OUTER_GLOW_SIGMA = Math.sqrt(56);

const FULLSCREEN_VS = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Pass 1: extract fire brightness from light-mode uImage (white ground = 0, fire = bright)
// with vertical body/base emphasis, and run horizontal 1D Gaussian blurs for inner (.r) & outer (.g).
const HORIZONTAL_FS = /* glsl */ `
  precision highp float;

  uniform sampler2D uSource;
  uniform float uTexel;
  varying vec2 vUv;

  vec3 linearToSrgb(vec3 c) {
    vec3 clamped = max(c, vec3(0.0));
    vec3 lo = clamped * 12.92;
    vec3 hi = 1.055 * pow(max(clamped, vec3(0.00001)), vec3(1.0 / 2.4)) - 0.055;
    return mix(lo, hi, step(vec3(0.0031308), clamped));
  }

  float fireEnergy(vec2 uv) {
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
    vec3 c = linearToSrgb(texture2D(uSource, uv).rgb);
    float luma = dot(c, vec3(0.299, 0.587, 0.114));
    float raw = max(0.0, 1.0 - luma);
    if (raw <= 0.004) return 0.0;
    float ny = 1.0 - uv.y; // 0 = top, 1 = bottom
    float sourceWeight = 0.48 + 0.52 * smoothstep(0.24, 0.62, ny);
    return pow(raw, 0.78) * sourceWeight;
  }

  void main() {
    // Inner Gaussian (sigma = sqrt(6) ~= 2.45 texels): 9 taps at 1.0 texel step
    float innerSum = 0.0;
    float innerW = 0.0;
    for (int i = -6; i <= 6; i++) {
      float x = float(i);
      float w = exp(-0.5 * (x * x) / 6.0);
      innerSum += fireEnergy(vUv + vec2(x * uTexel, 0.0)) * w;
      innerW += w;
    }

    // Outer Gaussian (sigma = sqrt(56) ~= 7.48 texels): 19 taps at 2.0 texel step
    float outerSum = 0.0;
    float outerW = 0.0;
    for (int i = -9; i <= 9; i++) {
      float x = float(i) * 2.0;
      float w = exp(-0.5 * (x * x) / 56.0);
      outerSum += fireEnergy(vUv + vec2(x * uTexel, 0.0)) * w;
      outerW += w;
    }

    // Scale outer by 2.5 when packing into 8-bit render target to avoid quantization steps.
    gl_FragColor = vec4(innerSum / innerW, clamp((outerSum / outerW) * 2.5, 0.0, 1.0), 0.0, 1.0);
  }
`;

// Pass 2: vertical 1D Gaussian blurs on inner (.r) and outer (.g), apply soft upper falloff,
// and temporally smooth against uPrevGlow with EMA weight uAlpha.
const VERTICAL_EMA_FS = /* glsl */ `
  precision highp float;

  uniform sampler2D uHoriz;
  uniform sampler2D uPrevGlow;
  uniform float uTexel;
  uniform float uAlpha;
  varying vec2 vUv;

  vec2 sampleHoriz(vec2 uv) {
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec2(0.0);
    return texture2D(uHoriz, uv).rg;
  }

  void main() {
    float innerSum = 0.0;
    float innerW = 0.0;
    for (int i = -6; i <= 6; i++) {
      float y = float(i);
      float w = exp(-0.5 * (y * y) / 6.0);
      innerSum += sampleHoriz(vUv + vec2(0.0, y * uTexel)).r * w;
      innerW += w;
    }

    float outerSum = 0.0;
    float outerW = 0.0;
    for (int i = -9; i <= 9; i++) {
      float y = float(i) * 2.0;
      float w = exp(-0.5 * (y * y) / 56.0);
      outerSum += (sampleHoriz(vUv + vec2(0.0, y * uTexel)).g / 2.5) * w;
      outerW += w;
    }

    float inner = innerSum / innerW;
    float outer = outerSum / outerW;
    float ny = 1.0 - vUv.y; // 0 = top, 1 = bottom
    float verticalShape = 0.52 + 0.48 * smoothstep(0.12, 0.54, ny);
    float combined = clamp((inner * 1.25 + outer * 4.2) * verticalShape, 0.0, 1.0);
    float rawGlow = combined > 0.0 ? pow(combined, 0.85) : 0.0;

    float prev = texture2D(uPrevGlow, vUv).r;
    float smoothed = mix(prev, rawGlow, uAlpha);
    gl_FragColor = vec4(smoothed, smoothed, smoothed, 1.0);
  }
`;

export function computeGlowAlpha(
    hasState: boolean,
    dtMs: number,
    tauMs = GLOW_SMOOTH_TAU_MS,
): number {
    if (!hasState || dtMs <= 0 || dtMs >= GLOW_SNAP_GAP_MS) {
        return 1;
    }
    return 1 - Math.exp(-dtMs / tauMs);
}

export function verticalGlowWeight(ny: number): number {
    const smoothstep = (e0: number, e1: number, x: number) => {
        const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
        return t * t * (3 - 2 * t);
    };
    const sourceWeight = 0.48 + 0.52 * smoothstep(0.24, 0.62, ny);
    const verticalShape = 0.52 + 0.48 * smoothstep(0.12, 0.54, ny);
    return sourceWeight * verticalShape;
}

function makeTarget(size: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(size, size, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
    });
}

/**
 * Low-resolution (48x48) GPU separable blur + temporal EMA glow map for the campfire poster.
 * Runs entirely on tiny WebGL render targets with zero CPU readback.
 */
export class CampfireGlowMap {
    private readonly size = GLOW_GRID_SIZE;
    private readonly rtHoriz: THREE.WebGLRenderTarget;
    private rtPrev: THREE.WebGLRenderTarget;
    private rtCurr: THREE.WebGLRenderTarget;
    private readonly camera: THREE.OrthographicCamera;
    private readonly geometry: THREE.PlaneGeometry;
    private readonly horizMat: THREE.ShaderMaterial;
    private readonly vertMat: THREE.ShaderMaterial;
    private readonly horizScene: THREE.Scene;
    private readonly vertScene: THREE.Scene;
    private readonly savedViewport = new THREE.Vector4();
    private readonly savedScissor = new THREE.Vector4();
    private hasSmoothed = false;
    private lastUpdateMs = Number.NEGATIVE_INFINITY;
    private lastKey = "";

    constructor() {
        this.rtHoriz = makeTarget(this.size);
        this.rtPrev = makeTarget(this.size);
        this.rtCurr = makeTarget(this.size);
        this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        this.geometry = new THREE.PlaneGeometry(2, 2);

        this.horizMat = new THREE.ShaderMaterial({
            vertexShader: FULLSCREEN_VS,
            fragmentShader: HORIZONTAL_FS,
            uniforms: {
                uSource: { value: null },
                uTexel: { value: 1 / this.size },
            },
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
        });

        this.vertMat = new THREE.ShaderMaterial({
            vertexShader: FULLSCREEN_VS,
            fragmentShader: VERTICAL_EMA_FS,
            uniforms: {
                uHoriz: { value: this.rtHoriz.texture },
                uPrevGlow: { value: this.rtPrev.texture },
                uTexel: { value: 1 / this.size },
                uAlpha: { value: 1.0 },
            },
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
        });

        this.horizScene = new THREE.Scene();
        this.horizScene.add(new THREE.Mesh(this.geometry, this.horizMat));

        this.vertScene = new THREE.Scene();
        this.vertScene.add(new THREE.Mesh(this.geometry, this.vertMat));
    }

    get texture(): THREE.Texture {
        return this.rtPrev.texture;
    }

    update(
        renderer: THREE.WebGLRenderer,
        sourceTex: THREE.Texture,
        sourceKey: string,
        nowMs: number,
    ): boolean {
        if (sourceKey === this.lastKey) return false;

        const dtMs = Number.isFinite(this.lastUpdateMs) ? nowMs - this.lastUpdateMs : Number.POSITIVE_INFINITY;
        const alpha = computeGlowAlpha(this.hasSmoothed, dtMs);

        const prevTarget = renderer.getRenderTarget();
        const prevAutoClear = renderer.autoClear;
        const prevScissorTest = renderer.getScissorTest();
        renderer.getViewport(this.savedViewport);
        renderer.getScissor(this.savedScissor);
        renderer.autoClear = true;

        this.horizMat.uniforms.uSource.value = sourceTex;
        renderer.setRenderTarget(this.rtHoriz);
        renderer.render(this.horizScene, this.camera);

        this.vertMat.uniforms.uPrevGlow.value = this.rtPrev.texture;
        this.vertMat.uniforms.uAlpha.value = alpha;
        renderer.setRenderTarget(this.rtCurr);
        renderer.render(this.vertScene, this.camera);

        renderer.setRenderTarget(prevTarget);
        // Three.js setRenderTarget(null) floors viewport*dpr whereas setViewport rounds it;
        // explicitly restoring viewport and scissor preserves exact subpixel alignment for all posters.
        renderer.setViewport(this.savedViewport);
        renderer.setScissor(this.savedScissor);
        renderer.setScissorTest(prevScissorTest);
        renderer.autoClear = prevAutoClear;

        // Swap ping-pong buffers so rtPrev always holds the latest smoothed glow map.
        const swap = this.rtPrev;
        this.rtPrev = this.rtCurr;
        this.rtCurr = swap;

        this.hasSmoothed = true;
        this.lastUpdateMs = nowMs;
        this.lastKey = sourceKey;
        return true;
    }

    dispose() {
        this.rtHoriz.dispose();
        this.rtPrev.dispose();
        this.rtCurr.dispose();
        this.geometry.dispose();
        this.horizMat.dispose();
        this.vertMat.dispose();
    }
}
