import { useCallback, useEffect, useState } from "react";

// Every page of the app. Hash routing keeps it a plain static site (no server rewrites, no router dependency).
export const NAV = [
  { id: "overview", label: "Overview", icon: "▦" },
  { id: "audit", label: "Website Audit", icon: "⌕" },
  { id: "assistant", label: "AI SEO Assistant", icon: "✦" },
  { id: "analytics", label: "SEO Analytics", icon: "◔" },
  { id: "history", label: "Audit History", icon: "☰" },
  { id: "reports", label: "Reports", icon: "⎘" },
  { id: "settings", label: "Settings", icon: "⚙" },
];
const IDS = NAV.map((n) => n.id);

export function parseHash(hash) {
  const raw = String(hash || "").replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const params = Object.fromEntries(new URLSearchParams(query));
  return { page: IDS.includes(path) ? path : "overview", params };
}

export const hrefFor = (page, params) => {
  const q = params ? new URLSearchParams(params).toString() : "";
  return `#/${page}${q ? `?${q}` : ""}`;
};

export function useHashRoute() {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const navigate = useCallback((page, params) => { window.location.hash = hrefFor(page, params); }, []);
  return { ...route, navigate };
}
