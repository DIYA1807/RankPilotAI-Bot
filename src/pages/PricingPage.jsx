import { useMemo, useState } from "react";
import { useAsync } from "../hooks/useAsync";
import { useBilling } from "../hooks/useBilling";
import { hrefFor } from "../hooks/useHashRoute";
import { getPlans, createCheckout, verifyPayment, loadCheckoutScript, formatMoney } from "../api/billing";
import { PageHeader, Card, Chip, ErrorState, LoadingBlock } from "../components/ui";
import { PLAN_NAME } from "../components/PlanUi";

const RANK = { free: 0, pro: 1, business: 2 };
const defaultCurrency = (currencies) => {
  const india = /Asia\/(Calcutta|Kolkata)/.test(Intl.DateTimeFormat().resolvedOptions().timeZone || "");
  const wanted = india ? "INR" : "USD";
  return currencies.includes(wanted) ? wanted : currencies[0];
};

// Opens Razorpay's window for an order the server created and priced, then gives the result to the server to verify.
// Nothing here changes the plan: only the server does that, after it has checked the payment.
async function pay({ order, user, onDone }) {
  await loadCheckoutScript();
  await new Promise((resolve) => {
    let settled = false;
    const finish = (outcome) => { if (!settled) { settled = true; onDone(outcome); resolve(); } };
    const rzp = new window.Razorpay({
      key: order.checkout.keyId, order_id: order.orderId, amount: order.amount, currency: order.currency,
      name: order.checkout.name, description: order.checkout.description, prefill: { email: user.email },
      theme: { color: "#34d399" },
      handler: async (proof) => {
        try {
          const res = await verifyPayment({ orderId: proof.razorpay_order_id, paymentId: proof.razorpay_payment_id, signature: proof.razorpay_signature });
          finish({ status: res.status, orderId: order.orderId });
        } catch (err) {
          finish({ status: "error", orderId: order.orderId, message: err.message });
        }
      },
      modal: { ondismiss: () => finish({ status: "dismissed", orderId: order.orderId }) },
    });
    rzp.on("payment.failed", (r) => finish({ status: "failed", orderId: order.orderId, message: r?.error?.description }));
    rzp.open();
  });
}

export default function PricingPage({ user, navigate }) {
  const catalog = useAsync(getPlans, []);
  const { billing, reload } = useBilling();
  const [cycle, setCycle] = useState("monthly");
  const [currencyChoice, setCurrency] = useState(null);
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);

  const data = catalog.data;
  const currency = useMemo(() => (data ? (currencyChoice && data.currencies.includes(currencyChoice) ? currencyChoice : defaultCurrency(data.currencies)) : null), [data, currencyChoice]);
  const lockedCurrency = billing?.plan !== "free" ? billing?.subscription?.currency : null; // an active plan keeps its currency

  const choose = async (plan) => {
    setMessage(null);
    setBusy(plan);
    try {
      const order = await createCheckout(plan, cycle, lockedCurrency || currency);
      await pay({
        order, user,
        onDone: async (outcome) => {
          await reload();
          if (outcome.status === "paid" || outcome.status === "pending") navigate("billing", { result: outcome.status, order: outcome.orderId });
          else if (outcome.status === "dismissed") setMessage({ kind: "warn", text: "Payment was not completed. You have not been charged and your plan is unchanged." });
          else setMessage({ kind: "error", text: outcome.message ? `Payment failed: ${outcome.message}. Your plan is unchanged.` : "Payment failed. Your plan is unchanged." });
        },
      });
    } catch (err) {
      setMessage({ kind: "error", text: err.message });
    } finally {
      setBusy(null);
    }
  };

  const cta = (plan) => {
    const current = billing?.plan || "free";
    if (plan.id === "free") return user ? <button className="btn" disabled>{current === "free" ? "Your current plan" : "Included"}</button> : <a className="btn" href={hrefFor("signup", { next: "pricing" })}>Create free account</a>;
    if (!user) return <a className="btn primary" href={hrefFor("signup", { next: "pricing" })}>Sign up to choose {plan.name}</a>;
    if (!data.payments.available) return <button className="btn primary" disabled title={data.payments.reason}>Payments unavailable</button>;
    if (RANK[plan.id] < RANK[current]) return <a className="btn" href={hrefFor("billing")}>Manage downgrade</a>;
    const label = plan.id === current ? `Renew ${plan.name}` : `${current === "free" ? "Choose" : "Upgrade to"} ${plan.name}`;
    return <button className="btn primary" disabled={busy !== null} onClick={() => choose(plan.id)}>{busy === plan.id ? "Opening payment…" : label}</button>;
  };

  return (
    <>
      <PageHeader title="Plans and pricing" subtitle="Start free. Upgrade when you need AI recommendations, comparison, exports and more audits." />
      {catalog.loading && !data && <LoadingBlock label="Loading plans" rows={4} />}
      {catalog.error && !data && <ErrorState message={`Could not load plans: ${catalog.error.message}`} onRetry={catalog.reload} />}
      {message && <div className={`notice ${message.kind === "error" ? "error" : ""}`} role="alert" style={{ marginBottom: 16 }}>{message.text}</div>}

      {data && (
        <>
          {data.payments.available && data.payments.mode === "test" && (
            <div className="notice" role="note" style={{ marginBottom: 16 }}>Test mode: payments here are practice payments and no real money moves. Use the test cards from the Razorpay documentation.</div>
          )}
          {!data.payments.available && <div className="notice" role="note" style={{ marginBottom: 16 }}>{data.payments.reason} You can browse the plans, but upgrading is switched off for now.</div>}

          <div className="row" style={{ marginBottom: 16 }}>
            <div role="group" aria-label="Billing cycle" className="row" style={{ gap: 6 }}>
              {data.cycles.map((c) => <button key={c} className="btn sm" aria-pressed={cycle === c} onClick={() => setCycle(c)}>{c === "monthly" ? "Monthly" : "Yearly"}</button>)}
            </div>
            {data.currencies.length > 1 && !lockedCurrency && (
              <select className="select" value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency">
                {data.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
            {lockedCurrency && <span className="faint small">Your plan is billed in {lockedCurrency}.</span>}
          </div>

          <div className="plans-grid">
            {data.plans.map((plan) => {
              const cur = lockedCurrency || currency;
              const price = plan.prices?.[cur]?.[cycle];
              const monthlyEquivalent = plan.prices && cycle === "yearly" && price ? Math.round(price / 12) : null;
              const isCurrent = billing?.plan === plan.id;
              return (
                <Card key={plan.id} className={`plan-card ${plan.id === "pro" ? "featured" : ""}`}>
                  <div className="row spread"><h2>{plan.name}</h2>{isCurrent && <Chip kind="good">Current</Chip>}{!isCurrent && plan.id === "pro" && <Chip kind="ai">Most popular</Chip>}</div>
                  <p className="muted" style={{ margin: "4px 0 12px" }}>{plan.tagline}</p>
                  <div className="plan-price">
                    {plan.id === "free" ? "Free" : price ? formatMoney(price, cur) : <span className="faint small">Not sold in {cur}</span>}
                    {price && <span className="muted small"> / {cycle === "yearly" ? "year" : "month"}</span>}
                  </div>
                  <div className="faint small" style={{ minHeight: 18 }}>{monthlyEquivalent ? `About ${formatMoney(monthlyEquivalent, cur)} a month` : ""}</div>
                  <ul className="plan-list">
                    <li>{plan.limits.audits} audits per month</li>
                    <li>{plan.limits.ai > 0 ? `${plan.limits.ai} AI generations per month` : "No AI generation"}</li>
                    <li>{plan.limits.history === null ? "Full audit history" : `Newest ${plan.limits.history} audits in history`}</li>
                    {plan.highlights.map((h) => <li key={h}>{h}</li>)}
                  </ul>
                  <div style={{ marginTop: "auto" }}>{cta(plan)}</div>
                </Card>
              );
            })}
          </div>
          <p className="faint small" style={{ marginTop: 16 }}>
            Plans are prepaid for one period and do not renew by themselves: you pay again when you want to continue, and nothing is charged without your action.
            Prices may exclude taxes. Cancel any time: your plan stays until the end of the period you paid for.
          </p>
        </>
      )}
    </>
  );
}
