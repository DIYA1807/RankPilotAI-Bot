// Payment-provider abstraction. The billing routes only talk to the small interface below, so a second provider
// (for example Stripe for customers outside India) can be added as one more file without touching the routes.
//
// A provider is an object with:
//   name                       "razorpay"
//   configured                 true when its keys are present and well formed
//   mode                       "test" | "live"
//   webhookConfigured          true when the webhook secret is set
//   checkoutConfig()           public values the browser needs to open checkout (never a secret)
//   createOrder({amount,currency,receipt,notes})        -> { id, amount, currency }
//   verifyPaymentSignature({orderId,paymentId,signature}) -> boolean
//   fetchPayment(paymentId)    -> { id, orderId, status: 'captured'|'authorized'|'created'|'failed'|'refunded', amount, currency, failureReason }
//   verifyWebhook(rawBody, signature) -> boolean
//   parseWebhook(rawBody, headers)    -> { eventId, type, orderId, paymentId, amount, currency, failureReason }
import { createRazorpayProvider } from "./razorpay.js";

const FACTORIES = { razorpay: createRazorpayProvider };

export function getProvider(env = process.env) {
  const name = String(env.BILLING_PROVIDER || "razorpay").toLowerCase();
  const factory = FACTORIES[name];
  if (!factory) throw new Error(`BILLING_PROVIDER "${name}" is not supported. Available: ${Object.keys(FACTORIES).join(", ")}.`);
  return factory(env);
}

// Test and live money are kept apart:
//  - test keys work outside production only (so nobody pays "for real" with a pretend payment),
//    unless BILLING_ALLOW_TEST_IN_PRODUCTION=true is set for a staging server
//  - live keys work only in production AND only after BILLING_LIVE_ENABLED=true is set on purpose
// Returns { available, mode, reason } where reason is safe to show to a visitor.
export function paymentsStatus(provider, env = process.env) {
  const production = env.NODE_ENV === "production";
  if (!provider.configured) return { available: false, mode: null, reason: "Online payments are not set up on this server yet." };
  if (provider.mode === "live") {
    if (!production) return { available: false, mode: "live", reason: "Live payment keys are only accepted when NODE_ENV=production." };
    if (env.BILLING_LIVE_ENABLED !== "true") return { available: false, mode: "live", reason: "Live payments have not been switched on yet." };
    return { available: true, mode: "live", reason: null };
  }
  if (production && env.BILLING_ALLOW_TEST_IN_PRODUCTION !== "true") {
    return { available: false, mode: "test", reason: "This server is in production but only has test payment keys." };
  }
  return { available: true, mode: "test", reason: null };
}
