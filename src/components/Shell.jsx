import { useEffect, useState } from "react";
import { NAV, PAGE_TITLES, hrefFor } from "../hooks/useHashRoute";
import { useBilling } from "../hooks/useBilling";

// App frame: sidebar on desktop, slide-in drawer with a top bar on phones.
export default function Shell({ page, user, onSignOut, children }) {
  // Visitors who are not signed in can use the public audit only; the other pages need an account.
  const items = user ? NAV : NAV.filter((n) => n.id === "audit" || n.id === "pricing" || n.id === "feedback");
  const { billing } = useBilling();
  const [open, setOpen] = useState(false);

  useEffect(() => { setOpen(false); }, [page]); // close the drawer after navigating
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="app">
      <div className={`scrim ${open ? "open" : ""}`} onClick={() => setOpen(false)} aria-hidden="true" />
      <aside className={`sidebar ${open ? "open" : ""}`} id="sidebar" aria-label="Main navigation">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">R</div>
          <div>
            <div className="brand-name">RankPilot AI</div>
            <div className="brand-sub">SEO audits and AI fixes</div>
          </div>
        </div>
        <nav className="nav">
          {items.map((item) => (
            <a key={item.id} href={hrefFor(item.id)} aria-current={page === item.id ? "page" : undefined}>
              <span className="ico" aria-hidden="true">{item.icon}</span>
              {item.label}
            </a>
          ))}
        </nav>
        <div className="sidebar-foot">
          {user ? (
            <div className="account">
              <a className="account-link" href={hrefFor("profile")} aria-current={page === "profile" ? "page" : undefined}>
                <span className="avatar" aria-hidden="true">{(user.name || user.email).trim()[0].toUpperCase()}</span>
                <span className="account-text"><strong>{user.name}</strong><small>{user.email}</small>{billing && <small className="plan-badge">{billing.plan[0].toUpperCase() + billing.plan.slice(1)} plan</small>}</span>
              </a>
              <button className="btn sm" onClick={onSignOut}>Sign out</button>
            </div>
          ) : (
            <div className="stack" style={{ marginBottom: 10 }}>
              <p style={{ margin: 0 }}>Sign in to save audits and use the AI assistant.</p>
              <div className="row">
                <a className="btn sm primary" href={hrefFor("login")}>Sign in</a>
                <a className="btn sm" href={hrefFor("signup")}>Create account</a>
              </div>
            </div>
          )}
          Scores are calculated by fixed rules, not by AI.
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="sidebar">
            {open ? "✕" : "☰"}
          </button>
          <strong>{PAGE_TITLES[page]}</strong>
        </header>
        <main className="content" id="main">{children}</main>
      </div>
    </div>
  );
}
