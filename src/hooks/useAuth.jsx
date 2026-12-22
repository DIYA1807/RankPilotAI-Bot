import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { fetchMe, signIn, signUp, signOut, saveProfile } from "../api/auth";
import { setCsrfToken, setUnauthorizedHandler } from "../api/http";

// Who is signed in. The session itself is an HttpOnly cookie; this only holds the user's public details.
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [expired, setExpired] = useState(false); // the session ended while the app was open
  const userRef = useRef(null);
  userRef.current = user;

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setUser(await fetchMe());
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (userRef.current) setExpired(true);
      setCsrfToken(null);
      setUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const value = useMemo(() => ({
    user, loading, loadError, expired, refresh,
    clearExpired: () => setExpired(false),
    login: async (email, password) => { const u = await signIn(email, password); setExpired(false); setUser(u); return u; },
    register: async (details) => { const u = await signUp(details); setExpired(false); setUser(u); return u; },
    logout: async () => { try { await signOut(); } catch { /* the cookie is cleared by the server; either way this screen is signed out */ } setUser(null); },
    updateProfile: async (details) => { const u = await saveProfile(details); setUser(u); return u; },
  }), [user, loading, loadError, expired, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
