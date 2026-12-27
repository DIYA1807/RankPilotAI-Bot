import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getBilling } from "../api/billing";

// The signed-in user's plan, limits and usage, as the server reports them. Buttons use it only to show or lock
// things; the server checks the plan again on every request.
const BillingContext = createContext({ billing: null, reload: () => {} });

export function BillingProvider({ user, children }) {
  const [billing, setBilling] = useState(null);
  const userId = user?.id ?? null;

  const reload = useCallback(async () => {
    if (!userId) return null;
    try {
      const next = await getBilling();
      setBilling(next);
      return next;
    } catch {
      return null; // the page still works; locked buttons just stay as they were
    }
  }, [userId]);

  useEffect(() => {
    setBilling(null);
    reload();
  }, [reload]);

  const value = useMemo(() => ({ billing, reload }), [billing, reload]);
  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>;
}

export const useBilling = () => useContext(BillingContext);
export const FEATURE_PLAN = { compare: "Pro", export: "Pro", ai_basic: "Pro", ai_advanced: "Business" };
// null while loading, so nothing is locked by mistake before the server has answered
export const useHasFeature = (feature) => {
  const { billing } = useBilling();
  return billing ? billing.features.includes(feature) : null;
};
