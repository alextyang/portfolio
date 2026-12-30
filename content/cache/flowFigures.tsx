import { inkKey } from "@/components/print/inkKey";
import { Fragment, type CSSProperties } from "react";

/* Request-flow diagrams for the cache case study: one box per system side by side,
   two-way arrows between them, caches under their apps, and inline SVG only for the
   connectors so the print mirror sets all box/label type with the page fonts.
   Wide containers read left to right; narrow ones turn the diagram top to bottom
   with system names at the box's left padding and request rails to the left. */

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
function Arrow({ axis, start, end, kind }: { axis: "x" | "y"; start?: boolean; end?: boolean; kind: Kind }) {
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
        <svg className={`cf-arrow is-${axis}`} data-kind={kind} aria-hidden>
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

// Narrow left-rail U-connector: runs vertically in the 36px left rail and turns right
// into either the outer box edge (x=33) or the inner node edge (x=47) at fixed offsets
// within the 56px node rows, so no arrow ever crosses a system name or another arrow.
// The SVG's own CSS width covers RAIL_W + DOWN_PAD so the print mirror never clips it.
const RAIL_W = 36;
const DOWN_PAD = 14;
const DOWN_GAP = 3;

function ElbowArrow({ link, track, style }: { link: Link; track: "inner" | "outer"; style: CSSProperties }) {
    const x = track === "outer" ? 8 : 20;
    const topY = track === "outer" ? 35 : 46;
    const botFromBottom = track === "outer" ? 35 : 46;
    const topEnd = (link.leftEdge === "node" ? RAIL_W + DOWN_PAD : RAIL_W) - DOWN_GAP;
    const botEnd = (link.rightEdge === "node" ? RAIL_W + DOWN_PAD : RAIL_W) - DOWN_GAP;
    const headLen = link.kind === "hit" ? 10 : 9;
    const headHalf = link.kind === "hit" ? 5 : 4.5;
    const props = strokeProps(link.kind);
    const topLineEnd = link.back ? topEnd - (headLen - 1) : topEnd;
    const botLineEnd = !link.back ? botEnd - (headLen - 1) : botEnd;

    return (
        <svg className="cf-elbow" data-kind={link.kind} style={style} aria-hidden>
            {/* Top horizontal leg */}
            <line x1={x} y1={topY} x2={topLineEnd} y2={topY} strokeLinecap="square" {...props} />
            {/* Vertical spine in the left rail */}
            <line x1={x} y1={topY + botFromBottom} x2={x} y2="100%" transform={`translate(0 ${-botFromBottom})`} strokeLinecap="square" {...props} />
            {/* Bottom horizontal leg pinned to the lower node row */}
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

// Narrow labels sit beside vertical connectors, so each carries a small direction glyph.
function Direction({ back, kind }: { back?: boolean; kind: Kind }) {
    return (
        <svg className="cf-direction" data-kind={kind} viewBox="0 0 10 14" aria-hidden>
            <path d={back ? "M5 0L0 6H3.6V14H6.4V6H10Z" : "M5 14L0 8H3.6V0H6.4V8H10Z"} fill="currentColor" />
        </svg>
    );
}

function Label({
    title,
    step,
    direction,
    back,
    className = "",
    style,
}: {
    title: string;
    step: Step;
    direction?: boolean;
    back?: boolean;
    className?: string;
    style?: CSSProperties;
}) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    return (
        <span className={`cf-label ${className}`.trim()} style={style}>
            {direction && (
                <>
                    <Direction back={back} kind={step.kind} />
                    {"\u2060"}
                </>
            )}
            {step.pills.map((pill, idx) => (
                <Fragment key={pill.n}>
                    <b
                        className={idx < step.pills.length - 1 ? "cf-step is-paired" : "cf-step"}
                        data-kind={pill.kind}
                        {...(editing ? { "data-edit-sync": `${title}::pill:${pill.n}` } : {})}
                    >
                        {pill.n}
                    </b>
                    {"\u2060"}
                </Fragment>
            ))}
            <span className="cf-label-text" {...(editing ? { "data-edit-sync": `${title}::step:${step.id}` } : {})}>
                {step.text}
            </span>
        </span>
    );
}

function Box({
    title,
    nodeKey,
    node,
    role,
    className = "",
    style,
}: {
    title: string;
    nodeKey: string;
    node: Node;
    role: string;
    className?: string;
    style?: CSSProperties;
}) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const kind = node.cache ? "cache" : "app";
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
        </div>
    );
}

/* Wide: one box per system side by side, two-way arrows between them ---------------------- */

function Across({ flow }: { flow: Flow }) {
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
                return (
                    <Fragment key={index}>
                        <div className="cf-frame" data-role={role} style={{ gridColumn: column(index), gridRow: system.cache ? "1 / 5" : "1 / 3" }} />
                        <div
                            className="cf-system"
                            data-role={role}
                            {...(editing ? { "data-edit-sync": `${title}::system:${index}` } : {})}
                            style={{ gridColumn: column(index), gridRow: 1 }}
                        >
                            {system.name}
                        </div>
                        <Box title={title} nodeKey={`app:${index}`} node={system.app} role={role} style={{ gridColumn: column(index), gridRow: 2 }} />
                        {system.cache && (
                            <>
                                <div className="cf-check" style={{ gridColumn: column(index), gridRow: 3 }}>
                                    <Arrow axis="y" start end kind={system.checkKind ?? "every"} />
                                    <span className="cf-check-steps">
                                        {system.check?.map(step => (
                                            <Label key={step.id} title={title} step={step} />
                                        ))}
                                    </span>
                                </div>
                                <Box title={title} nodeKey={`cache:${index}`} node={system.cache} role={role} style={{ gridColumn: column(index), gridRow: 4 }} />
                            </>
                        )}
                    </Fragment>
                );
            })}
            {links.map(([upper, lower], index) => (
                <Fragment key={index}>
                    <Label
                        title={title}
                        step={upper}
                        className={`is-above ${upper.back && !upper.alignLeft ? "is-right" : "is-left"}`}
                        style={{ gridColumn: column(index) + 1, gridRow: 1 }}
                    />
                    <div className="cf-pair" style={{ gridColumn: column(index) + 1, gridRow: 2 }}>
                        <div className="cf-link-slot" data-left={upper.leftEdge} data-right={upper.rightEdge}>
                            <Arrow axis="x" start={upper.back} end={!upper.back} kind={upper.kind} />
                        </div>
                        <div className="cf-link-slot" data-left={lower.leftEdge} data-right={lower.rightEdge}>
                            <Arrow axis="x" start={lower.back} end={!lower.back} kind={lower.kind} />
                        </div>
                    </div>
                    <Label
                        title={title}
                        step={lower}
                        className={`is-below ${lower.back && !lower.alignLeft ? "is-right" : "is-left"}`}
                        style={{ gridColumn: column(index) + 1, gridRow: 3 }}
                    />
                </Fragment>
            ))}
            {preload && (
                <>
                    <div className="cf-pair is-preload" style={{ gridColumn: column(preload.after) + 1, gridRow: 4 }}>
                        <div className="cf-link-slot" data-left={preload.request.leftEdge} data-right={preload.request.rightEdge}>
                            <Arrow axis="x" start={preload.request.back} end={!preload.request.back} kind={preload.request.kind} />
                        </div>
                    </div>
                    <Label
                        title={title}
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

function Down({ flow }: { flow: Flow }) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const { title, systems, links, preload } = flow;
    const cached = systems.some(system => system.cache);

    // Build explicit row indices: each system gets a heading row, a fixed-height node row,
    // an optional check-label row inside the frame, and a gutter row before the next system.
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
                return (
                    <Fragment key={index}>
                        <div
                            className="cf-frame"
                            data-role={role}
                            style={{ gridColumn: "2 / -1", gridRow: `${headRow[index]} / span ${system.check ? 3 : 2}` }}
                        />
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
                            nodeKey={`app:${index}`}
                            node={system.app}
                            role={role}
                            className={system.cache ? "is-app is-split" : "is-app"}
                            style={{ gridColumn: system.cache ? 2 : "2 / -1", gridRow: nodeRow[index] }}
                        />
                        {system.cache && (
                            <>
                                <div className="cf-check" style={{ gridColumn: 3, gridRow: nodeRow[index] }}>
                                    <Arrow axis="x" start end kind={system.checkKind ?? "every"} />
                                </div>
                                <Box
                                    title={title}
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
                                    <Label key={step.id} title={title} step={step} />
                                ))}
                            </div>
                        )}
                    </Fragment>
                );
            })}
            {links.map(([upper, lower], index) => {
                const crossing = preload?.after === index ? preload.request : undefined;
                const span = `${nodeRow[index]} / ${nodeRow[index + 1] + 1}`;
                return (
                    <Fragment key={index}>
                        <div
                            className={crossing ? "cf-labels is-crossed" : "cf-labels"}
                            style={{ gridColumn: "2 / -1", gridRow: gutterRow[index] }}
                        >
                            <Label title={title} step={upper} direction back={upper.back} />
                            <Label title={title} step={lower} direction back={lower.back} />
                            {crossing && <Label title={title} step={crossing} direction back={crossing.back} className="is-preload" />}
                        </div>
                        <ElbowArrow link={upper} track="inner" style={{ gridColumn: 1, gridRow: span }} />
                        <ElbowArrow link={lower} track="outer" style={{ gridColumn: 1, gridRow: span }} />
                        {crossing && (
                            <div
                                className="cf-preload-rail"
                                style={{ gridColumn: 4, gridRow: `${(checkRow[index] ?? gutterRow[index])} / ${nodeRow[index + 1]}` }}
                            >
                                <Arrow axis="y" start={crossing.back} end={!crossing.back} kind={crossing.kind} />
                            </div>
                        )}
                    </Fragment>
                );
            })}
        </div>
    );
}

function FlowChart({ flow }: { flow: Flow }) {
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

    return (
        <div
            data-ink={inkKey(flow.title)}
            className="cf-flow"
            data-systems={flow.systems.length}
            role="img"
            aria-label={flow.summary}
        >
            <div className="cf-body" style={{ "--cf-systems": flow.systems.length } as CSSProperties}>
                <div className="rf-chart-head">
                    <span className="rf-chart-title">{flow.title}</span>
                    {(kinds.length > 1 || added.length > 0) && (
                        <div className="rf-legend" aria-hidden>
                            {kinds.map(([kind, label]) => (
                                <span key={kind} data-legend-kind={kind}>
                                    <svg className="cf-swatch" data-kind={kind} aria-hidden>
                                        <SwatchLine kind={kind} />
                                    </svg>
                                    {label}
                                </span>
                            ))}
                            {added.length > 0 && (
                                <span data-legend-kind="added">
                                    <i className={added.every(node => node.cache) ? "rf-swatch is-ink is-cache" : "rf-swatch is-ink"} />
                                    New in this phase
                                </span>
                            )}
                        </div>
                    )}
                </div>
                <Across flow={flow} />
                <Down flow={flow} />
            </div>
        </div>
    );
}

export const InitialFlowChart = () => <FlowChart flow={INITIAL} />;
export const RuntimeFlowChart = () => <FlowChart flow={RUNTIME} />;
export const PreloadFlowChart = () => <FlowChart flow={PRELOAD} />;
