import { hrefFor } from "../hooks/useHashRoute";
import { Chip, formatDate } from "./ui";

export const PLAN_NAME = { free: "Free", pro: "Pro", business: "Business" };

// "Pro feature" box with a link to the pricing page. Used wherever the server answered 402.
export function UpgradeNote({ feature, plan = "Pro", children }) {
  return (
    <div className="notice" role="note" style={{ borderLeftColor: "var(--ai)" }}>
      <div className="row spread">
        <span><strong>{feature}</strong> is part of the {plan} plan.{children ? ` ${children}` : ""}</span>
        <a className="btn sm primary" href={hrefFor("pricing")}>See plans</a>
      </div>
    </div>
  );
}

// One usage bar, for example 3 of 5 audits used this month.
export function Meter({ label, used, limit, resetsAt }) {
  const unlimited = limit === null || limit === undefined;
  const none = limit === 0;
  const pct = unlimited || none ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const tone = pct >= 100 ? "var(--crit)" : pct >= 80 ? "var(--warn)" : "var(--accent)";
  return (
    <div>
      <div className="row spread" style={{ marginBottom: 6 }}>
        <span>{label}</span>
        <span className="muted small">{none ? "Not in your plan" : unlimited ? `${used} used` : `${used} of ${limit}`}</span>
      </div>
      <div className="meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={unlimited || none ? undefined : limit} aria-valuenow={used}>
        <span style={{ width: `${pct}%`, background: tone }} />
      </div>
      {resetsAt && !unlimited && !none && <div className="faint small" style={{ marginTop: 4 }}>Resets on {formatDate(resetsAt)}</div>}
    </div>
  );
}

export function UsageMeters({ billing }) {
  const { usage, limits } = billing;
  return (
    <div className="stack">
      <Meter label="Audits this month" used={usage.audits.used} limit={usage.audits.limit} resetsAt={usage.audits.resetsAt} />
      <Meter label="AI generations this month" used={usage.ai.used} limit={usage.ai.limit} resetsAt={usage.ai.resetsAt} />
      <div className="faint small">Audit history: {limits.history === null ? "all audits" : `your newest ${limits.history} audits`}</div>
    </div>
  );
}

export function StatusChip({ billing }) {
  const sub = billing.subscription;
  if (billing.plan === "free") return <Chip kind={sub?.status === "expired" ? "warn" : "neutral"}>{sub?.status === "expired" ? "Expired" : "Free"}</Chip>;
  return sub.cancelAtPeriodEnd ? <Chip kind="warn">Ends {formatDate(sub.renewalDate)}</Chip> : <Chip kind="good">Active</Chip>;
}
