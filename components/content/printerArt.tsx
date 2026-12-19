const INK_BLUE = "rgb(45, 56, 138)";

export const PRINTER_DISPLAY_WIDTH = 220;
export const PRINTER_DISPLAY_HEIGHT = 88;
export const PRINTER_VIEW_BOX = "0 16 320 128";

const NS = { vectorEffect: "non-scaling-stroke" as const };

export interface PrinterArtProps {
    className?: string;
    filled?: boolean;
}

/**
 * Variant A: flat orthographic side-view risograph duplicator.
 * Outline when off; filled with paper-coloured knockout details when on.
 * Source geometry for scripts/bake-footer-printer.mjs (docs/reports/print-toggle/printer-a.svg).
 */
export function PrinterArtA({ className, filled = false }: PrinterArtProps) {
    if (filled) {
        return (
            <svg
                viewBox={PRINTER_VIEW_BOX}
                width={PRINTER_DISPLAY_WIDTH}
                height={PRINTER_DISPLAY_HEIGHT}
                strokeLinecap="square"
                strokeLinejoin="miter"
                role="img"
                aria-hidden={true}
                focusable={false}
                className={className}
            >
                <rect x={80} y={24} width={88} height={8} fill={INK_BLUE} stroke={INK_BLUE} strokeWidth={1} {...NS} />
                <rect x={80} y={32} width={136} height={80} fill={INK_BLUE} stroke={INK_BLUE} strokeWidth={1} {...NS} />
                <rect x={96} y={112} width={104} height={16} fill={INK_BLUE} stroke={INK_BLUE} strokeWidth={1} {...NS} />
                <rect x={104} y={128} width={16} height={8} fill={INK_BLUE} stroke={INK_BLUE} strokeWidth={1} {...NS} />
                <rect x={176} y={128} width={16} height={8} fill={INK_BLUE} stroke={INK_BLUE} strokeWidth={1} {...NS} />

                <polygon points="16,64 80,80 80,96 48,72" fill={INK_BLUE} />
                <path d="M 16 56 V 64 L 80 80" fill="none" stroke={INK_BLUE} strokeWidth={3.2} {...NS} />
                <line x1={48} y1={72} x2={80} y2={96} stroke={INK_BLUE} strokeWidth={2.2} {...NS} />
                <line x1={24} y1={59} x2={72} y2={71} stroke={INK_BLUE} strokeWidth={1.8} {...NS} />
                <line x1={24} y1={54} x2={72} y2={66} stroke={INK_BLUE} strokeWidth={2.0} {...NS} />

                <polygon points="216,80 256,80 216,96" fill={INK_BLUE} />
                <path d="M 216 80 H 296 L 304 72" fill="none" stroke={INK_BLUE} strokeWidth={3.2} {...NS} />
                <line x1={216} y1={96} x2={256} y2={80} stroke={INK_BLUE} strokeWidth={2.2} {...NS} />
                <rect x={232} y={72.5} width={56} height={4.5} fill={INK_BLUE} />
                <line x1={230} y1={77.5} x2={290} y2={77.5} stroke="#ffffff" strokeWidth={1.4} {...NS} />

                <line x1={80} y1={32} x2={168} y2={32} stroke="#ffffff" strokeWidth={2.2} {...NS} />
                <line x1={96} y1={112} x2={200} y2={112} stroke="#ffffff" strokeWidth={2.2} {...NS} />
                <line x1={104} y1={128} x2={120} y2={128} stroke="#ffffff" strokeWidth={2.0} {...NS} />
                <line x1={176} y1={128} x2={192} y2={128} stroke="#ffffff" strokeWidth={2.0} {...NS} />
                <line x1={78} y1={72} x2={88} y2={72} stroke="#ffffff" strokeWidth={2.2} {...NS} />
                <line x1={208} y1={72} x2={218} y2={72} stroke="#ffffff" strokeWidth={2.2} {...NS} />

                <rect x={88} y={40} width={64} height={64} fill="#ffffff" stroke="#ffffff" strokeWidth={1.2} {...NS} />
                <circle cx={120} cy={72} r={24} fill={INK_BLUE} />
                <circle cx={120} cy={72} r={16} fill="none" stroke="#ffffff" strokeWidth={1.8} strokeDasharray="4 6" {...NS} />
                <line x1={120} y1={56} x2={120} y2={64} stroke="#ffffff" strokeWidth={1.8} {...NS} />
                <circle cx={120} cy={72} r={4} fill="#ffffff" />

                <rect x={168} y={40} width={40} height={8} fill="#ffffff" />
                <circle cx={172} cy={60} r={4.2} fill="#ffffff" />
                <circle cx={188} cy={60} r={4.2} fill="#ffffff" />
                <circle cx={204} cy={60} r={4.2} fill="#ffffff" />

                <rect x={168} y={92} width={8} height={8} fill="none" stroke="#ffffff" strokeWidth={1.9} {...NS} />
                <rect x={176} y={88} width={32} height={16} fill="none" stroke="#ffffff" strokeWidth={1.9} {...NS} />
                <line x1={200} y1={88} x2={200} y2={104} stroke="#ffffff" strokeWidth={1.9} {...NS} />
            </svg>
        );
    }

    return (
        <svg
            viewBox={PRINTER_VIEW_BOX}
            width={PRINTER_DISPLAY_WIDTH}
            height={PRINTER_DISPLAY_HEIGHT}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="square"
            strokeLinejoin="miter"
            role="img"
            aria-hidden={true}
            focusable={false}
            className={className}
        >
            <rect x={80} y={24} width={88} height={8} {...NS} />
            <path d="M 80 68 V 32 H 216 V 68 M 216 76 V 112 H 80 V 76" {...NS} />
            <rect x={96} y={112} width={104} height={16} {...NS} />
            <rect x={104} y={128} width={16} height={8} {...NS} />
            <rect x={176} y={128} width={16} height={8} {...NS} />
            <rect x={88} y={40} width={64} height={64} {...NS} />
            <circle cx={120} cy={72} r={24} {...NS} />
            <circle cx={120} cy={72} r={16} strokeDasharray="4 6" {...NS} />
            <line x1={120} y1={56} x2={120} y2={64} {...NS} />
            <circle cx={120} cy={72} r={4} {...NS} />
            <rect x={168} y={40} width={40} height={8} {...NS} />
            <circle cx={172} cy={60} r={4} {...NS} />
            <circle cx={188} cy={60} r={4} {...NS} />
            <circle cx={204} cy={60} r={4} {...NS} />
            <rect x={168} y={92} width={8} height={8} {...NS} />
            <rect x={176} y={88} width={32} height={16} {...NS} />
            <line x1={200} y1={88} x2={200} y2={104} {...NS} />
            <line x1={16} y1={56} x2={16} y2={64} {...NS} />
            <line x1={16} y1={64} x2={80} y2={80} {...NS} />
            <line x1={48} y1={72} x2={80} y2={96} {...NS} />
            <line x1={24} y1={60} x2={72} y2={72} {...NS} />
            <line x1={24} y1={56} x2={72} y2={68} {...NS} />
            <path d="M 216 80 H 296 L 304 72" {...NS} />
            <line x1={216} y1={96} x2={256} y2={80} {...NS} />
            <line x1={232} y1={76} x2={288} y2={76} {...NS} />
        </svg>
    );
}
