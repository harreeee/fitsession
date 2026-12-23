"use client";

type Point = { x: number; y: number; label: string };

/** Small dependency-free line chart. Points are in time order; x is a timestamp. */
export default function LineChart({ points, unit, ariaLabel }: { points: Point[]; unit: string; ariaLabel: string }) {
  if (points.length === 0) return null;
  const width = 320;
  const height = 140;
  const pad = { l: 36, r: 10, t: 10, b: 22 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  const minY = Math.min(...ys) - Math.max(spanY * 0.15, 0.5);
  const maxY = Math.max(...ys) + Math.max(spanY * 0.15, 0.5);
  const sx = (x: number) => pad.l + (maxX === minX ? (width - pad.l - pad.r) / 2 : ((x - minX) / (maxX - minX)) * (width - pad.l - pad.r));
  const sy = (y: number) => pad.t + (1 - (y - minY) / (maxY - minY)) * (height - pad.t - pad.b);
  const path = points.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
  const ticks = [maxY, (maxY + minY) / 2, minY];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={ariaLabel}>
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={pad.l} x2={width - pad.r} y1={sy(tick)} y2={sy(tick)} stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
          <text x={pad.l - 6} y={sy(tick) + 3} textAnchor="end" fontSize="9" fill="#71717a">
            {tick.toFixed(1)}
          </text>
        </g>
      ))}
      <path d={path} fill="none" stroke="#facc15" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p) => (
        <circle key={`${p.x}-${p.y}`} cx={sx(p.x)} cy={sy(p.y)} r={points.length > 40 ? 1.5 : 3} fill="#facc15">
          <title>{`${p.label}: ${p.y.toFixed(1)} ${unit}`}</title>
        </circle>
      ))}
      <text x={pad.l} y={height - 6} fontSize="9" fill="#71717a">{points[0].label}</text>
      <text x={width - pad.r} y={height - 6} fontSize="9" fill="#71717a" textAnchor="end">{points[points.length - 1].label}</text>
    </svg>
  );
}
