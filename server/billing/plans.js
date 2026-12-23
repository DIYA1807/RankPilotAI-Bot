// The single place that defines plans, limits and prices. Nothing else in the app contains a price.
//
// Prices are in minor units (paise for INR, cents for USD): 79900 = ₹799.00.
// The numbers below are PLACEHOLDERS so the app runs out of the box. Set your real prices with the
// BILLING_PRICES_JSON environment variable (same shape as DEFAULT_PRICES) without touching code, and
// limits with BILLING_LIMITS_JSON. Prices are read on every request, so a restart picks up changes.

export const PLAN_ORDER = ["free", "pro", "business"]; // lowest to highest
export const CYCLES = ["monthly", "yearly"];

export const DEFAULT_PRICES = {
  pro: { INR: { monthly: 79900, yearly: 799000 }, USD: { monthly: 900, yearly: 9000 } },
  business: { INR: { monthly: 249900, yearly: 2499000 }, USD: { monthly: 2900, yearly: 29000 } },
};

// limits: audits and ai are per calendar month (UTC); history = how many of the newest audits stay viewable (null = all).
export const DEFAULT_LIMITS = {
  free: { audits: 5, ai: 0, history: 10 },
  pro: { audits: 100, ai: 100, history: null },
  business: { audits: 500, ai: 400, history: null },
};

// What each plan can do. The server checks these names; the frontend only mirrors them to show or lock buttons.
//   compare   audit comparison with the previous audit of the same page
//   export    PDF, HTML and JSON report files (they are built in the browser, see README)
//   ai_basic  AI fix assistant, meta title and description generator
//   ai_advanced  content analysis and the optimisation plan
//   priority  priority access to new features (a label, there is no separate queue)
export const FEATURES = {
  free: [],
  pro: ["compare", "export", "ai_basic"],
  business: ["compare", "export", "ai_basic", "ai_advanced", "priority"],
};

// Limits (audits, AI generations, history) are listed from the numbers above, so only the other benefits are written out here.
export const PLAN_INFO = {
  free: { name: "Free", tagline: "Try RankPilot on a few pages", highlights: ["Basic SEO report and recommendations", "Copy-ready report summary"] },
  pro: { name: "Pro", tagline: "For site owners who fix and track", highlights: ["AI fix assistant", "AI meta title and description generator", "Comparison with your previous audit", "PDF, HTML and JSON report exports"] },
  business: { name: "Business", tagline: "For agencies and teams", highlights: ["Everything in Pro", "Advanced analysis: content analysis and optimisation plan", "Priority access to new features"] },
};

function readJsonEnv(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${name} is not valid JSON.`);
  }
}

const isMinor = (n) => Number.isInteger(n) && n > 0;

export function getPrices() {
  const prices = readJsonEnv("BILLING_PRICES_JSON", DEFAULT_PRICES);
  for (const plan of ["pro", "business"]) {
    for (const [currency, byCycle] of Object.entries(prices?.[plan] || {})) {
      for (const cycle of CYCLES) {
        if (!isMinor(byCycle?.[cycle])) throw new Error(`BILLING_PRICES_JSON: ${plan}.${currency}.${cycle} must be a positive whole number of paise/cents.`);
      }
    }
  }
  return prices;
}

export function getLimits() {
  const override = readJsonEnv("BILLING_LIMITS_JSON", {});
  const out = {};
  for (const plan of PLAN_ORDER) out[plan] = { ...DEFAULT_LIMITS[plan], ...(override[plan] || {}) };
  return out;
}

// Currencies a customer may pay in. USD needs "international payments" switched on in your Razorpay account.
export const enabledCurrencies = () =>
  String(process.env.BILLING_CURRENCIES || "INR,USD").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);

export const planRank = (plan) => PLAN_ORDER.indexOf(plan);
export const isPaidPlan = (plan) => plan === "pro" || plan === "business";
export const hasFeature = (plan, feature) => (FEATURES[plan] || []).includes(feature);
export const limitsFor = (plan) => getLimits()[plan] || getLimits().free;

// Returns the price in minor units, or null when that plan/currency/cycle is not on sale.
export function priceFor(plan, currency, cycle) {
  if (!enabledCurrencies().includes(currency)) return null;
  const value = getPrices()?.[plan]?.[currency]?.[cycle];
  return isMinor(value) ? value : null;
}

// Everything the pricing page needs, with no secrets.
export function publicCatalog() {
  const prices = getPrices();
  const limits = getLimits();
  const currencies = enabledCurrencies();
  return {
    currencies,
    cycles: CYCLES,
    plans: PLAN_ORDER.map((id) => ({
      id,
      ...PLAN_INFO[id],
      limits: limits[id],
      features: FEATURES[id],
      prices: id === "free" ? null : Object.fromEntries(currencies.filter((c) => prices[id]?.[c]).map((c) => [c, prices[id][c]])),
    })),
  };
}

// Calendar helpers (UTC). Adding a month to Jan 31 gives Feb 28, not Mar 3.
export function addPeriod(date, cycle) {
  const d = new Date(date);
  const months = cycle === "yearly" ? 12 : 1;
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

export const usagePeriod = (now = new Date()) => `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
export const nextPeriodStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
