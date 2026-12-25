# 1. Market positioning

Everything here is derived from what the product does today (the code is the source of truth) and from assumptions that are **labelled as assumptions**. There is no market-size, demand or competitor data in this document, because none has been verified. Section 1.7 lists what to verify first.

## 1.1 Positioning statement

> For freelancers, consultants and small teams who need to check a web page's technical SEO quickly, RankPilot AI is a one-page SEO audit that gives a repeatable, rule-based score and a plain-language fix list. Unlike tools that hand you a score you cannot explain, the score comes from fixed rules, the same page always gets the same result, and the audit states what it does *not* measure.

Short form (hero line): **"Find the technical SEO problems on a page, and know exactly what to fix."**

## 1.2 What the product really does (facts to build messages on)

| Fact | Where it comes from |
|---|---|
| Score is deterministic (same page = same score), not AI-generated | `server/utils/seoChecks.js` (`SCORE_METHOD = deterministic-v1`) |
| Checks: title/meta description, headings, canonical, noindex/nofollow/robots conflicts, HTTPS, viewport, lang, image alt text, link text/internal links, Open Graph/Twitter, JSON-LD | `seoChecks.js` |
| States what it does **not** measure: speed/Core Web Vitals, broken links, robots.txt/sitemap.xml, rankings/keyword data, JavaScript-rendered content | `NOT_MEASURED` |
| One page per audit | `/api/audit` |
| Free audit without an account (not saved); account saves history | `index.js`, `AuditPage` |
| Paid plans: comparison with the previous audit, PDF/HTML/JSON export, AI fix assistant (Pro), content analysis and optimisation plan (Business) | `server/billing/plans.js` |
| SSRF protection, caching, rate limiting, session auth, no card storage | Phases 1 to 7 |

## 1.3 Target audience and problems

Problems below are **hypotheses to validate in interviews** (doc 03), not proven facts about the market.

| Segment | Likely problem (hypothesis) | What RankPilot offers today | Honest gap |
|---|---|---|---|
| Freelancers (writers, web designers, SEO freelancers) | Need a quick, explainable check to show a client | Fix list with reasons, PDF/HTML export (paid) | No white-label branding, no multi-page crawl |
| SEO consultants | Want a fast first look before deep manual work | Repeatable score, comparison between audits | No rankings, links or speed data |
| Small digital marketing agencies | Need to check several client pages and keep history | History per account, comparison, exports | No team seats or client workspaces |
| Small business owners | Do not know what is wrong with their site, avoid jargon | Plain-language issues with a suggested fix, free audit | One page only; no ongoing monitoring/alerts |
| Website owners | Want to check a page before/after publishing | Free audit, re-run and compare | No scheduled re-audits |
| Content creators with websites | Want titles/descriptions/social cards right | Title/description generator (Pro), Open Graph checks | No keyword research |

## 1.4 Value proposition (three claims, each provable from the product)

1. **Explainable**: every issue says what is wrong, why it matters and what to change.
2. **Repeatable**: rule-based score, so before/after comparisons mean something.
3. **Honest**: the result lists what was not measured; no invented numbers.

## 1.5 Competitive advantages (and what is *not* an advantage)

Advantages that can be stated truthfully without naming anyone: the three points above, a free no-account audit, a low entry price (placeholder: Pro ₹799/month), and optional AI that never decides the score.

Not advantages (do not claim): more features, more accurate, cheaper than a named competitor, "AI-powered ranking improvement". No competitor was researched or priced in this phase. Before ever publishing a comparison with a named product, collect that product's current pricing and feature pages yourself, date-stamp them, and cite them.

## 1.6 Ideal customer profiles (ICPs), in order of priority

1. **Solo SEO/marketing freelancer with 3 to 15 clients** who audits pages manually. Best fit: they feel the time cost, understand the output, and can pay ₹799 without approval. Target first.
2. **Small agency (2 to 10 people)** that pitches website improvements. Good fit for Business (₹2,499 placeholder) later, but needs team features that do not exist yet. Treat as a learning source, not a first sale.
3. **Small business owner / website owner who is technical enough** to edit page titles and tags (WordPress, Shopify, Wix users). Lower willingness to pay; best reached through search pages; likely stays on Free.
4. **Content creators with a site**: nice-to-have; validate whether the title/description generator is the draw.

## 1.7 What to verify before making any market claim

- Do the first 10 interviewees currently pay for an SEO tool? Which one, and what do they pay? (ask, do not assume)
- Is the pain "finding issues" or "explaining them to the client"?
- Would they pay ₹799/month or prefer a one-off/yearly price? (the plans are prepaid and do not auto-renew)
- Is single-page enough, or is multi-page the dealbreaker? (This decides the product roadmap.)
