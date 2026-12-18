#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

static inline float clampf(float x, float lo, float hi) {
    return x < lo ? lo : (x > hi ? hi : x);
}

static inline float smoothstepf(float e0, float e1, float x) {
    float t = clampf((x - e0) / (e1 - e0), 0.0f, 1.0f);
    return t * t * (3.0f - 2.0f * t);
}

// Exact pre-halftone tone & 5x5 unsharp-mask pass from components/print/plate.ts.
// Reads raw RGB24 frames (W x H x 3) from stdin and writes smooth grayscale
// (1 - d) frames (W x H x 1) to stdout for compression-friendly H.264 encoding.
int main(int argc, char **argv) {
    if (argc != 3) {
        fprintf(stderr, "Usage: %s WIDTH HEIGHT\n", argv[0]);
        return 1;
    }
    int W = atoi(argv[1]);
    int H = atoi(argv[2]);
    size_t N = (size_t)W * (size_t)H;

    uint8_t *rgb = (uint8_t *)malloc(N * 3);
    float *lum = (float *)malloc(N * sizeof(float));
    float *chroma = (float *)malloc(N * sizeof(float));
    float *tmp = (float *)malloc(N * sizeof(float));
    uint8_t *out = (uint8_t *)malloc(N);
    if (!rgb || !lum || !chroma || !tmp || !out) return 2;

    // Precompute pow(x, 1/1.15) lookup? Compute directly per pixel (fast on M4).
    const float inv255 = 1.0f / 255.0f;
    const float invGamma = 1.0f / 1.15f;

    while (fread(rgb, 1, N * 3, stdin) == N * 3) {
        for (size_t i = 0; i < N; i++) {
            float r = rgb[3 * i] * inv255;
            float g = rgb[3 * i + 1] * inv255;
            float b = rgb[3 * i + 2] * inv255;
            lum[i] = 0.299f * r + 0.587f * g + 0.114f * b;
            float mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
            float mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
            chroma[i] = mx - mn;
        }
        // Separable 5-tap box blur (radius 2) matching plate.ts weighted taps.
        for (int y = 0; y < H; y++) {
            const float *row = lum + (size_t)y * W;
            float *dst = tmp + (size_t)y * W;
            for (int x = 0; x < W; x++) {
                int xm2 = x - 2 < 0 ? 0 : x - 2;
                int xm1 = x - 1 < 0 ? 0 : x - 1;
                int xp1 = x + 1 >= W ? W - 1 : x + 1;
                int xp2 = x + 2 >= W ? W - 1 : x + 2;
                dst[x] = (row[xm2] + row[xm1] + row[x] + row[xp1] + row[xp2]) * 0.2f;
            }
        }
        for (int y = 0; y < H; y++) {
            int ym2 = y - 2 < 0 ? 0 : y - 2;
            int ym1 = y - 1 < 0 ? 0 : y - 1;
            int yp1 = y + 1 >= H ? H - 1 : y + 1;
            int yp2 = y + 2 >= H ? H - 1 : y + 2;
            const float *r0 = tmp + (size_t)ym2 * W;
            const float *r1 = tmp + (size_t)ym1 * W;
            const float *r2 = tmp + (size_t)y * W;
            const float *r3 = tmp + (size_t)yp1 * W;
            const float *r4 = tmp + (size_t)yp2 * W;
            const float *lrow = lum + (size_t)y * W;
            const float *crow = chroma + (size_t)y * W;
            uint8_t *orow = out + (size_t)y * W;
            for (int x = 0; x < W; x++) {
                float sl = lrow[x];
                float ch = crow[x];
                float d = 0.0f;
                if (sl <= 0.08f) {
                    d = 1.0f;
                } else if (sl < 0.94f || ch > 0.10f) {
                    float blurred = (r0[x] + r1[x] + r2[x] + r3[x] + r4[x]) * 0.2f;
                    float sharpened = clampf(sl + 0.9f * (sl - blurred), 0.0f, 1.0f);
                    float lightness = powf(sharpened, invGamma);
                    float density = (1.0f - lightness) + 0.5f * ch * lightness;
                    d = clampf(0.5f + (density - 0.5f) * 1.35f, 0.0f, 1.0f);
                    d = clampf((d - 0.03f) / (0.82f - 0.03f), 0.0f, 1.0f);
                    float toe = 0.18f * (1.0f - smoothstepf(0.86f, 0.94f, sl));
                    if (toe > d) d = toe;
                }
                d = 0.04f + 0.96f * d;
                float v = clampf(1.0f - d, 0.0f, 1.0f);
                orow[x] = (uint8_t)(v * 255.0f + 0.5f);
            }
        }
        if (fwrite(out, 1, N, stdout) != N) break;
    }

    free(rgb); free(lum); free(chroma); free(tmp); free(out);
    return 0;
}
