// Plan checks for the API. Every paid feature and every usage limit is enforced here, on the server,
// from the subscription stored in the database. Nothing the browser sends is trusted for this.
import { hasFeature, limitsFor, planRank, PLAN_ORDER } from "./plans.js";
import { resolveSubscription, getUsage, recordUsage, LIMIT_KEY } from "./store.js";
import { nextPeriodStart } from "./plans.js";

const lowestPlanWith = (feature) => PLAN_ORDER.find((p) => hasFeature(p, feature)) || "business";

// HTTP 402 with a code the frontend turns into an upgrade prompt.
export const planRequired = (res, feature) => {
  const needs = lowestPlanWith(feature);
  return res.status(402).json({ error: `This feature is part of the ${needs[0].toUpperCase()}${needs.slice(1)} plan.`, code: "plan_required", feature, requiredPlan: needs });
};
export const limitReached = (res, kind, used, limit) =>
  res.status(402).json({
    error: limit === 0 ? "Your plan does not include this feature." : `You have used all ${limit} ${kind === "audit" ? "audits" : "AI generations"} of this month's allowance.`,
    code: "limit_reached", kind, used, limit, resetsAt: nextPeriodStart(),
  });

// Adds req.plan ("free" | "pro" | "business") for the signed-in user.
export function loadPlan(req, res, next) {
  req.plan = req.user ? resolveSubscription(req.user.id).plan : "free";
  next();
}

export const requireFeature = (feature) => (req, res, next) => {
  const plan = req.plan || (req.user ? resolveSubscription(req.user.id).plan : "free");
  req.plan = plan;
  if (!hasFeature(plan, feature)) return planRequired(res, feature);
  next();
};

// Checks the monthly allowance before the work starts. Counting happens afterwards with countUse(), so a failed
// audit or a cached result does not use up the allowance. Returns true (after sending the 402) when the limit is reached.
export function quotaExceeded(req, res, kind) {
  const plan = req.plan || (req.user ? resolveSubscription(req.user.id).plan : "free");
  req.plan = plan;
  const limit = limitsFor(plan)[LIMIT_KEY[kind]];
  const used = getUsage(req.user.id, kind);
  if (limit !== null && used >= limit) { limitReached(res, kind, used, limit); return true; }
  return false;
}
export const requireQuota = (kind) => (req, res, next) => (quotaExceeded(req, res, kind) ? undefined : next());
export const countUse = (req, kind) => {
  try { recordUsage(req.user.id, kind); } catch (err) { console.error("Could not record usage:", err?.message); }
};

export { planRank };
