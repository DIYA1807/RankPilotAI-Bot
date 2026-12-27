// Test helper (not a test): a tiny stand-in for the Razorpay API on localhost, plus the signing helpers
// Razorpay uses. The real adapter in billing/providers/razorpay.js talks to it through RAZORPAY_API_BASE.
import crypto from "node:crypto";
import http from "node:http";

export const KEY_ID = "rzp_test_unittestkey";
export const KEY_SECRET = "unit_test_key_secret";
export const WEBHOOK_SECRET = "unit_test_webhook_secret";

const hmac = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");
export const signPayment = (orderId, paymentId, secret = KEY_SECRET) => hmac(secret, `${orderId}|${paymentId}`);
export const signWebhook = (rawBody, secret = WEBHOOK_SECRET) => hmac(secret, rawBody);

export function startFakeRazorpay(port) {
  const orders = new Map();
  const payments = new Map();
  let n = 0;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
      const expected = "Basic " + Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString("base64");
      if (req.headers.authorization !== expected) return send(401, { error: { description: "Authentication failed" } });
      if (req.method === "POST" && req.url === "/orders") {
        const body = JSON.parse(raw);
        const order = { id: `order_T${++n}`, amount: body.amount, currency: body.currency, receipt: body.receipt, notes: body.notes };
        orders.set(order.id, order);
        return send(200, order);
      }
      const m = req.url.match(/^\/payments\/([^/]+)$/);
      if (req.method === "GET" && m) {
        const p = payments.get(decodeURIComponent(m[1]));
        return p ? send(200, p) : send(400, { error: { description: "The id provided does not exist" } });
      }
      send(404, { error: { description: "not found" } });
    });
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () =>
      resolve({
        orders,
        setPayment: (id, fields) => payments.set(id, { id, entity: "payment", ...fields }),
        close: () => new Promise((r) => server.close(r)),
      }),
    ),
  );
}
