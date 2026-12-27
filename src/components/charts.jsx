// Dependency-free SVG charts. They draw exactly the numbers they are given.
import { scoreTone, formatDate } from "./ui";

const toneFor = (v) => scoreTone(v).color;

// Score over time. points: [{ label, score, title }] in chronological order.
export function LineChart({ points, height = 220 }) {
  const W = 640, H = height, L = 34, R = 14, T = 12, B = 28;
  const iw = W - L - R, ih = H - T - B;
  const x = (i) => (points.length === 1 ? L + iw / 2 : L + (i / (points.length - 1)) * iw);
  const y = (v) => T + ih - (Math.max(0, Math.min(100, v)) / 100) * ih;
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(" ");
  const ticks = points.length <= 6 ? points.map((_, i) => i) : [0, Math.floor(points.length / 2), points.length - 1];
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Score trend over ${points.length} audits`}>
      {[0, 25, 50, 75, 100].map((g) => (
        <g key={g}>
          <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="var(--border)" strokeWidth="1" />
          <text x={L - 8} y={y(g) + 4} textAnchor="end">{g}</text>
        </g>
      ))}
      {points.length > 1 && <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
      {points.map((p, i) => (
        <circle key={i} cx={x(i)} cy={y(p.score)} r="4.5" fill="var(--surface)" stroke={toneFor(p.score)} strokeWidth="2.5">
          <title>{p.title || `${p.label}: ${p.score}`}</title>
        </circle>
      ))}
      {ticks.map((i) => (
        <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 && points.length > 1 ? "start" : i === points.length - 1 && points.length > 1 ? "end" : "middle"}>{points[i].label}</text>
      ))}
    </svg>
  );
}

// segments: [{ label, value, color }]
export function Donut({ segments, centerValue, centerLabel, size = 170 }) {
  const total = segments.reduce((a, s) => a + s.value, 0);
  const r = 62, c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg className="chart" style={{ width: size, height: size, margin: "0 auto" }} viewBox="0 0 160 160" role="img"
      aria-label={segments.map((s) => `${s.label}: ${s.value}`).join(", ") || "No data"}>
      <circle cx="80" cy="80" r={r} fill="none" stroke="var(--border)" strokeWidth="16" />
      {total > 0 && segments.filter((s) => s.value > 0).map((s) => {
        const len = (s.value / total) * c;
        const el = (
          <circle key={s.label} cx="80" cy="80" r={r} fill="none" stroke={s.color} strokeWidth="16"
            strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} transform="rotate(-90 80 80)">
            <title>{`${s.label}: ${s.value}`}</title>
          </circle>
        );
        offset += len;
        return el;
      })}
      <text x="80" y="82" textAnchor="middle" style={{ fill: "var(--text)", fontSize: 26, fontWeight: 700 }}>{centerValue}</text>
      <text x="80" y="100" textAnchor="middle">{centerLabel}</text>
    </svg>
  );
}

export function Legend({ items }) {
  return (
    <div className="legend">
      {items.map((s) => <span key={s.label}><i style={{ background: s.color }} />{s.label} <b style={{ color: "var(--text)" }}>{s.value}</b></span>)}
    </div>
  );
}

// rows: [{ label, value (0-100), display, color, title }]
export function HBars({ rows }) {
  return (
    <div>
      {rows.map((r) => (
        <div className="bar-row" key={r.label} title={r.title}>
          <span className="truncate">{r.label}</span>
          <div className="bar-track" role="img" aria-label={`${r.label}: ${r.display ?? r.value}`}>
            <div className="bar-fill" style={{ width: `${Math.max(0, Math.min(100, r.value))}%`, background: r.color || toneFor(r.value) }} />
          </div>
          <span style={{ textAlign: "right", fontWeight: 600 }}>{r.display ?? r.value}</span>
        </div>
      ))}
    </div>
  );
}

export { formatDate };
