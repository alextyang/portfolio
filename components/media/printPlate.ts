// CPU pre-pass: turns an image into a print "plate" — a dithered ink map plus a
// continuous density map — at the halftone grid resolution.
// Output RGBA bytes: R = dithered ink (0/255), G = continuous ink density,
// B = white-background mask (for keyed mode), A = 255.

function boxBlur(src: Float32Array, w: number, h: number, r: number) {
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    const n = 2 * r + 1;
    for (let y = 0; y < h; y++) {
        let acc = 0;
        for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))];
        for (let x = 0; x < w; x++) {
            tmp[y * w + x] = acc / n;
            const add = Math.min(w - 1, x + r + 1);
            const sub = Math.max(0, x - r);
            acc += src[y * w + add] - src[y * w + sub];
        }
    }
    for (let x = 0; x < w; x++) {
        let acc = 0;
        for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
        for (let y = 0; y < h; y++) {
            out[y * w + x] = acc / n;
            const add = Math.min(h - 1, y + r + 1);
            const sub = Math.max(0, y - r);
            acc += tmp[add * w + x] - tmp[sub * w + x];
        }
    }
    return out;
}

function percentile(values: Float32Array, q: number) {
    const hist = new Uint32Array(1024);
    for (let i = 0; i < values.length; i++) hist[Math.min(1023, Math.max(0, (values[i] * 1023) | 0))]++;
    const target = values.length * q;
    let acc = 0;
    for (let i = 0; i < 1024; i++) {
        acc += hist[i];
        if (acc >= target) return i / 1023;
    }
    return 1;
}

function mulberry32(seed: number) {
    return function () {
        seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};

type PrintPlateOptions = {
    sharpen?: number;
    sharpenRadius?: number;
    gamma?: number;
    contrast?: number;
    paperCut?: number;
    solidCut?: number;
    maxInk?: number;
    speckRate?: number;
    thresholdNoise?: number;
    seed?: number;
    period?: number;
    angle?: number;
    ground?: number;
    groundVar?: number;
    vignette?: number;
};

export function buildPrintPlate(image: CanvasImageSource, gw: number, gh: number, opts: PrintPlateOptions = {}) {
    const o = {
        sharpen: 0.9,       // unsharp-mask amount (photocopy crispness)
        sharpenRadius: 2,
        gamma: 1.15,        // >1 lightens midtones before ink
        contrast: 1.35,     // S-curve strength
        paperCut: 0.03,     // densities below this print as clean paper
        solidCut: 0.82,     // densities above this print as (nearly) solid ink
        maxInk: 1.0,
        speckRate: 0.004,   // stray toner specks on bare paper
        thresholdNoise: 0.12, // grain: random jitter on the screen threshold
        period: 2.5,        // screen period in printer pixels (cells)
        angle: 17.6,        // screen angle in degrees, measured from the references
        seed: 7,
        ground: 0.04,       // ink density printed where the original is white
        groundVar: 0.5,     // relative low-frequency variation of that ground tint
        vignette: 0.03,     // extra density toward the edges (photocopied original)
        ...opts,
    };

    const canvas = document.createElement("canvas");
    canvas.width = gw;
    canvas.height = gh;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Cannot create print plate canvas");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, gw, gh);
    const px = ctx.getImageData(0, 0, gw, gh).data;

    const N = gw * gh;
    const L = new Float32Array(N);
    const white = new Float32Array(N);
    for (let i = 0; i < N; i++) {
        const r = px[i * 4] / 255, g = px[i * 4 + 1] / 255, b = px[i * 4 + 2] / 255;
        L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const sat = mx > 0 ? (mx - mn) / mx : 0;
        white[i] = (1 - smooth(0.03, 0.18, sat)) * smooth(0.86, 0.99, mx);
    }

    // Unsharp mask: crisp edges like a photocopied original.
    const blurred = boxBlur(L, gw, gh, o.sharpenRadius);
    for (let i = 0; i < N; i++) L[i] = L[i] + o.sharpen * (L[i] - blurred[i]);

    // Levels from robust percentiles so every image uses the full ink range.
    const lo = percentile(L, 0.01);
    const hi = Math.max(lo + 0.05, percentile(L, 0.995));

    const D = new Float32Array(N);
    for (let i = 0; i < N; i++) {
        let t = Math.min(1, Math.max(0, (L[i] - lo) / (hi - lo)));
        t = Math.pow(t, 1 / o.gamma);
        let d = 1 - t;
        // contrast S-curve around the middle
        d = 0.5 + (d - 0.5) * o.contrast;
        d = Math.min(1, Math.max(0, d));
        d = (d - o.paperCut) / (o.solidCut - o.paperCut);
        D[i] = Math.min(o.maxInk, Math.max(0, d));
    }

    // Ground tint: the whole sheet carries a light screen like a printed photo,
    // uneven at low frequency, darker toward the edges like a photocopied original.
    if (o.ground > 0) {
        const nrand = mulberry32(o.seed * 7919 + 3);
        let n = new Float32Array(N);
        for (let i = 0; i < N; i++) n[i] = nrand();
        const r = Math.max(2, Math.round(Math.min(gw, gh) / 10));
        n = boxBlur(boxBlur(n, gw, gh, r), gw, gh, r);
        let nmin = 1, nmax = 0;
        for (let i = 0; i < N; i++) { nmin = Math.min(nmin, n[i]); nmax = Math.max(nmax, n[i]); }
        for (let y = 0; y < gh; y++) {
            const vy = Math.abs(y / (gh - 1) * 2 - 1);
            for (let x = 0; x < gw; x++) {
                const i = y * gw + x;
                const vx = Math.abs(x / (gw - 1) * 2 - 1);
                const v = Math.pow(Math.max(vx, vy), 4) * 0.6 + Math.pow((vx * vx + vy * vy) / 2, 2) * 0.4;
                const nn = (n[i] - nmin) / Math.max(1e-6, nmax - nmin);
                const g = o.ground * (1 + o.groundVar * (nn - 0.5)) + o.vignette * v;
                D[i] = g + (1 - g) * D[i];
            }
        }
    }

    // Amplitude-modulated halftone screen rendered on the printer's pixel grid:
    // a rotated cosine spot lattice, about 2.5 printer pixels per period. On a
    // grid this coarse the dots quantise into the woven, maze-like pattern of a
    // risograph / photocopied print.
    const rand = mulberry32(o.seed);
    const ink = new Uint8Array(N);
    const ca = Math.cos(o.angle * Math.PI / 180), sa = Math.sin(o.angle * Math.PI / 180);
    const TAU = Math.PI * 2;
    for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
            const i = y * gw + x;
            const cx = x + 0.5, cy = y + 0.5;
            const u = (ca * cx + sa * cy) / o.period;
            const v = (-sa * cx + ca * cy) / o.period;
            const t = 0.5 + 0.25 * (Math.cos(TAU * u) + Math.cos(TAU * v));
            const jitter = (rand() - 0.5) * o.thresholdNoise;
            ink[i] = D[i] + jitter > t ? 1 : 0;
        }
    }

    // Stray specks: placed at random, not diffused, so they never line up.
    for (let i = 0; i < N; i++) {
        if (D[i] < 0.08 && rand() < o.speckRate) ink[i] = 1;
    }

    const out = new Uint8Array(N * 4);
    for (let i = 0; i < N; i++) {
        out[i * 4] = ink[i] * 255;
        out[i * 4 + 1] = Math.round(D[i] * 255);
        out[i * 4 + 2] = Math.round(white[i] * 255);
        out[i * 4 + 3] = 255;
    }
    return { data: out, width: gw, height: gh };
}

// Cache CPU bytes, rather than GPU textures, so each mesh owns its texture lifetime.
const plateCache = new Map<string, ReturnType<typeof buildPrintPlate>>();

export function printSeed(imageUrl: string) {
    let hash = 2166136261;
    for (let i = 0; i < imageUrl.length; i++) {
        hash = Math.imul(hash ^ imageUrl.charCodeAt(i), 16777619);
    }
    return (hash >>> 0) % 997 + 1;
}

export function getPrintPlate(imageUrl: string, image: CanvasImageSource, gw: number, gh: number, keyWhiteToAlpha = false) {
    const key = `${imageUrl}|${gw}x${gh}|${keyWhiteToAlpha}`;
    let plate = plateCache.get(key);
    if (!plate) {
        plate = buildPrintPlate(image, gw, gh, {
            seed: printSeed(imageUrl),
            ...(keyWhiteToAlpha ? { ground: 0, vignette: 0 } : {}),
        });
    } else {
        plateCache.delete(key);
    }
    plateCache.set(key, plate);
    while (plateCache.size > 16) {
        const oldestKey = plateCache.keys().next().value;
        if (oldestKey !== undefined) plateCache.delete(oldestKey);
    }
    return plate;
}
