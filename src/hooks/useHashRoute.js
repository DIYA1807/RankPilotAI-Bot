import { useCallback, useEffect, useState } from "react";

// Every page of the app. Hash routing keeps it a plain static site (no server rewrites, no router dependency).
export const NAV = [
  { id: "overview", label: "Overview", icon: "▦" },
  { id: "audit", label: "Website Audit", icon: "⌕" },
  { id: "assistant", label: "AI SEO Assistant", icon: "✦" },
  { id: "analytics", label: "SEO Analytics", icon: "◔" },
  { id: "history", label: "Audit History", icon: "☰" },
  { id: "reports", label: "Reports", icon: "⎘" },
  { id: "billing", label: "Plan and billing", icon: "◈" },
  { id: "pricing", label: "Pricing", icon: "◇" },
  { id: "feedback", label: "Send feedback", icon: "✉" },
  { id: "settings", label: "Settings", icon: "⚙" },
];
// Account pages. They are not in the sidebar: the auth pages are for signed-out visitors, profile is reached from the sidebar's account card.
export const AUTH_PAGES = ["login", "signup", "forgot-password", "reset-password"];
const IDS = [...NAV.map((n) => n.id), "profile", "home", ...AUTH_PAGES];
export const PAGE_TITLES = {
  ...Object.fromEntries(NAV.map((n) => [n.id, n.label])),
  home: "SEO audit for one page", profile: "Profile", login: "Sign in", signup: "Create account", "forgot-password": "Reset password", "reset-password": "New password",
};

export function parseHash(hash) {
  const raw = String(hash || "").replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const params = Object.fromEntries(new URLSearchParams(query));
  // An empty address is the public landing page (signed-in users are sent on to Overview by App).
  return { page: path === "" ? "home" : IDS.includes(path) ? path : "overview", params };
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
