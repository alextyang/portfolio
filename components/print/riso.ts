// One ink pass for the live renderer and the offline writer. Baked ink uses
// the image origin; paper always stays locked to the document raster.
export const PAPER_SEED = 7;

// uTone for a still whose pixels have not passed through the canvas filter.
export const figureTone = (tone?: string) => tone === "reverse" ? 2 : 1;

export const figureFilter = (tone: string) => tone === "reverse"
    ? "grayscale(1) brightness(1.35) contrast(1.45)"
    : "brightness(0.9) contrast(1.25)";

export const risoFragment = /* glsl */ `
precision highp float;

uniform sampler2D uSrc;    // band, screenshot or composed video; y down
uniform vec4 uSource;      // origin and size of source in document raster px
uniform vec2 uOutput;      // document x at left, y at bottom of this draw
uniform vec4 uBox;         // rounded content box (not the keyline)
uniform float uRadius;
const float uThresh = 0.42;
const float uPitch = 5.0;
uniform float uSeed;
uniform float uTone;       // 0: already toned (or video), 1: paper, 2: reverse
uniform float uColourMix;  // 0: ink only, 0..1: blend raw video colour from the same frame
uniform vec3  uInk;       // linear ink transmittance relative to paper
uniform vec3  uPaper;     // linear paper colour

float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
               mix(hash12(i + vec2(0.0, 1.0)), hash12(i + 1.0), u.x), u.y);
}
float fbm(vec2 p) {
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.17; a *= 0.5; }
    return s;
}
// The site's paper (printFragment.ts), in 1.5-raster-pixel units.
float paperGrain(vec2 s, vec2 toothCell, float mottle) {
    float fibre = vnoise(vec2(s.x * 0.35, s.y * 3.0)) * 0.6 + vnoise(vec2(s.x * 2.8, s.y * 0.3)) * 0.4;
    float tooth = hash12(toothCell + 91.0);
    return 1.0 + (fibre - 0.5) * 0.05 + (tooth - 0.5) * 0.035 + (mottle - 0.5) * 0.03;
}

vec3 encode(vec3 c) {
    return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

vec3 source(vec2 p) {
    // Match the preview's white backing; never spread the frame into the image.
    vec2 v = p - uBox.xy;
    if (any(lessThan(v, vec2(0.0))) || any(greaterThanEqual(v, uBox.zw))) return vec3(1.0);
    vec4 c = texture2D(uSrc, (p - uSource.xy) / uSource.zw);
    vec3 s = c.rgb + (1.0 - c.a);
    // The mirror's CSS tone, for browsers whose canvas ignores ctx.filter
    // (WebKit): each filter primitive in sRGB, clamped after each step.
    if (uTone > 1.5) {
        s = vec3(dot(s, vec3(0.2126, 0.7152, 0.0722)));
        s = clamp((clamp(s * 1.35, 0.0, 1.0) - 0.5) * 1.45 + 0.5, 0.0, 1.0);
    } else if (uTone > 0.5) {
        s = clamp((s * 0.9 - 0.5) * 1.25 + 0.5, 0.0, 1.0);
    }
    return s;
}
// Ink density: darkness plus a share of chroma, so saturated chips print
// solid and pale tints print as screen, preserving luminance order.
float density(vec3 c) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    float chroma = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
    return clamp((1.0 - l) + 0.55 * chroma * l, 0.0, 1.0);
}

void main() {
    vec2 p = uOutput + vec2(gl_FragCoord.x, -gl_FragCoord.y);
    vec2 halfSize = uBox.zw * 0.5;
    vec2 corner = max(abs(p - uBox.xy - halfSize) - halfSize + uRadius, 0.0);
    float cornerDist = length(corner) - uRadius;
    float cornerAlpha = uRadius > 0.0 ? clamp(0.5 - cornerDist, 0.0, 1.0) : 1.0;
    if (cornerAlpha <= 0.0) discard;
#ifdef RISO_READ
    float coverage = (1.0 - texture2D(uSrc, (p - uSource.xy) / uSource.zw).r) * 1.04;
#else
    vec2 q = p + uSeed * 97.0;

    // 1. Solid ink. Radius-one unsharp mask, then a steep, ragged threshold.
    vec3 original = source(p);
    float d = density(original);
    float near = 0.25 * (density(source(p + vec2(-1.0, -1.0))) + density(source(p + vec2(1.0, -1.0)))
                       + density(source(p + vec2(-1.0, 1.0))) + density(source(p + vec2(1.0, 1.0))));
    float sharp = d + 0.9 * (d - near);
    // fbm is in [0, 0.9375] and vnoise is in [0, 1], so rough lies in
    // [-0.134, 0.1335]. Outside these bounds smoothstep is exactly 0 or 1.
    float solid = 0.0;
    if (sharp >= uThresh + 0.1 + 0.1341) {
        solid = 1.0;
    } else if (sharp > uThresh - 0.1 - 0.1336) {
        float rough = (fbm(q / 1.4) - 0.47) * 0.20 + (vnoise(q / 7.0) - 0.5) * 0.08;
        solid = smoothstep(uThresh - 0.1, uThresh + 0.1, sharp + rough);
    }

    // 2. Coarse screen for midtones, kept off the edges of type.
    float screen = 0.0;
    if (solid < 1.0 && d > 0.08) {
        float edge = abs(d - near) * 4.0;
        // Steep, like the reference: pale tints stay mostly paper.
        float mid = 0.6 * pow(smoothstep(0.08, uThresh + 0.15, d), 1.8);
        mid *= 1.0 - smoothstep(0.25, 0.7, edge);
        // Knock the screen back from solid ink, as a printer chokes a tint
        // around type: dark text on a pale chip keeps a clean paper rim.
        // A weaker screen contributes no ink.
        if (mid > 0.02) {
            float ko = density(source(p + vec2(2.5, 0.0)));
            if (ko < uThresh + 0.12) ko = max(ko, density(source(p + vec2(1.7677672, 1.7677667))));
            if (ko < uThresh + 0.12) ko = max(ko, density(source(p + vec2(0.0000008, 2.5))));
            if (ko < uThresh + 0.12) ko = max(ko, density(source(p + vec2(-1.7677661, 1.7677678))));
            if (ko < uThresh + 0.12) ko = max(ko, density(source(p + vec2(-2.5, 0.0000016))));
            if (ko < uThresh + 0.12) ko = max(ko, density(source(p + vec2(-1.7677684, -1.7677655))));
            if (ko < uThresh + 0.12) ko = max(ko, density(source(p + vec2(-0.0000025, -2.5))));
            if (ko < uThresh + 0.12) ko = max(ko, density(source(p + vec2(1.7677649, -1.7677690))));
            mid *= 1.0 - smoothstep(uThresh - 0.04, uThresh + 0.12, ko);
        }
        if (mid > 0.02) {
            vec2 r = mat2(0.70710678, -0.70710678, 0.70710678, 0.70710678) * q / uPitch;
            float spot = 0.5 + 0.25 * (cos(6.2831853 * r.x) + cos(6.2831853 * r.y));
            float jitter = (vnoise(q / 1.7) - 0.5) * 0.22;
            screen = smoothstep(spot - 0.07, spot + 0.07, mid + jitter);
        }
    }

    float ink = max(solid, screen);

    // 3. Ink film: mottle, pinholes in solids, rare specks on bare paper.
    if (ink > 0.0) {
        vec2 pin = floor(q / 3.0);
        if (hash12(pin + 5.3) > 0.994) {
            vec2 o = vec2(hash12(pin + 1.7), hash12(pin + 9.1)) * 2.0 + 0.5;
            ink *= 1.0 - 0.85 * (1.0 - smoothstep(0.3, 0.75, length(mod(q, 3.0) - o)));
        }
    }
    vec2 sp = floor(q / 2.0);
    if (ink < 0.01 && hash12(sp + 33.0) > 0.99985) ink = 0.45;

    float coverage = ink > 0.0 ? ink * (0.94 + 0.10 * fbm(q / 60.0)) : 0.0;
#endif
#ifdef RISO_BAKE
    // Film can exceed 1.0. Reserve that headroom in the lossless 8-bit plate.
    gl_FragColor = vec4(vec3(1.0 - coverage / 1.04), 1.0);
#else
    // The site's paper and ink.
#ifdef SHARED_PAPER
    float gain = paperFactors(p).r;
#else
    vec2 g = p / 1.5 + uSeed * 31.7;
    float gain = paperGrain(g, floor(p / 0.5), fbm(g * 0.07));
#endif
    vec3 paper = uPaper * mix(1.0, gain, 0.75);
    vec3 col = paper;
    if (coverage > 0.0) col *= pow(uInk, vec3(coverage));
    vec3 printed = encode(col);
    if (uColourMix > 0.0) {
        vec4 rawSample = texture2D(uSrc, (p - uSource.xy) / uSource.zw);
        vec3 raw = clamp(rawSample.rgb + (1.0 - rawSample.a), 0.0, 1.0);
        printed = mix(printed, raw * encode(paper), uColourMix);
    }
    gl_FragColor = vec4(printed * cornerAlpha, cornerAlpha);
#endif
}
`;
