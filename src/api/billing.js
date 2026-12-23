// Billing calls. The browser never decides anything about plans or payments: it only asks the server what the
// plan is, starts a checkout the server prices, and hands the provider's proof back for the server to verify.
import { apiFetch, API_URL } from "./http";

async function billingRequest(path, options = {}) {
  const response = await apiFetch(`${API_URL}/api/billing${path}`, {
    ...options,
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(data?.error || `HTTP ${response.status}`), { code: data?.code || "error", status: response.status });
  return data;
}

export const getPlans = () => billingRequest("/plans");
export const getBilling = () => billingRequest("/me");
export const getPayments = (limit = 20, offset = 0) => billingRequest(`/payments?limit=${limit}&offset=${offset}`);
export const getOrder = (orderId) => billingRequest(`/orders/${encodeURIComponent(orderId)}`);
export const createCheckout = (plan, cycle, currency) => billingRequest("/checkout", { method: "POST", body: { plan, cycle, currency } });
export const verifyPayment = (proof) => billingRequest("/verify", { method: "POST", body: proof });
export const cancelPlan = () => billingRequest("/cancel", { method: "POST", body: {} });
export const resumePlan = () => billingRequest("/resume", { method: "POST", body: {} });
export const downgradePlan = (plan) => billingRequest("/downgrade", { method: "POST", body: { plan } });

// 79900 + "INR" -> "₹799" (amounts are whole minor units: paise or cents)
export const formatMoney = (minor, currency) => {
  try {
    return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency, maximumFractionDigits: minor % 100 === 0 ? 0 : 2 }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
};

// Razorpay's checkout window is loaded only when someone pays (never at page load).
let scriptPromise = null;
export function loadCheckoutScript() {
  if (window.Razorpay) return Promise.resolve();
  scriptPromise ||= new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "https://checkout.razorpay.com/v1/checkout.js";
    el.async = true;
    el.onload = resolve;
    el.onerror = () => { scriptPromise = null; reject(new Error("Could not load the payment window. Check your connection and try again.")); };
    document.head.appendChild(el);
  });
  return scriptPromise;
}
