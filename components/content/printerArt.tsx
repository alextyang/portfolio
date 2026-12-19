import type { CSSProperties } from "react";

const INK_BLUE = "rgb(45, 56, 138)";

const DRUM_STYLE: CSSProperties = {
    transformBox: "fill-box",
    transformOrigin: "center",
};

const SVG_BASE_PROPS = {
    viewBox: "0 0 320 160",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "square" as const,
    strokeLinejoin: "miter" as const,
    role: "img" as const,
    "aria-hidden": true,
    focusable: false,
};

const NS = { vectorEffect: "non-scaling-stroke" as const };

// Variant A & C trajectory from feed stack center around the drum to output tray center.
const SIDE_PAPER_PATH = "M 48 56 L 80 72 L 92 72 A 28 28 0 0 1 148 72 L 216 72 L 260 72";

// Variant B 30-degree axonometric trajectory from feed sheet center through machine to output sheet center.
const AXON_PAPER_PATH = "M 79.3 24.3 L 114.8 57 L 140.8 58 L 204.9 109 L 225.6 121";

export interface PrinterArtProps {
    className?: string;
}

/**
 * Shared orthographic side-elevation duplicator chassis used by Variants A and C.
 * Structural coordinates sit on an 8-unit grid (4-unit half-grid only for circles and sheet gaps).
 */
function SideElevationBody({ accentDrum }: { accentDrum: boolean }) {
    return (
        <>
            {/* Top master-making lid */}
            <rect x={80} y={24} width={88} height={8} {...NS} />

            {/* Main chassis with open feed (left) and exit (right) paper slots */}
            <path
                d="M 80 68 V 32 H 216 V 68 M 216 76 V 112 H 80 V 76"
                {...NS}
            />

            {/* Recessed base stand and feet */}
            <rect x={96} y={112} width={104} height={16} {...NS} />
            <rect x={104} y={128} width={16} height={8} {...NS} />
            <rect x={176} y={128} width={16} height={8} {...NS} />

            {/* Drum inspection window and outer drum ring */}
            <rect x={88} y={40} width={64} height={64} {...NS} />
            <circle cx={120} cy={72} r={24} {...NS} />

            {/* Rotating print drum interior: dashed stencil, clamp mark, and axle */}
            <g
                className="printer-drum"
                style={DRUM_STYLE}
                stroke={accentDrum ? INK_BLUE : undefined}
            >
                <circle
                    cx={120}
                    cy={72}
                    r={16}
                    strokeDasharray="4 6"
                    {...NS}
                />
                <line x1={120} y1={56} x2={120} y2={64} {...NS} />
                <circle cx={120} cy={72} r={4} {...NS} />
            </g>

            {/* Control panel: display rectangle and three round keys */}
            <rect x={168} y={40} width={40} height={8} {...NS} />
            <circle cx={172} cy={60} r={4} {...NS} />
            <circle cx={188} cy={60} r={4} {...NS} />
            <circle cx={204} cy={60} r={4} {...NS} />

            {/* Horizontal ink cylinder cartridge */}
            <rect x={168} y={92} width={8} height={8} {...NS} />
            <rect x={176} y={88} width={32} height={16} {...NS} />
            <line x1={200} y1={88} x2={200} y2={104} {...NS} />

            {/* Left angled paper feed tray, end stop, support strut, and lower stack sheet */}
            <line x1={16} y1={56} x2={16} y2={64} {...NS} />
            <line x1={16} y1={64} x2={80} y2={80} {...NS} />
            <line x1={48} y1={72} x2={80} y2={96} {...NS} />
            <line x1={24} y1={60} x2={72} y2={72} {...NS} />

            {/* Top feed sheet (animated through the machine on toggle) */}
            <g className="printer-sheet" data-path={SIDE_PAPER_PATH}>
                <line x1={24} y1={56} x2={72} y2={68} {...NS} />
            </g>

            {/* Right receiving tray, catch lip, support strut, and resting printed sheet */}
            <path d="M 216 80 H 296 L 304 72" {...NS} />
            <line x1={216} y1={96} x2={256} y2={80} {...NS} />
            <line x1={232} y1={76} x2={288} y2={76} {...NS} />
        </>
    );
}

/** Variant A: minimal orthographic side elevation with ink-blue print drum accent. */
export function PrinterArtA({ className }: PrinterArtProps) {
    return (
        <svg {...SVG_BASE_PROPS} className={className}>
            <SideElevationBody accentDrum />
        </svg>
    );
}

/** Variant B: 30-degree outline axonometric with ink-blue printed sheet accent. */
export function PrinterArtB({ className }: PrinterArtProps) {
    return (
        <svg {...SVG_BASE_PROPS} className={className}>
            {/* Left angled feed tray emerging from behind the upper-left body */}
            <path d="M 106.8 35.6 L 81.9 14 L 50.7 32 L 94 69.5" {...NS} />
            {/* Exposed lower sheet edge of the feed stack */}
            <path d="M 55.9 24 L 81.9 46.5 L 102.7 34.5" {...NS} />
            {/* Top feed sheet (animated through the machine on toggle) */}
            <g className="printer-sheet" data-path={AXON_PAPER_PATH}>
                <polygon
                    points="55.9,19 76.7,7 102.7,29.5 81.9,41.5"
                    {...NS}
                />
            </g>

            {/* Recessed pedestal base */}
            <path
                d="M 107.9 103 V 109 L 184.1 153 L 211.8 137 V 131 M 184.1 147 V 153"
                {...NS}
            />

            {/* Main body (top, front, and visible right face clipped behind output tray) */}
            <polygon
                points="94,43 135.6,19 225.6,71 184.1,95"
                {...NS}
            />
            <polygon
                points="94,43 184.1,95 184.1,147 94,95"
                {...NS}
            />
            <path
                d="M 225.6 71 V 103 M 184.1 147 L 211.8 131"
                {...NS}
            />

            {/* Top deck lid seam and control panel (display + three round keys) */}
            <line x1={146} y1={73} x2={187.5} y2={49} {...NS} />
            <polygon
                points="178.9,62 203.1,76 213.5,70 189.3,56"
                {...NS}
            />
            <g transform="matrix(0.866025 0.5 0.866025 -0.5 166.7 71)">
                <circle cx={0} cy={0} r={3.5} {...NS} />
            </g>
            <g transform="matrix(0.866025 0.5 0.866025 -0.5 177.1 77)">
                <circle cx={0} cy={0} r={3.5} {...NS} />
            </g>
            <g transform="matrix(0.866025 0.5 0.866025 -0.5 187.5 83)">
                <circle cx={0} cy={0} r={3.5} {...NS} />
            </g>

            {/* Front face drum window and projected circular drum */}
            <polygon
                points="100.9,51 139,73 139,117 100.9,95"
                {...NS}
            />
            <g transform="matrix(0.866025 0.5 0 1 120 84)">
                <circle cx={0} cy={0} r={16} {...NS} />
                <g className="printer-drum" style={DRUM_STYLE}>
                    <circle
                        cx={0}
                        cy={0}
                        r={10.5}
                        strokeDasharray="4 5.5"
                        {...NS}
                    />
                    <line x1={0} y1={-10.5} x2={0} y2={-6.5} {...NS} />
                    <circle cx={0} cy={0} r={3} {...NS} />
                </g>
            </g>

            {/* Front face vertical ink cylinder bay */}
            <polygon
                points="152.9,93 170.2,103 170.2,133 152.9,123"
                {...NS}
            />
            <polygon
                points="156.4,87 166.7,93 166.7,101 156.4,95"
                {...NS}
            />
            <line x1={152.9} y1={101} x2={170.2} y2={111} {...NS} />

            {/* Right receiving tray with vertical paper catch lip */}
            <polygon
                points="189.3,118 220.4,100 265.5,126 234.3,144"
                {...NS}
            />
            <polygon
                points="234.3,144 265.5,126 265.5,118 234.3,136"
                {...NS}
            />

            {/* Printed sheet resting on output tray (ink-blue accent) */}
            <polygon
                points="203.1,118 220.4,108 248.2,124 230.8,134"
                stroke={INK_BLUE}
                {...NS}
            />
        </svg>
    );
}

/** Variant C: side elevation with dotted ink-blue paper path around the drum. */
export function PrinterArtC({ className }: PrinterArtProps) {
    return (
        <svg {...SVG_BASE_PROPS} className={className}>
            <SideElevationBody accentDrum={false} />
            <path
                id="printer-paper-path"
                d={SIDE_PAPER_PATH}
                stroke={INK_BLUE}
                strokeDasharray="1.5 4.5"
                {...NS}
            />
        </svg>
    );
}
