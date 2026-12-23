// Small area chart for a series of numbers. Callers only render it when there are at least 2 real points.

/**
 * The value range the chart covers. Never less than 2% of the value itself: stretched to its own tiny range, a
 * change of a few cents on a stablecoin wallet would look like a jump or a crash.
 */
export function chartRange(points: number[]): { min: number; span: number } {
  const lo = Math.min(...points), hi = Math.max(...points);
  const span = Math.max(hi - lo, Math.abs(hi) * 0.02) || 1;
  return { min: (lo + hi) / 2 - span / 2, span };
}

export default function Sparkline({ points, height = 44, color = "#4F6BF6" }: { points: number[]; height?: number; color?: string }) {
  const w = 160, h = height, pad = 3;
  const { min, span } = chartRange(points);
  const xy = points.map((v, i) => [pad + (i / (points.length - 1)) * (w - pad * 2), h - pad - ((v - min) / span) * (h - pad * 2)]);
  const line = xy.map((p) => p.join(",")).join(" ");
  const area = `${pad},${h} ${line} ${w - pad},${h}`;
  const gid = `ffspark-${color.replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ display: "block" }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#${gid})`} />
      <polyline points={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
