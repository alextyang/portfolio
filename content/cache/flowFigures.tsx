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
   with straight vertical connectors between full-width system boxes.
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
    scenarios?: Record<string, string>;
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
    scenarios: { miss: "Not in the cache", hit: "Found in the cache" },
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
    scenarios: { hit: "Found in browser cache", "droplet-hit": "Found in droplet cache", miss: "Not in either cache" },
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
const HALF = 7;
const MID = 8;

function strokeProps(kind: Kind) {
    return {
        stroke: "currentColor",
        strokeWidth: kind === "hit" ? 4 : kind === "preload" ? 1.75 : 2.5,
        strokeDasharray: kind === "miss" ? "7 5" : undefined,
    };
}

function SwatchLine({ kind }: { kind: Kind }) {
    const offsets = kind === "preload" ? [-2.5, 2.5] : [0];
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
    const headHalf = kind === "hit" ? 7.5 : HALF;
    const inset = kind === "preload" ? headLen - 3 : headLen - 1;
    const from = start ? inset : 0;
    const to = end ? inset : 0;
    const offsets = kind === "preload" ? [-2.5, 2.5] : [0];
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

// Straight connector with a travelling packet behind the step pills.
function AnimatedStraightArrow({
    axis,
    start,
    end,
    kind,
    dir,
    anim,
    isSharedReturn,
    title, schedule, step,
}: {
    axis: "x" | "y";
    start?: boolean;
    end?: boolean;
    kind: Kind;
    dir: "right" | "left" | "up" | "down";
    anim: AnimProps;
    isSharedReturn?: boolean;
    title: string; schedule: FlowSchedule; step: Step;
}) {
    return (
        <span
            className={`cf-arrow-wrap is-${axis}${isSharedReturn ? " is-return" : ""}`}
            data-kind={kind}
            data-dir={dir}
            {...anim.attrs}
            style={anim.style as CSSProperties}
        >
            <RestArrow title={title} schedule={schedule} step={step} axis={axis} start={start} end={end} />
            <span className="cf-anim-only cf-packet-track" aria-hidden>
                <span className="cf-packet-move">
                    <span className="cf-packet" />
                </span>
            </span>
        </span>
    );
}

// Double-headed check connector: outward packet to cache, cache rings,
// coloured packet returns back, plus optional green save dip on Phase 1 miss.
function AnimatedCheckArrow({
    axis,
    kind,
    anim,
    title, schedule, steps,
}: {
    axis: "x" | "y";
    kind: Kind;
    anim: AnimProps;
    title: string; schedule: FlowSchedule; steps: Step[];
}) {
    const hasSave = Object.keys(anim.attrs).some(k => k.startsWith("data-save-"));
    return (
        <span
            className={`cf-arrow-wrap cf-check-arrow is-${axis}`}
            data-kind={kind}
            {...anim.attrs}
            style={anim.style as CSSProperties}
        >
            <CheckTrack title={title} schedule={schedule} steps={steps} axis={axis} kind={kind} />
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

// Pills occupy real gaps in the resting SVG shafts; no painted cover is needed in print.
function Pills({ title, schedule, step, axis }: { title: string; schedule: FlowSchedule; step: Step; axis: "x" | "y" }) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    return <span className="cf-pills">{step.pills.map((pill, index) => {
        const anim = stepAnim(schedule, [pill.n]);
        return <Fragment key={pill.n}><b className="cf-step" data-flow-step={pill.n} data-kind={pill.kind} {...anim.attrs} style={anim.style as CSSProperties}>
            {editing ? <span data-edit-sync={`${title}::pill:${pill.n}`}>{pill.n}</span> : pill.n}
        </b>{index < step.pills.length - 1 && <span className="cf-pill-bridge"><Arrow axis={axis} kind={step.kind} className="cf-base-arrow" /></span>}</Fragment>;
    })}</span>;
}

function Label({ title, schedule, step, className = "", style }: {
    title: string; schedule: FlowSchedule; step: Step; className?: string; style?: CSSProperties;
}) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const anim = stepAnim(schedule, step.pills.map(p => p.n));
    return <span className={`cf-label ${className}`.trim()} style={style}>
        <span className="cf-label-text" data-flow-step={step.pills.map(p => p.n).join(",")} {...anim.attrs} style={anim.style as CSSProperties}>
            {editing ? <span data-edit-sync={`${title}::step:${step.id}`}>{step.text}</span> : step.text}
        </span>
    </span>;
}

function RestSegment({ axis, kind, start, end }: {
    axis: "x" | "y"; kind: Kind; start?: boolean; end?: boolean;
}) {
    return <span className="cf-rest-segment">
        <Arrow axis={axis} kind={kind} start={start} end={end} className="cf-base-arrow" />
    </span>;
}

function RestArrow({ title, schedule, step, axis, start, end }: {
    title: string; schedule: FlowSchedule; step: Step; axis: "x" | "y"; start?: boolean; end?: boolean;
}) {
    return <span className="cf-rest-track">
        <RestSegment axis={axis} kind={step.kind} start={start} />
        <Pills title={title} schedule={schedule} step={step} axis={axis} />
        <RestSegment axis={axis} kind={step.kind} end={end} />
    </span>;
}

// Check labels and pills share the same shaft in both layouts.
function CheckTrack({ title, schedule, steps, axis, kind }: {
    title: string; schedule: FlowSchedule; steps: Step[]; axis: "x" | "y"; kind: Kind;
}) {
    return <span className="cf-rest-track">
        <RestSegment axis={axis} kind={kind} start />
        {steps.map((step, index) => <Fragment key={step.id}>
            <span className="cf-check-step">
                <Pills title={title} schedule={schedule} step={step} axis={axis} />
                <Label title={title} schedule={schedule} step={step} />
            </span>
            <RestSegment axis={axis} kind={kind} end={index === steps.length - 1} />
        </Fragment>)}
    </span>;
}

function Connector({ title, schedule, link, axis, className = "" }: {
    title: string; schedule: FlowSchedule; link: Link; axis: "x" | "y"; className?: string;
}) {
    return <div className={`cf-connector ${className}`} data-back={link.back ? "true" : "false"}
        data-pills={link.pills.length} data-start={link.back ? link.rightEdge : link.leftEdge}>
        <AnimatedStraightArrow axis={axis} start={link.back} end={!link.back} kind={link.kind}
            dir={axis === "x" ? (link.back ? "left" : "right") : (link.back ? "up" : "down")}
            anim={stepAnim(schedule, link.pills.map(p => p.n))} isSharedReturn={link.pills.length > 1}
            title={title} schedule={schedule} step={link} />
        <Label title={title} schedule={schedule} step={link} />
    </div>;
}

function Check({ title, schedule, system }: { title: string; schedule: FlowSchedule; system: System }) {
    const steps = system.check!;
    return <div className="cf-check" data-count={steps.length}>
        <AnimatedCheckArrow axis="y" kind={system.checkKind ?? "every"}
            anim={stepAnim(schedule, [steps[0].id], true)} title={title} schedule={schedule} steps={steps} />
    </div>;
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
            data-flow-target={nodeKey}
            className={`cf-node ${node.added ? "is-added" : ""} ${className}`.trim()}
            data-role={role}
            data-kind={kind}
            style={style}
        >
            {editing ? (
                <span data-edit-sync={`${title}::node:${nodeKey}`}>{node.label}</span>
            ) : (
                node.label
            )}
            {node.note && (
                <small>
                    {editing ? <span data-edit-sync={`${title}::node-note:${nodeKey}`}>{node.note}</span> : node.note}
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

/* Both layouts use the same system rows and straight connectors. */
function Across({ flow, schedule }: { flow: Flow; schedule: FlowSchedule }) {
    const { title, systems, links, preload } = flow;
    const column = (index: number) => 2 * index + 1;
    return <div className="cf-across" style={{
        gridTemplateColumns: `repeat(${systems.length - 1}, minmax(0, var(--cf-system)) minmax(0, var(--cf-gutter))) minmax(0, var(--cf-system))`,
        gridTemplateRows: systems.some(system => system.cache) ? "auto var(--cf-node) var(--cf-check) var(--cf-node) minmax(var(--cf-pad), auto)" : "auto var(--cf-node) minmax(var(--cf-pad), auto)",
    }}>
        {systems.map((system, index) => <SystemRows key={index} title={title} schedule={schedule} system={system} index={index} column={column(index)} row={1} />)}
        {links.map((pair, index) => <div key={index} className="cf-pair" style={{ gridColumn: column(index) + 1, gridRow: "2 / -1" }}>
            {pair.map((link, side) => <div key={link.id} className="cf-link-slot" data-left={link.leftEdge} data-right={link.rightEdge}>
                <Connector title={title} schedule={schedule} link={link} axis="x" className={side === 0 ? "is-upper" : "is-lower"} />
            </div>)}
        </div>)}
        {preload && <div className="cf-pair is-preload" style={{ gridColumn: column(preload.after) + 1, gridRow: "4 / -1" }}>
            <div className="cf-link-slot" data-left={preload.request.leftEdge} data-right={preload.request.rightEdge}>
                <Connector title={title} schedule={schedule} link={preload.request} axis="x" className="is-lower" />
            </div>
        </div>}
    </div>;
}

function SystemRows({ title, schedule, system, index, column, row, crossed = false }: {
    title: string; schedule: FlowSchedule; system: System; index: number; column: number; row: number; crossed?: boolean;
}) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const role = roleOf(system.name);
    return <Fragment>
        <div className="cf-frame" data-flow-target={`box:${index}`} data-role={role} style={{ gridColumn: column, gridRow: `${row} / span ${system.cache ? 4 : 2}` }}>
            <Rings rings={arrivalRingsFor(schedule, `box:${index}`)} role={role} />
        </div>
        <div className="cf-system" data-role={role} style={{ gridColumn: column, gridRow: row }}>
            {editing ? <span data-edit-sync={`${title}::system:${index}`}>{system.name}</span> : system.name}
        </div>
        <Box title={title} schedule={schedule} nodeKey={`app:${index}`} node={system.app} role={role}
            className={crossed ? "is-crossed" : ""} style={{ gridColumn: column, gridRow: row + 1 }} />
        {system.cache && <Fragment>
            <div className={crossed ? "cf-check-slot is-crossed" : "cf-check-slot"} style={{ gridColumn: column, gridRow: row + 2 }}>
                <Check title={title} schedule={schedule} system={system} />
            </div>
            <Box title={title} schedule={schedule} nodeKey={`cache:${index}`} node={system.cache} role={role}
                style={{ gridColumn: column, gridRow: row + 3 }} />
        </Fragment>}
    </Fragment>;
}

function Down({ flow, schedule }: { flow: Flow; schedule: FlowSchedule }) {
    const { title, systems, links, preload } = flow;
    const tracks: string[] = [];
    const rows: number[] = [];
    const gutters: number[] = [];
    systems.forEach((system, index) => {
        rows.push(tracks.length + 1);
        tracks.push("auto", "minmax(var(--cf-node), auto)");
        if (system.cache) tracks.push(system.check!.length > 1 ? "var(--cf-check-double)" : "var(--cf-check)", "minmax(var(--cf-node), auto)");
        tracks.push("var(--cf-pad)");
        if (index < systems.length - 1) {
            gutters.push(tracks.length + 1);
            tracks.push(preload?.after === index ? "var(--cf-cross-gap)" : "var(--cf-gap)");
        }
    });
    return <div className="cf-down" style={{ gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: tracks.join(" ") }}>
        {systems.map((system, index) => <Fragment key={index}>
            <SystemRows title={title} schedule={schedule} system={system} index={index} column={1} row={rows[index]}
                crossed={preload !== undefined && index === preload.after + 1} />
            {links[index] && [...links[index]].sort((a, b) => Number(Boolean(a.back)) - Number(Boolean(b.back))).map((link, side) => <Fragment key={link.id}>
                <div className={preload?.after === index ? "cf-gap is-crossed" : "cf-gap"} style={{ gridColumn: 1, gridRow: gutters[index] }}>
                    <Connector title={title} schedule={schedule} link={link} axis="y" className={link.back ? "is-reply" : "is-request"} />
                </div>
                {side === 0 && preload?.after === index && <div className="cf-preload-rail" style={{ gridColumn: 1, gridRow: `${rows[preload.after] + 4} / ${rows[preload.after + 1] + 3}` }}>
                    <Connector title={title} schedule={schedule} link={preload.request} axis="y" className="is-crossing" />
                </div>}
            </Fragment>)}
        </Fragment>)}
    </div>;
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
            data-flow={flow.id}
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
                {flow.scenarios && <div className="cf-scenarios">
                    {schedule.runs.map((run, index) => <span className="cf-scenario" key={run.id}
                        {...{ [`data-r${index}`]: run.endRing.outcome }}
                        style={{ "--cf-duration": `${run.totalMs}ms`, "--cf-scenario-color": `var(--chart-${run.endRing.outcome === "hit" ? "good" : "before"})` } as CSSProperties}>
                        <span className="cf-scenario-track" aria-hidden><i /></span>
                        <span className="cf-scenario-name" data-flow-name={flow.scenarios![run.id]}>
                            {process.env.NEXT_PUBLIC_EDIT === "1"
                                ? <span data-edit-sync={`${flow.title}::scenario:${run.id}`}>{flow.scenarios![run.id]}</span>
                                : <span>{flow.scenarios![run.id]}</span>}
                        </span>
                    </span>)}
                </div>}
                <Across flow={flow} schedule={schedule} />
                <Down flow={flow} schedule={schedule} />
            </div>
        </div>
    );
}

export const InitialFlowChart = () => <FlowChart flow={INITIAL} />;
export const RuntimeFlowChart = () => <FlowChart flow={RUNTIME} />;
export const PreloadFlowChart = () => <FlowChart flow={PRELOAD} />;
