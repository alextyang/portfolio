"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";

/* Results graphics for the Emails case study, set like printed charts: solid ink for
   hands-on work, hatching for review, hairline rules and serif numerals. They are HTML
   boxes and small inline SVGs, so the print mirror redraws them like the rest of the page. */

function Hatch({ faint }: { faint?: boolean }) {
    const id = `hatch${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
    return (
        <svg className="rf-hatch" aria-hidden>
            <defs>
                <pattern id={id} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <line x1="1" y1="0" x2="1" y2="5" stroke="currentColor" strokeWidth="1.6" />
                </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${id})`} opacity={faint ? 0.45 : 1} />
        </svg>
    );
}

/* Active work per email ---------------------------------------------------------------- */

const AXIS_MINUTES = 240;
const at = (minutes: number) => `${(minutes / AXIS_MINUTES) * 100}%`;

// Stage lengths are the midpoints of the measured ranges in each row's note.
const PROCESSES = [
    {
        name: "Manual",
        stages: [15, 47.5, 37.5],
        review: [60, 120],
        handsOn: "1 hr 40 min",
        turnaround: "2 hr 40 min – 3 hr 40 min",
        note: "Content 0–30 · design 40–55 · delivery setup 35–40 min · review 1–2 hr",
    },
    {
        name: "With the app",
        stages: [10, 15],
        review: [35, 35],
        handsOn: "25 min",
        turnaround: "about 1 hr",
        note: "Content & design 10 · publishing 15 min · review about 35 min",
    },
];

function ProcessRow({ process }: { process: (typeof PROCESSES)[number] }) {
    const starts = process.stages.map((_, index) => process.stages.slice(0, index).reduce((total, minutes) => total + minutes, 0));
    const active = process.stages.reduce((total, minutes) => total + minutes, 0);
    const [shortest, longest] = process.review;
    return (
        <div className="rf-process">
            <div className="rf-process-head">
                <span className="rf-process-name">{process.name}</span>
                <span className="rf-process-total"><b>{process.handsOn}</b> hands-on · {process.turnaround} to send</span>
            </div>
            <div className="rf-track">
                {process.stages.map((minutes, index) => (
                    <span key={index} className="rf-stage" style={{ left: at(starts[index]), width: `calc(${at(minutes)} - 2px)` }} />
                ))}
                <span className="rf-review" style={{ left: at(active), width: at(shortest) }}><Hatch /></span>
                {longest > shortest && (
                    <span className="rf-review is-range" style={{ left: at(active + shortest), width: at(longest - shortest) }}><Hatch faint /></span>
                )}
            </div>
            <div className="rf-note">{process.note}</div>
        </div>
    );
}

export function ActiveWorkChart() {
    const [manual, app] = PROCESSES;
    return (
        <div className="rf-chart">
            <div className="rf-legend" aria-hidden>
                <span><i className="rf-swatch is-ink" />Hands-on work</span>
                <span><i className="rf-swatch"><Hatch /></i>Review</span>
                <span><i className="rf-swatch is-range"><Hatch faint /></i>Varies</span>
            </div>
            <ProcessRow process={manual} />
            {/* A drafting-style dimension line between the two hands-on totals. */}
            <div className="rf-dimension" style={{ left: at(25), width: at(75) }} aria-hidden>
                <i className="rf-dimension-line" />
                <span>−75 min</span>
            </div>
            <ProcessRow process={app} />
            <div className="rf-axis" aria-hidden>
                {[0, 60, 120, 180, 240].map(minutes => (
                    <span key={minutes} style={{ left: at(minutes) }}><i />{minutes ? `${minutes / 60} hr` : "0"}</span>
                ))}
            </div>
        </div>
    );
}

/* Hours saved: a split-flap counter ------------------------------------------------------ */

const SAVED_SINCE = new Date("2025-04-15").getTime();
const SAVED_SECONDS_PER_WEEK = 75 * 16 * 60; // 75 minutes saved × 16 emails a week
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const savedSeconds = (now: number) => Math.floor(((now - SAVED_SINCE) / WEEK_MS) * SAVED_SECONDS_PER_WEEK);

// One card of the board. It turns one step at a time toward its target, so a jump from
// 0 to 7 rolls through every digit between, like a split-flap display settling.
function FlipDigit({ target }: { target: number }) {
    const [shown, setShown] = useState(target);
    const [flip, setFlip] = useState<{ from: number; to: number; ms: number } | null>(null);

    useEffect(() => {
        // The flaps exist only while turning; removing them lets the print mirror redraw.
        if (flip) {
            const timer = window.setTimeout(() => setFlip(null), flip.ms);
            return () => window.clearTimeout(timer);
        }
        if (shown === target) return;
        const frame = window.requestAnimationFrame(() => {
            if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
                setShown(target);
                return;
            }
            const next = (shown + 1) % 10;
            setFlip({ from: shown, to: next, ms: next === target ? 420 : 110 });
            setShown(next);
        });
        return () => window.cancelAnimationFrame(frame);
    }, [flip, shown, target]);

    return (
        <span className="rf-flip-card" style={flip ? { "--flip-ms": `${flip.ms}ms` } as CSSProperties : undefined}>
            <span className="rf-flip-half is-top"><span>{shown}</span></span>
            <span className="rf-flip-half is-bottom"><span>{flip ? flip.from : shown}</span></span>
            {flip && <>
                <span className="rf-flip-half is-top rf-flap-top"><span>{flip.from}</span></span>
                <span className="rf-flip-half is-bottom rf-flap-bottom"><span>{flip.to}</span></span>
            </>}
        </span>
    );
}

function FlipGroup({ digits, label }: { digits: string; label: string }) {
    return (
        <span className="rf-flip-group">
            <span className="rf-flip-digits">
                {[...digits].map((digit, index) => <FlipDigit key={index} target={Number(digit)} />)}
            </span>
            <span className="rf-flip-label">{label}</span>
        </span>
    );
}

export function HoursSavedClock() {
    const ref = useRef<HTMLDivElement>(null);
    // All zeros until the board scrolls into view, then it rolls up to the running total.
    const [seconds, setSeconds] = useState(0);

    useEffect(() => {
        const board = ref.current;
        if (!board) return;
        let timer: number | undefined;
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return;
            observer.disconnect();
            setSeconds(savedSeconds(Date.now()));
            timer = window.setInterval(() => setSeconds(savedSeconds(Date.now())), 1000);
        }, { threshold: 0.5 });
        observer.observe(board);
        return () => { observer.disconnect(); window.clearInterval(timer); };
    }, []);

    const hours = Math.floor(seconds / 3600);
    const pad = (value: number, length: number) => String(value).padStart(length, "0");
    return (
        <div ref={ref} className="rf-flip" role="img"
            aria-label={seconds ? `About ${hours.toLocaleString("en-US")} developer-hours saved since April 2025` : "Developer-hours saved since April 2025"}>
            <FlipGroup digits={pad(hours, 4)} label="Hours" />
            <span className="rf-flip-colon" aria-hidden>:</span>
            <FlipGroup digits={pad(Math.floor(seconds / 60) % 60, 2)} label="Min" />
            <span className="rf-flip-colon" aria-hidden>:</span>
            <FlipGroup digits={pad(seconds % 60, 2)} label="Sec" />
        </div>
    );
}

/* Serious QA issues: a week of tally marks ----------------------------------------------- */

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
// A typical week within each measured range: 2–5 a day before, 1–2 a week after.
const TALLIES = [
    { name: "Before", counts: [3, 5, 2, 4, 3], rate: "2–5 a day" },
    { name: "With the app", counts: [0, 1, 0, 0, 1], rate: "1–2 a week" },
];

// Slightly uneven strokes, the same on every render.
const wobble = (seed: number) => Math.sin(seed * 12.9898) * 0.5;

function Tally({ count, seed }: { count: number; seed: number }) {
    if (!count) return <span className="rf-tally-none" />;
    const marks = [];
    for (let index = 0; index < Math.min(count, 4); index++) {
        const x = 4 + index * 6 + wobble(seed + index);
        marks.push(<path key={index} d={`M${x + wobble(seed + index + 9)} ${3 + wobble(seed + index + 3)} L${x} ${25 + wobble(seed + index + 5)}`} />);
    }
    if (count >= 5) marks.push(<path key="cross" d={`M1 ${20 + wobble(seed)} L${26 + wobble(seed + 2)} ${8 + wobble(seed + 4)}`} />);
    return <svg className="rf-tally" viewBox="0 0 28 28" aria-hidden>{marks}</svg>;
}

export function QaTallyChart() {
    return (
        <div className="rf-tallies">
            <div className="rf-tally-row is-head" aria-hidden>
                <span />
                {DAYS.map(day => <span key={day} className="rf-tally-day">{day}</span>)}
                <span className="rf-tally-rate">Rate</span>
            </div>
            {TALLIES.map((row, rowIndex) => (
                <div key={row.name} className="rf-tally-row" role="img" aria-label={`${row.name}: ${row.rate}`}>
                    <span className="rf-tally-name">{row.name}</span>
                    {row.counts.map((count, day) => <span key={day} className="rf-tally-cell"><Tally count={count} seed={rowIndex * 10 + day} /></span>)}
                    <span className="rf-tally-rate">{row.rate}</span>
                </div>
            ))}
        </div>
    );
}

/* What the freed time went to ------------------------------------------------------------- */

const FREED = [
    [3, "product launches"],
    [5, "site redesigns"],
    [1, "community onboarding flow"],
    [1, "topic-based unsubscribe system"],
] as const;

export function FreedTimeLedger() {
    return (
        <div className="rf-ledger-wrap">
            <div className="rf-ledger">
                {FREED.map(([count, label]) => (
                    <div key={label} className="rf-ledger-entry">
                        <span className="rf-ledger-count">{count}</span>
                        <span className="rf-ledger-label">{label}</span>
                    </div>
                ))}
            </div>
            <div className="rf-ledger-foot">+ a steady stream of maintenance and migration work</div>
        </div>
    );
}
