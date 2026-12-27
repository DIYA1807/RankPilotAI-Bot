// Razorpay adapter (Orders API + payment signature + webhook signature). No SDK: only fetch and node:crypto.
//
// Environment (server only, never sent to the browser except the public key id inside a checkout response):
//   RAZORPAY_KEY_ID          rzp_test_...  (test mode) or rzp_live_...  (live mode)
//   RAZORPAY_KEY_SECRET      the matching secret
//   RAZORPAY_WEBHOOK_SECRET  the secret you type into Razorpay Dashboard > Webhooks (different from the key secret)
// Test and live are told apart by the key id prefix, and the two key types can never be mixed.
import crypto from "node:crypto";

const hmacHex = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");

// Constant-time comparison of two hex strings of any length.
export function safeEqualHex(a, b) {
  const x = Buffer.from(String(a || ""), "utf8");
  const y = Buffer.from(String(b || ""), "utf8");
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

function apiBase() {
  // The override exists so tests can talk to a local stand-in. It is ignored in production.
  if (process.env.NODE_ENV !== "production" && process.env.RAZORPAY_API_BASE) return process.env.RAZORPAY_API_BASE.replace(/\/$/, "");
  return "https://api.razorpay.com/v1";
}

export function createRazorpayProvider(env = process.env) {
  const keyId = env.RAZORPAY_KEY_ID || "";
  const keySecret = env.RAZORPAY_KEY_SECRET || "";
  const webhookSecret = env.RAZORPAY_WEBHOOK_SECRET || "";
  const mode = keyId.startsWith("rzp_live_") ? "live" : keyId.startsWith("rzp_test_") ? "test" : null;
  const configured = Boolean(mode && keySecret);
  const auth = "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64");

  async function call(method, path, body) {
    const res = await fetch(`${apiBase()}${path}`, {
      method,
      headers: { Authorization: auth, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      // The provider's message is logged by the caller, never forwarded to the browser as is.
      const err = new Error(`Razorpay ${method} ${path} failed with HTTP ${res.status}`);
      err.providerStatus = res.status;
      err.providerMessage = json?.error?.description || null;
      throw err;
    }
    return json;
  }

  return {
    name: "razorpay",
    configured,
    mode, // 'test' | 'live' | null
    webhookConfigured: Boolean(webhookSecret),

    // The only value the browser needs: the public key id.
    checkoutConfig: () => ({ keyId }),

    async createOrder({ amount, currency, receipt, notes }) {
      const order = await call("POST", "/orders", { amount, currency, receipt, notes });
      return { id: order.id, amount: order.amount, currency: order.currency };
    },

    // Razorpay signs "<order_id>|<payment_id>" with the key secret and sends it to the browser after checkout.
    verifyPaymentSignature({ orderId, paymentId, signature }) {
      if (!configured || !orderId || !paymentId || !signature) return false;
      return safeEqualHex(hmacHex(keySecret, `${orderId}|${paymentId}`), signature);
    },

    // Asks Razorpay directly what happened to the payment. The browser's word is never enough.
    async fetchPayment(paymentId) {
      const p = await call("GET", `/payments/${encodeURIComponent(paymentId)}`);
      return { id: p.id, orderId: p.order_id, status: p.status, amount: p.amount, currency: p.currency, failureReason: p.error_description || null };
    },

    // Razorpay signs the exact raw request body with the webhook secret (header X-Razorpay-Signature).
    verifyWebhook(rawBody, signature) {
      if (!webhookSecret || !Buffer.isBuffer(rawBody) || !signature) return false;
      return safeEqualHex(hmacHex(webhookSecret, rawBody), signature);
    },

    // Turns Razorpay's webhook payload into the small shape the billing routes use.
    parseWebhook(rawBody, headers = {}) {
      const event = JSON.parse(rawBody.toString("utf8"));
      const payment = event?.payload?.payment?.entity || null;
      const order = event?.payload?.order?.entity || null;
      return {
        eventId: headers["x-razorpay-event-id"] || `sha256:${crypto.createHash("sha256").update(rawBody).digest("hex")}`,
        type: String(event?.event || ""),
        orderId: payment?.order_id || order?.id || null,
        paymentId: payment?.id || null,
        amount: payment?.amount ?? order?.amount_paid ?? null,
        currency: payment?.currency || order?.currency || null,
        failureReason: payment?.error_description || null,
      };
    },
  };
}
