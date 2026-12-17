// Expand the RISO_BAKE byte through the same linear-light ink law as the
// page. Paper is applied separately in the compositor (multiply). For grey
// AVC, project that colour onto the CSS screen ramp before quantizing.
#include <math.h>
typedef struct {
    uint8_t *prior, *frame;
    uint8_t y[256], u[256], v[256];
} CaseInk;

static double linear(double v) { return pow((v / 255. + .055) / 1.055, 2.4); }

static int prepare(CaseInk *ink, int width, int height, int grey) {
    ink->prior = malloc((size_t)width * height);
    ink->frame = malloc((size_t)width * height);
    const double paper[] = {238,239,243}, blue[] = {45,56,138};
    for (int i = 0; i < 256; i++) {
        double c[3], dot = 0, norm = 0;
        for (int j = 0; j < 3; j++) {
            double a = blue[j] / paper[j], coverage = 1.04 * (1. - i / 255.);
            double rgb = linear(paper[j]) * pow(linear(blue[j]) / linear(paper[j]), coverage);
            c[j] = (1.055 * pow(rgb, 1./2.4) - .055) * 255. / paper[j];
            dot += (c[j]-a)*(1.-a);
            norm += (1.-a)*(1.-a);
        }
        double l = grey ? fmax(0., dot/norm) : .2126*c[0] + .7152*c[1] + .0722*c[2];
        ink->y[i] = lround(16 + 219*l);
        ink->u[i] = grey ? 128 : lround(128 + 112*(c[2]-l)/.9278);
        ink->v[i] = grey ? 128 : lround(128 + 112*(c[0]-l)/.7874);
    }
    return ink->prior && ink->frame;
}

// Compare before either lossy conversion, including partial edge blocks.
// The same input and masks drive both encodes. Write these flags back out
// for print-avc's independent decoded Y/U/V check.
static int case_frame(CaseInk *ink, int w, int h, int first, x264_picture_t *pic, FILE *mask) {
    uint8_t *p = ink->frame;
    if (fread(p, w, h, stdin) != (size_t)h) return 0;
    int blocks = 0;
    for (int y=0; y<h; y+=16) {
        for (int x=0; x<w; x+=16) {
            int same = !first;
            for (int i=y; same && i<h && i<y+16; i++) {
                int start = i*w+x;
                same = !memcmp(p+start,ink->prior+start,w-x<16?w-x:16);
            }
            pic->prop.mb_info[blocks++] = same ? X264_MBINFO_CONSTANT : 0;
        }
    }
    for (int i=0; i<w*h; i++) pic->img.plane[0][i] = ink->y[p[i]];
    for (int j=1; j<=2; j++) {
        uint8_t *table = j==1 ? ink->u : ink->v;
        uint8_t *out = pic->img.plane[j];
        for (int y=0; y<h; y+=2) for (int x=0; x<w; x+=2) {
            int i = y*w+x;
            *out++ = (table[p[i]]+table[p[i+1]]+table[p[i+w]]+table[p[i+w+1]]+2)>>2;
        }
    }
    ink->frame = ink->prior;
    ink->prior = p;
    return fwrite(pic->prop.mb_info,1,blocks,mask) == (size_t)blocks;
}
