// Billing API: plans, the user's subscription and usage, checkout, payment verification, billing history,
// cancel / resume / downgrade, and the provider webhook.
//
// Rules this file follows:
//  - A paid plan is only ever switched on by applyPaidPayment(), after the provider confirmed the payment
//    (signature checked, then the payment fetched from the provider and compared with our own record).
//  - The amount charged comes from the server's own price list, never from the request.
//  - The webhook trusts nothing without a valid signature, and handles each event id once.
import { Router } from "express";
import { requireAuth } from "../auth/middleware.js";
import { rateLimit } from "../utils/rateLimit.js";
import { publicCatalog, CYCLES, enabledCurrencies } from "../billing/plans.js";
import { getProvider, paymentsStatus } from "../billing/providers/index.js";
import {
  BillingError, quote, createPayment, getPaymentByOrder, toPublicPayment, listPayments, countPayments, applyPaidPayment, markPending, markFailed,
  recordWebhookEvent, transaction, getBillingState, cancelAtPeriodEnd, resumeSubscription, scheduleDowngrade,
} from "../billing/store.js";

const text = (v, max = 120) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

// Wraps a handler: BillingError becomes a clean JSON answer; anything else is logged (message only) and hidden.
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof BillingError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    if (err?.providerStatus) {
      console.error("Payment provider error:", err.message, err.providerMessage || "");
      return res.status(502).json({ error: "The payment provider could not be reached. No money was taken. Please try again.", code: "provider_error" });
    }
    console.error("Billing error:", err?.name || "Error", "-", err?.message);
    res.status(500).json({ error: "Something went wrong. Please try again.", code: "server_error" });
  }
};

export function createBillingRouter() {
  const router = Router();
  const checkoutLimit = rateLimit({ max: 10, windowMs: 60 * 1000 });
  const verifyLimit = rateLimit({ max: 20, windowMs: 60 * 1000 });

  // Public: what is for sale, and whether paying is possible on this server right now (no secrets).
  router.get("/plans", (req, res) => {
    const provider = getProvider();
    const status = paymentsStatus(provider);
    res.json({ ...publicCatalog(), payments: { available: status.available, mode: status.mode, reason: status.reason, provider: provider.name } });
  });

  router.use(requireAuth);

  router.get("/me", (req, res) => res.json(getBillingState(req.user.id)));

  router.post("/checkout", checkoutLimit, handle(async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const plan = text(body.plan, 20);
    const cycle = text(body.cycle, 20);
    const currency = text(body.currency, 3)?.toUpperCase();
    if (!plan || !CYCLES.includes(cycle) || !currency || !enabledCurrencies().includes(currency)) {
      throw new BillingError("bad_request", "Choose a plan, a billing cycle and a currency.");
    }
    const provider = getProvider();
    const status = paymentsStatus(provider);
    if (!status.available) throw new BillingError("payments_unavailable", status.reason, 503);

    const q = quote(req.user.id, plan, cycle, currency); // price comes from the server's own list
    const order = await provider.createOrder({
      amount: q.amount, currency,
      receipt: `rp_${req.user.id}_${Date.now().toString(36)}`,
      notes: { user_id: String(req.user.id), plan, cycle },
    });
    createPayment({ userId: req.user.id, provider: provider.name, orderId: order.id, plan, cycle, kind: q.kind, currency, amount: q.amount, credit: q.credit, mode: status.mode });
    res.status(201).json({
      orderId: order.id, amount: q.amount, currency, plan, cycle, kind: q.kind, listPrice: q.listPrice, credit: q.credit, mode: status.mode,
      checkout: { ...provider.checkoutConfig(), name: "RankPilot AI", description: `${plan[0].toUpperCase()}${plan.slice(1)} plan, ${cycle}`, email: req.user.email },
    });
  }));

  // The browser calls this after checkout with what the provider handed it. It proves nothing by itself:
  // we check the signature, then ask the provider for the payment and compare it with our own record.
  router.post("/verify", verifyLimit, handle(async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const orderId = text(body.orderId), paymentId = text(body.paymentId), signature = text(body.signature, 200);
    if (!orderId || !paymentId || !signature) throw new BillingError("bad_request", "Payment details are missing.");

    const payment = getPaymentByOrder(orderId);
    if (!payment || payment.user_id !== req.user.id) throw new BillingError("payment_not_found", "We could not find that payment.", 404);
    if (payment.status === "paid") return res.json({ status: "paid", alreadyProcessed: true, billing: getBillingState(req.user.id) });

    const provider = getProvider();
    if (!provider.verifyPaymentSignature({ orderId, paymentId, signature })) {
      console.warn(`Payment signature mismatch for order ${orderId}`);
      throw new BillingError("bad_signature", "We could not verify this payment. If money was taken, it will be matched automatically or refunded.");
    }
    const remote = await provider.fetchPayment(paymentId);
    if (remote.orderId !== payment.provider_order_id || remote.amount !== payment.amount || remote.currency !== payment.currency) {
      console.warn(`Payment details do not match our record for order ${orderId}`);
      throw new BillingError("payment_mismatch", "The payment does not match this order, so the plan was not changed.");
    }

    let status;
    if (remote.status === "captured") {
      applyPaidPayment(payment.id, remote.id);
      status = "paid";
    } else if (remote.status === "failed" || remote.status === "refunded") {
      markFailed(payment.id, remote.failureReason || `Payment ${remote.status}`, remote.id);
      status = "failed";
    } else {
      markPending(payment.id, remote.id); // authorized or still processing: the webhook completes it
      status = "pending";
    }
    res.json({ status, billing: getBillingState(req.user.id) });
  }));

  // Lets the page poll a pending payment. Only the owner can ask.
  router.get("/orders/:orderId", handle(async (req, res) => {
    const payment = getPaymentByOrder(req.params.orderId);
    if (!payment || payment.user_id !== req.user.id) throw new BillingError("payment_not_found", "We could not find that payment.", 404);
    res.json({ status: payment.status, failureReason: payment.failure_reason, billing: getBillingState(req.user.id) });
  }));

  router.get("/payments", (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const total = countPayments(req.user.id);
    const payments = listPayments(req.user.id, limit, offset);
    const hasMore = offset + payments.length < total;
    res.json({ total, hasMore, offset, nextOffset: hasMore ? offset + payments.length : null, payments });
  });

  // Cancelling keeps the plan until the end of the period that was paid for. No automatic refund.
  router.post("/cancel", handle(async (req, res) => { cancelAtPeriodEnd(req.user.id); res.json(getBillingState(req.user.id)); }));
  router.post("/resume", handle(async (req, res) => { resumeSubscription(req.user.id); res.json(getBillingState(req.user.id)); }));
  router.post("/downgrade", handle(async (req, res) => {
    const plan = req.body?.plan;
    if (plan === "free") cancelAtPeriodEnd(req.user.id);
    else if (plan === "pro") scheduleDowngrade(req.user.id, "pro");
    else throw new BillingError("bad_request", "Choose free or pro.");
    res.json(getBillingState(req.user.id));
  }));

  return router;
}

// POST /api/billing/webhook/:provider. Mounted in index.js with express.raw() BEFORE the JSON parser,
// because the signature is calculated over the exact bytes the provider sent.
export async function handleWebhook(req, res) {
  try {
    const provider = getProvider();
    if (req.params.provider !== provider.name) return res.status(404).json({ error: "Not found", code: "not_found" });
    if (!provider.webhookConfigured) return res.status(503).json({ error: "Webhook secret is not configured.", code: "webhook_not_configured" });
    if (!Buffer.isBuffer(req.body) || !provider.verifyWebhook(req.body, req.get("x-razorpay-signature"))) {
      console.warn("Webhook rejected: bad signature");
      return res.status(400).json({ error: "Invalid signature.", code: "bad_signature" });
    }
    let event;
    try { event = provider.parseWebhook(req.body, { "x-razorpay-event-id": req.get("x-razorpay-event-id") }); } catch { return res.status(400).json({ error: "Unreadable event.", code: "bad_event" }); }

    // Recording the event and applying it happen in one transaction: if anything fails nothing is kept, so the
    // provider's retry is processed normally. A repeated delivery of a finished event does nothing.
    const outcome = transaction(() => {
      if (!recordWebhookEvent(provider.name, event.eventId, event.type)) return "duplicate";
      const payment = event.orderId ? getPaymentByOrder(event.orderId) : null;
      if (!payment) return "unknown_order"; // an order that is not ours (the account may serve other apps)
      if (event.type === "payment.captured" || event.type === "order.paid") {
        if ((event.amount != null && event.amount !== payment.amount) || (event.currency && event.currency !== payment.currency)) {
          console.warn(`Webhook amount does not match our record for order ${event.orderId}`);
          return "mismatch";
        }
        applyPaidPayment(payment.id, event.paymentId);
        return "paid";
      }
      if (event.type === "payment.failed") { markFailed(payment.id, event.failureReason || "Payment failed", event.paymentId); return "failed"; }
      if (event.type === "payment.authorized") { markPending(payment.id, event.paymentId); return "pending"; }
      return "ignored";
    });
    res.json({ ok: true, outcome });
  } catch (err) {
    console.error("Webhook error:", err?.name || "Error", "-", err?.message);
    res.status(500).json({ error: "Could not process the event.", code: "server_error" }); // the provider will retry
  }
}
