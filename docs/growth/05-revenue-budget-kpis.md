# 5. Revenue roadmap, budget, KPIs and next actions

**This is planning arithmetic, not a forecast. Nothing here guarantees revenue.** Prices are the placeholders in `server/billing/plans.js`: Pro ₹799 per month, Business ₹2,499 per month. Payment-provider fees, GST/taxes and the INR/USD exchange rate are **not** subtracted, because they were not verified. Check Razorpay's current fees and your tax obligations before treating any figure as income.

## 5.1 Customers needed for each milestone (calculations)

| Milestone | Combination | Calculation | Revenue |
|---|---|---|---|
| First ₹1,000 | 2 Pro | 2 × 799 | ₹1,598 (1 Pro = ₹799 is below ₹1,000) |
| First ₹5,000 in a month | 4 Pro + 1 Business | 4 × 799 + 2,499 = 3,196 + 2,499 | ₹5,695 (or 7 Pro = ₹5,593; 3 Pro + 1 Business = ₹4,896, just short) |
| ₹10,000 in a month | 13 Pro | 13 × 799 | ₹10,387 (12 Pro = ₹9,588, short) |
| ₹10,000 mixed | 8 Pro + 2 Business | 6,392 + 4,998 | ₹11,390 |
| ₹30,000 in a month | 38 Pro | 38 × 799 | ₹30,362 (37 Pro = ₹29,563, short) |
| ₹30,000 mixed | 20 Pro + 6 Business | 15,980 + 14,994 | ₹30,974 |

**"Monthly recurring" caveat:** plans are prepaid and do **not** renew automatically. Every month a customer has to choose to pay again, so these numbers are monthly *revenue*, not guaranteed recurring revenue. Track renewals separately.

## 5.2 What the funnel would have to look like (assumptions, not benchmarks)

The conversion rates below are **my assumptions for planning**, not industry data. Replace them with your measured numbers from `npm run metrics` after a few weeks.

Example: target 13 paying customers (≈ ₹10,387/month).

| Assumption set | Signup → paid | Signups needed | Audit users needed (audit → signup 20%) | Visitors needed (visit → audit 10%) |
|---|---|---|---|---|
| Cold website traffic | 3% | 13 ÷ 0.03 = 434 | 434 ÷ 0.20 = 2,170 | 2,170 ÷ 0.10 = 21,700 |
| Warm, interviewed leads | 10% | 13 ÷ 0.10 = 130 | n/a | n/a |

What this tells you: reaching ₹10,000 from website traffic alone would need very large traffic for a new domain, so the first 10 to 20 customers should come from **direct, personalised conversations**, with search and content building up behind them. If your measured rates are lower, the numbers get worse; if higher, better. Revisit monthly.

## 5.3 Milestone plan with leading indicators

| Milestone | Leading indicators to watch | If it is not happening |
|---|---|---|
| 5 active users (audits on 2+ different days) | Replies to outreach, completed interviews, audits run | Talk to more people; check whether the first audit result is confusing |
| 3 paying customers | Users who hit plan limits, ask about exports/comparison | Ask non-buyers what blocked them (use the "not upgrading" feedback category) |
| ₹1,000 revenue | Payments live (needs your approval) | Check checkout works on mobile and from India |
| ₹5,000 in a month | Renewals plus new payers | Offer yearly (₹7,990 placeholder) only if people ask |
| ₹10,000 to ₹30,000 | Referrals, steady content traffic | Consider the P2 items (white-label export, multi-page) if interviewees ask |

No dates are promised. After the first 30 days, replace this table with measured values.

## 5.4 Budget (₹0 to ₹1,000)

| Item | Cost | Status |
|---|---|---|
| Frontend hosting (Cloudflare Pages Free) | ₹0 | Verified on the provider's pricing page on 2026-12-24 |
| Backend hosting (Fly.io, 512 MB machine + 1 GB volume) | roughly $0 to $5 a month (estimate; a card is required; check current pricing) | **Needs your approval; may exceed ₹1,000 over time** |
| Domain (.in) | about ₹899 a year at renewal (Hostinger page, 2026-12-24; first-year promotions can need a multi-year commitment) | **Needs your approval** |
| Google Search Console, Bing Webmaster, Keyword Planner | ₹0 | free |
| LinkedIn, Reddit, Facebook groups, Indie Hackers, Product Hunt | ₹0 | free |
| Razorpay | no setup fee verified here; per-transaction fees not verified | check before going live |
| AI provider usage | pay-per-use; set a cap | only paid users can use AI features |

Spending only the domain keeps you inside ₹1,000; hosting is the item most likely to push you over. No money has been spent and none will be without your approval. Paid ads are intentionally excluded.

## 5.5 KPIs (all measurable now, privacy-friendly)

Run `cd server && DB_PATH=... npm run metrics -- --days 30`.

| KPI | Source | Note |
|---|---|---|
| Website visitors (estimate) and page views | `events_daily` (cookieless; excludes Do Not Track) | Visitors are an estimate, views are exact |
| Audits without an account vs by members | `audit_anonymous`, `audit_member` | Shows interest before signup |
| Signups | `users` | |
| First audit completed (activation) | signups with ≥1 audit | The most important early KPI |
| Returning users | users who audited on ≥2 different days | |
| Free → paid conversion | live paying customers ÷ accounts | Test payments and manual grants excluded |
| Paying subscriptions now, cancellations, lapsed | `subscriptions` | Plans are prepaid, so "lapsed" = chose not to renew |
| Live revenue by currency | `payments` (mode live) | |
| Feedback by category, average rating | `feedback` | Includes "not upgrading" reasons |

Other numbers to track by hand: messages approved and sent, replies, interviews done, community posts.

What is **not** collected: IP addresses, cookies, device fingerprints, or any identifier in the analytics tables; feedback email is stored only if the person types it.

## 5.6 Immediate next 5 actions

1. **Decide and approve the spend**: domain and backend hosting (doc 5.4), then complete the Phase 7 deployment steps.
2. **Test the deployed app end to end**, including Razorpay test mode, then take real screenshots and a 60-second demo.
3. **Fill the 30-slot worksheet** with real public profiles; review the first 10 messages and approve them one by one (nothing is sent until you say so).
4. **Verify Search Console and submit the sitemap**; write blog post 1.
5. **Hold 5 customer interviews** with the questions in doc 03 before building any more features.
