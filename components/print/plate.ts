export const plateFragment = /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uMirror;
    uniform vec2 uGrid;
    uniform vec2 uGridOrigin;

    float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
    }
    float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
                   mix(hash12(i + vec2(0.0, 1.0)), hash12(i + 1.0), u.x), u.y);
    }
    void main() {
        // Plate texture rows are y-down, as with the CPU DataTexture. The
        // framebuffer's bottom row stores document row zero deliberately.
        vec2 cell = floor(vUv * uGrid);
        vec2 documentCell = cell + uGridOrigin;
        vec3 rgb = vec3(0.0);
        // Box filter the source over a cell rather than point-sampling glyphs.
        // Keep all 16 taps: the mirror/grid ratio need not be an integer,
        // so adjacent samples are not guaranteed to have half-texel weights.
        for (int y = 0; y < 4; y++) {
            for (int x = 0; x < 4; x++) {
                vec2 uv = (cell + (vec2(float(x), float(y)) + 0.5) / 4.0) / uGrid;
                rgb += texture2D(uMirror, uv).rgb / 16.0;
            }
        }
        // Fixed levels 0..1 (no image percentiles or viewport vignette).
        float sourceLuminance = dot(rgb, vec3(0.299, 0.587, 0.114));
        float mx = max(max(rgb.r, rgb.g), rgb.b), mn = min(min(rgb.r, rgb.g), rgb.b);
        float chroma = mx - mn;
        // For any blur in [0,1], sharpened luminance lies between
        // 1.9*source - .9 and 1.9*source (before clamping). At source <= .08
        // density is >= .80, saturating the second cut. At source >= .94
        // and chroma <= .10, density < .146: both the cut and toe are zero.
        // These cells need neither the 25 blur taps nor the power curve.
        float d = 0.0;
        if (sourceLuminance <= 0.08) {
            d = 1.0;
        } else if (sourceLuminance < 0.94 || chroma > 0.10) {
            float luminance = sourceLuminance;
            // The CPU plate's radius-two, 0.9 unsharp mask keeps small, translucent
            // type from disappearing into the screen. Sample neighbouring cell
            // centres for this blur; the centre luminance above stays box-filtered.
            float blurred = 0.0;
            for (int y = -2; y <= 2; y++) {
                for (int x = -2; x <= 2; x++) {
                    vec2 uv = (cell + vec2(float(x), float(y)) + 0.5) / uGrid;
                    blurred += dot(texture2D(uMirror, uv).rgb, vec3(0.299, 0.587, 0.114)) / 25.0;
                }
            }
            luminance = clamp(luminance + 0.9 * (luminance - blurred), 0.0, 1.0);
            // Add colour ink in proportion to the remaining lightness, preserving
            // luminance order instead of flattening saturated colours to a floor.
            float lightness = pow(luminance, 1.0 / 1.15);
            float density = (1.0 - lightness) + 0.5 * chroma * lightness;
            d = clamp(0.5 + (density - 0.5) * 1.35, 0.0, 1.0);
            d = clamp((d - 0.03) / (0.82 - 0.03), 0.0, 1.0);
            // A soft toe retains pale bars after the contrast/paper cut. Use the
            // source tone so sharpening cannot erase their edges; paper >= .94
            // receives no extra ink.
            float toe = 0.18 * (1.0 - smoothstep(0.86, 0.94, sourceLuminance));
            d = max(d, toe);
        }
        float ground = 0.04 * (1.0 + 0.5 * (noise((documentCell + 0.5) * 0.005 + 7.0) - 0.5));
        d = ground + (1.0 - ground) * d;
        float angle = radians(17.6);
        vec2 c = documentCell + 0.5;
        vec2 screen = vec2(cos(angle) * c.x + sin(angle) * c.y,
                          -sin(angle) * c.x + cos(angle) * c.y) / 2.5;
        float threshold = 0.5 + 0.25 * (cos(6.28318530718 * screen.x) + cos(6.28318530718 * screen.y));
        float jitter = (hash12(documentCell + 7.0) - 0.5) * 0.12;

        // Only an all-white box is bare paper. R keeps the original screen;
        // A thins its ground and random specks using the very same samples.
        float white = step(1.0, mn);
        vec2 grain = vec2(1.0, 1.0 - 0.22 * white);
        vec2 ink = step(vec2(threshold), (d + jitter) * grain);
        if (d < 0.08) {
            float speck = hash12(documentCell + 71.3);
            ink = max(ink, 1.0 - step(0.004 * grain, vec2(speck)));
        }
        gl_FragColor = vec4(ink.x, d, white, ink.y);
    }
`;
