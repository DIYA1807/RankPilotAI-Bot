// Unit tests: Razorpay adapter (signatures, order creation, webhook parsing), provider selection,
// test/live separation, plan configuration and calendar maths. No server is started.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createRazorpayProvider, safeEqualHex } from "../billing/providers/razorpay.js";
import { getProvider, paymentsStatus } from "../billing/providers/index.js";
import { addPeriod, getPrices, priceFor, publicCatalog, hasFeature, limitsFor } from "../billing/plans.js";
import { KEY_ID, KEY_SECRET, WEBHOOK_SECRET, signPayment, signWebhook, startFakeRazorpay } from "./fakeRazorpay.js";

const ENV = { RAZORPAY_KEY_ID: KEY_ID, RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET };
let fake;
before(async () => { fake = await startFakeRazorpay(5083); process.env.RAZORPAY_API_BASE = "http://127.0.0.1:5083"; });
after(async () => { await fake.close(); delete process.env.RAZORPAY_API_BASE; });

test("payment signature: only the exact HMAC of order|payment is accepted", () => {
  const p = createRazorpayProvider(ENV);
  const good = signPayment("order_1", "pay_1");
  assert.equal(p.verifyPaymentSignature({ orderId: "order_1", paymentId: "pay_1", signature: good }), true);
  assert.equal(p.verifyPaymentSignature({ orderId: "order_1", paymentId: "pay_2", signature: good }), false); // other payment
  assert.equal(p.verifyPaymentSignature({ orderId: "order_2", paymentId: "pay_1", signature: good }), false); // other order
  assert.equal(p.verifyPaymentSignature({ orderId: "order_1", paymentId: "pay_1", signature: good.slice(0, -1) + "0" }), false);
  assert.equal(p.verifyPaymentSignature({ orderId: "order_1", paymentId: "pay_1", signature: "" }), false);
  assert.equal(p.verifyPaymentSignature({ orderId: "order_1", paymentId: "pay_1", signature: signPayment("order_1", "pay_1", "wrong-secret") }), false);
  assert.equal(safeEqualHex("abc", "abcd"), false); // different lengths do not throw
});

test("webhook signature: checked over the raw bytes with the webhook secret", () => {
  const p = createRazorpayProvider(ENV);
  const raw = Buffer.from('{"event":"payment.captured"}');
  assert.equal(p.verifyWebhook(raw, signWebhook(raw)), true);
  assert.equal(p.verifyWebhook(Buffer.from('{"event":"payment.captured" }'), signWebhook(raw)), false); // body changed by one byte
  assert.equal(p.verifyWebhook(raw, signWebhook(raw, KEY_SECRET)), false); // the key secret is not the webhook secret
  assert.equal(p.verifyWebhook(raw, undefined), false);
  assert.equal(p.verifyWebhook(raw.toString(), signWebhook(raw)), false); // must be the raw Buffer
  assert.equal(createRazorpayProvider({ ...ENV, RAZORPAY_WEBHOOK_SECRET: "" }).verifyWebhook(raw, signWebhook(raw, "")), false); // no secret configured: never valid
});

test("mode comes from the key prefix, and half-configured or odd keys are not 'configured'", () => {
  assert.equal(createRazorpayProvider(ENV).mode, "test");
  assert.equal(createRazorpayProvider({ ...ENV, RAZORPAY_KEY_ID: "rzp_live_abc" }).mode, "live");
  assert.equal(createRazorpayProvider({ ...ENV, RAZORPAY_KEY_ID: "something" }).configured, false);
  assert.equal(createRazorpayProvider({ ...ENV, RAZORPAY_KEY_SECRET: "" }).configured, false);
  assert.equal(createRazorpayProvider({}).configured, false);
  // the browser only ever gets the public key id
  assert.deepEqual(createRazorpayProvider(ENV).checkoutConfig(), { keyId: KEY_ID });
});

test("createOrder and fetchPayment talk to the provider API with the key pair", async () => {
  const p = createRazorpayProvider(ENV);
  const order = await p.createOrder({ amount: 12300, currency: "INR", receipt: "r1", notes: { plan: "pro" } });
  assert.match(order.id, /^order_T/);
  assert.equal(order.amount, 12300);
  fake.setPayment("pay_X", { order_id: order.id, status: "captured", amount: 12300, currency: "INR", error_description: null, card: { last4: "1111" } });
  const remote = await p.fetchPayment("pay_X");
  assert.deepEqual(remote, { id: "pay_X", orderId: order.id, status: "captured", amount: 12300, currency: "INR", failureReason: null }); // card details are never copied
  await assert.rejects(() => createRazorpayProvider({ ...ENV, RAZORPAY_KEY_SECRET: "bad" }).createOrder({ amount: 100, currency: "INR", receipt: "r" }), /HTTP 401/);
  await assert.rejects(() => p.fetchPayment("pay_missing"), /HTTP 400/);
});

test("parseWebhook reads payment and order events and survives a missing event id", () => {
  const p = createRazorpayProvider(ENV);
  const body = Buffer.from(JSON.stringify({ event: "payment.failed", payload: { payment: { entity: { id: "pay_9", order_id: "order_9", amount: 500, currency: "INR", error_description: "Card declined" } } } }));
  const e = p.parseWebhook(body, { "x-razorpay-event-id": "evt_1" });
  assert.deepEqual(e, { eventId: "evt_1", type: "payment.failed", orderId: "order_9", paymentId: "pay_9", amount: 500, currency: "INR", failureReason: "Card declined" });
  assert.match(p.parseWebhook(body, {}).eventId, /^sha256:[0-9a-f]{64}$/); // same bytes always give the same id, so retries are still recognised
  assert.throws(() => p.parseWebhook(Buffer.from("not json"), {}));
});

test("test and live money stay apart (paymentsStatus)", () => {
  const test_ = createRazorpayProvider(ENV);
  const live = createRazorpayProvider({ ...ENV, RAZORPAY_KEY_ID: "rzp_live_abc" });
  const none = createRazorpayProvider({});
  assert.equal(paymentsStatus(none, {}).available, false);
  assert.deepEqual([paymentsStatus(test_, {}).available, paymentsStatus(test_, {}).mode], [true, "test"]); // development with test keys
  assert.equal(paymentsStatus(test_, { NODE_ENV: "production" }).available, false); // pretend payments are never taken in production...
  assert.equal(paymentsStatus(test_, { NODE_ENV: "production", BILLING_ALLOW_TEST_IN_PRODUCTION: "true" }).available, true); // ...unless a staging server says so
  assert.equal(paymentsStatus(live, {}).available, false); // live keys on a development machine
  assert.equal(paymentsStatus(live, { NODE_ENV: "production" }).available, false); // production but not switched on
  assert.equal(paymentsStatus(live, { NODE_ENV: "production", BILLING_LIVE_ENABLED: "true" }).available, true);
  assert.equal(paymentsStatus(live, { BILLING_LIVE_ENABLED: "true" }).available, false); // the switch alone is not enough outside production
  assert.throws(() => getProvider({ BILLING_PROVIDER: "paypal" }), /not supported/);
});

test("prices and limits are configuration, validated, and read from one place", () => {
  const saved = { ...process.env };
  try {
    assert.ok(priceFor("pro", "INR", "monthly") > 0); // placeholder defaults work out of the box
    process.env.BILLING_PRICES_JSON = JSON.stringify({ pro: { INR: { monthly: 11100, yearly: 111000 } }, business: { INR: { monthly: 22200, yearly: 222000 } } });
    assert.equal(priceFor("pro", "INR", "monthly"), 11100);
    assert.equal(priceFor("pro", "USD", "monthly"), null); // no USD price configured
    assert.deepEqual(publicCatalog().plans.find((x) => x.id === "business").prices, { INR: { monthly: 22200, yearly: 222000 } });
    process.env.BILLING_CURRENCIES = "USD";
    assert.equal(priceFor("pro", "INR", "monthly"), null); // INR switched off
    process.env.BILLING_PRICES_JSON = JSON.stringify({ pro: { INR: { monthly: 9.5, yearly: 1 } } });
    assert.throws(() => getPrices(), /whole number/);
    process.env.BILLING_PRICES_JSON = "{oops";
    assert.throws(() => getPrices(), /not valid JSON/);
    delete process.env.BILLING_PRICES_JSON;
    process.env.BILLING_LIMITS_JSON = JSON.stringify({ free: { audits: 1 } });
    assert.equal(limitsFor("free").audits, 1);
    assert.equal(limitsFor("free").history, 10); // untouched values keep their defaults
  } finally {
    for (const k of ["BILLING_PRICES_JSON", "BILLING_CURRENCIES", "BILLING_LIMITS_JSON"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});

test("plans: feature matrix and billing periods", () => {
  assert.equal(hasFeature("free", "ai_basic"), false);
  assert.equal(hasFeature("pro", "ai_basic"), true);
  assert.equal(hasFeature("pro", "ai_advanced"), false);
  assert.equal(hasFeature("business", "ai_advanced"), true);
  assert.equal(addPeriod("2026-01-31T10:00:00.000Z", "monthly").toISOString(), "2026-02-28T10:00:00.000Z"); // no spill into March
  assert.equal(addPeriod("2026-12-23T10:00:00.000Z", "monthly").toISOString(), "2027-01-23T10:00:00.000Z");
  assert.equal(addPeriod("2028-02-29T00:00:00.000Z", "yearly").toISOString(), "2029-02-28T00:00:00.000Z");
});
