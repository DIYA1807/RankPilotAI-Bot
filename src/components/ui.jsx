import { useEffect, useRef } from "react";

// Small shared building blocks. Styling lives in src/styles.css.

export const scoreTone = (score) =>
  score >= 80 ? { color: "var(--accent)", label: "Good" } : score >= 50 ? { color: "var(--warn)", label: "Fair" } : { color: "var(--crit)", label: "Poor" };

export const formatDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "Unknown date" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
export const formatDateTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "Unknown date" : d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

export function Card({ title, aside, children, className = "" }) {
  return (
    <section className={`card ${className}`}>
      {(title || aside) && (
        <div className="card-title">
          <span>{title}</span>
          {aside && <small>{aside}</small>}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatCard({ label, value, note, tone }) {
  return (
    <div className="card stat">
      <div className="label">{label}</div>
      <div className="value" style={tone ? { color: tone } : undefined}>{value}</div>
      {note && <div className="note">{note}</div>}
    </div>
  );
}

export const Chip = ({ kind = "neutral", children }) => <span className={`chip ${kind}`}>{children}</span>;

export function EmptyState({ icon = "◎", title, children, action }) {
  return (
    <div className="empty">
      <div className="big" aria-hidden="true">{icon}</div>
      <h3>{title}</h3>
      {children && <div style={{ marginBottom: action ? 14 : 0 }}>{children}</div>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div className="notice error" role="alert">
      <div className="row spread">
        <span>✗ {message || "Something went wrong."}</span>
        {onRetry && <button className="btn sm" onClick={onRetry}>Try again</button>}
      </div>
    </div>
  );
}

export function Skeleton({ height = 16, width = "100%", style }) {
  return <div className="skeleton" style={{ height, width, ...style }} aria-hidden="true" />;
}

export function LoadingBlock({ label = "Loading…", rows = 3 }) {
  return (
    <div role="status" aria-live="polite">
      <span style={{ position: "absolute", left: -9999 }}>{label}</span>
      <div className="stack">
        {Array.from({ length: rows }, (_, i) => <Skeleton key={i} height={i === 0 ? 28 : 16} width={i === 0 ? "40%" : `${90 - i * 12}%`} />)}
      </div>
    </div>
  );
}

// Modal confirmation. Esc and the backdrop cancel; focus starts on the safe (cancel) button.
export function ConfirmDialog({ title, children, confirmLabel = "Confirm", danger, busy, onConfirm, onCancel }) {
  const cancelRef = useRef(null);
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e) => e.key === "Escape" && !busy && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);
  return (
    <div className="dialog-wrap" onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <h2 id="dialog-title">{title}</h2>
        <div className="muted" style={{ marginBottom: 18 }}>{children}</div>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button ref={cancelRef} className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className={`btn ${danger ? "danger solid" : "primary"}`} onClick={onConfirm} disabled={busy}>
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
