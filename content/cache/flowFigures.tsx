import { inkKey } from "@/components/print/inkKey";

/* Request-flow diagrams for the cache case study. Time runs left to right: every chart ends
   at the browser with the schedule on screen, and a system appears again each time the
   request returns to it, so no arrow ever points backward. Each cache check opens a new lane:
   a hit runs straight on to the end, a miss drops one lane and takes the longer way round.
   Containers too narrow for that list the same steps in order, indented under each miss.
   Boxes are HTML (so the print mirror sets their type with the page fonts); lines are inline
   SVG, since the mirror only draws solid borders. */

type Kind = "every" | "preload" | "hit" | "miss";
type Part = { label: string; note?: string; cache?: boolean; added?: boolean };
// `lanes` are the first and last lane a card covers, counted from 1.
type Place = { system: string; column: number; lanes: [number, number]; parts?: Part[]; note?: string };
// A step with a `lane` is an arrow between two places; one without happens inside `to`.
type Step = { n: string; text: string; kind: Kind; from: number | string; to: number; lane?: number; depth?: number };
type Flow = { title: string; summary: string; places: Place[]; steps: Step[] };

const BROWSER = "User's Browser";
const DROPLET = "Our Droplet";
const CLIENT: Part = { label: "Client JS" };
const SCHEDULE: Part = { label: "Schedule JSON" };
const DONE = "Schedule shown";

const roleOf = (name: string) =>
    name === BROWSER ? "browser" : name === DROPLET ? "droplet" : "external";

const INITIAL: Flow = {
    title: "Before: every visit waits on Airtable",
    summary: "Before the cache. 1: the browser requests the page from Netlify. 2: Netlify sends the static build. 3: once loaded, the page's JavaScript calls the Airtable API. 4: Airtable responds with the schedule data.",
    places: [
        { system: BROWSER, column: 1, lanes: [1, 1], note: "Visit starts" },
        { system: "Netlify", column: 2, lanes: [1, 1], parts: [CLIENT] },
        { system: BROWSER, column: 3, lanes: [1, 1], parts: [CLIENT] },
        { system: "Airtable", column: 4, lanes: [1, 1], parts: [SCHEDULE] },
        { system: BROWSER, column: 5, lanes: [1, 1], note: DONE },
    ],
    steps: [
        { n: "1", text: "Page requested", kind: "every", from: 0, to: 1, lane: 1 },
        { n: "2", text: "Static build sent", kind: "every", from: 1, to: 2, lane: 1 },
        { n: "3", text: "API call on page load", kind: "every", from: 2, to: 3, lane: 1 },
        { n: "4", text: "Data response", kind: "every", from: 3, to: 4, lane: 1 },
    ],
};

const RUNTIME: Flow = {
    title: "Phase 1: a runtime cache on our droplet",
    summary: "Phase 1, a runtime cache on our droplet. 1: on page load the browser calls the Next.js app instead of Airtable. 2: the app checks its local cache for a saved response. 3a: if found, it sends the data back. 3b: if not, it calls Airtable directly; 4: loads the new response; 5: and sends the data to the browser.",
    places: [
        { system: BROWSER, column: 1, lanes: [1, 1], parts: [CLIENT] },
        {
            system: DROPLET, column: 2, lanes: [1, 2],
            parts: [{ label: "Next.js App", added: true }, { label: "Local Cache", cache: true, added: true }],
        },
        { system: "Airtable", column: 3, lanes: [2, 2], parts: [SCHEDULE] },
        { system: DROPLET, column: 4, lanes: [2, 2], parts: [{ label: "Next.js App", added: true }] },
        { system: BROWSER, column: 5, lanes: [1, 2], note: DONE },
    ],
    steps: [
        { n: "1", text: "API call on page load", kind: "every", from: 0, to: 1, lane: 1 },
        { n: "2", text: "Check for saved response", kind: "every", from: 1, to: 1 },
        { n: "3a", text: "If found, send data", kind: "hit", from: 1, to: 4, lane: 1, depth: 1 },
        { n: "3b", text: "If not, make direct API call", kind: "miss", from: 1, to: 2, lane: 2, depth: 1 },
        { n: "4", text: "Load new response", kind: "miss", from: 2, to: 3, lane: 2, depth: 1 },
        { n: "5", text: "Send data", kind: "miss", from: 3, to: 4, lane: 2, depth: 1 },
    ],
};

const PRELOAD: Flow = {
    title: "Phase 2: a snapshot preloaded with the page",
    summary: "Phase 2, a snapshot preloaded with the page. 1a: the browser requests the page from Netlify while 1b: the droplet's cache snapshot loads into the browser. 2: Netlify sends the static build. 3: the page's JavaScript checks the local snapshot for a saved response. 3a: if found, it renders with no request. 3b: if not, it calls the Next.js app on the droplet, which 4: checks its own cache. 5a: if found, it sends the data. 5b: if not, it calls Airtable directly; 6: loads the new response; 7: and sends the data to the browser.",
    places: [
        { system: "Netlify", column: 1, lanes: [1, 1], parts: [CLIENT] },
        { system: DROPLET, column: 1, lanes: [2, 2], parts: [{ label: "Local Cache", cache: true }] },
        {
            system: BROWSER, column: 2, lanes: [1, 2],
            parts: [CLIENT, { label: "Local Cache", note: "preloaded snapshot", cache: true, added: true }],
        },
        { system: DROPLET, column: 3, lanes: [2, 3], parts: [{ label: "Next.js App" }, { label: "Local Cache", cache: true }] },
        { system: "Airtable", column: 4, lanes: [3, 3], parts: [SCHEDULE] },
        { system: DROPLET, column: 5, lanes: [3, 3], parts: [{ label: "Next.js App" }] },
        { system: BROWSER, column: 6, lanes: [1, 3], note: DONE },
    ],
    steps: [
        { n: "1a", text: "Page requested", kind: "every", from: BROWSER, to: 0 },
        { n: "1b", text: "Snapshot loaded with the page", kind: "preload", from: 1, to: 2, lane: 2 },
        { n: "2", text: "Static build sent", kind: "every", from: 0, to: 2, lane: 1 },
        { n: "3", text: "Check for saved response", kind: "every", from: 2, to: 2 },
        { n: "3a", text: "If found, render with no request", kind: "hit", from: 2, to: 6, lane: 1, depth: 1 },
        { n: "3b", text: "If not found, make API call", kind: "miss", from: 2, to: 3, lane: 2, depth: 1 },
        { n: "4", text: "Check for saved response", kind: "miss", from: 3, to: 3, depth: 1 },
        { n: "5a", text: "If found, send data", kind: "hit", from: 3, to: 6, lane: 2, depth: 2 },
        { n: "5b", text: "If not, make direct API call", kind: "miss", from: 3, to: 4, lane: 3, depth: 2 },
        { n: "6", text: "Load new response", kind: "miss", from: 4, to: 5, lane: 3, depth: 2 },
        { n: "7", text: "Send data", kind: "miss", from: 5, to: 6, lane: 3, depth: 2 },
    ],
};

// The narrow list draws only hit and miss rails, so its legend drops every other entry.
const LEGEND: [Kind, string][] = [
    ["every", "Every visit"],
    ["preload", "Preloaded"],
    ["hit", "Found in cache"],
    ["miss", "Only on a miss"],
];

/* Lines ------------------------------------------------------------------------------------ */

// Each kind keeps its own line style, so the paths stay distinct in single-ink print:
// solid, double (preloaded), heavy (hit), and dashed (miss).
function Line({ kind, vertical }: { kind: Kind; vertical?: boolean }) {
    return (kind === "preload" ? [-2.5, 2.5] : [0]).map(offset => (
        <line key={offset} {...(vertical ? { x1: "50%", x2: "50%", y1: 0, y2: "100%" } : { x1: 0, x2: "100%", y1: "50%", y2: "50%" })}
            transform={vertical ? `translate(${offset} 0)` : `translate(0 ${offset})`}
            stroke="currentColor" strokeWidth={kind === "hit" ? 4 : kind === "preload" ? 1.75 : 2.5}
            strokeDasharray={kind === "miss" ? "7 5" : undefined} />
    ));
}

function Badge({ step }: { step: Step }) {
    return <b className="cf-step" data-kind={step.kind}>{step.n}</b>;
}

/* Wide: cards in time order, one lane per outcome ------------------------------------------ */

function Across({ title, places, steps }: Flow) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const columns = Math.max(...places.map(place => place.column));
    const lanes = Math.max(...places.map(place => place.lanes[1]));
    // Cards with a check inside carry a sentence, so their column is wider.
    const checks = new Set(steps.filter(step => step.from === step.to).map(step => places[step.to].column));
    const tracks = Array.from({ length: columns }, (_, index) =>
        `minmax(0, ${checks.has(index + 1) ? "var(--cf-check)" : "var(--cf-card)"})`);
    return (
        <div className="cf-across" style={{
            gridTemplateColumns: tracks.join(" minmax(0, var(--cf-gutter)) "),
            gridTemplateRows: `repeat(${lanes}, minmax(var(--cf-lane), auto))`,
        }}>
            {places.map((place, index) => {
                const inside = steps.find(step => step.lane === undefined && step.to === index);
                const [first, ...rest] = (place.parts ?? []).map(part => (
                    <span key={part.label} className={part.added ? "cf-part is-added" : "cf-part"} data-cache={part.cache ? "" : undefined}>
                        {part.label}
                        {part.note && <small>{part.note}</small>}
                    </span>
                ));
                return (
                    <div key={index} className="cf-place" data-role={roleOf(place.system)}
                        style={{ gridColumn: 2 * place.column - 1, gridRow: `${place.lanes[0]} / ${place.lanes[1] + 1}` }}>
                        <span className="cf-system">{place.system}</span>
                        {/* A check sits between the app and its cache; an arriving request comes first. */}
                        {inside?.from === index && first}
                        {inside && <span className="cf-inside"><Badge step={inside} /> {editing ? <span data-edit-sync={`${title}::step:${inside.n}`}>{inside.text}</span> : inside.text}</span>}
                        {inside?.from !== index && first}
                        {rest}
                        {place.note && <span className="cf-note">{place.note}</span>}
                    </div>
                );
            })}
            {steps.map(step => step.lane !== undefined && typeof step.from === "number" && (
                <div key={step.n} className="cf-edge" data-kind={step.kind}
                    style={{ gridColumn: `${2 * places[step.from].column} / ${2 * places[step.to].column - 1}`, gridRow: step.lane }}>
                    <span className="cf-line">
                        <Badge step={step} />
                        <svg className="cf-shaft" aria-hidden><Line kind={step.kind} /></svg>
                        <svg className="cf-head" viewBox="0 0 11 14" aria-hidden><path d="M11 7L0 0V14Z" fill="currentColor" /></svg>
                    </span>
                    <span className="cf-text" {...(editing ? { "data-edit-sync": `${title}::step:${step.n}` } : {})}>{step.text}</span>
                </div>
            ))}
        </div>
    );
}

/* Narrow: the same steps as an ordered list ------------------------------------------------ */

const RAIL = 1.35; // rem of indent per rail

function Listed({ title, places, steps }: Flow) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const short = (place: number | string) =>
        (typeof place === "number" ? places[place].system : place).replace(/^(User's|Our) /, "");
    return (
        <div className="cf-list">
            {steps.map(step => {
                const from = short(step.from), to = short(step.to);
                return (
                <div key={step.n} className="cf-row" style={{ paddingLeft: `${(step.depth ?? 0) * RAIL}rem` }}>
                    {/* Every rail but the last belongs to the miss this step is nested under. */}
                    {Array.from({ length: step.depth ?? 0 }, (_, index) => {
                        const kind = index + 1 === step.depth ? step.kind : "miss";
                        return <svg key={index} className="cf-rail" data-kind={kind} style={{ left: `${index * RAIL}rem` }} aria-hidden><Line kind={kind} vertical /></svg>;
                    })}
                    <Badge step={step} />
                    <span className="cf-row-text">
                        <span {...(editing ? { "data-edit-sync": `${title}::step:${step.n}` } : {})}>{step.text}</span>
                        <span className="cf-route">{from === to ? `in ${to}` : `${from} → ${to}`}</span>
                    </span>
                </div>
                );
            })}
        </div>
    );
}

function FlowChart({ flow }: { flow: Flow }) {
    const kinds = LEGEND.filter(([kind]) => flow.steps.some(step => step.kind === kind));
    const added = flow.places.flatMap(place => place.parts ?? []).filter(part => part.added);
    const columns = Math.max(...flow.places.map(place => place.column));
    return (
        <div data-ink={inkKey(flow.title)} className="cf-flow" data-columns={columns} data-branches={kinds.length > 1 ? "" : undefined}
            role="img" aria-label={flow.summary}>
            <div className="cf-body">
                <div className="rf-chart-head">
                    <span className="rf-chart-title">{flow.title}</span>
                    {kinds.length > 1 && (
                        <div className="rf-legend" aria-hidden>
                            {kinds.map(([kind, label]) => (
                                <span key={kind} className={kind === "hit" || kind === "miss" ? undefined : "cf-across-only"}><svg className="cf-swatch" data-kind={kind}><Line kind={kind} /></svg>{label}</span>
                            ))}
                            {added.length > 0 && (
                                <span className="cf-across-only">
                                    <i className={added.every(part => part.cache) ? "rf-swatch is-ink is-cache" : "rf-swatch is-ink"} />New in this phase
                                </span>
                            )}
                        </div>
                    )}
                </div>
                <Across {...flow} />
                <Listed {...flow} />
            </div>
        </div>
    );
}

export const InitialFlowChart = () => <FlowChart flow={INITIAL} />;
export const RuntimeFlowChart = () => <FlowChart flow={RUNTIME} />;
export const PreloadFlowChart = () => <FlowChart flow={PRELOAD} />;
