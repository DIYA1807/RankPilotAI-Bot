export default function ErrorBanner({ message, hint }) {
  return (
    <div style={{
      background: "#140808",
      border: "1px solid #f8717144",
      borderLeft: "3px solid #f87171",
      borderRadius: "6px",
      padding: "12px 16px",
      marginBottom: "20px",
    }}>
      <div style={{ color: "#f87171", fontSize: "12px", fontFamily: "inherit", marginBottom: hint ? "4px" : 0 }}>
        ✗ {message}
      </div>
      {hint && (
        <div style={{ color: "#8590a3", fontSize: "11px", fontFamily: "inherit" }}>→ {hint}</div>
      )}
    </div>
  );
}
