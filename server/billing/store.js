// Subscriptions, payments, webhook events and usage counters (SQLite, parameterized queries only).
// A paid plan becomes active in exactly one place: applyPaidPayment(), and only the payment routes call it
// after the payment provider has confirmed the payment on the server.
import { db } from "../db.js";
import { addPeriod, isPaidPlan, planRank, priceFor, usagePeriod, nextPeriodStart, limitsFor, FEATURES } from "./plans.js";

export class BillingError extends Error {
  constructor(code, message, status = 400, extra = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

const nowIso = () => new Date().toISOString();
const MIN_CHARGE = { INR: 100, USD: 50 }; // smallest amount most providers accept, in minor units

// Runs fn inside one transaction (fn must be synchronous). Rolls back when it throws.
// Calls inside a running transaction join it, so the webhook can record its event and apply the payment atomically.
let depth = 0;
export function transaction(fn) {
  if (depth > 0) return fn();
  db.exec("BEGIN IMMEDIATE");
  depth = 1;
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch { /* already rolled back */ }
    throw err;
  } finally {
    depth = 0;
  }
}

// ---- subscriptions ----
const publicSub = (r) =>
  r && {
    plan: r.plan, status: r.status, billingCycle: r.billing_cycle, currency: r.currency, provider: r.provider,
    startedAt: r.started_at, currentPeriodStart: r.current_period_start, renewalDate: r.current_period_end,
    cancelAtPeriodEnd: Boolean(r.cancel_at_period_end), scheduledPlan: r.scheduled_plan, canceledAt: r.canceled_at,
  };

// Expiry is applied here, whenever a subscription is looked at: a period that has ended turns the row into
// "expired" and the user is on the Free plan from that moment. Nothing depends on a background job running.
export function resolveSubscription(userId) {
  let row = db.prepare("SELECT * FROM subscriptions WHERE user_id = ?").get(userId);
  if (row && row.status === "active" && new Date(row.current_period_end).getTime() <= Date.now()) {
    db.prepare("UPDATE subscriptions SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'active'").run(nowIso(), row.id);
    row = db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(row.id);
  }
  const active = Boolean(row && row.status === "active");
  return { plan: active ? row.plan : "free", row, active };
}

// ---- usage (per UTC calendar month) ----
// kind is the counter name: "audit" or "ai". The plan limit with the same meaning is limits.audits / limits.ai.
export function getUsage(userId, kind, now = new Date()) {
  const r = db.prepare("SELECT count FROM usage_counters WHERE user_id = ? AND period = ? AND kind = ?").get(userId, usagePeriod(now), kind);
  return r ? Number(r.count) : 0;
}
export function recordUsage(userId, kind, now = new Date()) {
  db.prepare(
    "INSERT INTO usage_counters (user_id, period, kind, count) VALUES (?, ?, ?, 1) ON CONFLICT (user_id, period, kind) DO UPDATE SET count = count + 1",
  ).run(userId, usagePeriod(now), kind);
}
export const LIMIT_KEY = { audit: "audits", ai: "ai" };

// Everything the dashboard shows about a user's plan, computed on the server.
export function getBillingState(userId) {
  const { plan, row } = resolveSubscription(userId);
  const limits = limitsFor(plan);
  const meter = (kind) => ({ used: getUsage(userId, kind), limit: limits[LIMIT_KEY[kind]], resetsAt: nextPeriodStart() });
  return {
    plan,
    subscription: publicSub(row),
    limits,
    features: FEATURES[plan],
    usage: { audits: meter("audit"), ai: meter("ai") },
    historyLimit: limits.history,
  };
}

// Free plans keep the newest N audits viewable; older ones are kept in the database and come back with a paid plan.
export function isWithinHistory(userId, auditId, historyLimit) {
  if (historyLimit == null) return true;
  const newer = db.prepare("SELECT COUNT(*) AS n FROM audits WHERE user_id = ? AND id > ?").get(userId, auditId).n;
  return Number(newer) < historyLimit;
}

// ---- pricing for one checkout ----
export function quote(userId, plan, cycle, currency) {
  if (!isPaidPlan(plan)) throw new BillingError("bad_plan", "Choose the Pro or Business plan.");
  const list = priceFor(plan, currency, cycle);
  if (!list) throw new BillingError("price_unavailable", "That plan is not available in this currency or billing cycle.");
  const { row, active } = resolveSubscription(userId);
  if (!active) return { kind: "new", listPrice: list, amount: list, credit: 0 };
  if (currency !== row.currency) throw new BillingError("currency_mismatch", `Your current plan is billed in ${row.currency}. Wait until it ends to switch currency.`);
  if (planRank(plan) < planRank(row.plan)) {
    throw new BillingError("downgrade_not_allowed_now", "You are already on a higher plan. Schedule the downgrade and subscribe to the lower plan when your current period ends.");
  }
  if (plan === row.plan) return { kind: "renewal", listPrice: list, amount: list, credit: 0 };
  // Upgrade: the unused part of what was already paid is taken off the new plan.
  const start = new Date(row.current_period_start).getTime();
  const end = new Date(row.current_period_end).getTime();
  const remaining = Math.max(end - Date.now(), 0);
  const credit = end > start ? Math.floor((row.amount_paid * remaining) / (end - start)) : 0;
  const amount = Math.max(list - credit, MIN_CHARGE[currency] ?? 100);
  return { kind: "upgrade", listPrice: list, amount, credit: list - amount };
}

// ---- payments ----
export function createPayment({ userId, provider, orderId, plan, cycle, kind, currency, amount, credit, mode }) {
  const t = nowIso();
  const info = db
    .prepare(
      `INSERT INTO payments (user_id, provider, provider_order_id, plan, billing_cycle, kind, currency, amount, credit_applied, mode, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'created', ?, ?)`,
    )
    .run(userId, provider, orderId, plan, cycle, kind, currency, amount, credit, mode, t, t);
  return Number(info.lastInsertRowid);
}

export const toPublicPayment = (r) => ({
  id: r.id, orderId: r.provider_order_id, paymentId: r.provider_payment_id, plan: r.plan, billingCycle: r.billing_cycle, kind: r.kind,
  currency: r.currency, amount: r.amount, creditApplied: r.credit_applied, status: r.status, failureReason: r.failure_reason,
  mode: r.mode, createdAt: r.created_at, paidAt: r.paid_at,
});
export const getPaymentByOrder = (orderId) => db.prepare("SELECT * FROM payments WHERE provider_order_id = ?").get(String(orderId)) || null;
export const listPayments = (userId, limit = 20, offset = 0) =>
  db.prepare("SELECT * FROM payments WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?").all(userId, limit, offset).map(toPublicPayment);
export const countPayments = (userId) => Number(db.prepare("SELECT COUNT(*) AS n FROM payments WHERE user_id = ?").get(userId).n);

export function markPending(paymentRowId, providerPaymentId) {
  db.prepare("UPDATE payments SET status = 'pending', provider_payment_id = COALESCE(?, provider_payment_id), updated_at = ? WHERE id = ? AND status IN ('created', 'pending', 'failed')")
    .run(providerPaymentId || null, nowIso(), paymentRowId);
}
// A failure never overwrites a payment that was already paid.
export function markFailed(paymentRowId, reason, providerPaymentId) {
  db.prepare("UPDATE payments SET status = 'failed', failure_reason = ?, provider_payment_id = COALESCE(?, provider_payment_id), updated_at = ? WHERE id = ? AND status != 'paid'")
    .run(String(reason || "Payment failed").slice(0, 200), providerPaymentId || null, nowIso(), paymentRowId);
}

// Marks the payment as paid and starts or extends the subscription. Safe to call twice (the verify call and the
// webhook can both arrive): only the first call changes anything. Returns { applied }.
export function applyPaidPayment(paymentRowId, providerPaymentId) {
  return transaction(() => {
    const p = db.prepare("SELECT * FROM payments WHERE id = ?").get(paymentRowId);
    if (!p) throw new BillingError("payment_not_found", "Payment not found.", 404);
    const t = nowIso();
    const claimed = db
      .prepare("UPDATE payments SET status = 'paid', provider_payment_id = COALESCE(?, provider_payment_id), failure_reason = NULL, paid_at = ?, updated_at = ? WHERE id = ? AND status != 'paid'")
      .run(providerPaymentId || null, t, t, p.id).changes;
    if (claimed === 0) return { applied: false };

    const sub = db.prepare("SELECT * FROM subscriptions WHERE user_id = ?").get(p.user_id);
    const stillActive = sub && sub.status === "active" && new Date(sub.current_period_end).getTime() > Date.now();
    let start, end, amountPaid, startedAt;
    if (stillActive && sub.plan === p.plan) {
      // Renewal: the new period is added after the one that is running, nothing paid for is lost.
      start = sub.current_period_start;
      end = addPeriod(sub.current_period_end, p.billing_cycle).toISOString();
      amountPaid = sub.amount_paid + p.amount;
      startedAt = sub.started_at;
    } else {
      start = t;
      end = addPeriod(t, p.billing_cycle).toISOString();
      amountPaid = p.amount + p.credit_applied;
      startedAt = stillActive ? sub.started_at : t;
    }
    db.prepare(
      `INSERT INTO subscriptions (user_id, plan, status, billing_cycle, currency, amount_paid, provider, started_at, current_period_start, current_period_end, cancel_at_period_end, scheduled_plan, canceled_at, created_at, updated_at)
       VALUES (?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET plan = excluded.plan, status = 'active', billing_cycle = excluded.billing_cycle, currency = excluded.currency,
         amount_paid = excluded.amount_paid, provider = excluded.provider, started_at = excluded.started_at, current_period_start = excluded.current_period_start,
         current_period_end = excluded.current_period_end, cancel_at_period_end = 0, scheduled_plan = NULL, canceled_at = NULL, updated_at = excluded.updated_at`,
    ).run(p.user_id, p.plan, p.billing_cycle, p.currency, amountPaid, p.provider, startedAt, start, end, t, t);
    return { applied: true };
  });
}

// Remembers a webhook event id. Returns false when this event was already handled.
export function recordWebhookEvent(provider, eventId, type) {
  try {
    db.prepare("INSERT INTO webhook_events (provider, event_id, type, received_at) VALUES (?, ?, ?, ?)").run(provider, eventId, String(type).slice(0, 80), nowIso());
    return true;
  } catch (err) {
    if (/UNIQUE constraint failed/.test(err?.message || "")) return false;
    throw err;
  }
}
export const forgetWebhookEvent = (provider, eventId) => db.prepare("DELETE FROM webhook_events WHERE provider = ? AND event_id = ?").run(provider, eventId);

// ---- cancel, resume, downgrade (all keep access until the paid period ends) ----
function activeSubscription(userId) {
  const { row, active } = resolveSubscription(userId);
  if (!active) throw new BillingError("no_subscription", "You do not have an active paid plan.", 409);
  return row;
}
export function cancelAtPeriodEnd(userId) {
  const row = activeSubscription(userId);
  db.prepare("UPDATE subscriptions SET cancel_at_period_end = 1, scheduled_plan = NULL, canceled_at = ?, updated_at = ? WHERE id = ?").run(nowIso(), nowIso(), row.id);
}
export function scheduleDowngrade(userId, plan) {
  const row = activeSubscription(userId);
  if (plan !== "pro" || row.plan !== "business") throw new BillingError("bad_downgrade", "Only Business can be downgraded to Pro. To leave, cancel the plan.");
  db.prepare("UPDATE subscriptions SET cancel_at_period_end = 1, scheduled_plan = 'pro', canceled_at = ?, updated_at = ? WHERE id = ?").run(nowIso(), nowIso(), row.id);
}
export function resumeSubscription(userId) {
  const row = activeSubscription(userId);
  db.prepare("UPDATE subscriptions SET cancel_at_period_end = 0, scheduled_plan = NULL, canceled_at = NULL, updated_at = ? WHERE id = ?").run(nowIso(), row.id);
}

// For plans given by hand (command line, tests). Recorded with provider 'manual', so it is never mistaken for a payment.
export function grantPlan(userId, plan, { days = 30 } = {}) {
  if (!isPaidPlan(plan)) throw new BillingError("bad_plan", "Plan must be pro or business.");
  const t = nowIso();
  const end = new Date(Date.now() + days * 86400000).toISOString();
  db.prepare(
    `INSERT INTO subscriptions (user_id, plan, status, billing_cycle, currency, amount_paid, provider, started_at, current_period_start, current_period_end, created_at, updated_at)
     VALUES (?, ?, 'active', 'monthly', 'INR', 0, 'manual', ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET plan = excluded.plan, status = 'active', provider = 'manual', amount_paid = 0, started_at = excluded.started_at,
       current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end, cancel_at_period_end = 0, scheduled_plan = NULL, canceled_at = NULL, updated_at = excluded.updated_at`,
  ).run(userId, plan, t, t, end, t, t);
}
