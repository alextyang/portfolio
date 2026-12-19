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

// A loose dot screen for the least serious marks.
function Dots() {
    const id = `dots${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
    return (
        <svg className="rf-hatch" aria-hidden>
            <defs>
                <pattern id={id} width="4" height="4" patternUnits="userSpaceOnUse">
                    <circle cx="1" cy="1" r="0.9" fill="currentColor" />
                    <circle cx="3" cy="3" r="0.9" fill="currentColor" />
                </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${id})`} opacity={0.55} />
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
        <div className="rf-process" data-era={process.name === "Manual" ? "manual" : "app"}>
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
        <div data-ink="emails-active" className="rf-chart">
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
    const [flip, setFlip] = useState<{ from: number; to: number; ms: number; startedAt: number } | null>(null);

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
            setFlip({ from: shown, to: next, ms: next === target ? 420 : 110, startedAt: performance.now() });
            setShown(next);
        });
        return () => window.cancelAnimationFrame(frame);
    }, [flip, shown, target]);

    return (
        <span
            className="rf-flip-card"
            data-flip-shown={shown}
            data-flip-from={flip ? flip.from : undefined}
            data-flip-to={flip ? flip.to : undefined}
            data-flip-ms={flip ? flip.ms : undefined}
            data-flip-started={flip ? flip.startedAt : undefined}
            style={flip ? { "--flip-ms": `${flip.ms}ms` } as CSSProperties : undefined}
        >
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
        <div data-ink="emails-tallies" className="rf-tallies">
            <div className="rf-tally-row is-head" aria-hidden>
                <span />
                {DAYS.map(day => <span key={day} className="rf-tally-day">{day}</span>)}
                <span className="rf-tally-rate">Rate</span>
            </div>
            {TALLIES.map((row, rowIndex) => (
                <div key={row.name} className="rf-tally-row" data-era={rowIndex === 0 ? "manual" : "app"} role="img" aria-label={`${row.name}: ${row.rate}`}>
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
        <div data-ink="emails-ledger" className="rf-ledger-wrap">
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

/* Urgent emails: every one from content hand-off to send ---------------------------------- */

// From the team's QA tickets and Slack history, Feb–May 2025: hours from content hand-off
// until the email was built and submitted for QA, then until it passed QA and was sent.
const URGENT = [
    ["2025-02-28", "Marketing email", false, 2.66667, 2.78333],
    ["2025-02-28", "Marketing email", false, 1.28333, 1.85],
    ["2025-03-04", "Video resource", false, 1.28333, 1.93333],
    ["2025-03-06", "Marketing email", false, 0.76667, 1.5],
    ["2025-03-10", "Marketing email", false, 2.2, 3.11667],
    ["2025-03-11", "Video resource", false, 0.93333, 1.05],
    ["2025-03-11", "Marketing email", false, 0.76667, 1.4],
    ["2025-03-18", "Video resource", false, 2.9, 3.98333],
    ["2025-03-25", "Video resource", false, 1.95, 2.73333],
    ["2025-03-26", "Marketing email", false, 0.61667, 1.01667],
    ["2025-04-01", "Video resource", false, 0.35, 1.06667],
    ["2025-04-01", "Marketing email", false, 1.18333, 1.9],
    ["2025-04-02", "UX article", false, 1.93333, 2.51667],
    ["2025-04-04", "Marketing email", false, 0.5, 0.68333],
    ["2025-04-04", "Marketing email", false, 1.31667, 1.66667],
    ["2025-04-08", "Video resource", false, 2.68333, 4.46667],
    ["2025-04-08", "Marketing email", false, 0.66667, 0.96667],
    ["2025-04-14", "Marketing email", false, 0.61667, 1.1],
    ["2025-04-15", "Marketing email", false, 1.3, 1.48333],
    ["2025-04-17", "Marketing email", false, 2.71667, 2.98333],
    ["2025-04-15", "Video resource", true, 0.3, 1.73333],
    ["2025-04-29", "Video resource", true, 0.11667, 0.95],
    ["2025-05-02", "UX article", true, 0.48333, 1.31667],
    ["2025-05-05", "Marketing email", true, 0.25, 0.48333],
    ["2025-05-06", "Video resource", true, 0.61667, 1.2],
    ["2025-05-19", "Marketing email", true, 0.35, 2.03333],
    ["2025-05-20", "Video resource", true, 0.48333, 1.91667],
    ["2025-05-23", "UX article", true, 0.2, 0.93333],
    ["2025-05-27", "Video resource", true, 0.18333, 0.63333],
] as const;

const URGENT_AXIS_HOURS = 4.5;
const atHeight = (hours: number) => `${(hours / URGENT_AXIS_HOURS) * 100}%`;
const day = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86_400_000;
const URGENT_FROM = day("2025-02-24");
const URGENT_TO = day("2025-06-01");
const atDay = (date: string) => `${((day(date) - URGENT_FROM) / (URGENT_TO - URGENT_FROM)) * 100}%`;
// The app built its first urgent email on Apr 15; two manual builds were still finishing.
const APP_FROM = "2025-04-15";

function duration(hours: number) {
    const minutes = Math.round(hours * 60);
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

function median(values: number[]) {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = sorted.length / 2;
    return Number.isInteger(middle) ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[Math.floor(middle)];
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (date: string) => `${MONTH_NAMES[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;

const URGENT_GROUPS = [false, true].map(withApp => {
    const emails = URGENT.filter(email => email[2] === withApp);
    const dates = emails.map(email => email[0]).sort();
    return {
        name: withApp ? "With the app" : "Manual",
        first: dates[0],
        last: dates[dates.length - 1],
        built: median(emails.map(email => email[3])),
        sent: median(emails.map(email => email[4])),
    };
});

// Emails on the same day stand side by side, one stem-gap apart (set in CSS per width).
const URGENT_STEMS = URGENT.map((email, index) => {
    const sameDay = URGENT.filter(other => other[0] === email[0]);
    const position = URGENT.slice(0, index).filter(other => other[0] === email[0]).length;
    return { email, offset: position - (sameDay.length - 1) / 2 };
});

export function UrgentTurnaroundChart() {
    const [manual, app] = URGENT_GROUPS;
    const periods = [
        { group: manual, from: "2025-02-24", to: APP_FROM },
        { group: app, from: APP_FROM, to: "2025-06-01" },
    ];
    return (
        <div data-ink="emails-turnaround" className="rf-chart" role="img"
            aria-label={`Urgent emails by date, from content hand-off. Manual, until mid-April: median ${duration(manual.built)} to build and ${duration(manual.sent)} to send. With the app, from April 15: median ${duration(app.built)} to build and ${duration(app.sent)} to send.`}>
            <div className="rf-chart-head">
                <span className="rf-chart-title">Urgent emails, hours from content hand-off</span>
                <div className="rf-legend" aria-hidden>
                    <span><i className="rf-swatch is-ink" />Building it</span>
                    <span><i className="rf-swatch is-wait"><i /></i>QA until sent</span>
                    <span><i className="rf-swatch is-rule" />Median build</span>
                </div>
            </div>
            <div className="rf-timeline">
                <div className="rf-timeline-periods">
                    {periods.map(({ group, from, to }) => (
                        <span key={group.name} className="rf-period" data-era={group.name === "Manual" ? "manual" : "app"} style={{ width: `calc(${atDay(to)} - ${atDay(from)} - 0.3rem)` }}>
                            {group.name}<b>{duration(group.built)} to build · {duration(group.sent)} to send</b>
                        </span>
                    ))}
                </div>
                <div className="rf-timeline-axis" aria-hidden>
                    {[0, 1, 2, 3, 4].map(hours => <span key={hours} style={{ bottom: atHeight(hours) }}>{hours ? `${hours} hr` : "0"}</span>)}
                </div>
                <div className="rf-timeline-plot">
                    {[1, 2, 3, 4].map(hours => <i key={hours} className="rf-timeline-grid" style={{ bottom: atHeight(hours) }} aria-hidden />)}
                    <i className="rf-timeline-switch" style={{ left: atDay(APP_FROM) }} aria-hidden />
                    {URGENT_STEMS.map(({ email: [date, kind, withApp, built, sent], offset }, index) => (
                        <div key={index} className="rf-stem" data-era={withApp ? "app" : "manual"} style={{ left: `calc(${atDay(date)} + ${offset} * var(--rf-stem-gap))`, height: atHeight(sent) }}
                            title={`${kind}, ${shortDate(date)}: built in ${duration(built)}, sent after ${duration(sent)}`}>
                            <i className="rf-stem-wait" />
                            <span className="rf-stem-built" style={{ height: `${(built / sent) * 100}%` }} />
                        </div>
                    ))}
                    {URGENT_GROUPS.map(group => (
                        <i key={group.name} className="rf-average" data-era={group.name === "Manual" ? "manual" : "app"} aria-hidden
                            style={{ left: `calc(${atDay(group.first)} - 0.5rem)`, width: `calc(${atDay(group.last)} - ${atDay(group.first)} + 1rem)`, right: "auto", bottom: atHeight(group.built) }} />
                    ))}
                </div>
                <div className="rf-timeline-months" aria-hidden>
                    {["2025-03-01", "2025-04-01", "2025-05-01"].map(date => (
                        <span key={date} style={{ left: atDay(date) }}><i />{MONTH_NAMES[Number(date.slice(5, 7)) - 1]}</span>
                    ))}
                </div>
            </div>
        </div>
    );
}

/* Flagged issues per 100 emails, by month ------------------------------------------------- */

// From all QA tickets, Jan–Sep 2025: flagged issues per 100 emails reviewed. Pre-approved
// templates arrived in May; June was the first month made entirely with them.
const ISSUE_MONTHS = [
    { month: "Jan", production: 1.1, meaningful: 26.3, nits: 10.8 },
    { month: "Feb", production: 3.2, meaningful: 35.3, nits: 26.5 },
    { month: "Mar", production: 0, meaningful: 39.5, nits: 15.8 },
    { month: "Apr", production: 2.6, meaningful: 31.1, nits: 24.3 },
    { month: "May", production: 1.2, meaningful: 27.7, nits: 12.1 },
    { month: "Jun", production: 0, meaningful: 13.6, nits: 6.1 },
    { month: "Jul", production: 1.5, meaningful: 17.8, nits: 11.7 },
    { month: "Aug", production: 0, meaningful: 11.4, nits: 8.8 },
    { month: "Sep", production: 0, meaningful: 16.3, nits: 4.1 },
];
const ISSUE_AXIS = 70;
const perHundred = (value: number) => `${(value / ISSUE_AXIS) * 100}%`;
const serious = (month: (typeof ISSUE_MONTHS)[number]) => month.production + month.meaningful;
const average = (months: typeof ISSUE_MONTHS) => months.reduce((total, month) => total + serious(month), 0) / months.length;
// Before: manual review, Jan–Apr. After: the first four months fully on templates, Jun–Sep.
const ISSUES_BEFORE = average(ISSUE_MONTHS.slice(0, 4));
const ISSUES_AFTER = average(ISSUE_MONTHS.slice(5));

export function IssueRateChart() {
    const before = Math.round(ISSUES_BEFORE);
    const after = Math.round(ISSUES_AFTER);
    return (
        <div data-ink="emails-issues" className="rf-chart" role="img"
            aria-label={`Serious issues per 100 emails fell from an average of ${before} under manual review, January to April 2025, to ${after} once every email used the app's templates, June to September.`}>
            <div className="rf-chart-head">
                <span className="rf-chart-title">Flagged issues per 100 emails</span>
                <div className="rf-legend" aria-hidden>
                    <span><i className="rf-swatch is-ink" />Reached production</span>
                    <span><i className="rf-swatch"><Hatch /></i>Caught in QA</span>
                    <span><i className="rf-swatch is-nit"><Dots /></i>No-impact nit</span>
                </div>
            </div>
            <div className="rf-months">
                <span className="rf-period" data-era="manual" style={{ gridColumn: "2 / span 4" }}>Manual<b>avg {before}</b></span>
                <span className="rf-period" data-era="app" style={{ gridColumn: "6 / span 5" }}>With the app<b>avg {after} · −{Math.round((1 - ISSUES_AFTER / ISSUES_BEFORE) * 100)}%</b></span>
                <div className="rf-month-axis" aria-hidden>
                    {[0, 20, 40, 60].map(value => <span key={value} style={{ bottom: perHundred(value) }}>{value}</span>)}
                </div>
                <div className="rf-month-grid" aria-hidden>
                    {[20, 40, 60].map(value => <i key={value} style={{ bottom: perHundred(value) }} />)}
                </div>
                {ISSUE_MONTHS.map((month, index) => (
                    <div key={month.month} className="rf-month" style={{ gridColumn: index + 2 }}
                        title={`${month.month} 2025, per 100 emails: ${month.meaningful} meaningful issues caught in QA, ${month.production} reached production, ${month.nits} no-impact nits`}>
                        <span className="rf-month-nits" style={{ height: perHundred(month.nits) }}><Dots /></span>
                        <span className="rf-month-caught" style={{ height: perHundred(month.meaningful) }}><Hatch /></span>
                        {month.production > 0 && <span className="rf-month-production" style={{ height: perHundred(month.production) }} />}
                    </div>
                ))}
                {/* Averages of serious issues: manual Jan–Apr, then the full template months Jun–Sep. */}
                <i className="rf-average" data-era="manual" style={{ gridColumn: "2 / span 4", bottom: perHundred(ISSUES_BEFORE) }} aria-hidden />
                <i className="rf-average" data-era="app" style={{ gridColumn: "7 / span 4", bottom: perHundred(ISSUES_AFTER) }} aria-hidden />
                {ISSUE_MONTHS.map((month, index) => (
                    <span key={month.month} className="rf-month-label" style={{ gridColumn: index + 2 }} aria-hidden>{month.month}</span>
                ))}
            </div>
        </div>
    );
}
