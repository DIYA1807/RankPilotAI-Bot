import { useState } from "react";

const CAT_COLORS = {
  Meta: "#34d399",
  Content: "#38bdf8",
  OpenGraph: "#a78bfa",
  Schema: "#fbbf24",
  Performance: "#f87171",
  Accessibility: "#ff9f43",
  Technical: "#7dd3fc",
};

export default function IssueCard({ issue }) {
  const [open, setOpen] = useState(false);
  const sevColor = issue.severity === "critical" ? "#f87171" : issue.severity === "warning" ? "#fbbf24" : "#38bdf8";
  const catColor = CAT_COLORS[issue.category] || "#aaa";

  return (
    <div
      onClick={() => setOpen(!open)}
      style={{
        background: "#111826",
        border: `1px solid ${open ? sevColor + "66" : "#1f2a3d"}`,
        borderLeft: `3px solid ${sevColor}`,
        borderRadius: "6px",
        padding: "12px 16px",
        cursor: "pointer",
        marginBottom: "8px",
        transition: "border-color 0.2s",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span style={{ color: sevColor, fontSize: "10px", fontFamily: "inherit", textTransform: "uppercase", fontWeight: "bold", minWidth: "52px" }}>
            {issue.severity}
          </span>
          <span style={{ color: "#e0e0e0", fontSize: "13px", fontFamily: "inherit" }}>{issue.title}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ color: catColor, fontSize: "10px", fontFamily: "inherit", border: `1px solid ${catColor}44`, padding: "2px 7px", borderRadius: "3px" }}>
            {issue.category}
          </span>
          <span style={{ color: "#6b7689", fontSize: "11px" }}>{open ? "▲" : "▼"}</span>
        </div>
      </div>

      {open && (
        <div style={{ marginTop: "10px", borderTop: "1px solid #1f2a3d", paddingTop: "10px" }}>
          <p style={{ color: "#aaa", fontSize: "12px", fontFamily: "inherit", marginBottom: "8px", lineHeight: "1.7" }}>
            {issue.description}
          </p>
          <div style={{ background: "#0a1a10", border: "1px solid #34d39922", borderRadius: "4px", padding: "8px 12px" }}>
            <span style={{ color: "#34d399", fontSize: "11px", fontFamily: "inherit" }}>✦ FIX: </span>
            <span style={{ color: "#ccc", fontSize: "11px", fontFamily: "inherit" }}>{issue.fix}</span>
          </div>
          {issue.code && (
            <pre style={{
              background: "#0e1420", color: "#7dd3fc", fontSize: "11px",
              fontFamily: "monospace", padding: "10px 12px", borderRadius: "4px",
              marginTop: "8px", overflowX: "auto", whiteSpace: "pre-wrap",
              border: "1px solid #1e3a5a",
            }}>
              {issue.code}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
