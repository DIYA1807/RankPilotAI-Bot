export default function ComparisonPanel({ comparison }) {
  if (!comparison) return null;
  const { previousDate, previousScore, scoreChange, resolved, added } = comparison;

  const list = (title, items, color) => (
    <div style={{ flex: 1, minWidth: "200px" }}>
      <div style={{ color, fontSize: "11px", marginBottom: "6px" }}>{title} ({items.length})</div>
      {items.length === 0
        ? <div style={{ color: "#7d889c", fontSize: "12px" }}>None</div>
        : items.map((i) => <div key={i} style={{ color: "#aaa", fontSize: "12px", marginBottom: "3px" }}>{i}</div>)}
    </div>
  );

  return (
    <div style={{ background: "#111826", border: "1px solid #1f2a3d", borderRadius: "8px", padding: "16px 20px", marginBottom: "20px" }}>
      <div style={{ color: "#aaa", fontSize: "11px", marginBottom: "12px" }}>
        VS PREVIOUS AUDIT ({new Date(previousDate).toLocaleString()}): {comparison.scoreComparable === false
          ? `previous score was ${previousScore}, but it was scored by the older AI method, so the change is not comparable`
          : `score was ${previousScore}, change ${scoreChange > 0 ? "+" : ""}${scoreChange}`}
      </div>
      <div style={{ display: "flex", gap: "16px", flexWrap: "wrap" }}>
        {list("RESOLVED", resolved, "#34d399")}
        {list("NEW ISSUES", added, "#f87171")}
      </div>
    </div>
  );
}
