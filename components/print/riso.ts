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
uniform sampler2D uSoft;
uniform vec4 uSource;      // origin and size of source in document raster px
uniform vec2 uSoftOrigin;  // document-aligned 4x4 blocks
uniform vec2 uOutput;      // document x at left, y at bottom of this draw
uniform vec4 uBox;         // rounded content box (not the keyline)
uniform float uRadius;
const float uThresh = 0.42;
const float uPitch = 5.0;
uniform float uSeed;
uniform float uTone;       // 0: already toned (or video), 1: paper, 2: reverse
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
// The site's paper (printFragment.ts), in halftone-cell units.
float paperGrain(vec2 s, vec2 toothCell, float mottle) {
    float fibre = vnoise(vec2(s.x * 0.35, s.y * 3.0)) * 0.6 + vnoise(vec2(s.x * 2.8, s.y * 0.3)) * 0.4;
    float tooth = hash12(toothCell + 91.0);
    return 1.0 + (fibre - 0.5) * 0.05 + (tooth - 0.5) * 0.035 + (mottle - 0.5) * 0.03;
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

#ifdef RISO_SOFT
// Quarter resolution: four bilinear taps average a 4x4 raster block of
// solid-ink coverage, so tints never spread a halo.
float solidAt(vec2 p) { return smoothstep(uThresh - 0.1, uThresh + 0.1, density(source(p))); }
void main() {
    vec2 p = uSoftOrigin + gl_FragCoord.xy * 4.0;   // texture rows are y-down, like the plate
    float s = solidAt(p + vec2(-1.0, -1.0)) + solidAt(p + vec2(1.0, -1.0))
            + solidAt(p + vec2(-1.0, 1.0)) + solidAt(p + vec2(1.0, 1.0));
    gl_FragColor = vec4(s * 0.25, 0.0, 0.0, 1.0);
}
#else
uniform vec2 uSoftRes;    // soft texture size in raster px (4x its texels)
float soft(vec2 p) { return texture2D(uSoft, (p - uSoftOrigin) / uSoftRes).r; }

void main() {
    vec2 p = uOutput + vec2(gl_FragCoord.x, -gl_FragCoord.y);
    vec2 halfSize = uBox.zw * 0.5;
    vec2 corner = max(abs(p - uBox.xy - halfSize) - halfSize + uRadius, 0.0);
    if (dot(corner, corner) > uRadius * uRadius) discard;
#ifdef RISO_READ
    float coverage = (1.0 - texture2D(uSrc, (p - uSource.xy) / uSource.zw).r) * 1.04;
#else
    vec2 q = p + uSeed * 97.0;

    // 1. Solid ink. Radius-one unsharp mask, then a steep, ragged threshold.
    float d = density(source(p));
    float near = 0.25 * (density(source(p + vec2(-1.0, -1.0))) + density(source(p + vec2(1.0, -1.0)))
                       + density(source(p + vec2(-1.0, 1.0))) + density(source(p + vec2(1.0, 1.0))));
    float sharp = d + 0.9 * (d - near);
    float rough = (fbm(q / 1.4) - 0.47) * 0.20 + (vnoise(q / 7.0) - 0.5) * 0.08;
    float solid = smoothstep(uThresh - 0.1, uThresh + 0.1, sharp + rough);

    // 2. Coarse screen for midtones, kept off the edges of type.
    float edge = abs(d - near) * 4.0;
    // Steep, like the reference: pale tints stay mostly paper.
    float mid = 0.6 * pow(smoothstep(0.08, uThresh + 0.15, d), 1.8);
    mid *= 1.0 - smoothstep(0.25, 0.7, edge);
    // Knock the screen back from solid ink, as a printer chokes a tint
    // around type: dark text on a pale chip keeps a clean paper rim.
    // A weaker screen contributes no ink. Likewise d >= 0.1 kills the halo.
    if (mid > 0.02) {
        float ko = 0.0;
        for (int i = 0; i < 8; i++) {
            float a = float(i) * 0.785398;
            ko = max(ko, density(source(p + vec2(cos(a), sin(a)) * 2.5)));
        }
        mid *= 1.0 - smoothstep(uThresh - 0.04, uThresh + 0.12, ko);
    }

    // 3. Halo: the solid ink spread outward, screened, fading over ~4 CSS px
    // like the reference headline. An 18 px ring gates it to shapes several
    // strokes thick (headlines, chips, banners); body text averages far lower.
    float halo = 0.0;
    if (d < 0.1) {
        float r18 = 0.0;
        for (int i = 0; i < 8; i++) {
            float a = float(i) * 0.785398 + 0.39;
            r18 += soft(p + vec2(cos(a), sin(a)) * 18.0);
        }
        float gate = smoothstep(0.28, 0.42, r18 / 8.0);
        if (gate > 0.0) {
            float r3 = 0.0, r7 = 0.0, r12 = 0.0;
            for (int i = 0; i < 8; i++) {
                float a = float(i) * 0.785398 + 0.39;
                vec2 dir = vec2(cos(a), sin(a));
                r3 += soft(p + dir * 3.0);
                r7 += soft(p + dir * 7.0);
                r12 += soft(p + dir * 12.0);
            }
            float spread = 0.15 * soft(p) + (0.35 * r3 + 0.3 * r7 + 0.2 * r12) / 8.0;
            // Inside small white type knocked out of a solid, the spread is
            // very high: keep that type clean. Large counters still fill.
            halo = gate * 0.85 * smoothstep(0.03, 0.4, spread) * (1.0 - smoothstep(0.5, 0.66, spread))
                 * (1.0 - smoothstep(0.5, 0.65, r7 / 8.0));
        }
        // Halo only spreads over bare paper, never over a tint carrying type,
        // and runs right up to the solid edge as in the reference.
        halo *= 1.0 - smoothstep(0.04, 0.1, d);
    }

    float tone = max(mid, halo);

    vec2 r = mat2(0.70710678, -0.70710678, 0.70710678, 0.70710678) * q / uPitch;
    float spot = 0.5 + 0.25 * (cos(6.2831853 * r.x) + cos(6.2831853 * r.y));
    float jitter = (vnoise(q / 1.7) - 0.5) * 0.22;
    float screen = tone > 0.02 ? smoothstep(spot - 0.07, spot + 0.07, tone + jitter) : 0.0;

    float ink = max(solid, screen);

    // 4. Ink film: mottle, pinholes in solids, rare specks on bare paper.
    float film = 0.94 + 0.10 * fbm(q / 60.0);
    vec2 pin = floor(q / 3.0);
    if (hash12(pin + 5.3) > 0.994) {
        vec2 o = vec2(hash12(pin + 1.7), hash12(pin + 9.1)) * 2.0 + 0.5;
        ink *= 1.0 - 0.85 * (1.0 - smoothstep(0.3, 0.75, length(mod(q, 3.0) - o)));
    }
    vec2 sp = floor(q / 2.0);
    if (ink < 0.01 && hash12(sp + 33.0) > 0.99985) ink = 0.45;

    float coverage = ink * film;
#endif
#ifdef RISO_BAKE
    // Film can exceed 1.0. Reserve that headroom in the lossless 8-bit plate.
    gl_FragColor = vec4(vec3(1.0 - coverage / 1.04), 1.0);
#else
    // The site's paper and ink.
    vec2 g = p / 1.5 + uSeed * 31.7;
    float gain = paperGrain(g, floor(p / 0.5), fbm(g * 0.07));
    vec3 col = uPaper * gain * pow(uInk, vec3(coverage));
    gl_FragColor = vec4(mix(12.92 * col, 1.055 * pow(col, vec3(1.0 / 2.4)) - 0.055,
                            step(vec3(0.0031308), col)), 1.0);
#endif
}
#endif
`;
