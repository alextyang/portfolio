// Fragment shader body shared by the harness and the three.js port.
// Works in linear colour; the host decodes/encodes sRGB around it.
export const printFragment = /* glsl */ `
    precision highp float;

    varying vec2 vUv;

    uniform sampler2D uPlate;     // R dithered ink, G continuous density, B white mask, A paper ink (page only)
    uniform sampler2D uImage;     // original image
    uniform vec2  uGrid;          // plate size in halftone cells
    uniform vec2  uGridOrigin;    // document cell offset; zero for posters
    uniform vec2  uResolution;    // drawing-buffer size of this quad
    uniform vec3  uInk;           // linear transmittance of one ink layer
    uniform vec3  uPaper;         // linear paper colour
    uniform float uSpread;        // dot gain (ink spread), 0..0.25
    uniform float uSeed;
    uniform float uReveal;        // 0 = print, 1 = original image
    uniform float uKeyWhite;      // 1 = paper becomes transparent

    float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
    }

    float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
                   mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
    }

    float fbm(vec2 p) {
        float a = 0.5;
        float s = 0.0;
        for (int i = 0; i < 4; i++) {
            s += a * vnoise(p);
            p = p * 2.03 + 17.17;
            a *= 0.5;
        }
        return s;
    }

    float paperGrain(vec2 s, vec2 toothCell, float mottle) {
        float fibre = vnoise(vec2(s.x * 0.35, s.y * 3.0)) * 0.6 + vnoise(vec2(s.x * 2.8, s.y * 0.3)) * 0.4;
        float tooth = hash12(toothCell + 91.0);
        return 1.0 + (fibre - 0.5) * 0.05 + (tooth - 0.5) * 0.035 + (mottle - 0.5) * 0.03;
    }

    float baseFilm(vec2 s, float mottle) {
        float streak = vnoise(vec2(s.x * 0.01, s.y * 0.35));
        return 0.9 + 0.2 * mottle + 0.08 * (streak - 0.5);
    }

    // On the page, one cell is one raster pixel. Keep paper features
    // (including the live grain cache and the riso plate) in their original
    // 1.5-pixel units. Compute tooth and pin positions directly in raster
    // space to keep floor() stable on exact boundaries.
    #ifdef PAGE_PRINT
    const float PAPER_SCALE = 1.0 / 1.5;
    const float TOOTH_SCALE = 2.0;
    const float PIN_SCALE = 1.0;
    #else
    const float PAPER_SCALE = 1.0;
    const float TOOTH_SCALE = 3.0;
    const float PIN_SCALE = 1.5;
    #endif

    vec2 gridPosition() {
        vec2 g = vec2(vUv.x, 1.0 - vUv.y) * uGrid;
        #ifdef PAGE_PRINT
        return floor(g) + 0.5;
        #else
        return g;
        #endif
    }

    #ifdef WRITE_GRAIN
    // Only for a repeating live viewport. These factors are independent of
    // the plate, unlike dot gain, ink transfer and the final colour.
    void main() {
        vec2 g = gridPosition();
        vec2 documentG = g + uGridOrigin;
        vec2 s = documentG * PAPER_SCALE + uSeed * 31.7;
        float mottle = fbm(s * 0.07);
        gl_FragColor = vec4(paperGrain(s, floor(documentG * TOOTH_SCALE), mottle), baseFilm(s, mottle), 0.0, 1.0);
    }
    #else
    #ifdef READ_GRAIN
    uniform highp sampler2D uGrain;
    #endif

    vec4 plateAt(vec2 cell) {
        return texture2D(uPlate, (cell + 0.5) / uGrid);
    }

    // Gaussian reconstruction of the dither: neighbouring ink cells merge into
    // the soft, blobby dots that ink makes when it wicks into paper.
    float inkField(vec2 g, float sigma, bool barePaper) {
        vec2 base = floor(g - 0.5);
        float acc = 0.0;
        float k = 1.0 / (2.0 * sigma * sigma);
        // exp(-(dx*dx + dy*dy)*k) = exp(-dx*dx*k)*exp(-dy*dy*k).
        // Eight exponentials reconstruct the same 16-tap Gaussian. Keep the
        // taps: uPlate is NEAREST, so hardware bilinear pairing is not valid.
        vec4 dx = g.x - (base.x + vec4(-1.0, 0.0, 1.0, 2.0) + 0.5);
        vec4 dy = g.y - (base.y + vec4(-1.0, 0.0, 1.0, 2.0) + 0.5);
        vec4 wx = exp(-dx * dx * k);
        vec4 wy = exp(-dy * dy * k);
        float wsum = dot(wx, vec4(1.0)) * dot(wy, vec4(1.0));
        for (int j = -1; j <= 2; j++) {
            for (int i = -1; i <= 2; i++) {
                vec2 cell = base + vec2(float(i), float(j));
                float w = wx[i + 1] * wy[j + 1];
                vec4 tap = plateAt(cell);
                acc += w * (barePaper ? tap.a : tap.r);
            }
        }
        return acc / wsum;
    }

    void main() {
        // Halftone grid coordinates, y down to match the plate rows.
        vec2 g = gridPosition();
        vec2 documentG = g + uGridOrigin;
        vec2 s = documentG * PAPER_SCALE + uSeed * 31.7;

        // Paper does not hold a perfect grid: warp dot positions slightly.
        vec2 warp = vec2(vnoise(s * 0.45), vnoise(s * 0.45 + 41.3)) - 0.5;
        vec2 gw = g + warp * 0.35;

        vec4 plate = texture2D(uPlate, vec2(vUv.x, 1.0 - vUv.y));
        #ifdef PAGE_PRINT
        // Select one screen for the entire kernel at the unwarped cell.
        // A removed speck must not alter adjacent text or image pixels.
        bool barePaper = plate.b > 0.5;
        #else
        const bool barePaper = false;
        #endif
        float field = inkField(gw, 0.55, barePaper);
        float density = plate.g;

        vec2 toothCell = floor(documentG * TOOTH_SCALE);
        float thr = 0.5 - uSpread;
        // vnoise/hash are in [0,1], and four fbm amplitudes sum to .9375.
        // Thus edge is in [-.18, .16125]. Outside these bounds smoothstep
        // is exactly 0/1, for any uSpread. Pad by 1e-6 for float rounding.
        float ink = 0.0;
        if (field >= thr + 0.2 + 0.180001) {
            ink = 1.0;
        } else if (field > thr - 0.2 - 0.161251) {
            float edge = (fbm(s * 2.4) - 0.5) * 0.3 + (hash12(toothCell + uSeed) - 0.5) * 0.06;
            ink = smoothstep(thr - 0.2, thr + 0.2, field + edge);
        }

        #ifdef READ_GRAIN
        vec2 grain = texture2D(uGrain, gl_FragCoord.xy / uResolution).rg;
        #else
        // Paper also uses mottle, even where no ink transfers.
        float mottle = fbm(s * 0.07);
        #endif
        float film = 1.0;
        if (ink > 0.0) {
            // Film and pinholes only multiply ink, so zero ink needs neither.
            #ifdef READ_GRAIN
            film = grain.g;
            #else
            film = baseFilm(s, mottle);
            #endif
            film *= 1.0 + 0.12 * smoothstep(0.55, 0.95, field) * smoothstep(0.6, 1.0, density);
            vec2 pinG = documentG * PIN_SCALE;
            vec2 pinCell = floor(pinG);
            // step is zero below .93; the radial factor is zero at r >= .3.
            // Only surviving cells need offsets, and only surviving radii fbm.
            if (hash12(pinCell + uSeed * 5.0) >= 0.93) {
                vec2 pinOff = vec2(hash12(pinCell + 3.1), hash12(pinCell + 8.7)) * 0.6 + 0.2;
                float pinR = length(fract(pinG) - pinOff);
                if (pinR < 0.3) {
                    float pin = (1.0 - smoothstep(0.12, 0.3, pinR))
                              * smoothstep(0.45, 0.75, fbm(s * 0.12 + 3.0));
                    ink *= 1.0 - 0.85 * pin;
                }
            }
        }

        // smoothstep is exactly zero below its lower endpoint.
        float haze = field > 0.05 ? 0.16 * smoothstep(0.05, 0.9, field) : 0.0;
        float layers = ink * film + haze * (1.0 - ink);

        // Paper: cool off-white, fibres and tooth.
        #ifdef READ_GRAIN
        float textureGain = grain.r;
        #else
        float textureGain = paperGrain(s, toothCell, mottle);
        #endif
        #ifdef PAGE_PRINT
        textureGain = mix(1.0, textureGain, 0.75);
        #endif
        // Apply the current plate's mask after the live grain cache.
        if (barePaper) textureGain = mix(textureGain, 1.0, 0.22);
        vec3 paper = uPaper * textureGain;

        vec3 transmit = pow(uInk, vec3(layers));
        vec3 printCol = paper * transmit;
        float printAlpha = 1.0;
        if (uKeyWhite > 0.5) {
            printAlpha = clamp(1.0 - dot(transmit, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
            printCol = printAlpha > 1e-4 ? pow(uInk, vec3(max(layers, 1.0))) : vec3(0.0);
        }

        #ifdef PAGE_PRINT
        // The page never reveals its source, even at the edge of a dot.
        gl_FragColor = vec4(printCol, 1.0);
        #else
        // Reveal: ink lifts off cell by cell, lightest ink first.
        vec3 img = texture2D(uImage, vUv).rgb;
        float imgAlpha = 1.0 - uKeyWhite * plate.b;
        float trigger = 0.55 * hash12(floor(gw + uGridOrigin) + 13.0) + 0.45 * smoothstep(0.0, 1.0, density);
        float r = smoothstep(trigger * 0.8, trigger * 0.8 + 0.2, uReveal);

        vec4 pmPrint = vec4(printCol * printAlpha, printAlpha);
        vec4 pmImage = vec4(img * imgAlpha, imgAlpha);
        vec4 pm = mix(pmPrint, pmImage, r);
        vec3 rgb = pm.a > 1e-5 ? pm.rgb / pm.a : vec3(0.0);
        gl_FragColor = vec4(rgb, pm.a);
        #endif
        #include <colorspace_fragment>
    }
    #endif
`;
