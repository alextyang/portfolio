export const plateFragment = /* glsl */ `
    precision highp float;
    uniform sampler2D uMirror;
    uniform bool uAtom;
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
        vec2 cell = floor(gl_FragCoord.xy);
        vec2 documentCell = cell + uGridOrigin;
        // Each cell is exactly one mirror texel, already area-filtered by
        // the canvas. Filtering again here would soften small type.
        vec2 centre = gl_FragCoord.xy / uGrid;
        vec3 rgb = texture2D(uMirror, centre).rgb;
        // Fixed levels 0..1 (no image percentiles or viewport vignette).
        float mx = max(max(rgb.r, rgb.g), rgb.b), mn = min(min(rgb.r, rgb.g), rgb.b);
        float white = step(1.0, mn);
        // Blank grain belongs to the shared tile, never to the transparent
        // margin of a block. Exit before blur, noise, screen and speck math.
        if (uAtom && white > 0.5) {
            gl_FragColor = vec4(0.0, 0.0, 1.0, 0.0);
            return;
        }
        float sourceLuminance = dot(rgb, vec3(0.299, 0.587, 0.114));
        float chroma = mx - mn;
        // For any blur in [0,1], sharpened luminance lies between
        // 1.9*source - .9 and 1.9*source (before clamping). At source <= .08
        // density is >= .80, saturating the second cut. At source >= .94
        // and chroma <= .10, density < .146: both the cut and toe are zero.
        // These cells need neither the blur taps nor the power curve.
        float d = 0.0;
        if (sourceLuminance <= 0.08) {
            d = 1.0;
        } else if (sourceLuminance < 0.94 || chroma > 0.10) {
            float luminance = sourceLuminance;
            // Radius-two box blur. Each LINEAR read halfway between
            // neighbours covers two texels; count the centre only once.
            float blurred = sourceLuminance / 25.0;
            vec2 stepUv = 1.5 / uGrid;
            for (int y = -1; y <= 1; y++) {
                for (int x = -1; x <= 1; x++) {
                    if (x == 0 && y == 0) continue;
                    vec2 uv = centre + stepUv * vec2(float(x), float(y));
                    float weight = (x == 0 ? 1.0 : 2.0) * (y == 0 ? 1.0 : 2.0);
                    blurred += weight * dot(texture2D(uMirror, uv).rgb, vec3(0.299, 0.587, 0.114)) / 25.0;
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
        // Paper features still use the original 1.5-raster-pixel units;
        // the tint screen keeps its 1.875 CSS px pitch at 2× raster (a 3-raster-px
        // pitch quantises into strong diagonal beat stripes).
        vec2 paper = (documentCell + 0.5) / 1.5;
        float ground = 0.04 * (1.0 + 0.5 * (noise(paper * 0.005 + 7.0) - 0.5));
        d = ground + (1.0 - ground) * d;
        const float cosA = 0.95319067;
        const float sinA = 0.30236989;
        vec2 screen = vec2(cosA * paper.x + sinA * paper.y,
                          -sinA * paper.x + cosA * paper.y) / 2.5;
        float threshold = 0.5 + 0.25 * (cos(6.28318530718 * screen.x) + cos(6.28318530718 * screen.y));
        float jitter = (hash12(documentCell + 7.0) - 0.5) * 0.12;

        // Only an all-white texel is bare paper. R keeps the original screen;
        // A thins the old 78% paper screen and random specks by a quarter.
        vec2 grain = vec2(1.0, mix(1.0, 0.78 * 0.75, white));
        vec2 ink = step(vec2(threshold), (d + jitter) * grain);
        if (d < 0.08) {
            float speck = hash12(documentCell + 71.3);
            ink = max(ink, 1.0 - step(0.004 * grain, vec2(speck)));
        }
        // The output now lands on a cell centre every time. A lone speck
        // therefore hits the Gaussian's peak; soften just that paper ink.
        gl_FragColor = vec4(ink.x, d, white, ink.y * mix(1.0, 0.8, white));
    }
`;
