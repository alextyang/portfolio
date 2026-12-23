import * as THREE from "three";
import landTopologyData from "./genreGlobeLand.json";
import type { PosterGlyphTextureSource } from "./posterGlyphCanvasHost";

// Adapted from Genre Project's static/globe.mjs (pure-3D orthographic clipper,
// spin = 6 deg/s, reduced-motion pause) and openspec/changes/social-previews/reference/lib.mjs
// (20-degree graticule, white land obscuring grid, stroke 3.5, rim 4, rot [20, -18, 0]).
const POSTER_WIDTH = 1200;
const POSTER_HEIGHT = 630;
const GLOBE_CX = 600;
const GLOBE_CY = 315;
const GLOBE_RADIUS = 206;
const INITIAL_LON = 20;
const GLOBE_TILT = -18;
const SPIN_DEG_PER_SEC = 6;
const TARGET_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
const MAX_DT_SEC = 0.25;

const BG_COLOR = "#ffffff";
const LINE_COLOR = "#151514";
const GLOBE_STROKE_WIDTH = 3.5;
const GLOBE_RIM_WIDTH = 4;
const SPOKE_WIDTH = 4;
const PILL_HEIGHT = 60;
const PILL_GAP = 2;

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const COS_SUBDIV_MAX = Math.cos(5 * RAD);

// Stationary pill geometry matching components/content/genre-poster.png (1200x630 space).
const PILLS = [
    { cx: 842, cy: 86, pw: 138, color: "#2397aa" },
    { cx: 1050, cy: 214, pw: 186, color: "#aa7a3c" },
    { cx: 954, cy: 366, pw: 162, color: "#6b63bd" },
    { cx: 918, cy: 540, pw: 126, color: "#d05db0" },
    { cx: 300, cy: 94, pw: 126, color: "#d8872d" },
    { cx: 135, cy: 298, pw: 156, color: "#4d9c4a" },
    { cx: 255, cy: 534, pw: 204, color: "#c44e35" },
] as const;

type LandTopology = {
    transform: { scale: [number, number]; translate: [number, number] };
    arcs: number[][][];
    objects: { land: { type: string; arcs: number[][][] } };
};

type CompiledRing3D = {
    xyz: Float32Array;
    n: number;
    cx: number;
    cy: number;
    cz: number;
    sinR: number;
};

type CompiledPoly3D = {
    rings: CompiledRing3D[];
};

type ClippedChain = {
    enterA: number;
    exitA: number;
    pts: number[];
};

type ClippedRingPlan =
    | { kind: "empty" }
    | { kind: "full"; pts: number[] }
    | { kind: "clipped"; chains: ClippedChain[]; nextChain: Int32Array | null; isHole: boolean };

let cachedLandPolys: CompiledPoly3D[] | null = null;
let cachedGratLines: CompiledRing3D[] | null = null;

function clamp(value: number, min: number, max: number) {
    return Math.max(min, Math.min(max, value));
}

function compileRing3D(ring: ReadonlyArray<readonly [number, number]>): CompiledRing3D {
    const pts: number[] = [];
    let px = 0;
    let py = 0;
    let pz = 0;

    for (let i = 0; i < ring.length; i++) {
        const rl = ring[i][0] * RAD;
        const rp = ring[i][1] * RAD;
        const cp = Math.cos(rp);
        const x = cp * Math.cos(rl);
        const y = cp * Math.sin(rl);
        const z = Math.sin(rp);

        if (i > 0) {
            const dot = px * x + py * y + pz * z;
            if (dot < COS_SUBDIV_MAX) {
                const omega = Math.acos(clamp(dot, -1, 1));
                const sinO = Math.sin(omega);
                const steps = Math.ceil(omega / (5 * RAD));
                if (sinO > 1e-6 && steps > 1) {
                    for (let k = 1; k < steps; k++) {
                        const u = k / steps;
                        const a = Math.sin((1 - u) * omega) / sinO;
                        const b = Math.sin(u * omega) / sinO;
                        pts.push(a * px + b * x, a * py + b * y, a * pz + b * z);
                    }
                }
            }
        }

        pts.push(x, y, z);
        px = x;
        py = y;
        pz = z;
    }

    const n = pts.length / 3;
    const xyz = new Float32Array(pts);
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (let i = 0; i < n; i++) {
        sx += xyz[i * 3];
        sy += xyz[i * 3 + 1];
        sz += xyz[i * 3 + 2];
    }

    const len = Math.hypot(sx, sy, sz);
    if (len < 1e-6) return { xyz, n, cx: 0, cy: 0, cz: 1, sinR: 1 };

    const cx = sx / len;
    const cy = sy / len;
    const cz = sz / len;
    let minDot = 1;
    for (let i = 0; i < n; i++) {
        const d = xyz[i * 3] * cx + xyz[i * 3 + 1] * cy + xyz[i * 3 + 2] * cz;
        if (d < minDot) minDot = d;
    }
    const sinR = minDot <= 0 ? 1 : Math.min(1, Math.sqrt(Math.max(0, 1 - minDot * minDot)) + 0.025);
    return { xyz, n, cx, cy, cz, sinR };
}

function getLandPolys(): CompiledPoly3D[] {
    if (cachedLandPolys) return cachedLandPolys;

    const topology = landTopologyData as unknown as LandTopology;
    const [sx, sy] = topology.transform.scale;
    const [tx, ty] = topology.transform.translate;

    const decodeArc = (index: number): Array<[number, number]> => {
        const reversed = index < 0;
        const rawArc = topology.arcs[reversed ? ~index : index];
        let x = 0;
        let y = 0;
        const pts: Array<[number, number]> = new Array(rawArc.length);
        for (let i = 0; i < rawArc.length; i++) {
            x += rawArc[i][0];
            y += rawArc[i][1];
            pts[i] = [x * sx + tx, y * sy + ty];
        }
        if (reversed) pts.reverse();
        return pts;
    };

    cachedLandPolys = topology.objects.land.arcs.map((poly) => ({
        rings: poly.map((ringArcs) => {
            const coords: Array<[number, number]> = [];
            for (let i = 0; i < ringArcs.length; i++) {
                const pts = decodeArc(ringArcs[i]);
                for (let j = i === 0 ? 0 : 1; j < pts.length; j++) {
                    coords.push(pts[j]);
                }
            }
            return compileRing3D(coords);
        }),
    }));

    return cachedLandPolys;
}

// Matches d3.geoGraticule().step([20, 20]).extentMajor([[-180, -80.01], [180, 80.01]])().
function getGratLines(): CompiledRing3D[] {
    if (cachedGratLines) return cachedGratLines;

    const lines: CompiledRing3D[] = [];
    const stepDeg = 2.5;

    for (let lon = -180; lon < 180; lon += 20) {
        const pts: Array<[number, number]> = [];
        const steps = Math.ceil(160.02 / stepDeg);
        for (let i = 0; i <= steps; i++) {
            pts.push([lon, -80.01 + (160.02 * i) / steps]);
        }
        lines.push(compileRing3D(pts));
    }

    for (let lat = -80; lat <= 80; lat += 20) {
        const pts: Array<[number, number]> = [];
        const steps = Math.ceil(360 / stepDeg);
        for (let i = 0; i <= steps; i++) {
            pts.push([-180 + (360 * i) / steps, lat]);
        }
        lines.push(compileRing3D(pts));
    }

    cachedGratLines = lines;
    return cachedGratLines;
}

function ringSide3D(
    ring: CompiledRing3D,
    c0: number,
    s0: number,
    c1: number,
    s1: number,
    fx: number,
    fy: number,
    fz: number,
): -1 | 0 | 1 {
    if (ring.sinR < 1) {
        const dot = ring.cx * fx + ring.cy * fy + ring.cz * fz;
        if (dot > ring.sinR) return 1;
        if (dot < -ring.sinR) return -1;
    }

    const { xyz, n } = ring;
    let allFront = true;
    let allBack = true;
    for (let i = 0; i < n; i++) {
        const x = xyz[i * 3];
        const y = xyz[i * 3 + 1];
        const z = xyz[i * 3 + 2];
        if ((x * c0 - y * s0) * c1 - z * s1 < 0) allFront = false;
        else allBack = false;
        if (!allFront && !allBack) return 0;
    }
    return allBack ? -1 : 1;
}

function arcSweep(a0: number, a1: number, ccw: boolean) {
    let d = ccw ? a0 - a1 : a1 - a0;
    d %= TAU;
    if (d < 0) d += TAU;
    return d;
}

function emitFrontRing3D(
    ring: CompiledRing3D,
    c0: number,
    s0: number,
    c1: number,
    s1: number,
    scale: number,
    tx: number,
    ty: number,
    out: Path2D,
) {
    const { xyz, n } = ring;
    if (!n) return;
    for (let i = 0; i < n; i++) {
        const x = xyz[i * 3];
        const y = xyz[i * 3 + 1];
        const z = xyz[i * 3 + 2];
        const x1 = x * c0 - y * s0;
        const px = tx + scale * (x * s0 + y * c0);
        const py = ty - scale * (x1 * s1 + z * c1);
        if (i === 0) out.moveTo(px, py);
        else out.lineTo(px, py);
    }
    out.closePath();
}

function prepareClippedRingOrtho(
    ring: CompiledRing3D,
    c0: number,
    s0: number,
    c1: number,
    s1: number,
    scale: number,
    tx: number,
    ty: number,
    isHole: boolean,
): ClippedRingPlan | null {
    const { xyz, n } = ring;
    if (n < 3) return { kind: "empty" };

    const closed =
        Math.abs(xyz[0] - xyz[(n - 1) * 3]) < 1e-6 &&
        Math.abs(xyz[1] - xyz[(n - 1) * 3 + 1]) < 1e-6 &&
        Math.abs(xyz[2] - xyz[(n - 1) * 3 + 2]) < 1e-6;
    const count = closed ? n - 1 : n;
    if (count < 3) return { kind: "empty" };

    const chains: ClippedChain[] = [];
    let cur: ClippedChain | null = null;
    const lastIdx = count - 1;
    const lx = xyz[lastIdx * 3];
    const ly = xyz[lastIdx * 3 + 1];
    const lz = xyz[lastIdx * 3 + 2];
    const lx1 = lx * c0 - ly * s0;
    let sx0 = lx * s0 + ly * c0;
    let sy0 = lx1 * s1 + lz * c1;
    let d0 = lx1 * c1 - lz * s1;
    let prevIn = d0 >= 0;
    let anyIn = false;
    let anyOut = false;

    for (let i = 0; i < count; i++) {
        const x = xyz[i * 3];
        const y = xyz[i * 3 + 1];
        const z = xyz[i * 3 + 2];
        const x1 = x * c0 - y * s0;
        const sx1 = x * s0 + y * c0;
        const sy1 = x1 * s1 + z * c1;
        const d1 = x1 * c1 - z * s1;
        const curIn = d1 >= 0;

        if (curIn) anyIn = true;
        else anyOut = true;

        if (!prevIn && curIn) {
            const u = d0 / (d0 - d1);
            const hx = sx0 + (sx1 - sx0) * u;
            const hy = sy0 + (sy1 - sy0) * u;
            const hl = Math.hypot(hx, hy) || 1;
            const ex = hx / hl;
            const ey = hy / hl;
            cur = {
                enterA: Math.atan2(-ey, ex),
                exitA: 0,
                pts: [tx + scale * ex, ty - scale * ey, tx + scale * sx1, ty - scale * sy1],
            };
            chains.push(cur);
        } else if (prevIn && curIn) {
            const px = tx + scale * sx1;
            const py = ty - scale * sy1;
            if (!cur) {
                cur = { enterA: Number.NaN, exitA: 0, pts: [px, py] };
                chains.push(cur);
            } else {
                cur.pts.push(px, py);
            }
        } else if (prevIn && !curIn) {
            const u = d0 / (d0 - d1);
            const hx = sx0 + (sx1 - sx0) * u;
            const hy = sy0 + (sy1 - sy0) * u;
            const hl = Math.hypot(hx, hy) || 1;
            const ex = hx / hl;
            const ey = hy / hl;
            const px = tx + scale * ex;
            const py = ty - scale * ey;
            if (!cur) {
                cur = { enterA: Number.NaN, exitA: Math.atan2(-ey, ex), pts: [px, py] };
                chains.push(cur);
            } else {
                cur.pts.push(px, py);
                cur.exitA = Math.atan2(-ey, ex);
            }
            cur = null;
        }

        prevIn = curIn;
        sx0 = sx1;
        sy0 = sy1;
        d0 = d1;
    }

    if (!anyIn) return { kind: "empty" };
    if (!anyOut) return { kind: "full", pts: chains[0].pts };

    if (chains.length > 1 && Number.isNaN(chains[0].enterA)) {
        const first = chains.shift()!;
        const last = chains[chains.length - 1];
        last.pts.push(...first.pts);
        last.exitA = first.exitA;
    }

    const m = chains.length;
    const maxCapSweep = ring.sinR < 1 ? 2 * Math.asin(Math.min(1, ring.sinR)) + 0.15 : TAU - 1e-3;
    const sweepValid = (exitA: number, enterA: number) => {
        const da = arcSweep(exitA, enterA, isHole);
        if (!(da > 1e-7) || da >= TAU - 1e-3) return false;
        if (ring.sinR < 1 && da > maxCapSweep) return false;
        return true;
    };

    if (m === 1) {
        const c = chains[0];
        if (!sweepValid(c.exitA, c.enterA)) return null;
        if (ring.sinR >= 1 && arcSweep(c.exitA, c.enterA, isHole) > Math.PI * 1.5) return null;
        return { kind: "clipped", chains, nextChain: null, isHole };
    }

    const normA = (a: number) => (a < 0 ? a + TAU : a);
    const events: Array<{ a: number; type: 0 | 1; idx: number }> = [];
    for (let i = 0; i < m; i++) {
        events.push({ a: normA(chains[i].enterA), type: 0, idx: i });
        events.push({ a: normA(chains[i].exitA), type: 1, idx: i });
    }
    events.sort(isHole ? (a, b) => b.a - a.a || b.type - a.type : (a, b) => a.a - b.a || b.type - a.type);

    const nextChain = new Int32Array(m).fill(-1);
    for (let i = 0; i < events.length; i++) {
        if (events[i].type === 1) {
            const nxt = events[(i + 1) % events.length];
            if (nxt.type !== 0) return null;
            nextChain[events[i].idx] = nxt.idx;
        }
    }

    let totalSweep = 0;
    for (let i = 0; i < m; i++) {
        if (nextChain[i] < 0) return null;
        const da = arcSweep(chains[i].exitA, chains[nextChain[i]].enterA, isHole);
        if (!(da > 1e-7) || da >= TAU - 1e-3) return null;
        if (ring.sinR < 1 && da > maxCapSweep) return null;
        totalSweep += da;
    }
    if (ring.sinR < 1 && totalSweep > maxCapSweep) return null;
    if (totalSweep >= TAU - 1e-3) return null;

    return { kind: "clipped", chains, nextChain, isHole };
}

function emitClippedRingOrtho(plan: ClippedRingPlan, scale: number, tx: number, ty: number, out: Path2D) {
    if (plan.kind === "empty") return;
    if (plan.kind === "full") {
        const { pts } = plan;
        out.moveTo(pts[0], pts[1]);
        for (let k = 2; k < pts.length; k += 2) out.lineTo(pts[k], pts[k + 1]);
        out.closePath();
        return;
    }

    const { chains, nextChain, isHole } = plan;
    if (!nextChain) {
        const pts = chains[0].pts;
        out.moveTo(pts[0], pts[1]);
        for (let k = 2; k < pts.length; k += 2) out.lineTo(pts[k], pts[k + 1]);
        out.arc(tx, ty, scale, chains[0].exitA, chains[0].enterA, isHole);
        out.closePath();
        return;
    }

    const visited = new Uint8Array(chains.length);
    for (let start = 0; start < chains.length; start++) {
        if (visited[start]) continue;
        let curIdx = start;
        let firstPt = true;
        while (!visited[curIdx]) {
            visited[curIdx] = 1;
            const c = chains[curIdx];
            const pts = c.pts;
            if (firstPt) {
                out.moveTo(pts[0], pts[1]);
                firstPt = false;
            } else {
                out.lineTo(pts[0], pts[1]);
            }
            for (let k = 2; k < pts.length; k += 2) out.lineTo(pts[k], pts[k + 1]);
            const nxtIdx = nextChain[curIdx];
            out.arc(tx, ty, scale, c.exitA, chains[nxtIdx].enterA, isHole);
            curIdx = nxtIdx;
        }
        out.closePath();
    }
}

function buildPolysPath2D(polys: CompiledPoly3D[], lonDeg: number, tiltDeg: number): Path2D {
    const out = new Path2D();
    const r0 = lonDeg * RAD;
    const r1 = tiltDeg * RAD;
    const c0 = Math.cos(r0);
    const s0 = Math.sin(r0);
    const c1 = Math.cos(r1);
    const s1 = Math.sin(r1);
    const fx = c0 * c1;
    const fy = -s0 * c1;
    const fz = -s1;

    for (let pi = 0; pi < polys.length; pi++) {
        const rings = polys[pi].rings;
        const outer = rings[0];
        if (!outer || !outer.n) continue;

        const side = ringSide3D(outer, c0, s0, c1, s1, fx, fy, fz);
        if (side < 0) continue;

        if (side > 0) {
            for (let ri = 0; ri < rings.length; ri++) {
                emitFrontRing3D(rings[ri], c0, s0, c1, s1, GLOBE_RADIUS, GLOBE_CX, GLOBE_CY, out);
            }
            continue;
        }

        const outerPlan = prepareClippedRingOrtho(outer, c0, s0, c1, s1, GLOBE_RADIUS, GLOBE_CX, GLOBE_CY, false);
        if (!outerPlan) continue;
        emitClippedRingOrtho(outerPlan, GLOBE_RADIUS, GLOBE_CX, GLOBE_CY, out);

        for (let ri = 1; ri < rings.length; ri++) {
            const hole = rings[ri];
            const hs = ringSide3D(hole, c0, s0, c1, s1, fx, fy, fz);
            if (hs < 0) continue;
            if (hs > 0) {
                emitFrontRing3D(hole, c0, s0, c1, s1, GLOBE_RADIUS, GLOBE_CX, GLOBE_CY, out);
            } else {
                const holePlan = prepareClippedRingOrtho(hole, c0, s0, c1, s1, GLOBE_RADIUS, GLOBE_CX, GLOBE_CY, true);
                if (holePlan) emitClippedRingOrtho(holePlan, GLOBE_RADIUS, GLOBE_CX, GLOBE_CY, out);
            }
        }
    }

    return out;
}

function buildLinesPath2D(lines: CompiledRing3D[], lonDeg: number, tiltDeg: number): Path2D {
    const out = new Path2D();
    const r0 = lonDeg * RAD;
    const r1 = tiltDeg * RAD;
    const c0 = Math.cos(r0);
    const s0 = Math.sin(r0);
    const c1 = Math.cos(r1);
    const s1 = Math.sin(r1);

    for (let li = 0; li < lines.length; li++) {
        const { xyz, n } = lines[li];
        if (n < 2) continue;
        let prevIn = false;
        let open = false;
        let sx0 = 0;
        let sy0 = 0;
        let d0 = 0;
        for (let i = 0; i < n; i++) {
            const x = xyz[i * 3];
            const y = xyz[i * 3 + 1];
            const z = xyz[i * 3 + 2];
            const x1 = x * c0 - y * s0;
            const sx1 = x * s0 + y * c0;
            const sy1 = x1 * s1 + z * c1;
            const d1 = x1 * c1 - z * s1;
            const curIn = d1 >= 0;
            if (i > 0) {
                if (prevIn && curIn) {
                    if (!open) {
                        out.moveTo(GLOBE_CX + GLOBE_RADIUS * sx0, GLOBE_CY - GLOBE_RADIUS * sy0);
                        open = true;
                    }
                    out.lineTo(GLOBE_CX + GLOBE_RADIUS * sx1, GLOBE_CY - GLOBE_RADIUS * sy1);
                } else if (prevIn && !curIn) {
                    const u = d0 / (d0 - d1);
                    const hx = sx0 + (sx1 - sx0) * u;
                    const hy = sy0 + (sy1 - sy0) * u;
                    const hl = Math.hypot(hx, hy) || 1;
                    if (!open) {
                        out.moveTo(GLOBE_CX + GLOBE_RADIUS * sx0, GLOBE_CY - GLOBE_RADIUS * sy0);
                    }
                    out.lineTo(
                        GLOBE_CX + GLOBE_RADIUS * (hx / hl),
                        GLOBE_CY - GLOBE_RADIUS * (hy / hl),
                    );
                    open = false;
                } else if (!prevIn && curIn) {
                    const u = d0 / (d0 - d1);
                    const hx = sx0 + (sx1 - sx0) * u;
                    const hy = sy0 + (sy1 - sy0) * u;
                    const hl = Math.hypot(hx, hy) || 1;
                    out.moveTo(
                        GLOBE_CX + GLOBE_RADIUS * (hx / hl),
                        GLOBE_CY - GLOBE_RADIUS * (hy / hl),
                    );
                    out.lineTo(GLOBE_CX + GLOBE_RADIUS * sx1, GLOBE_CY - GLOBE_RADIUS * sy1);
                    open = true;
                }
            }
            prevIn = curIn;
            sx0 = sx1;
            sy0 = sy1;
            d0 = d1;
        }
    }

    return out;
}

function traceRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.arcTo(x + w, y, x + w, y + radius, radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
    ctx.lineTo(x + radius, y + h);
    ctx.arcTo(x, y + h, x, y + h - radius, radius);
    ctx.lineTo(x, y + radius);
    ctx.arcTo(x, y, x + radius, y, radius);
    ctx.closePath();
}

function drawGenrePosterFrame(
    ctx: CanvasRenderingContext2D,
    landPolys: CompiledPoly3D[],
    gratLines: CompiledRing3D[],
    lonDeg: number,
) {
    ctx.fillStyle = BG_COLOR;
    ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

    // Stationary spokes from globe edge to pill centers.
    ctx.strokeStyle = LINE_COLOR;
    ctx.lineWidth = SPOKE_WIDTH;
    ctx.lineCap = "butt";
    ctx.beginPath();
    for (const pill of PILLS) {
        const ang = Math.atan2(pill.cy - GLOBE_CY, pill.cx - GLOBE_CX);
        ctx.moveTo(GLOBE_CX + Math.cos(ang) * GLOBE_RADIUS, GLOBE_CY + Math.sin(ang) * GLOBE_RADIUS);
        ctx.lineTo(pill.cx, pill.cy);
    }
    ctx.stroke();

    // White halo ring around each pill so spokes stop cleanly before the color edge.
    ctx.fillStyle = BG_COLOR;
    for (const pill of PILLS) {
        traceRoundedRect(
            ctx,
            pill.cx - pill.pw / 2 - PILL_GAP,
            pill.cy - PILL_HEIGHT / 2 - PILL_GAP,
            pill.pw + PILL_GAP * 2,
            PILL_HEIGHT + PILL_GAP * 2,
            PILL_HEIGHT / 2 + PILL_GAP,
        );
        ctx.fill();
    }

    for (const pill of PILLS) {
        ctx.fillStyle = pill.color;
        traceRoundedRect(
            ctx,
            pill.cx - pill.pw / 2,
            pill.cy - PILL_HEIGHT / 2,
            pill.pw,
            PILL_HEIGHT,
            PILL_HEIGHT / 2,
        );
        ctx.fill();
    }

    // Moving orthographic globe behind the glyph shader.
    ctx.save();
    ctx.beginPath();
    ctx.arc(GLOBE_CX, GLOBE_CY, GLOBE_RADIUS, 0, TAU);
    ctx.fillStyle = BG_COLOR;
    ctx.fill();
    ctx.clip();

    const gratPath = buildLinesPath2D(gratLines, lonDeg, GLOBE_TILT);
    ctx.strokeStyle = LINE_COLOR;
    ctx.lineWidth = GLOBE_STROKE_WIDTH;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke(gratPath);

    const landPath = buildPolysPath2D(landPolys, lonDeg, GLOBE_TILT);
    ctx.fillStyle = BG_COLOR;
    ctx.fill(landPath, "evenodd");
    ctx.strokeStyle = LINE_COLOR;
    ctx.lineWidth = GLOBE_STROKE_WIDTH;
    ctx.lineJoin = "round";
    ctx.stroke(landPath);
    ctx.restore();

    ctx.beginPath();
    ctx.arc(GLOBE_CX, GLOBE_CY, GLOBE_RADIUS, 0, TAU);
    ctx.strokeStyle = LINE_COLOR;
    ctx.lineWidth = GLOBE_RIM_WIDTH;
    ctx.stroke();
}

export type GenreGlobeController = {
    source: PosterGlyphTextureSource;
    attachElement: (el: Element | null) => void;
    dispose: () => void;
};

export function createGenreGlobeController(): GenreGlobeController | null {
    if (typeof document === "undefined" || typeof window === "undefined") return null;

    const canvas = document.createElement("canvas");
    canvas.width = POSTER_WIDTH;
    canvas.height = POSTER_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const landPolys = getLandPolys();
    const gratLines = getGratLines();

    let lon = INITIAL_LON;
    let version = 1;
    let lastAdvanceMs: number | null = null;
    let lastDrawMs = Number.NEGATIVE_INFINITY;
    let disposed = false;
    let isElementVisible = true;
    let isDocumentVisible = !document.hidden;
    let timerId = 0;

    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = reducedMotionQuery.matches;

    drawGenrePosterFrame(ctx, landPolys, gratLines, lon);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;

    const wakeListeners = new Set<() => void>();
    let intersectionObserver: IntersectionObserver | null = null;

    const clearTimer = () => {
        if (timerId !== 0) {
            window.clearTimeout(timerId);
            timerId = 0;
        }
    };

    const canSpin = () =>
        !disposed && isElementVisible && isDocumentVisible && !reducedMotion && wakeListeners.size > 0;

    const scheduleNext = () => {
        clearTimer();
        if (!canSpin()) {
            lastAdvanceMs = null;
            return;
        }
        const elapsed = performance.now() - lastDrawMs;
        const delay = Number.isFinite(elapsed) ? clamp(FRAME_INTERVAL_MS - elapsed, 0, FRAME_INTERVAL_MS) : 0;
        timerId = window.setTimeout(() => {
            timerId = 0;
            if (!canSpin()) {
                lastAdvanceMs = null;
                return;
            }
            for (const wake of wakeListeners) wake();
        }, delay);
    };

    const syncSpinState = () => {
        if (!canSpin()) {
            clearTimer();
            lastAdvanceMs = null;
            return;
        }
        if (timerId === 0) {
            lastAdvanceMs = null;
            scheduleNext();
        }
    };

    const handleVisibilityChange = () => {
        isDocumentVisible = !document.hidden;
        syncSpinState();
    };

    const handleReducedMotionChange = (event: MediaQueryListEvent) => {
        reducedMotion = event.matches;
        syncSpinState();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    reducedMotionQuery.addEventListener("change", handleReducedMotionChange);

    const source: PosterGlyphTextureSource = {
        getTexture: () => (disposed ? null : texture),
        getVersion: () => version,
        subscribeWake: (wake: () => void) => {
            if (disposed) return () => {};
            wakeListeners.add(wake);
            texture.needsUpdate = true;
            syncSpinState();
            return () => {
                wakeListeners.delete(wake);
                syncSpinState();
            };
        },
        onFrameConsumed: (now: number) => {
            if (!canSpin()) {
                clearTimer();
                lastAdvanceMs = null;
                return;
            }

            if (lastAdvanceMs === null) {
                lastAdvanceMs = now;
                lastDrawMs = now;
                if (timerId === 0) scheduleNext();
                return;
            }

            if (now - lastDrawMs >= FRAME_INTERVAL_MS - 1) {
                const dt = Math.min(MAX_DT_SEC, Math.max(0, (now - lastAdvanceMs) / 1000));
                if (dt > 0) {
                    lon = (lon + SPIN_DEG_PER_SEC * dt) % 360;
                    drawGenrePosterFrame(ctx, landPolys, gratLines, lon);
                    texture.needsUpdate = true;
                    version += 1;
                }
                lastAdvanceMs = now;
                lastDrawMs = now;
            }

            if (timerId === 0) scheduleNext();
        },
    };

    const attachElement = (el: Element | null) => {
        if (intersectionObserver) {
            intersectionObserver.disconnect();
            intersectionObserver = null;
        }
        if (!el || disposed || typeof IntersectionObserver === "undefined") {
            isElementVisible = true;
            syncSpinState();
            return;
        }

        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
            isElementVisible =
                rect.bottom > 0 &&
                rect.right > 0 &&
                rect.top < window.innerHeight &&
                rect.left < window.innerWidth;
            syncSpinState();
        }

        intersectionObserver = new IntersectionObserver((entries) => {
            const entry = entries[0];
            if (!entry) return;
            isElementVisible = entry.isIntersecting;
            syncSpinState();
        });
        intersectionObserver.observe(el);
    };

    const dispose = () => {
        if (disposed) return;
        disposed = true;
        clearTimer();
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        reducedMotionQuery.removeEventListener("change", handleReducedMotionChange);
        if (intersectionObserver) {
            intersectionObserver.disconnect();
            intersectionObserver = null;
        }
        wakeListeners.clear();
        texture.dispose();
        canvas.width = 0;
        canvas.height = 0;
    };

    return { source, attachElement, dispose };
}
