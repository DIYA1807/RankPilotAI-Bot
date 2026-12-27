// Billing end to end on the real Express app: plan limits, feature access, checkout, payment verification,
// pending and failed payments, webhooks, upgrade credit, cancellation and expiry.
// Only the outbound page fetch and the payment provider are replaced (by local fakes); the real Razorpay adapter,
// signature checks and database code run.
import test, { before, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { addPeriod } from "../billing/plans.js";
import { KEY_ID, KEY_SECRET, WEBHOOK_SECRET, signPayment, signWebhook, startFakeRazorpay } from "./fakeRazorpay.js";

const PORT = 5078, AI_PORT = 5084, RZP_PORT = 5085;
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rankpilot-billing-"));
const PW = "Str0ngPassw0rd!";
const PRO_PRICE = 12300, BUSINESS_PRICE = 45600;

const GOOD = `<!doctype html><html lang="en"><head><title>Acme Widgets – Buy Quality Widgets Online Today</title><meta name="description" content="Acme sells durable widgets with free shipping and a 2-year warranty on every order we ship."><link rel="canonical" href="https://example.com/"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><h1>Widgets</h1><h2>Why</h2><a href="/shop">Shop widgets</a><p>${"Sharp shears make clean cuts. ".repeat(40)}</p></body></html>`;
const pages = new Map();
const fakeFetch = async (target) => {
  const href = String(target);
  const p = pages.get(href) || { status: 404 };
  return { ok: (p.status || 200) < 300, status: p.status || 200, url: href, headers: new Map([["content-type", "text/html"]]), text: async () => p.body || "" };
};

const aiServer = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ suggestions: [{ text: "Acme Widgets Guide: How to Choose the Best Widget", reason: "Clear." }] }) } }] }));
  });
});

let rzp, dbm, store;
let ipCounter = 0;
const freshIp = () => `10.80.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

async function call(method, route, { body, session, raw, headers: extra } = {}) {
  const headers = { "x-forwarded-for": freshIp(), ...extra };
  if (body !== undefined || raw !== undefined) headers["content-type"] = "application/json";
  if (session?.cookie) headers.cookie = session.cookie;
  if (session?.csrf) headers["x-csrf-token"] = session.csrf;
  const res = await fetch(`${BASE}${route}`, { method, headers, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}
async function signUp(email) {
  const res = await fetch(`${BASE}/api/auth/register`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": freshIp() }, body: JSON.stringify({ name: "T", email, password: PW }) });
  const json = await res.json();
  return { cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), csrf: json.csrfToken, user: json.user };
}
const me = async (s) => (await call("GET", "/api/billing/me", { session: s })).json;
const issue = (id) => ({ id, severity: "warning", category: "Meta", title: id, description: "d", fix: "f" });
const seedAudit = (s, url, score, issues) => dbm.saveAudit({ url, score, issues: issues ?? [issue("a")], passed: ["ok"], stats: {}, scoreMethod: "deterministic-v1", extracted: { title: "t" } }, s.user.id);

// Walks through a payment the way a browser does: checkout, then Razorpay hands back ids and a signature.
async function checkout(s, plan = "pro", cycle = "monthly", currency = "INR") {
  const r = await call("POST", "/api/billing/checkout", { session: s, body: { plan, cycle, currency } });
  return r;
}
function razorpayPays(order, { status = "captured", id = `pay_${order.orderId}`, amount = order.amount, currency = order.currency, error } = {}) {
  rzp.setPayment(id, { order_id: order.orderId, status, amount, currency, error_description: error || null });
  return { orderId: order.orderId, paymentId: id, signature: signPayment(order.orderId, id) };
}
const verify = (s, body) => call("POST", "/api/billing/verify", { session: s, body });
function webhook(event, { secret = WEBHOOK_SECRET, eventId = `evt_${Math.random().toString(36).slice(2)}`, sign = true } = {}) {
  const raw = JSON.stringify(event);
  const headers = { "x-razorpay-event-id": eventId };
  if (sign) headers["x-razorpay-signature"] = signWebhook(Buffer.from(raw), secret);
  return call("POST", "/api/billing/webhook/razorpay", { raw, headers });
}
const paymentEvent = (type, order, paymentId, extra = {}) => ({ event: type, payload: { payment: { entity: { id: paymentId, order_id: order.orderId, amount: order.amount, currency: order.currency, ...extra } } } });

before(async () => {
  mock.module("node-fetch", { defaultExport: fakeFetch });
  rzp = await startFakeRazorpay(RZP_PORT);
  await new Promise((r) => aiServer.listen(AI_PORT, "127.0.0.1", r));
  Object.assign(process.env, {
    PORT: String(PORT), HOST: "127.0.0.1", DB_PATH: path.join(tmp, "audits.db"), TRUST_PROXY: "1", GROQ_API_KEY: "", NODE_ENV: "development",
    RAZORPAY_KEY_ID: KEY_ID, RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET, RAZORPAY_API_BASE: `http://127.0.0.1:${RZP_PORT}`,
    AI_PROVIDER: "openai-compatible", AI_BASE_URL: `http://127.0.0.1:${AI_PORT}/v1`, AI_API_KEY: "sk-test", AI_MODEL: "test-model",
    BILLING_PRICES_JSON: JSON.stringify({ pro: { INR: { monthly: PRO_PRICE, yearly: 123000 }, USD: { monthly: 900, yearly: 9000 } }, business: { INR: { monthly: BUSINESS_PRICE, yearly: 456000 }, USD: { monthly: 2900, yearly: 29000 } } }),
    BILLING_LIMITS_JSON: JSON.stringify({ free: { audits: 2, history: 3 }, pro: { audits: 50, ai: 2 } }),
  });
  await import("../index.js");
  dbm = await import("../db.js");
  store = await import("../billing/store.js");
  await new Promise((r) => setTimeout(r, 300));
});
after(async () => {
  await rzp.close();
  aiServer.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows keeps the SQLite file open */ }
  setTimeout(() => process.exit(0), 50).unref();
});

test("pricing comes from configuration and the plans endpoint exposes no secrets", async () => {
  const r = await call("GET", "/api/billing/plans");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.plans.map((p) => p.id), ["free", "pro", "business"]);
  assert.equal(r.json.plans[1].prices.INR.monthly, PRO_PRICE); // from BILLING_PRICES_JSON, not from code
  assert.equal(r.json.plans[0].prices, null);
  assert.deepEqual([r.json.payments.available, r.json.payments.mode], [true, "test"]);
  for (const secret of [KEY_SECRET, WEBHOOK_SECRET, KEY_ID]) assert.ok(!r.text.includes(secret), "no key or secret in the public catalog");
  assert.equal((await call("GET", "/api/billing/me")).status, 401); // the rest needs an account
});

test("Free plan: the monthly audit limit is enforced by the server, failed and cached audits are not counted", async () => {
  const s = await signUp("free-limit@example.com");
  pages.set("https://one.test/", { body: GOOD });
  pages.set("https://two.test/", { body: GOOD });
  pages.set("https://three.test/", { body: GOOD });
  const audit = (url, session = s) => call("POST", "/api/audit", { session, body: { url } });

  assert.equal((await audit("https://missing.test/")).status, 400); // could not be fetched: not counted
  assert.equal((await me(s)).usage.audits.used, 0);
  assert.equal((await audit("https://one.test/")).status, 200);
  assert.equal((await audit("https://one.test/")).json.fromCache, true); // cached repeat: not counted
  assert.equal((await me(s)).usage.audits.used, 1);
  assert.equal((await audit("https://two.test/")).status, 200);

  const blocked = await audit("https://three.test/");
  assert.equal(blocked.status, 402);
  assert.equal(blocked.json.code, "limit_reached");
  assert.deepEqual([blocked.json.used, blocked.json.limit], [2, 2]);
  assert.ok(blocked.json.resetsAt);
  assert.equal((await audit("https://one.test/")).status, 200); // a repeat that needs no new audit still works
  assert.deepEqual(await me(s).then((m) => [m.plan, m.usage.audits.used, m.usage.audits.limit]), ["free", 2, 2]);

  // Anonymous visitors still get the public audit; the allowance belongs to accounts.
  assert.equal((await audit("https://three.test/", {})).status, 200);
  // A usage counter is per month: a counter row from last month does not count against this month.
  store.recordUsage(s.user.id, "audit", new Date("2020-01-15T00:00:00Z"));
  assert.equal((await me(s)).usage.audits.used, 2);
  // Another account has its own allowance.
  const other = await signUp("free-limit-2@example.com");
  assert.equal((await audit("https://three.test/", other)).status, 200);
});

test("Free plan: paid features and old history are locked on the server", async () => {
  const s = await signUp("free-locked@example.com");
  const ids = [1, 2, 3, 4, 5].map((i) => seedAudit(s, "https://locked.test/", 40 + i)); // oldest first
  for (const feature of ["fix-assistant", "titles", "descriptions", "content-analysis", "plan"]) {
    const r = await call("POST", `/api/ai/${feature}`, { session: s, body: { auditId: ids[4] } });
    assert.equal(r.status, 402, feature);
    assert.equal(r.json.code, "plan_required");
  }
  assert.equal((await call("POST", "/api/ai/plan", { session: s, body: { auditId: ids[4] } })).json.requiredPlan, "business");
  assert.equal((await call("POST", "/api/ai/titles", { session: s, body: { auditId: ids[4] } })).json.requiredPlan, "pro");

  const cmp = await call("GET", `/api/history/${ids[4]}/compare`, { session: s });
  assert.equal(cmp.status, 402);
  assert.equal(cmp.json.requiredPlan, "pro");

  assert.equal((await call("POST", "/api/reports", { session: s, body: { auditId: ids[4], format: "pdf" } })).status, 402);
  assert.equal((await call("POST", "/api/reports", { session: s, body: { auditId: ids[4], format: "json" } })).status, 402);
  assert.equal((await call("POST", "/api/reports", { session: s, body: { auditId: ids[4], format: "summary" } })).status, 201); // basic report stays

  // history limit is 3: the newest three are visible, the other two are kept but hidden
  const sum = (await call("GET", "/api/history/summary", { session: s })).json;
  assert.deepEqual([sum.total, sum.audits.length, sum.hiddenCount, sum.historyLimit], [3, 3, 2, 3]);
  assert.equal((await call("GET", `/api/history/${ids[2]}`, { session: s })).status, 200);
  const old = await call("GET", `/api/history/${ids[1]}`, { session: s });
  assert.equal(old.status, 402);
  assert.equal(old.json.code, "history_limit");
  const stats = (await call("GET", "/api/history/stats", { session: s })).json;
  assert.equal(stats.storedAudits, 3);
  assert.equal(stats.hiddenCount, 2);
  assert.equal((await call("GET", "/api/history/summary?limit=500&offset=3", { session: s })).json.audits.length, 0); // paging cannot get around the cap
  assert.equal(dbm.countAudits(s.user.id), 5); // nothing was deleted
});

test("Pro: AI, comparison, exports and full history; advanced analysis needs Business; the AI allowance is enforced", async () => {
  const s = await signUp("pro-access@example.com");
  store.grantPlan(s.user.id, "pro");
  const first = seedAudit(s, "https://aiq.test/", 40, [issue("a"), issue("b")]);
  const second = seedAudit(s, "https://aiq.test/", 80, [issue("a")]);
  pages.set("https://aiq.test/", { body: GOOD });
  const titles = (fresh) => call("POST", "/api/ai/titles", { session: s, body: { auditId: second, fresh } });

  assert.equal((await titles(true)).status, 200);
  assert.equal((await titles(false)).json.fromCache, true); // reused result: no second use
  assert.equal((await me(s)).usage.ai.used, 1);
  assert.equal((await titles(true)).status, 200);
  const blocked = await titles(true);
  assert.equal(blocked.status, 402);
  assert.deepEqual([blocked.json.code, blocked.json.kind, blocked.json.limit], ["limit_reached", "ai", 2]);
  assert.equal((await titles(false)).status, 200); // cached text is still readable at the limit

  assert.equal((await call("POST", "/api/ai/content-analysis", { session: s, body: { auditId: second } })).json.requiredPlan, "business");
  const cmp = await call("GET", `/api/history/${second}/compare`, { session: s });
  assert.equal(cmp.status, 200);
  assert.equal(cmp.json.comparison.scoreChange, 40);
  for (const format of ["pdf", "html", "json", "summary"]) assert.equal((await call("POST", "/api/reports", { session: s, body: { auditId: second, format } })).status, 201, format);
  assert.equal((await call("GET", `/api/history/${first}`, { session: s })).status, 200);

  store.grantPlan(s.user.id, "business");
  const adv = await call("POST", "/api/ai/content-analysis", { session: s, body: { auditId: second } });
  assert.notEqual(adv.status, 402); // the plan gate is passed (the fake model's answer is not shaped for this feature)
  assert.equal((await me(s)).plan, "business");
});

test("checkout: the price is set by the server, and nothing is activated until the payment is verified", async () => {
  const s = await signUp("buyer@example.com");
  const r = await call("POST", "/api/billing/checkout", { session: s, body: { plan: "pro", cycle: "monthly", currency: "INR", amount: 1, price: 1 } });
  assert.equal(r.status, 201);
  assert.equal(r.json.amount, PRO_PRICE); // the amount sent by the browser is ignored
  assert.equal(rzp.orders.get(r.json.orderId).amount, PRO_PRICE);
  assert.deepEqual([r.json.checkout.keyId, r.json.mode], [KEY_ID, "test"]);
  assert.ok(!r.text.includes(KEY_SECRET) && !r.text.includes(WEBHOOK_SECRET));
  assert.equal((await me(s)).plan, "free"); // an unpaid order changes nothing
  const history = (await call("GET", "/api/billing/payments", { session: s })).json;
  assert.deepEqual([history.total, history.payments[0].status, history.payments[0].amount], [1, "created", PRO_PRICE]);

  for (const bad of [{ plan: "free" }, { plan: "enterprise" }, { plan: "pro", cycle: "weekly" }, { plan: "pro", currency: "EUR" }, {}]) {
    const x = await call("POST", "/api/billing/checkout", { session: s, body: { cycle: "monthly", currency: "INR", ...bad } });
    assert.equal(x.status, 400, JSON.stringify(bad));
  }
  assert.equal((await call("POST", "/api/billing/checkout", { body: { plan: "pro", cycle: "monthly", currency: "INR" } })).status, 401);
  assert.equal((await call("POST", "/api/billing/checkout", { session: { cookie: s.cookie }, body: { plan: "pro", cycle: "monthly", currency: "INR" } })).status, 403); // no CSRF token
  const usd = await checkout(s, "pro", "monthly", "USD");
  assert.deepEqual([usd.status, usd.json.amount, usd.json.currency], [201, 900, "USD"]); // international customers
});

test("successful test payment: verified on the server, plan starts, a replay changes nothing", async () => {
  const s = await signUp("pays@example.com");
  const order = (await checkout(s)).json;
  const proof = razorpayPays(order);
  const v = await verify(s, proof);
  assert.equal(v.status, 200);
  assert.equal(v.json.status, "paid");
  assert.equal(v.json.billing.plan, "pro");

  const state = await me(s);
  const sub = state.subscription;
  assert.deepEqual([sub.plan, sub.status, sub.billingCycle, sub.provider, sub.currency, sub.cancelAtPeriodEnd], ["pro", "active", "monthly", "razorpay", "INR", false]);
  assert.ok(Math.abs(new Date(sub.renewalDate) - new Date(sub.startedAt) - 30 * 86400000) < 2 * 86400000); // about one month
  const payments = (await call("GET", "/api/billing/payments", { session: s })).json.payments;
  assert.deepEqual([payments[0].status, payments[0].mode, payments[0].paymentId], ["paid", "test", proof.paymentId]);

  const replay = await verify(s, proof);
  assert.deepEqual([replay.status, replay.json.status, replay.json.alreadyProcessed], [200, "paid", true]);
  assert.equal((await me(s)).subscription.renewalDate, sub.renewalDate); // not extended twice
  // the same event arriving by webhook as well does not extend it either
  const hook = await webhook(paymentEvent("payment.captured", order, proof.paymentId));
  assert.equal(hook.status, 200);
  assert.equal((await me(s)).subscription.renewalDate, sub.renewalDate);
  assert.equal(dbm.db.prepare("SELECT COUNT(*) AS n FROM payments WHERE user_id = ? AND status = 'paid'").get(s.user.id).n, 1);

  // the plan is really in force: Pro features answer 200
  const a = seedAudit(s, "https://paid.test/", 50);
  seedAudit(s, "https://paid.test/", 70);
  assert.equal((await call("POST", "/api/reports", { session: s, body: { auditId: a, format: "pdf" } })).status, 201);
});

test("rejected payments: wrong signature, mismatching amount, someone else's order, unknown order", async () => {
  const s = await signUp("tamper@example.com");
  const thief = await signUp("thief@example.com");
  const order = (await checkout(s)).json;

  const proof = razorpayPays(order);
  const wrong = await verify(s, { ...proof, signature: signPayment(order.orderId, proof.paymentId, "guess") });
  assert.deepEqual([wrong.status, wrong.json.code], [400, "bad_signature"]);
  assert.equal((await verify(s, { orderId: order.orderId, paymentId: proof.paymentId })).status, 400); // no signature at all
  assert.equal((await me(s)).plan, "free");

  // a genuine small payment for a different order cannot be used to buy this one
  const cheap = (await checkout(s, "pro", "monthly", "USD")).json; // 900 cents
  const cheapProof = razorpayPays(cheap);
  const swapped = await verify(s, { orderId: order.orderId, paymentId: cheapProof.paymentId, signature: signPayment(order.orderId, cheapProof.paymentId) });
  assert.deepEqual([swapped.status, swapped.json.code], [400, "payment_mismatch"]);
  // provider says a different amount was paid
  const short = razorpayPays(order, { id: "pay_short", amount: 100 });
  assert.equal((await verify(s, short)).json.code, "payment_mismatch");
  assert.equal((await me(s)).plan, "free");

  assert.equal((await verify(thief, razorpayPays(order, { id: "pay_good" }))).status, 404); // not their order
  assert.equal((await verify(s, { orderId: "order_nope", paymentId: "pay_1", signature: "x" })).status, 404);
  assert.equal((await call("GET", `/api/billing/orders/${order.orderId}`, { session: thief })).status, 404);
  assert.equal((await me(thief)).plan, "free");
});

test("pending and failed payments: no plan until captured; a failed order can be paid again", async () => {
  const s = await signUp("pending@example.com");
  const order = (await checkout(s)).json;

  const auth = razorpayPays(order, { id: "pay_auth", status: "authorized" });
  const pending = await verify(s, auth);
  assert.deepEqual([pending.status, pending.json.status, pending.json.billing.plan], [200, "pending", "free"]);
  assert.equal((await call("GET", `/api/billing/orders/${order.orderId}`, { session: s })).json.status, "pending");

  const failed = await verify(s, razorpayPays(order, { id: "pay_fail", status: "failed", error: "Card declined" }));
  assert.deepEqual([failed.json.status, failed.json.billing.plan], ["failed", "free"]);
  const row = (await call("GET", "/api/billing/payments", { session: s })).json.payments[0];
  assert.deepEqual([row.status, row.failureReason], ["failed", "Card declined"]);

  // the customer retries on the same order and succeeds; the webhook (not the browser) can finish it as well
  rzp.setPayment("pay_ok", { order_id: order.orderId, status: "captured", amount: order.amount, currency: order.currency });
  const hook = await webhook(paymentEvent("payment.captured", order, "pay_ok"));
  assert.equal(hook.json.outcome, "paid");
  assert.equal((await me(s)).plan, "pro");

  // a failure that arrives late never undoes a payment that was already taken
  await webhook(paymentEvent("payment.failed", order, "pay_late", { error_description: "late" }));
  assert.equal((await me(s)).plan, "pro");
  assert.equal((await call("GET", `/api/billing/orders/${order.orderId}`, { session: s })).json.status, "paid");
});

test("webhooks: signature required, each event handled once, amounts re-checked, unknown orders ignored", async () => {
  const s = await signUp("hooks@example.com");
  const order = (await checkout(s)).json;
  const event = paymentEvent("payment.captured", order, "pay_hook1");

  assert.equal((await webhook(event, { sign: false })).status, 400);
  const badSig = await webhook(event, { secret: "not-the-webhook-secret" });
  assert.deepEqual([badSig.status, badSig.json.code], [400, "bad_signature"]);
  assert.equal((await call("POST", "/api/billing/webhook/razorpay", { raw: "{not json", headers: { "x-razorpay-signature": signWebhook(Buffer.from("{not json")) } })).status, 400);
  assert.equal((await call("POST", "/api/billing/webhook/stripe", { raw: "{}" })).status, 404);
  assert.equal((await me(s)).plan, "free"); // nothing above activated anything

  const wrongAmount = await webhook(paymentEvent("payment.captured", { ...order, amount: 100 }, "pay_cheap"));
  assert.equal(wrongAmount.json.outcome, "mismatch");
  assert.equal((await me(s)).plan, "free");

  const ok = await webhook(event, { eventId: "evt_same" });
  assert.deepEqual([ok.status, ok.json.outcome], [200, "paid"]);
  const end = (await me(s)).subscription.renewalDate;
  const again = await webhook(event, { eventId: "evt_same" }); // provider retry of the same event
  assert.equal(again.json.outcome, "duplicate");
  assert.equal((await me(s)).subscription.renewalDate, end);
  assert.equal(dbm.db.prepare("SELECT COUNT(*) AS n FROM webhook_events WHERE event_id = 'evt_same'").get().n, 1);

  const stranger = await webhook({ event: "payment.captured", payload: { payment: { entity: { id: "pay_x", order_id: "order_not_ours", amount: 1, currency: "INR" } } } });
  assert.deepEqual([stranger.status, stranger.json.outcome], [200, "unknown_order"]);
  assert.equal((await webhook({ event: "subscription.activated", payload: {} })).json.outcome, "unknown_order"); // events we do not use are acknowledged
});

test("upgrade gets credit for unused time, renewal stacks, downgrade is only allowed at the end, currency is locked", async () => {
  const s = await signUp("upgrade@example.com");
  const first = (await checkout(s, "pro")).json;
  await verify(s, razorpayPays(first));
  const end1 = (await me(s)).subscription.renewalDate;

  const renew = (await checkout(s, "pro")).json;
  assert.deepEqual([renew.kind, renew.amount, renew.credit], ["renewal", PRO_PRICE, 0]);
  await verify(s, razorpayPays(renew));
  const end2 = (await me(s)).subscription.renewalDate;
  assert.equal(end2, addPeriod(end1, "monthly").toISOString()); // added after the running period

  const up = (await checkout(s, "business")).json;
  assert.equal(up.kind, "upgrade");
  assert.ok(up.credit > PRO_PRICE && up.credit <= 2 * PRO_PRICE, `credit ${up.credit}`); // two paid months, almost all unused
  assert.equal(up.amount, BUSINESS_PRICE - up.credit);
  assert.equal(up.listPrice, BUSINESS_PRICE);
  assert.equal((await me(s)).plan, "pro"); // still Pro until the upgrade is paid
  await verify(s, razorpayPays(up));
  const after = await me(s);
  assert.deepEqual([after.plan, after.subscription.plan], ["business", "business"]);

  const down = await checkout(s, "pro");
  assert.deepEqual([down.status, down.json.code], [400, "downgrade_not_allowed_now"]);
  const usd = await checkout(s, "business", "monthly", "USD");
  assert.deepEqual([usd.status, usd.json.code], [400, "currency_mismatch"]);
  assert.equal((await call("POST", "/api/billing/checkout", { session: s, body: { plan: "pro", cycle: "monthly", currency: "INR" } })).status, 400);
});

test("cancel, resume, scheduled downgrade and expiry", async () => {
  const s = await signUp("cancel@example.com");
  assert.equal((await call("POST", "/api/billing/cancel", { session: s })).status, 409); // nothing to cancel on Free
  store.grantPlan(s.user.id, "business", { days: 10 });
  const a = seedAudit(s, "https://exp.test/", 30);
  const b = seedAudit(s, "https://exp.test/", 60);
  for (let i = 0; i < 4; i++) seedAudit(s, `https://filler${i}.test/`, 50); // more than the Free history limit of 3

  const canceled = (await call("POST", "/api/billing/cancel", { session: s })).json;
  assert.deepEqual([canceled.plan, canceled.subscription.cancelAtPeriodEnd], ["business", true]); // access continues to the end of the period
  assert.equal((await call("GET", `/api/history/${b}/compare`, { session: s })).status, 200);
  const resumed = (await call("POST", "/api/billing/resume", { session: s })).json;
  assert.equal(resumed.subscription.cancelAtPeriodEnd, false);

  const sched = (await call("POST", "/api/billing/downgrade", { session: s, body: { plan: "pro" } })).json;
  assert.deepEqual([sched.subscription.scheduledPlan, sched.subscription.cancelAtPeriodEnd, sched.plan], ["pro", true, "business"]);
  assert.equal((await call("POST", "/api/billing/downgrade", { session: s, body: { plan: "enterprise" } })).status, 400);
  await call("POST", "/api/billing/resume", { session: s });

  // the period ends: the user is on Free from that moment, nothing needs to run in the background
  dbm.db.prepare("UPDATE subscriptions SET current_period_end = ? WHERE user_id = ?").run(new Date(Date.now() - 1000).toISOString(), s.user.id);
  const expired = await me(s);
  assert.deepEqual([expired.plan, expired.subscription.status, expired.limits.audits], ["free", "expired", 2]);
  assert.equal((await call("GET", `/api/history/${b}/compare`, { session: s })).status, 402);
  assert.equal((await call("GET", `/api/history/${a}`, { session: s })).status, 402); // older than the Free history limit
  assert.equal((await call("POST", "/api/ai/titles", { session: s, body: { auditId: b } })).status, 402);
  assert.equal(dbm.countAudits(s.user.id), 6); // data is kept
  assert.equal((await call("POST", "/api/billing/cancel", { session: s })).status, 409);

  // coming back later is a new subscription and everything is unlocked again
  const again = (await checkout(s, "pro")).json;
  assert.equal(again.kind, "new");
  await verify(s, razorpayPays(again));
  assert.equal((await me(s)).plan, "pro");
  assert.equal((await call("GET", `/api/history/${a}`, { session: s })).status, 200);
});

test("payments stay off without keys, with live keys outside production, and server errors hide details", async () => {
  const s = await signUp("off@example.com");
  const saved = { id: process.env.RAZORPAY_KEY_ID };
  try {
    process.env.RAZORPAY_KEY_ID = "rzp_live_realkey";
    const live = await checkout(s);
    assert.deepEqual([live.status, live.json.code], [503, "payments_unavailable"]);
    assert.equal((await call("GET", "/api/billing/plans")).json.payments.available, false);
    process.env.RAZORPAY_KEY_ID = "";
    assert.equal((await checkout(s)).status, 503);
    // the provider rejecting us (wrong key pair) is reported without its message
    process.env.RAZORPAY_KEY_ID = "rzp_test_otherkey";
    const rejected = await checkout(s);
    assert.deepEqual([rejected.status, rejected.json.code], [502, "provider_error"]);
    assert.ok(!rejected.text.includes("Authentication") && !rejected.text.includes("rzp_"));
  } finally {
    process.env.RAZORPAY_KEY_ID = saved.id;
  }
  assert.equal((await me(s)).plan, "free");
  assert.equal(dbm.db.prepare("SELECT COUNT(*) AS n FROM payments WHERE user_id = ?").get(s.user.id).n, 0); // no order, no record
});

test("billing records belong to their owner and no card data is stored", async () => {
  const a = await signUp("owner-a@example.com");
  const b = await signUp("owner-b@example.com");
  const order = (await checkout(a)).json;
  await verify(a, razorpayPays(order));
  assert.equal((await call("GET", "/api/billing/payments", { session: b })).json.total, 0);
  assert.equal((await me(b)).plan, "free");
  const cols = dbm.db.prepare("PRAGMA table_info(payments)").all().map((c) => c.name).join(",");
  assert.ok(!/card|cvv|pan|number|token|secret/i.test(cols), cols);
  const dump = JSON.stringify(dbm.db.prepare("SELECT * FROM payments").all());
  assert.ok(!dump.includes(KEY_SECRET) && !dump.includes("last4"));
});
