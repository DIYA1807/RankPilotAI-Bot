# 4. Launch plan and first 30-day calendar

Nothing here has been published. All text below is a draft for your approval. It contains no user counts, testimonials or performance claims, and it must stay that way until real, verifiable ones exist.

## 4.1 Pre-launch checklist (do not launch until every box is ticked)

Product and infrastructure
- [ ] Phase 7 deployment done (frontend on a static host, backend with persistent disk), and `https://api.../health` returns `ok`.
- [ ] A real domain with HTTPS; `SITE_URL` set for the frontend build so sitemap and canonical links are generated.
- [ ] `ALLOWED_ORIGINS`, `TRUST_PROXY`, `DB_PATH` set (the server refuses to start in production without them).
- [ ] Off-site database backup copy exists and a restore was tested once.
- [ ] Production test passed: sign up, run an audit, history persists after refresh, export works, sign out, sign in.
- [ ] Payments: tested in Razorpay **test mode** end to end. Going live needs your explicit approval, your own Razorpay account verification, and a decision on final prices (₹799 and ₹2,499 are placeholders).
- [ ] Prices on `/#/pricing` are the ones you intend to charge. Refund and cancellation wording reviewed by you. Add a privacy policy and terms page (not yet written; use a reviewed template or have it checked).
- [ ] Contact route for support exists (an email you read).
- [ ] AI provider key set, with a spending cap on the provider side.

Marketing assets
- [ ] 3 to 5 **real** screenshots from a real audit of a page you own (do not mock results).
- [ ] 60-second demo video recorded (script in 4.5).
- [ ] Google Search Console verified, sitemap submitted (doc 02 checklist).
- [ ] You ran RankPilot on your own landing page and fixed critical issues.
- [ ] Feedback form tested on the live site; `npm run metrics` works against the live DB.

## 4.2 Launch announcement (draft, for your site/blog/email)

> **RankPilot AI is live: a technical SEO audit for one page**
> I built RankPilot AI because I wanted a quick way to check a page and know exactly what to fix. Paste a page address and you get a score and a list of issues. Each issue says what is wrong, why it matters and what to change. The score comes from fixed rules, so the same page always gets the same score, and the audit tells you what it does not measure (page speed, broken links, rankings and JavaScript-added content).
> You can run a free audit without an account. An account saves your history; paid plans add comparison with your previous audit, exports and AI help writing titles and descriptions.
> It is early, and I would love your honest feedback: [feedback link].

## 4.3 LinkedIn launch post (draft)

> I just launched RankPilot AI.
>
> It checks one web page for technical SEO problems and gives you a fix list in plain language.
>
> Why I built it: [your real reason, one or two sentences].
>
> What makes it different (and what it is not):
> - The score comes from fixed rules, not AI, so the same page gets the same score
> - Every issue explains what to change
> - It tells you what it does not measure: speed, broken links, rankings, JavaScript content
> - One page at a time (not a full-site crawler)
>
> Free audit, no account needed: [link]
>
> I am looking for honest feedback from freelancers and small agencies. What would make this useful for your clients?

## 4.4 Product Hunt description (draft; read their Launch Guide before submitting)

- **Name:** RankPilot AI
- **Tagline (60 chars max, check their limit):** One-page SEO audit with a plain-language fix list
- **Description:** RankPilot AI audits a single web page against fixed, repeatable rules (titles, descriptions, headings, indexing tags, social cards, structured data, images, links) and lists what to fix and why. The score is rule-based, not AI-generated. It also states what it does not measure. Free audit without an account; paid plans add comparison, exports and AI writing help.
- **First comment (from you):** who you are, why you built it, what is missing, and the specific feedback you want.
- Do not claim awards, user numbers or rankings. Do not ask for upvotes in ways their rules disallow.

## 4.5 Demo script (about 60 seconds)

1. (0:00) "This is RankPilot AI. Paste any page address." Paste your own page.
2. (0:10) Click Run audit. "It reads the page's HTML and runs fixed rules."
3. (0:20) Show the score and a critical issue. "Each issue says what is wrong, why it matters and what to change."
4. (0:35) Open one issue's fix. "Same page, same score, every time."
5. (0:45) Show the "not measured" list. "It is honest about what it does not check."
6. (0:52) "Free to try, no account. Link below." End.

## 4.6 First 30-day calendar (about 60 to 90 minutes/day; every posting/sending step needs your approval)

Week 1: foundations (mostly no outreach)
- Day 1: finish deployment checklist items; decide domain (needs your approval to spend).
- Day 2: set `SITE_URL`, deploy, verify Search Console, submit sitemap.
- Day 3: record real screenshots and demo video.
- Day 4: test payments in test mode on production; write privacy/terms.
- Day 5: set up your LinkedIn profile headline and About section for RankPilot.
- Day 6: join and read rules in 5 communities (Reddit, 2 Facebook groups, Indie Hackers, LinkedIn groups).
- Day 7: weekly review; write the first blog post draft.

Week 2: soft launch to 10 people
- Days 8 to 10: fill the profile worksheet (30 slots), approve and send the first 10 personalised messages (about 3 to 4 a day).
- Days 11 to 12: run free audits for those who reply; hold the first 3 interviews.
- Day 13: publish blog post 1 (after approval); post once on LinkedIn (build-in-public).
- Day 14: weekly review; read feedback; fix the top issue.

Week 3: widen
- Days 15 to 17: send the next 10 to 15 approved messages; 3 more interviews.
- Day 18: Indie Hackers build-in-public post (after approval).
- Day 19: answer questions in communities (no links unless allowed).
- Day 20: publish blog post 2.
- Day 21: weekly review; decide whether a price or plan change is needed from interview answers.

Week 4: public launch
- Days 22 to 24: refine landing page copy and add *real* screenshots and any *real, permissioned* feedback quotes.
- Day 25: Product Hunt launch (only if live, stable, and you have read their guide), plus LinkedIn launch post and announcement (after approval).
- Days 26 to 28: reply to every comment/message personally; fix bugs fast.
- Day 29: send the final 10 approved messages; request payment-intent conversations with interested users.
- Day 30: review `npm run metrics -- --days 30`, update the revenue roadmap with real numbers, plan month 2.

If you reach day 30 with fewer than 5 active users, do not add spend; run 10 more interviews to find out why.
