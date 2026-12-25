import { useState } from "react";
import { useAsync } from "../hooks/useAsync";
import { hrefFor } from "../hooks/useHashRoute";
import { getPlans, formatMoney } from "../api/billing";
import { validateUrl } from "../utils/validateUrl";

// Public landing page for signed-out visitors. Everything stated here is something the product really does today.
// No testimonials, user counts or performance numbers appear on purpose: there are none to show yet.

const CHECKS = [
  ["Titles and meta descriptions", "Missing, too short, too long or duplicated."],
  ["Headings", "A single clear H1 and a sensible heading structure."],
  ["Indexing signals", "Canonical tag, noindex or nofollow, and robots conflicts."],
  ["Social sharing tags", "Open Graph and Twitter card tags for link previews."],
  ["Structured data", "Whether JSON-LD schema is present on the page."],
  ["Images and links", "Missing or poor alt text, link text and internal links."],
  ["Basics", "HTTPS, mobile viewport tag and page language."],
];

const NOT_CHECKED = [
  "Page speed and Core Web Vitals",
  "Broken links (links are counted, not requested)",
  "robots.txt and sitemap.xml",
  "Search rankings, keyword volume or competition",
  "Content added by JavaScript after the page loads (only the HTML the server returns is read)",
];

const WHO = [
  ["Freelancers", "Get a quick, clear list of problems to put in front of a client."],
  ["SEO consultants", "A repeatable first look at a page before a deeper manual review."],
  ["Small agencies", "Check client pages and keep a history of audits per page."],
  ["Small business owners", "See what is wrong on your own site, in plain language, with a suggested fix."],
  ["Website owners and creators", "Check a page before you publish, or after you change it."],
];

const STEPS = [
  ["Paste a page address", "One page at a time. No account needed for a free audit."],
  ["Get a score and a fix list", "Every issue says what is wrong, why it matters and what to change."],
  ["Fix, then check again", "With an account your audits are saved, so you can see what changed."],
];

const FAQ = [
  ["Is the score decided by AI?", "No. The score comes from fixed rules, so the same page gets the same score every time. AI is optional, in paid plans, and only helps you write fixes such as titles and descriptions."],
  ["What does it not check?", `It does not measure: ${NOT_CHECKED.join("; ")}. The audit result lists these too, so nothing is implied that was not checked.`],
  ["Do I need an account?", "No. You can run a free audit without one. Audits run without an account are not saved. Create an account to keep your history."],
  ["Does it audit my whole site?", "No. It audits one page at a time."],
  ["How do payments work?", "Paid plans are prepaid for one period and do not renew by themselves. Payments go through Razorpay's checkout window and RankPilot does not store card details."],
  ["What do you track about visitors?", "Page views are counted without cookies, and no IP address or browser details are stored. If your browser sends Do Not Track or Global Privacy Control, the visit is not counted at all."],
];

function Pricing() {
  const catalog = useAsync(getPlans, []);
  const data = catalog.data;
  if (catalog.loading && !data) return <p className="muted">Loading plans…</p>;
  if (!data) return <p className="muted">Could not load plans right now. <a href={hrefFor("pricing")}>See the pricing page</a>.</p>;
  const india = /Asia\/(Calcutta|Kolkata)/.test(Intl.DateTimeFormat().resolvedOptions().timeZone || "");
  const currency = data.currencies.includes(india ? "INR" : "USD") ? (india ? "INR" : "USD") : data.currencies[0];
  return (
    <>
      <div className="plans-grid">
        {data.plans.map((plan) => {
          const price = plan.prices?.[currency]?.monthly;
          return (
            <div key={plan.id} className={`card plan-card ${plan.id === "pro" ? "featured" : ""}`}>
              <h3 style={{ margin: 0 }}>{plan.name}</h3>
              <p className="muted" style={{ margin: "4px 0 10px" }}>{plan.tagline}</p>
              <div className="plan-price">{plan.id === "free" ? "Free" : price ? formatMoney(price, currency) : "-"}{price && <span className="muted small"> / month</span>}</div>
              <ul className="plan-list">
                <li>{plan.limits.audits} audits per month</li>
                <li>{plan.limits.ai > 0 ? `${plan.limits.ai} AI generations per month` : "No AI generation"}</li>
                {plan.highlights.map((h) => <li key={h}>{h}</li>)}
              </ul>
            </div>
          );
        })}
      </div>
      {!data.payments.available && <p className="faint small" style={{ marginTop: 12 }}>Paid plans cannot be bought yet. {data.payments.reason}</p>}
      <p className="faint small" style={{ marginTop: 8 }}>Prepaid, no automatic renewal. <a href={hrefFor("pricing")}>Full pricing details</a></p>
    </>
  );
}

export default function HomePage({ audit, navigate }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState(null);

  const start = (e) => {
    e.preventDefault();
    const v = validateUrl(value);
    if (!v.ok) { setError(v.msg); return; }
    audit.setUrl(v.normalized);
    navigate("audit");
  };

  return (
    <div className="lp">
      <header className="lp-top">
        <a className="brand lp-brand" href={hrefFor("home")} style={{ padding: 0 }}>
          <div className="brand-mark" aria-hidden="true">R</div>
          <div className="brand-name">RankPilot AI</div>
        </a>
        <nav className="lp-nav" aria-label="Main">
          <a href={hrefFor("audit")}>Free audit</a>
          <a href={hrefFor("pricing")}>Pricing</a>
          <a className="btn sm" href={hrefFor("login")}>Sign in</a>
          <a className="btn sm primary" href={hrefFor("signup")}>Create account</a>
        </nav>
      </header>

      <main className="lp-main">
        <section className="lp-hero">
          <h1>Find the technical SEO problems on a page, and know exactly what to fix.</h1>
          <p className="lp-lead">RankPilot AI checks one page against fixed rules for titles, descriptions, headings, indexing tags, social cards, structured data, images and links. Same page, same score. Optional AI helps you write the fixes.</p>
          <form className="lp-try" onSubmit={start}>
            <input className={`input ${error ? "invalid" : ""}`} value={value} onChange={(e) => { setValue(e.target.value); setError(null); }} placeholder="https://yoursite.com" aria-label="Page address to audit" aria-invalid={!!error} />
            <button className="btn primary" type="submit">Run a free audit</button>
          </form>
          {error && <div role="alert" style={{ color: "var(--crit)", fontSize: 13, marginTop: 8 }}>✗ {error}</div>}
          <p className="faint small" style={{ marginTop: 10 }}>No account needed. Or <a href={hrefFor("signup")}>create a free account</a> to save your audits.</p>
        </section>

        <section className="lp-section">
          <h2>How it works</h2>
          <div className="lp-grid three">
            {STEPS.map(([t, d], i) => (
              <div key={t} className="card"><div className="lp-num" aria-hidden="true">{i + 1}</div><h3>{t}</h3><p className="muted">{d}</p></div>
            ))}
          </div>
        </section>

        <section className="lp-section">
          <h2>What it checks</h2>
          <div className="lp-grid two">
            {CHECKS.map(([t, d]) => (<div key={t} className="card"><h3>{t}</h3><p className="muted">{d}</p></div>))}
          </div>
          <div className="card lp-example" aria-label="Example of one finding">
            <div className="row spread"><strong>Example finding</strong><span className="faint small">Illustrative, not from a real site</span></div>
            <p style={{ margin: "8px 0 4px" }}><span className="chip warn">Warning</span> Meta description is missing</p>
            <p className="muted" style={{ margin: 0 }}>Why it matters: search engines may pick a random snippet from the page. Fix: add a unique description of about 70 to 160 characters that says what the page offers.</p>
          </div>
        </section>

        <section className="lp-section">
          <h2>Who it is for</h2>
          <div className="lp-grid three">
            {WHO.map(([t, d]) => (<div key={t} className="card"><h3>{t}</h3><p className="muted">{d}</p></div>))}
          </div>
        </section>

        <section className="lp-section">
          <h2>Plain about what it does not do</h2>
          <div className="card">
            <p className="muted" style={{ marginTop: 0 }}>RankPilot is an on-page audit of the HTML a page returns. It does not measure:</p>
            <ul className="plan-list" style={{ marginBottom: 0 }}>{NOT_CHECKED.map((n) => <li key={n}>{n}</li>)}</ul>
            <p className="muted" style={{ marginBottom: 0 }}>The audit result shows this list too. Scores come from fixed rules, not from AI, and nothing in the results is made up.</p>
          </div>
        </section>

        <section className="lp-section" id="pricing">
          <h2>Pricing</h2>
          <Pricing />
        </section>

        <section className="lp-section">
          <h2>Questions</h2>
          <div className="lp-faq">
            {FAQ.map(([q, a]) => (<details key={q} className="card"><summary>{q}</summary><p className="muted">{a}</p></details>))}
          </div>
        </section>

        <section className="lp-section lp-cta card">
          <h2 style={{ marginTop: 0 }}>Check your first page in a minute</h2>
          <div className="row" style={{ justifyContent: "center" }}>
            <a className="btn primary" href={hrefFor("audit")}>Run a free audit</a>
            <a className="btn" href={hrefFor("signup")}>Create a free account</a>
          </div>
        </section>
      </main>

      <footer className="lp-foot">
        <span>RankPilot AI</span>
        <a href={hrefFor("pricing")}>Pricing</a>
        <a href={hrefFor("feedback")}>Send feedback</a>
        <a href={hrefFor("login")}>Sign in</a>
      </footer>
    </div>
  );
}
