import { inkKey } from "@/components/print/inkKey";
import { Fragment, type CSSProperties } from "react";
import { FlowAnimator } from "./flowAnimator";
import {
    CHECK_RETURN_OFFSET_MS,
    FLOW_SCHEDULES,
    START_DELAY_MS,
    type FlowId,
    type FlowSchedule,
    type LegendKind,
} from "./flowSchedule";

/* Request-flow diagrams for the cache case study: one box per system side by side,
   two-way arrows between them, caches under their apps, and inline SVG only for the
   connectors so the print mirror sets all box/label type with the page fonts.
   Wide containers read left to right; narrow ones turn the diagram top to bottom
   with system names at the box's left padding and request rails to the left.
   In the normal look, server-rendered timing variables drive a pure-CSS transform
   timeline controlled by a single `data-run` attribute flip per run. */

type Kind = "every" | "preload" | "hit" | "miss";
type Edge = "box" | "node";
type Pill = { n: string; kind: Kind };
type Step = {
    id: string;
    pills: Pill[];
    text: string;
    kind: Kind;
};
// `back` points toward the earlier system: left when wide, up when narrow.
type Link = Step & {
    back?: boolean;
    leftEdge: Edge;
    rightEdge: Edge;
    alignLeft?: boolean;
};
type Node = { label: string; note?: string; cache?: boolean; added?: boolean };
type System = {
    name: string;
    app: Node;
    cache?: Node;
    checkKind?: Kind;
    check?: Step[];
};
type Flow = {
    id: FlowId;
    title: string;
    summary: string;
    systems: System[];
    // Upper and lower requests between each pair of neighbouring systems.
    links: [Link, Link][];
    // Preloaded snapshot arrow between neighbouring caches, after system `after`.
    preload?: { after: number; request: Link };
};

const BROWSER = "User's Browser";
const DROPLET = "Our Droplet";
const CLIENT: Node = { label: "Client JS" };
const AIRTABLE: System = { name: "Airtable", app: { label: "Schedule JSON" } };

const roleOf = (name: string) =>
    name === BROWSER ? "browser" : name === DROPLET ? "droplet" : "external";

const INITIAL: Flow = {
    id: "initial",
    title: "Before: every visit waits on Airtable",
    summary: "Before the cache. 1: the browser requests the page from Netlify. 2: Netlify sends the static build. 3: once loaded, the page's JavaScript calls the Airtable API. 4: Airtable responds with the schedule data.",
    systems: [{ name: "Netlify", app: CLIENT }, { name: BROWSER, app: CLIENT }, AIRTABLE],
    links: [
        [
            { id: "1", pills: [{ n: "1", kind: "every" }], text: "Page requested", kind: "every", back: true, leftEdge: "box", rightEdge: "box" },
            { id: "2", pills: [{ n: "2", kind: "every" }], text: "Static build sent", kind: "every", leftEdge: "node", rightEdge: "node" },
        ],
        [
            { id: "3", pills: [{ n: "3", kind: "every" }], text: "API call on page load", kind: "every", leftEdge: "node", rightEdge: "box" },
            { id: "4", pills: [{ n: "4", kind: "every" }], text: "Data response", kind: "every", back: true, leftEdge: "node", rightEdge: "node" },
        ],
    ],
};

const RUNTIME: Flow = {
    id: "runtime",
    title: "Phase 1: a runtime cache on our droplet",
    summary: "Phase 1, a runtime cache on our droplet. 1: on page load the browser calls the Next.js app instead of Airtable. 2: the app checks its local cache for a saved response. 3a: if found, it sends the data back. 3b: if not, it calls Airtable directly; 4: loads the new response; 5: and sends the data to the browser.",
    systems: [
        { name: BROWSER, app: CLIENT },
        {
            name: DROPLET,
            app: { label: "Next.js App", added: true },
            cache: { label: "Local Cache", cache: true, added: true },
            checkKind: "every",
            check: [{ id: "2", pills: [{ n: "2", kind: "every" }], text: "Check for saved response", kind: "every" }],
        },
        AIRTABLE,
    ],
    links: [
        [
            { id: "1", pills: [{ n: "1", kind: "every" }], text: "API call on page load", kind: "every", leftEdge: "node", rightEdge: "node" },
            { id: "3a", pills: [{ n: "3a", kind: "hit" }, { n: "5", kind: "miss" }], text: "If found, send data", kind: "hit", back: true, leftEdge: "node", rightEdge: "node" },
        ],
        [
            { id: "3b", pills: [{ n: "3b", kind: "miss" }], text: "If not, make direct API call", kind: "miss", leftEdge: "node", rightEdge: "box" },
            { id: "4", pills: [{ n: "4", kind: "miss" }], text: "Load new response", kind: "miss", back: true, leftEdge: "node", rightEdge: "node" },
        ],
    ],
};

const PRELOAD: Flow = {
    id: "preload",
    title: "Phase 2: a snapshot preloaded with the page",
    summary: "Phase 2, a snapshot preloaded with the page. 1a: the browser requests the page from Netlify while 1b: the droplet's cache snapshot loads into the browser. 2: Netlify sends the static build. 3: the page's JavaScript checks the local snapshot for a saved response; 3a: if found, it renders with no request. 3b: if not, it calls the Next.js app on the droplet, which 4: checks its own cache. 5a: if found, it sends the data. 5b: if not, it calls Airtable directly; 6: loads the new response; 7: and sends the data to the browser.",
    systems: [
        { name: "Netlify", app: CLIENT },
        {
            name: BROWSER,
            app: CLIENT,
            cache: { label: "Local Cache", note: "preloaded snapshot", cache: true, added: true },
            checkKind: "every",
            check: [
                { id: "3", pills: [{ n: "3", kind: "every" }], text: "Check for saved response", kind: "every" },
                { id: "3a", pills: [{ n: "3a", kind: "hit" }], text: "If found, render with no request", kind: "hit" },
            ],
        },
        {
            name: DROPLET,
            app: { label: "Next.js App" },
            cache: { label: "Local Cache", cache: true },
            checkKind: "miss",
            check: [{ id: "4", pills: [{ n: "4", kind: "miss" }], text: "Check for saved response", kind: "miss" }],
        },
        AIRTABLE,
    ],
    links: [
        [
            { id: "1a", pills: [{ n: "1a", kind: "every" }], text: "Page requested", kind: "every", back: true, leftEdge: "box", rightEdge: "box" },
            { id: "2", pills: [{ n: "2", kind: "every" }], text: "Static build sent", kind: "every", leftEdge: "node", rightEdge: "node" },
        ],
        [
            { id: "3b", pills: [{ n: "3b", kind: "miss" }], text: "If not found, make API call", kind: "miss", leftEdge: "node", rightEdge: "node" },
            { id: "5a", pills: [{ n: "5a", kind: "hit" }, { n: "7", kind: "miss" }], text: "If found, send data", kind: "hit", back: true, leftEdge: "node", rightEdge: "node" },
        ],
        [
            { id: "5b", pills: [{ n: "5b", kind: "miss" }], text: "If not, make direct API call", kind: "miss", leftEdge: "node", rightEdge: "box" },
            { id: "6", pills: [{ n: "6", kind: "miss" }], text: "Load new response", kind: "miss", back: true, leftEdge: "node", rightEdge: "node" },
        ],
    ],
    preload: {
        after: 1,
        request: {
            id: "1b",
            pills: [{ n: "1b", kind: "preload" }],
            text: "Snapshot loaded with the page",
            kind: "preload",
            back: true,
            leftEdge: "node",
            rightEdge: "node",
            alignLeft: true,
        },
    },
};

const LEGEND: [Kind, string][] = [
    ["every", "Every visit"],
    ["preload", "Preloaded"],
    ["hit", "Found in cache"],
    ["miss", "Only on a miss"],
];

/* Schedule-to-CSS helpers ---------------------------------------------------------------- */

type AnimProps = {
    attrs: Record<string, string>;
    style: Record<string, string>;
};

function stepAnim(schedule: FlowSchedule, stepNames: string[], isCheck = false): AnimProps {
    const attrs: Record<string, string> = {};
    const style: Record<string, string> = {};
    schedule.runs.forEach((run, idx) => {
        const match = run.steps.find(s => stepNames.includes(s.step));
        if (match) {
            attrs[`data-r${idx}`] = match.outcome ?? "1";
            style[`--t${idx}`] = `${match.startMs}ms`;
            if (isCheck) {
                style[`--ret${idx}`] = `${match.startMs + CHECK_RETURN_OFFSET_MS}ms`;
            }
        }
        if (isCheck) {
            const save = run.steps.find(s => s.save && stepNames.some(n => s.step === `${n}:save`));
            if (save) {
                attrs[`data-save-r${idx}`] = "1";
                style[`--save${idx}`] = `${save.startMs}ms`;
            }
        }
    });
    return { attrs, style };
}

function arrivalRingsFor(schedule: FlowSchedule, target: string): AnimProps[] {
    const perRun = schedule.runs.map(run => run.arrivals.filter(a => a.target === target));
    const maxSlots = Math.max(0, ...perRun.map(list => list.length));
    const rings: AnimProps[] = [];
    for (let slot = 0; slot < maxSlots; slot++) {
        const attrs: Record<string, string> = {};
        const style: Record<string, string> = {};
        perRun.forEach((list, idx) => {
            const item = list[slot];
            if (item) {
                attrs[`data-r${idx}`] = item.tone ?? "role";
                style[`--t${idx}`] = `${item.atMs}ms`;
            }
        });
        rings.push({ attrs, style });
    }
    return rings;
}

function endRingFor(schedule: FlowSchedule, target: string): AnimProps | null {
    const attrs: Record<string, string> = {};
    const style: Record<string, string> = {};
    let any = false;
    schedule.runs.forEach((run, idx) => {
        if (run.endRing.target === target) {
            any = true;
            attrs[`data-r${idx}`] = run.endRing.outcome;
            style[`--t${idx}`] = `${run.endRing.atMs}ms`;
        }
    });
    return any ? { attrs, style } : null;
}

function waitBarFor(schedule: FlowSchedule, target: string): AnimProps | null {
    const attrs: Record<string, string> = {};
    const style: Record<string, string> = {};
    let any = false;
    schedule.runs.forEach((run, idx) => {
        if (run.wait && run.wait.target === target) {
            any = true;
            attrs[`data-r${idx}`] = "1";
            style[`--t${idx}`] = `${run.wait.startMs}ms`;
            style[`--wd${idx}`] = `${run.wait.durationMs}ms`;
        }
    });
    return any ? { attrs, style } : null;
}

function legendDimAttrs(schedule: FlowSchedule, kind: LegendKind): Record<string, string> {
    const attrs: Record<string, string> = {};
    schedule.runs.forEach((run, idx) => {
        if (!run.legendKinds.includes(kind)) {
            attrs[`data-dim-r${idx}`] = "";
        }
    });
    return attrs;
}

/* Connectors ----------------------------------------------------------------------------- */

const HEAD = 11;
const HALF = 5.5;
const MID = 7;

function strokeProps(kind: Kind) {
    return {
        stroke: "currentColor",
        strokeWidth: kind === "hit" ? 3.75 : kind === "preload" ? 1.75 : 2.5,
        strokeDasharray: kind === "miss" ? "7 5" : undefined,
    };
}

function SwatchLine({ kind }: { kind: Kind }) {
    const offsets = kind === "preload" ? [-2.25, 2.25] : [0];
    const props = strokeProps(kind);
    return offsets.map(offset => (
        <line key={offset} x1={0} x2="100%" y1="50%" y2="50%" transform={`translate(0 ${offset})`} {...props} />
    ));
}

// Straight arrow of any length with fixed-size heads pinned via nested SVGs.
function Arrow({
    axis,
    start,
    end,
    kind,
    className = "",
}: {
    axis: "x" | "y";
    start?: boolean;
    end?: boolean;
    kind: Kind;
    className?: string;
}) {
    const headLen = kind === "hit" ? 12 : HEAD;
    const headHalf = kind === "hit" ? 6 : HALF;
    const inset = kind === "preload" ? headLen - 3 : headLen - 1;
    const from = start ? inset : 0;
    const to = end ? inset : 0;
    const offsets = kind === "preload" ? [-2.25, 2.25] : [0];
    const props = strokeProps(kind);

    const head = (at: "start" | "end") => {
        const sign = at === "end" ? -1 : 1;
        const d = axis === "x"
            ? `M0 0L${sign * headLen} ${-headHalf}L${sign * headLen} ${headHalf}Z`
            : `M0 0L${-headHalf} ${sign * headLen}L${headHalf} ${sign * headLen}Z`;
        const edge = at === "end" ? "100%" : "0";
        return (
            <svg overflow="visible" x={axis === "x" ? edge : MID} y={axis === "x" ? MID : edge}>
                <path d={d} fill="currentColor" />
            </svg>
        );
    };

    return (
        <svg className={`cf-arrow is-${axis} ${className}`.trim()} data-kind={kind} aria-hidden>
            {offsets.map(offset => {
                const shaft = axis === "x"
                    ? { x1: from + to, y1: MID + offset, x2: "100%", y2: MID + offset, transform: `translate(${-to} 0)` }
                    : { x1: MID + offset, y1: from + to, x2: MID + offset, y2: "100%", transform: `translate(0 ${-to})` };
                return <line key={offset} {...shaft} {...props} />;
            })}
            {start && head("start")}
            {end && head("end")}
        </svg>
    );
}

// Animated straight connector: resting base arrow + counter-sliding transform reveal & packet.
function AnimatedStraightArrow({
    axis,
    start,
    end,
    kind,
    dir,
    anim,
    isSharedReturn,
}: {
    axis: "x" | "y";
    start?: boolean;
    end?: boolean;
    kind: Kind;
    dir: "right" | "left" | "up" | "down";
    anim: AnimProps;
    isSharedReturn?: boolean;
}) {
    return (
        <span
            className={`cf-arrow-wrap is-${axis}${isSharedReturn ? " is-return" : ""}`}
            data-kind={kind}
            data-dir={dir}
            {...anim.attrs}
            style={anim.style as CSSProperties}
        >
            <Arrow axis={axis} start={start} end={end} kind={kind} className="cf-base-arrow" />
            <span className="cf-anim-only cf-draw-layer" aria-hidden>
                <span className="cf-draw-clip">
                    <span className="cf-draw-inner">
                        <Arrow axis={axis} start={start} end={end} kind={kind} className="cf-active-arrow" />
                    </span>
                </span>
            </span>
            <span className="cf-anim-only cf-packet-track" aria-hidden>
                <span className="cf-packet-move">
                    <span className="cf-packet" />
                </span>
            </span>
        </span>
    );
}

// Animated double-headed check connector: transform-revealed outward leg to cache, cache rings,
// coloured packet returns back, plus optional green save dip on Phase 1 miss.
function AnimatedCheckArrow({
    axis,
    kind,
    anim,
}: {
    axis: "x" | "y";
    kind: Kind;
    anim: AnimProps;
}) {
    const hasSave = Object.keys(anim.attrs).some(k => k.startsWith("data-save-"));
    return (
        <span
            className={`cf-arrow-wrap cf-check-arrow is-${axis}`}
            data-kind={kind}
            {...anim.attrs}
            style={anim.style as CSSProperties}
        >
            <Arrow axis={axis} start end kind={kind} className="cf-base-arrow" />
            <span className="cf-anim-only cf-draw-layer is-check-out" aria-hidden>
                <span className="cf-draw-clip">
                    <span className="cf-draw-inner">
                        <Arrow axis={axis} start end kind={kind} className="cf-active-arrow" />
                    </span>
                </span>
            </span>
            <span className="cf-anim-only cf-packet-track is-check-out" aria-hidden>
                <span className="cf-packet-move">
                    <span className="cf-packet" />
                </span>
            </span>
            <span className="cf-anim-only cf-packet-track is-check-back" aria-hidden>
                <span className="cf-packet-move">
                    <span className="cf-packet" />
                </span>
            </span>
            {hasSave && (
                <span className="cf-anim-only cf-packet-track is-check-save" aria-hidden>
                    <span className="cf-packet-move">
                        <span className="cf-packet" />
                    </span>
                </span>
            )}
        </span>
    );
}

// Narrow left-rail U-connector: runs vertically in the 36px left rail and turns right
// into either the outer box edge (x=33) or the inner node edge (x=47) at fixed offsets
// within the 56px node rows, so no arrow ever crosses a system name or another arrow.
// The SVG's own CSS width covers RAIL_W + DOWN_PAD so the print mirror never clips it.
const RAIL_W = 36;
const DOWN_PAD = 14;
const DOWN_GAP = 3;

function ElbowSvg({
    link,
    x,
    topY,
    botFromBottom,
    topEnd,
    botEnd,
    className = "",
}: {
    link: Link;
    x: number;
    topY: number;
    botFromBottom: number;
    topEnd: number;
    botEnd: number;
    className?: string;
}) {
    const headLen = link.kind === "hit" ? 10 : 9;
    const headHalf = link.kind === "hit" ? 5 : 4.5;
    const props = strokeProps(link.kind);
    const topLineEnd = link.back ? topEnd - (headLen - 1) : topEnd;
    const botLineEnd = !link.back ? botEnd - (headLen - 1) : botEnd;

    return (
        <svg className={`cf-elbow ${className}`.trim()} data-kind={link.kind} aria-hidden>
            <line x1={x} y1={topY} x2={topLineEnd} y2={topY} strokeLinecap="square" {...props} />
            <line x1={x} y1={topY + botFromBottom} x2={x} y2="100%" transform={`translate(0 ${-botFromBottom})`} strokeLinecap="square" {...props} />
            <svg overflow="visible" x="0" y="100%">
                <line x1={x} y1={-botFromBottom} x2={botLineEnd} y2={-botFromBottom} strokeLinecap="square" {...props} />
                {!link.back && (
                    <path d={`M${botEnd} ${-botFromBottom}L${botEnd - headLen} ${-botFromBottom - headHalf}L${botEnd - headLen} ${-botFromBottom + headHalf}Z`} fill="currentColor" />
                )}
            </svg>
            {link.back && (
                <path d={`M${topEnd} ${topY}L${topEnd - headLen} ${topY - headHalf}L${topEnd - headLen} ${topY + headHalf}Z`} fill="currentColor" />
            )}
        </svg>
    );
}

// Active elbow overlay split into three transform-revealed segments (stub 1, spine, stub 2 + head)
// so the drawn line tracks the packet centre 1:1 through both corners on the compositor thread.
function ElbowArrow({
    link,
    track,
    anim,
    style,
}: {
    link: Link;
    track: "inner" | "outer";
    anim: AnimProps;
    style: CSSProperties;
}) {
    const x = track === "outer" ? 8 : 20;
    const topY = track === "outer" ? 35 : 46;
    const botFromBottom = track === "outer" ? 35 : 46;
    const topEnd = (link.leftEdge === "node" ? RAIL_W + DOWN_PAD : RAIL_W) - DOWN_GAP;
    const botEnd = (link.rightEdge === "node" ? RAIL_W + DOWN_PAD : RAIL_W) - DOWN_GAP;
    const topLen = topEnd - x;
    const botLen = botEnd - x;
    const startX = (link.back ? botEnd : topEnd) - x;
    const endX = (link.back ? topEnd : botEnd) - x;
    const isSharedReturn = link.pills.length > 1;
    const headLen = link.kind === "hit" ? 10 : 9;
    const headHalf = link.kind === "hit" ? 5 : 4.5;
    const props = strokeProps(link.kind);
    const strokeW = props.strokeWidth;
    const hw = strokeW / 2;

    const topSegClass = link.back ? "cf-eseg is-seg3" : "cf-eseg is-seg1";
    const botSegClass = link.back ? "cf-eseg is-seg1" : "cf-eseg is-seg3";
    const topCornerClass = link.back ? "cf-eseg-corner is-c2" : "cf-eseg-corner is-c1";
    const botCornerClass = link.back ? "cf-eseg-corner is-c1" : "cf-eseg-corner is-c2";

    return (
        <div
            className={`cf-elbow-wrap${isSharedReturn ? " is-return" : ""}`}
            data-kind={link.kind}
            data-dir={link.back ? "up" : "down"}
            {...anim.attrs}
            style={{ ...style, ...anim.style } as CSSProperties}
        >
            <ElbowSvg link={link} x={x} topY={topY} botFromBottom={botFromBottom} topEnd={topEnd} botEnd={botEnd} className="cf-base-arrow" />
            <span className="cf-anim-only cf-draw-layer cf-elbow-segs" data-kind={link.kind} aria-hidden>
                {/* Top horizontal leg */}
                <span className={topSegClass} style={{ top: `${topY - 7}px`, left: `${x}px`, width: `${topLen}px`, height: "14px" }}>
                    <span className="cf-draw-clip">
                        <span className="cf-draw-inner">
                            <svg className="cf-eseg-svg cf-active-arrow" data-kind={link.kind} width={topLen} height={14} aria-hidden>
                                <line x1={0} y1={7} x2={link.back ? topLen - (headLen - 1) : topLen} y2={7} strokeLinecap="butt" {...props} />
                                {link.back && (
                                    <path d={`M${topLen} 7L${topLen - headLen} ${7 - headHalf}L${topLen - headLen} ${7 + headHalf}Z`} fill="currentColor" />
                                )}
                            </svg>
                        </span>
                    </span>
                </span>
                {/* Vertical spine in the left rail */}
                <span className="cf-eseg is-seg2" style={{ top: `${topY}px`, bottom: `${botFromBottom}px`, left: `${x - 7}px`, width: "14px" }}>
                    <span className="cf-draw-clip">
                        <span className="cf-draw-inner">
                            <svg className="cf-eseg-svg cf-active-arrow" data-kind={link.kind} width={14} height="100%" aria-hidden>
                                <line x1={7} y1={0} x2={7} y2="100%" strokeLinecap="butt" {...props} />
                            </svg>
                        </span>
                    </span>
                </span>
                {/* Bottom horizontal leg */}
                <span className={botSegClass} style={{ bottom: `${botFromBottom - 7}px`, left: `${x}px`, width: `${botLen}px`, height: "14px" }}>
                    <span className="cf-draw-clip">
                        <span className="cf-draw-inner">
                            <svg className="cf-eseg-svg cf-active-arrow" data-kind={link.kind} width={botLen} height={14} aria-hidden>
                                <line x1={0} y1={7} x2={!link.back ? botLen - (headLen - 1) : botLen} y2={7} strokeLinecap="butt" {...props} />
                                {!link.back && (
                                    <path d={`M${botLen} 7L${botLen - headLen} ${7 - headHalf}L${botLen - headLen} ${7 + headHalf}Z`} fill="currentColor" />
                                )}
                            </svg>
                        </span>
                    </span>
                </span>
                {/* Square corner fills appearing right as the packet turns each corner */}
                <span className={topCornerClass} style={{ top: `${topY - hw}px`, left: `${x - hw}px`, width: `${strokeW}px`, height: `${strokeW}px` }} />
                <span className={botCornerClass} style={{ bottom: `${botFromBottom - hw}px`, left: `${x - hw}px`, width: `${strokeW}px`, height: `${strokeW}px` }} />
            </span>
            <span
                className="cf-anim-only cf-elbow-pkt-box"
                aria-hidden
                style={{
                    top: `${topY}px`,
                    bottom: `${botFromBottom}px`,
                    left: `${x}px`,
                    width: `${Math.max(topEnd, botEnd) - x}px`,
                    "--sx": `${startX}px`,
                    "--ex": `${endX}px`,
                } as CSSProperties}
            >
                <span className="cf-epkt-y">
                    <span className="cf-epkt-x">
                        <span className="cf-packet" />
                    </span>
                </span>
            </span>
        </div>
    );
}

// Narrow labels sit beside vertical connectors, so each carries a small direction glyph.
function Direction({ back, kind, anim }: { back?: boolean; kind: Kind; anim: AnimProps }) {
    return (
        <svg
            className="cf-direction"
            data-kind={kind}
            viewBox="0 0 10 14"
            aria-hidden
            {...anim.attrs}
            style={anim.style as CSSProperties}
        >
            <path d={back ? "M5 0L0 6H3.6V14H6.4V6H10Z" : "M5 14L0 8H3.6V0H6.4V8H10Z"} fill="currentColor" />
        </svg>
    );
}

function Label({
    title,
    schedule,
    step,
    direction,
    back,
    className = "",
    style,
}: {
    title: string;
    schedule: FlowSchedule;
    step: Step;
    direction?: boolean;
    back?: boolean;
    className?: string;
    style?: CSSProperties;
}) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const textAnim = stepAnim(schedule, step.pills.map(p => p.n));
    return (
        <span className={`cf-label ${className}`.trim()} style={style}>
            {direction && (
                <>
                    <Direction back={back} kind={step.kind} anim={textAnim} />
                    {"\u2060"}
                </>
            )}
            {step.pills.map((pill, idx) => {
                const pillAnim = stepAnim(schedule, [pill.n]);
                return (
                    <Fragment key={pill.n}>
                        <b
                            className={idx < step.pills.length - 1 ? "cf-step is-paired" : "cf-step"}
                            data-kind={pill.kind}
                            {...(editing ? { "data-edit-sync": `${title}::pill:${pill.n}` } : {})}
                            {...pillAnim.attrs}
                            style={pillAnim.style as CSSProperties}
                        >
                            {pill.n}
                        </b>
                        {"\u2060"}
                    </Fragment>
                );
            })}
            <span
                className="cf-label-text"
                {...(editing ? { "data-edit-sync": `${title}::step:${step.id}` } : {})}
                {...textAnim.attrs}
                style={textAnim.style as CSSProperties}
            >
                {step.text}
            </span>
        </span>
    );
}

function Rings({ rings, role }: { rings: AnimProps[]; role: string }) {
    return rings.map((ring, idx) => (
        <span
            key={idx}
            className="cf-anim-only cf-ring"
            data-role={role}
            aria-hidden
            {...ring.attrs}
            style={ring.style as CSSProperties}
        />
    ));
}

function Box({
    title,
    schedule,
    nodeKey,
    node,
    role,
    className = "",
    style,
}: {
    title: string;
    schedule: FlowSchedule;
    nodeKey: string;
    node: Node;
    role: string;
    className?: string;
    style?: CSSProperties;
}) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const kind = node.cache ? "cache" : "app";
    const rings = arrivalRingsFor(schedule, nodeKey);
    const endRing = endRingFor(schedule, nodeKey);
    const waitBar = waitBarFor(schedule, nodeKey);
    const ringRole = node.cache ? "cache" : role;

    return (
        <div
            className={`cf-node ${node.added ? "is-added" : ""} ${className}`.trim()}
            data-role={role}
            data-kind={kind}
            {...(editing && !node.note ? { "data-edit-sync": `${title}::node:${nodeKey}` } : {})}
            style={style}
        >
            {editing && node.note ? (
                <span data-edit-sync={`${title}::node:${nodeKey}`}>{node.label}</span>
            ) : (
                node.label
            )}
            {node.note && (
                <small {...(editing ? { "data-edit-sync": `${title}::node-note:${nodeKey}` } : {})}>
                    {node.note}
                </small>
            )}
            <Rings rings={rings} role={ringRole} />
            {endRing && (
                <span
                    className="cf-anim-only cf-end-ring"
                    aria-hidden
                    {...endRing.attrs}
                    style={endRing.style as CSSProperties}
                />
            )}
            {waitBar && (
                <span
                    className="cf-anim-only cf-wait-bar"
                    aria-hidden
                    {...waitBar.attrs}
                    style={waitBar.style as CSSProperties}
                />
            )}
        </div>
    );
}

/* Wide: one box per system side by side, two-way arrows between them ---------------------- */

function Across({ flow, schedule }: { flow: Flow; schedule: FlowSchedule }) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const { title, systems, links, preload } = flow;
    const cached = systems.some(system => system.cache);
    const column = (index: number) => 2 * index + 1;
    return (
        <div
            className="cf-across"
            style={{
                gridTemplateColumns: `repeat(${systems.length - 1}, minmax(0, var(--cf-system)) minmax(0, var(--cf-gutter))) minmax(0, var(--cf-system))`,
                gridTemplateRows: cached ? "auto var(--cf-node) minmax(var(--cf-check), auto) var(--cf-node) auto" : "auto var(--cf-node) auto",
            }}
        >
            {systems.map((system, index) => {
                const role = roleOf(system.name);
                const boxRings = arrivalRingsFor(schedule, `box:${index}`);
                const checkStep = system.check?.[0];
                const checkAnim = checkStep ? stepAnim(schedule, [checkStep.id], true) : null;
                return (
                    <Fragment key={index}>
                        <div className="cf-frame" data-role={role} style={{ gridColumn: column(index), gridRow: system.cache ? "1 / 5" : "1 / 3" }}>
                            <Rings rings={boxRings} role={role} />
                        </div>
                        <div
                            className="cf-system"
                            data-role={role}
                            {...(editing ? { "data-edit-sync": `${title}::system:${index}` } : {})}
                            style={{ gridColumn: column(index), gridRow: 1 }}
                        >
                            {system.name}
                        </div>
                        <Box title={title} schedule={schedule} nodeKey={`app:${index}`} node={system.app} role={role} style={{ gridColumn: column(index), gridRow: 2 }} />
                        {system.cache && checkAnim && (
                            <>
                                <div className="cf-check" style={{ gridColumn: column(index), gridRow: 3 }}>
                                    <AnimatedCheckArrow axis="y" kind={system.checkKind ?? "every"} anim={checkAnim} />
                                    <span className="cf-check-steps">
                                        {system.check?.map(step => (
                                            <Label key={step.id} title={title} schedule={schedule} step={step} />
                                        ))}
                                    </span>
                                </div>
                                <Box title={title} schedule={schedule} nodeKey={`cache:${index}`} node={system.cache} role={role} style={{ gridColumn: column(index), gridRow: 4 }} />
                            </>
                        )}
                    </Fragment>
                );
            })}
            {links.map(([upper, lower], index) => {
                const upperAnim = stepAnim(schedule, upper.pills.map(p => p.n));
                const lowerAnim = stepAnim(schedule, lower.pills.map(p => p.n));
                return (
                    <Fragment key={index}>
                        <Label
                            title={title}
                            schedule={schedule}
                            step={upper}
                            className={`is-above ${upper.back && !upper.alignLeft ? "is-right" : "is-left"}`}
                            style={{ gridColumn: column(index) + 1, gridRow: 1 }}
                        />
                        <div className="cf-pair" style={{ gridColumn: column(index) + 1, gridRow: 2 }}>
                            <div className="cf-link-slot" data-left={upper.leftEdge} data-right={upper.rightEdge}>
                                <AnimatedStraightArrow
                                    axis="x"
                                    start={upper.back}
                                    end={!upper.back}
                                    kind={upper.kind}
                                    dir={upper.back ? "left" : "right"}
                                    anim={upperAnim}
                                    isSharedReturn={upper.pills.length > 1}
                                />
                            </div>
                            <div className="cf-link-slot" data-left={lower.leftEdge} data-right={lower.rightEdge}>
                                <AnimatedStraightArrow
                                    axis="x"
                                    start={lower.back}
                                    end={!lower.back}
                                    kind={lower.kind}
                                    dir={lower.back ? "left" : "right"}
                                    anim={lowerAnim}
                                    isSharedReturn={lower.pills.length > 1}
                                />
                            </div>
                        </div>
                        <Label
                            title={title}
                            schedule={schedule}
                            step={lower}
                            className={`is-below ${lower.back && !lower.alignLeft ? "is-right" : "is-left"}`}
                            style={{ gridColumn: column(index) + 1, gridRow: 3 }}
                        />
                    </Fragment>
                );
            })}
            {preload && (
                <>
                    <div className="cf-pair is-preload" style={{ gridColumn: column(preload.after) + 1, gridRow: 4 }}>
                        <div className="cf-link-slot" data-left={preload.request.leftEdge} data-right={preload.request.rightEdge}>
                            <AnimatedStraightArrow
                                axis="x"
                                start={preload.request.back}
                                end={!preload.request.back}
                                kind={preload.request.kind}
                                dir={preload.request.back ? "left" : "right"}
                                anim={stepAnim(schedule, preload.request.pills.map(p => p.n))}
                            />
                        </div>
                    </div>
                    <Label
                        title={title}
                        schedule={schedule}
                        step={preload.request}
                        className={`is-below is-preload ${preload.request.back && !preload.request.alignLeft ? "is-right" : "is-left"}`}
                        style={{ gridColumn: column(preload.after) + 1, gridRow: 5 }}
                    />
                </>
            )}
        </div>
    );
}

/* Narrow: the same diagram turned top to bottom ------------------------------------------- */

function Down({ flow, schedule }: { flow: Flow; schedule: FlowSchedule }) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const { title, systems, links, preload } = flow;
    const cached = systems.some(system => system.cache);

    const rowTracks: string[] = [];
    const headRow: number[] = [];
    const nodeRow: number[] = [];
    const checkRow: (number | undefined)[] = [];
    const gutterRow: number[] = [];

    systems.forEach((system, index) => {
        headRow.push(rowTracks.length + 1);
        rowTracks.push("auto");
        nodeRow.push(rowTracks.length + 1);
        rowTracks.push("var(--cf-node)");
        if (system.check) {
            checkRow.push(rowTracks.length + 1);
            rowTracks.push("auto");
        } else {
            checkRow.push(undefined);
        }
        if (index < systems.length - 1) {
            gutterRow.push(rowTracks.length + 1);
            rowTracks.push("minmax(var(--cf-gap), auto)");
        }
    });

    return (
        <div
            className={cached ? "cf-down is-cached" : "cf-down"}
            style={{
                gridTemplateColumns: cached
                    ? "var(--cf-rail-w) minmax(0, 6fr) 2.25rem minmax(0, 5fr)"
                    : "var(--cf-rail-w) minmax(0, 1fr)",
                gridTemplateRows: rowTracks.join(" "),
            }}
        >
            {systems.map((system, index) => {
                const role = roleOf(system.name);
                const crossedCheck = preload !== undefined && preload.after === index;
                const boxRings = arrivalRingsFor(schedule, `box:${index}`);
                const checkStep = system.check?.[0];
                const checkAnim = checkStep ? stepAnim(schedule, [checkStep.id], true) : null;
                return (
                    <Fragment key={index}>
                        <div
                            className="cf-frame"
                            data-role={role}
                            style={{ gridColumn: "2 / -1", gridRow: `${headRow[index]} / span ${system.check ? 3 : 2}` }}
                        >
                            <Rings rings={boxRings} role={role} />
                        </div>
                        <div
                            className="cf-system"
                            data-role={role}
                            {...(editing ? { "data-edit-sync": `${title}::system:${index}` } : {})}
                            style={{ gridColumn: "2 / -1", gridRow: headRow[index] }}
                        >
                            {system.name}
                        </div>
                        <Box
                            title={title}
                            schedule={schedule}
                            nodeKey={`app:${index}`}
                            node={system.app}
                            role={role}
                            className={system.cache ? "is-app is-split" : "is-app"}
                            style={{ gridColumn: system.cache ? 2 : "2 / -1", gridRow: nodeRow[index] }}
                        />
                        {system.cache && checkAnim && (
                            <>
                                <div className="cf-check" style={{ gridColumn: 3, gridRow: nodeRow[index] }}>
                                    <AnimatedCheckArrow axis="x" kind={system.checkKind ?? "every"} anim={checkAnim} />
                                </div>
                                <Box
                                    title={title}
                                    schedule={schedule}
                                    nodeKey={`cache:${index}`}
                                    node={system.cache}
                                    role={role}
                                    className="is-cache"
                                    style={{ gridColumn: 4, gridRow: nodeRow[index] }}
                                />
                            </>
                        )}
                        {system.check && checkRow[index] !== undefined && (
                            <div
                                className={crossedCheck ? "cf-check-steps is-crossed" : "cf-check-steps"}
                                style={{ gridColumn: "2 / -1", gridRow: checkRow[index] }}
                            >
                                {system.check.map(step => (
                                    <Label key={step.id} title={title} schedule={schedule} step={step} />
                                ))}
                            </div>
                        )}
                    </Fragment>
                );
            })}
            {links.map(([upper, lower], index) => {
                const crossing = preload?.after === index ? preload.request : undefined;
                const span = `${nodeRow[index]} / ${nodeRow[index + 1] + 1}`;
                const upperAnim = stepAnim(schedule, upper.pills.map(p => p.n));
                const lowerAnim = stepAnim(schedule, lower.pills.map(p => p.n));
                return (
                    <Fragment key={index}>
                        <div
                            className={crossing ? "cf-labels is-crossed" : "cf-labels"}
                            style={{ gridColumn: "2 / -1", gridRow: gutterRow[index] }}
                        >
                            <Label title={title} schedule={schedule} step={upper} direction back={upper.back} />
                            <Label title={title} schedule={schedule} step={lower} direction back={lower.back} />
                            {crossing && <Label title={title} schedule={schedule} step={crossing} direction back={crossing.back} className="is-preload" />}
                        </div>
                        <ElbowArrow link={upper} track="inner" anim={upperAnim} style={{ gridColumn: 1, gridRow: span }} />
                        <ElbowArrow link={lower} track="outer" anim={lowerAnim} style={{ gridColumn: 1, gridRow: span }} />
                        {crossing && (
                            <div
                                className="cf-preload-rail"
                                style={{ gridColumn: 4, gridRow: `${(checkRow[index] ?? gutterRow[index])} / ${nodeRow[index + 1]}` }}
                            >
                                <AnimatedStraightArrow
                                    axis="y"
                                    start={crossing.back}
                                    end={!crossing.back}
                                    kind={crossing.kind}
                                    dir={crossing.back ? "up" : "down"}
                                    anim={stepAnim(schedule, crossing.pills.map(p => p.n))}
                                />
                            </div>
                        )}
                    </Fragment>
                );
            })}
        </div>
    );
}

function FlowChart({ flow }: { flow: Flow }) {
    const schedule = FLOW_SCHEDULES[flow.id];
    const usedKinds = new Set<Kind>();
    flow.links.flat().forEach(link => {
        usedKinds.add(link.kind);
        link.pills.forEach(p => usedKinds.add(p.kind));
    });
    if (flow.preload) {
        usedKinds.add(flow.preload.request.kind);
        flow.preload.request.pills.forEach(p => usedKinds.add(p.kind));
    }
    flow.systems.forEach(sys => {
        if (sys.checkKind) usedKinds.add(sys.checkKind);
        sys.check?.forEach(step => {
            usedKinds.add(step.kind);
            step.pills.forEach(p => usedKinds.add(p.kind));
        });
    });

    const kinds = LEGEND.filter(([kind]) => usedKinds.has(kind));
    const added = flow.systems.flatMap(sys => [sys.app, ...(sys.cache ? [sys.cache] : [])]).filter(node => node.added);

    const restVars: Record<string, string> = {};
    schedule.runs.forEach((run, idx) => {
        restVars[`--cf-rest-${idx}`] = `${run.holdEndMs}ms`;
    });

    return (
        <div
            data-ink={inkKey(flow.title)}
            className="cf-flow"
            data-systems={flow.systems.length}
            role="img"
            aria-label={flow.summary}
            style={restVars as CSSProperties}
        >
            <FlowAnimator runDurations={schedule.runs.map(r => r.totalMs)} startDelayMs={START_DELAY_MS} />
            <div className="cf-body" style={{ "--cf-systems": flow.systems.length } as CSSProperties}>
                <div className="rf-chart-head">
                    <span className="rf-chart-title">{flow.title}</span>
                    {(kinds.length > 1 || added.length > 0) && (
                        <div className="rf-legend" aria-hidden>
                            {kinds.map(([kind, label]) => (
                                <span key={kind} data-legend-kind={kind} {...legendDimAttrs(schedule, kind)}>
                                    <svg className="cf-swatch" data-kind={kind} aria-hidden>
                                        <SwatchLine kind={kind} />
                                    </svg>
                                    {label}
                                </span>
                            ))}
                            {added.length > 0 && (
                                <span data-legend-kind="added" {...legendDimAttrs(schedule, "added")}>
                                    <i className={added.every(node => node.cache) ? "rf-swatch is-ink is-cache" : "rf-swatch is-ink"} />
                                    New in this phase
                                </span>
                            )}
                        </div>
                    )}
                </div>
                <Across flow={flow} schedule={schedule} />
                <Down flow={flow} schedule={schedule} />
            </div>
        </div>
    );
}

export const InitialFlowChart = () => <FlowChart flow={INITIAL} />;
export const RuntimeFlowChart = () => <FlowChart flow={RUNTIME} />;
export const PreloadFlowChart = () => <FlowChart flow={PRELOAD} />;
