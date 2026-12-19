import { inkKey } from "@/components/print/inkKey";
import { Fragment, type CSSProperties } from "react";

/* Request-flow diagrams for the cache case study, set like the Emails results charts:
   ink frames and nodes as HTML (so the print mirror sets their type with the page fonts),
   inline SVG only for the connectors. Solid ink is the path every visit takes, dashed
   lines run only on a cache miss, and inked nodes are new in that phase. Wide containers
   read left to right; narrow ones turn the same diagram top to bottom, with the requests
   between systems running down a rail at the left of the node column. */

type Step = { n: string; text: string; miss?: boolean };
// `back` points toward the earlier system: left when wide, up when narrow.
type Request = Step & { back?: boolean };
type Node = { label: string; note?: string; added?: boolean };
type System = { name: string; app: Node; cache?: Node; check?: Step[]; fast?: boolean };
type Flow = {
    title: string;
    summary: string;
    systems: System[];
    // The two requests between each pair of neighbouring systems' upper nodes.
    links: [Request, Request][];
    // A request between neighbouring caches, after system `after`.
    preload?: { after: number; request: Request };
};

const BROWSER = "User's Browser";
const CLIENT: Node = { label: "Client JS" };
const AIRTABLE: System = { name: "Airtable", app: { label: "Schedule JSON" } };

const roleOf = (name: string) =>
    name === BROWSER ? "browser" : name === "Our Droplet" ? "droplet" : "external";

const INITIAL: Flow = {
    title: "Before: every visit waits on Airtable",
    summary: "Before the cache. 1: the browser requests the page from Netlify. 2: Netlify sends the static build. 3: once loaded, the page's JavaScript calls the Airtable API. 4: Airtable responds with the schedule data.",
    systems: [{ name: "Netlify", app: CLIENT }, { name: BROWSER, app: CLIENT }, AIRTABLE],
    links: [
        [{ n: "1", text: "Page requested", back: true }, { n: "2", text: "Static build sent" }],
        [{ n: "3", text: "API call on page load" }, { n: "4", text: "Data response", back: true }],
    ],
};

const RUNTIME: Flow = {
    title: "Phase 1: a runtime cache on our droplet",
    summary: "Phase 1, a runtime cache on our droplet. 1: on page load the browser calls the Next.js app instead of Airtable. 2: the app checks its local cache for a saved response. 3a: if found, it sends the data back. 3b: if not, it calls Airtable directly; 4: loads the new response; 5: and sends the data to the browser.",
    systems: [
        { name: BROWSER, app: CLIENT },
        {
            name: "Our Droplet", app: { label: "Next.js App", added: true }, cache: { label: "Local Cache", added: true },
            check: [{ n: "2", text: "Check for saved response" }],
        },
        AIRTABLE,
    ],
    links: [
        [{ n: "1", text: "API call on page load" }, { n: "3a/5", text: "If found, send data", back: true }],
        [{ n: "3b", text: "If not, make direct API call", miss: true }, { n: "4", text: "Load new response", back: true, miss: true }],
    ],
};

const PRELOAD: Flow = {
    title: "Phase 2: a snapshot preloaded with the page",
    summary: "Phase 2, a snapshot preloaded with the page. 1a: the browser requests the page from Netlify while 1b: the droplet's cache snapshot loads into the browser. 2: Netlify sends the static build. 3: the page's JavaScript checks the local snapshot for a saved response; if found, it renders with no request. 3b: if not, it calls the Next.js app on the droplet, which 4: checks its own cache. 5a: if found, it sends the data. 5b: if not, it calls Airtable directly; 6: loads the new response; 7: and sends the data to the browser.",
    systems: [
        { name: "Netlify", app: CLIENT },
        {
            name: BROWSER, app: CLIENT, cache: { label: "Local Cache", note: "preloaded snapshot", added: true }, fast: true,
            check: [{ n: "3", text: "Check for saved response" }, { n: "3a", text: "If found, render with no request" }],
        },
        {
            name: "Our Droplet", app: { label: "Next.js App" }, cache: { label: "Local Cache" },
            check: [{ n: "4", text: "Check for saved response", miss: true }],
        },
        AIRTABLE,
    ],
    links: [
        [{ n: "1a", text: "Page requested", back: true }, { n: "2", text: "Static build sent" }],
        [{ n: "3b", text: "If not found, make API call", miss: true }, { n: "5a/7", text: "If found, send data", back: true, miss: true }],
        [{ n: "5b", text: "If not, make direct API call", miss: true }, { n: "6", text: "Load new response", back: true, miss: true }],
    ],
    preload: { after: 1, request: { n: "1b", text: "Snapshot loaded with the page", back: true } },
};

/* Connectors ----------------------------------------------------------------------------- */

const HEAD = 11;
const HALF = 5.5;
const MID = 7; // centre of the 14px-thick arrow box

// An arrow of any length with fixed-size heads. Nested SVGs pin the heads to 0 and 100%
// of the box without a viewBox, so nothing is stretched; the shaft stops inside each head.
function Arrow({ axis, start, end, miss, fast, weight = 2.5 }: { axis: "x" | "y"; start?: boolean; end?: boolean; miss?: boolean; fast?: boolean; weight?: number }) {
    const from = start ? HEAD - 1 : 0, to = end ? HEAD - 1 : 0;
    const shaft = axis === "x"
        ? { x1: from + to, y1: MID, x2: "100%", y2: MID, transform: `translate(${-to} 0)` }
        : { x1: MID, y1: from + to, x2: MID, y2: "100%", transform: `translate(0 ${-to})` };
    const head = (at: "start" | "end") => {
        const sign = at === "end" ? -1 : 1;
        const d = axis === "x"
            ? `M0 0L${sign * HEAD} ${-HALF}L${sign * HEAD} ${HALF}Z`
            : `M0 0L${-HALF} ${sign * HEAD}L${HALF} ${sign * HEAD}Z`;
        const edge = at === "end" ? "100%" : "0";
        return (
            <svg overflow="visible" x={axis === "x" ? edge : MID} y={axis === "x" ? MID : edge}>
                <path d={d} fill="currentColor" />
            </svg>
        );
    };
    return (
        <svg className={`cf-arrow is-${axis}`} data-miss={miss ? "" : undefined} data-fast={fast ? "" : undefined} aria-hidden>
            <line {...shaft} stroke="currentColor" strokeWidth={weight} strokeDasharray={miss ? "7 5" : undefined} />
            {start && head("start")}
            {end && head("end")}
        </svg>
    );
}

// Narrow layouts stack both labels beside a pair of arrows, so each names its direction.
function Direction({ back }: { back?: boolean }) {
    return (
        <svg className="cf-direction" viewBox="0 0 10 14" aria-hidden>
            <path d={back ? "M5 0L0 6H3.6V14H6.4V6H10Z" : "M5 14L0 8H3.6V0H6.4V8H10Z"} fill="currentColor" />
        </svg>
    );
}

function Label({ step, direction, className = "", style }: { step: Request; direction?: boolean; className?: string; style?: CSSProperties }) {
    return (
        <span className={`cf-label ${className}`} style={style}>
            {direction && <Direction back={step.back} />}
            <b className={step.miss ? "cf-step is-miss" : "cf-step"}>{step.n}</b>
            <span>{step.text}</span>
        </span>
    );
}

function Box({ node, role, kind = "app", className = "", style }: { node: Node; role?: string; kind?: "app" | "cache"; className?: string; style?: CSSProperties }) {
    return (
        <div className={`cf-node ${node.added ? "is-added" : ""} ${className}`} data-role={role} data-kind={kind} style={style}>
            {node.label}
            {node.note && <small>{node.note}</small>}
        </div>
    );
}

/* Wide: systems in columns, requests between them ----------------------------------------- */

function Across({ flow }: { flow: Flow }) {
    const { systems, links, preload } = flow;
    const cached = systems.some(system => system.cache);
    const column = (index: number) => 2 * index + 1;
    return (
        <div className="cf-across" style={{
            gridTemplateColumns: `repeat(${systems.length - 1}, minmax(0, var(--cf-system)) minmax(0, var(--cf-gutter))) minmax(0, var(--cf-system))`,
            gridTemplateRows: cached ? "auto var(--cf-node) minmax(var(--cf-check), auto) var(--cf-node) auto" : "auto var(--cf-node) auto",
        }}>
            {systems.map((system, index) => {
                const role = roleOf(system.name);
                return (
                <Fragment key={index}>
                    <div className="cf-frame" data-role={role} style={{ gridColumn: column(index), gridRow: system.cache ? "1 / 5" : "1 / 3" }} />
                    <div className="cf-system" data-role={role} style={{ gridColumn: column(index), gridRow: 1 }}>{system.name}</div>
                    <Box node={system.app} role={role} kind="app" style={{ gridColumn: column(index), gridRow: 2 }} />
                    {system.cache && <>
                        <div className="cf-check" style={{ gridColumn: column(index), gridRow: 3 }}>
                            <Arrow axis="y" start end miss={system.check?.[0].miss} fast={system.fast} weight={system.fast ? 3.5 : 2.5} />
                            <span className={system.fast ? "cf-check-steps is-fast" : "cf-check-steps"}>
                                {system.check?.map(step => <Label key={step.n} step={step} />)}
                            </span>
                        </div>
                        <Box node={system.cache} role={role} kind="cache" style={{ gridColumn: column(index), gridRow: 4 }} />
                    </>}
                </Fragment>
                );
            })}
            {links.map(([upper, lower], index) => (
                <Fragment key={index}>
                    <Label step={upper} className="is-above" style={{ gridColumn: column(index) + 1, gridRow: 1 }} />
                    <div className="cf-pair" style={{ gridColumn: column(index) + 1, gridRow: 2 }}>
                        <Arrow axis="x" start={upper.back} end={!upper.back} miss={upper.miss} />
                        <Arrow axis="x" start={lower.back} end={!lower.back} miss={lower.miss} />
                    </div>
                    <Label step={lower} className="is-below" style={{ gridColumn: column(index) + 1, gridRow: 3 }} />
                </Fragment>
            ))}
            {preload && <>
                <div className="cf-pair" data-preload="" style={{ gridColumn: column(preload.after) + 1, gridRow: 4 }}>
                    <Arrow axis="x" start={preload.request.back} end={!preload.request.back} miss={preload.request.miss} fast />
                </div>
                <Label step={preload.request} className="is-below is-preload" style={{ gridColumn: column(preload.after) + 1, gridRow: 5 }} />
            </>}
        </div>
    );
}

/* Narrow: the same diagram turned top to bottom ------------------------------------------- */

function Down({ flow }: { flow: Flow }) {
    const { systems, links, preload } = flow;
    const cached = systems.some(system => system.cache);
    // Each system takes a heading row and a node row; a gutter row follows all but the last.
    const head = (index: number) => 3 * index + 1;
    const gutter = (index: number) => 3 * index + 3;
    const rows = systems.map((_, index) => `auto var(--cf-node)${index < systems.length - 1 ? " minmax(var(--cf-gap), auto)" : ""}`);
    return (
        <div className={cached ? "cf-down is-cached" : "cf-down"} style={{
            gridTemplateColumns: cached ? "minmax(0, 6fr) 2.75rem minmax(0, 5fr)" : "minmax(0, 1fr)",
            gridTemplateRows: rows.join(" "),
        }}>
            {systems.map((system, index) => {
                const role = roleOf(system.name);
                return (
                <Fragment key={index}>
                    <div className="cf-frame" data-role={role} style={{ gridColumn: "1 / -1", gridRow: `${head(index)} / span 2` }} />
                    <div className="cf-system" data-role={role} style={{ gridColumn: system.cache ? 1 : "1 / -1", gridRow: head(index) }}>{system.name}</div>
                    <Box node={system.app} role={role} kind="app" className="is-app" style={{ gridColumn: 1, gridRow: head(index) + 1 }} />
                    {system.cache && <>
                        <span className={`cf-check-steps ${system.fast ? "is-fast" : ""} ${preload && preload.after + 1 === index ? "is-crossed" : ""}`}
                            style={{ gridColumn: "2 / 4", gridRow: head(index) }}>
                            {system.check?.map(step => <Label key={step.n} step={step} />)}
                        </span>
                        <div className="cf-check" style={{ gridColumn: 2, gridRow: head(index) + 1 }}>
                            <Arrow axis="x" start end miss={system.check?.[0].miss} fast={system.fast} weight={system.fast ? 3.5 : 2.5} />
                        </div>
                        <Box node={system.cache} role={role} kind="cache" className="is-cache" style={{ gridColumn: 3, gridRow: head(index) + 1 }} />
                    </>}
                </Fragment>
                );
            })}
            {links.map(([upper, lower], index) => {
                // The snapshot crosses this gutter on the right; its label follows the rail's.
                const crossing = preload?.after === index ? preload.request : undefined;
                return (
                    <Fragment key={index}>
                        <span className={crossing ? "cf-labels is-crossed" : "cf-labels"} style={{ gridColumn: "1 / -1", gridRow: gutter(index) }}>
                            <Label step={upper} direction />
                            <Label step={lower} direction />
                            {crossing && <Label step={crossing} direction className="is-cache is-preload" />}
                        </span>
                        <div className="cf-pair" style={{ gridColumn: 1, gridRow: `${gutter(index)} / span 2` }}>
                            <Arrow axis="y" start={upper.back} end={!upper.back} miss={upper.miss} />
                            <Arrow axis="y" start={lower.back} end={!lower.back} miss={lower.miss} />
                        </div>
                        {crossing && (
                            <div className="cf-pair is-cache" data-preload="" style={{ gridColumn: 3, gridRow: `${gutter(index)} / span 2` }}>
                                <Arrow axis="y" start={crossing.back} end={!crossing.back} miss={crossing.miss} fast />
                            </div>
                        )}
                    </Fragment>
                );
            })}
        </div>
    );
}

function LineSwatch({ miss }: { miss?: boolean }) {
    return (
        <svg className="cf-swatch" data-miss={miss ? "" : undefined} aria-hidden>
            <line x1="0" y1="50%" x2="100%" y2="50%" stroke="currentColor" strokeWidth={2.5} strokeDasharray={miss ? "7 5" : undefined} />
        </svg>
    );
}

function FlowChart({ flow }: { flow: Flow }) {
    const miss = flow.links.flat().some(step => step.miss);
    const added = flow.systems.some(system => system.app.added || system.cache?.added);
    return (
        <div data-ink={inkKey(flow.title)} className={flow.systems.length > 3 ? "cf-flow is-wide" : "cf-flow"} role="img" aria-label={flow.summary}>
            <div className="cf-body" style={{ "--cf-systems": flow.systems.length } as CSSProperties}>
                <div className="rf-chart-head">
                    <span className="rf-chart-title">{flow.title}</span>
                    {(miss || added) && (
                        <div className="rf-legend" aria-hidden>
                            <span><LineSwatch />Every request</span>
                            {miss && <span><LineSwatch miss />Only on a miss</span>}
                            {added && <span><i className="rf-swatch is-ink" />New in this phase</span>}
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
