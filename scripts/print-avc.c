// Finish a WebKit print without disturbing already-printed ink. The ffmpeg
// CLI does not expose x264_picture_t.prop.mb_info. Input: planar YUV420 on
// stdin, plus one top-down X264_MBINFO_CONSTANT byte per 16x16 macroblock
// measured before the WebCodecs intermediate. Output: Annex B, no B frames.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <x264.h>
#include "case-yuv.h"

static int encode(x264_t *encoder, x264_picture_t *input) {
    x264_picture_t result;
    x264_nal_t *units;
    int count;
    int size = x264_encoder_encode(encoder, &units, &count, input, &result);
    if (size < 0) return 0;
    for (int i = 0; i < count; i++) {
        size_t bytes = units[i].i_payload;
        if (fwrite(units[i].p_payload, 1, bytes, stdout) != bytes) return 0;
    }
    return 1;
}

// Independent decoded verification, including partial right/bottom
// macroblocks and both chroma planes. There must be no change at all in
// an area whose WebGL output agreed, even at a chapter seek point.
static int verify(FILE *masks, int width, int height, int frames) {
    const int cols = (width + 15) / 16, rows = (height + 15) / 16;
    const size_t plane = (size_t)width * height, size = plane * 3 / 2;
    uint8_t *previous = malloc(size), *current = malloc(size), *flags = malloc(cols * rows);
    if (!previous || !current || !flags) return 1;
    int64_t checked = 0;
    for (int frame = 0; frame < frames; frame++) {
        if (fread(current, 1, size, stdin) != size ||
            fread(flags, cols, rows, masks) != (size_t)rows) return 1;
        for (int m = 0; m < cols * rows; m++) {
            if (!flags[m]) continue;
            if (!frame) return 1;
            for (int p = 0; p < 3; p++) {
                const int w = width >> (p != 0), h = height >> (p != 0);
                const int side = p ? 8 : 16, x = m % cols * side, y = m / cols * side;
                const size_t start = p == 0 ? 0 : p == 1 ? plane : plane * 5 / 4;
                const size_t count = x + side < w ? side : w - x;
                for (int row = y; row < y + side && row < h; row++) {
                    const size_t off = start + row * w + x;
                    if (memcmp(current + off, previous + off, count)) {
                        fprintf(stderr, "Static ink changed: frame %d, macroblock %d, plane %d.\n", frame, m, p);
                        return 1;
                    }
                    checked += count;
                }
            }
        }
        uint8_t *swap = previous;
        previous = current;
        current = swap;
    }
    free(previous);
    free(current);
    free(flags);
    if (fgetc(stdin) != EOF || ferror(stdin) || fgetc(masks) != EOF || ferror(masks)) return 1;
    fprintf(stderr, "%lld unchanged YUV samples verified.\n", (long long)checked);
    return 0;
}

int main(int argc, char **argv) {
    if (argc < 8) return 1;
    const int width = atoi(argv[1]), height = atoi(argv[2]), qp = atoi(argv[3]);
    const int frames = atoi(argv[4]), num = atoi(argv[5]), den = atoi(argv[6]);
    int raster = argc == 9 && (!strcmp(argv[8],"grey") || !strcmp(argv[8],"rgb"));
    FILE *masks = fopen(argv[7], raster ? "wb" : "rb");
    if (!masks || width <= 0 || height <= 0 || width > 8192 || height > 8192 ||
        (width | height) & 1 || qp < 1 || qp > 51 || frames < 1 || num < 1 || den < 1) return 1;

    if (argc == 9 && !strcmp(argv[8], "verify")) return verify(masks, width, height, frames);

    x264_param_t params;
    if (x264_param_default_preset(&params, "veryfast", NULL)) return 1;
    params.i_width = width;
    params.i_height = height;
    params.i_fps_num = num;
    params.i_fps_den = den;
    params.b_vfr_input = 0;
    params.i_threads = 5;
    params.vui.i_colmatrix = params.vui.i_transfer = params.vui.i_colorprim = 1;
    params.i_log_level = X264_LOG_WARNING;
    params.i_bframe = 0;
    params.i_frame_reference = 1;
    params.i_keyint_max = X264_KEYINT_MAX_INFINITE;
    params.i_scenecut_threshold = 0;
    params.b_deblocking_filter = 0; // No neighbour may change a skipped edge.
    params.rc.i_rc_method = X264_RC_CQP;
    params.rc.i_qp_constant = qp;
    params.rc.f_ip_factor = 1;
    params.rc.b_mb_tree = 0;
    params.rc.i_aq_mode = 0;
    params.analyse.b_psy = 0;
    params.analyse.i_weighted_pred = 0;
    params.analyse.b_mb_info = 1;
    // One macroblock row per slice: the AVC P-skip predictor is zero
    // whenever the top neighbour is unavailable. Otherwise motion in
    // adjacent ink can displace a block flagged CONSTANT by the shader.
    params.i_slice_max_mbs = (width + 15) / 16;
    x264_t *encoder = x264_encoder_open(&params);
    if (!encoder) return 1;

    x264_picture_t pic;
    if (x264_picture_alloc(&pic, X264_CSP_I420, width, height)) return 1;
    const size_t blocks = (size_t)((width + 15) / 16) * ((height + 15) / 16);
    CaseInk ink = {0};
    if (raster && !prepare(&ink, width, height, !strcmp(argv[8],"grey"))) return 1;
    int key = raster ? argc : 8;
    for (int i = 0; i < frames; i++) {
        // Keep flags alive across frame threading; x264 owns this allocation.
        pic.prop.mb_info = malloc(blocks);
        pic.prop.mb_info_free = free;
        if (!pic.prop.mb_info) return 1;
        if (raster) {
            if (!case_frame(&ink, width, height, !i, &pic, masks)) return 1;
        } else {
            for (int p = 0; p < 3; p++) {
                size_t size = (size_t)pic.img.i_stride[p] * (height >> (p != 0));
                if (fread(pic.img.plane[p], 1, size, stdin) != size) return 1;
            }
            if (fread(pic.prop.mb_info, 1, blocks, masks) != blocks) return 1;
        }
        pic.i_pts = i;
        pic.i_type = X264_TYPE_AUTO;
        if (key < argc && atoi(argv[key]) == i) {
            if (memchr(pic.prop.mb_info, X264_MBINFO_CONSTANT, blocks)) {
                fprintf(stderr, "Frame %d still has stationary blocks; remeasure the home video seek map.\n", i);
                return 1;
            }
            key++;
            pic.i_type = X264_TYPE_IDR;
        }
        if (!encode(encoder, &pic)) return 1;
    }
    // Read through EOF so the producer can close its pipe normally
    // even when all expected bytes arrived in its final write.
    if (fgetc(stdin) != EOF || ferror(stdin)) return 1;
    if (raster) {
        free(ink.frame);
        free(ink.prior);
        if (fflush(masks)) return 1;
    } else if (fgetc(masks) != EOF || ferror(masks)) return 1;
    while (x264_encoder_delayed_frames(encoder))
        if (!encode(encoder, NULL)) return 1;
    x264_encoder_close(encoder);
    x264_picture_clean(&pic);
    fclose(masks);
    return fflush(stdout) != 0;
}
