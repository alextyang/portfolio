import type { ReactNode } from "react";

const qualities = {
  green: { level: 4, color: "#23743b" },
  yellow: { level: 3, color: "#805b00" },
  orange: { level: 2, color: "#a34700" },
  red: { level: 1, color: "#b42318" },
} as const;

export function QualityTag({
  quality,
  children,
}: {
  quality: keyof typeof qualities;
  children: ReactNode;
}) {
  const { level, color } = qualities[quality];

  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap align-middle font-medium"
      style={{
        color,
        background: "transparent",
        border: "1px solid currentColor",
        borderRadius: 9999,
        padding: "0 9px",
        fontSize: 12,
        lineHeight: "20px",
      }}
    >
      <svg
        width="18"
        height="16"
        viewBox="0 0 18 16"
        role="img"
        aria-label={`Quality ${level} of 4`}
        className="shrink-0"
      >
        {[4, 7, 10, 13].map((height, index) => (
          <rect
            key={height}
            x={1 + index * 4}
            y={15 - height}
            width="2.5"
            height={height}
            fill={index < level ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="0.75"
          />
        ))}
      </svg>
      {children}
    </span>
  );
}
