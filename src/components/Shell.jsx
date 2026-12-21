import { useEffect, useState } from "react";
import { NAV, hrefFor } from "../hooks/useHashRoute";

// App frame: sidebar on desktop, slide-in drawer with a top bar on phones.
export default function Shell({ page, children }) {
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
          {NAV.map((item) => (
            <a key={item.id} href={hrefFor(item.id)} aria-current={page === item.id ? "page" : undefined}>
              <span className="ico" aria-hidden="true">{item.icon}</span>
              {item.label}
            </a>
          ))}
        </nav>
        <div className="sidebar-foot">Audits are saved on your server. Scores are calculated by fixed rules, not by AI.</div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="sidebar">
            {open ? "✕" : "☰"}
          </button>
          <strong>{NAV.find((n) => n.id === page)?.label}</strong>
        </header>
        <main className="content" id="main">{children}</main>
      </div>
    </div>
  );
}
