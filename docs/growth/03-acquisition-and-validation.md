# 3. Free customer acquisition and customer validation

**Rules for this whole document**
- Nothing here has been sent, posted or published. Every message needs your explicit approval and is sent by you, by hand.
- No automation of outreach, no bulk messaging, no scraping contact details, no fake accounts, no asking friends to upvote or review.
- Each community has its own rules. I could not read Reddit's official rules page in this session (access was blocked) and could not read Product Hunt's specific launch rules (only their guide titles), so **read each community's current rules yourself before posting**, and follow them over anything written here.

## 3.1 Channel plan (solo founder, about 60 to 90 minutes a day)

| Channel | What to do | What not to do | Success signal |
|---|---|---|---|
| **LinkedIn** (your own profile) | 2 to 3 posts a week: audit teardown of *your own* pages, "one SEO fix a day", building-in-public notes. Comment helpfully on freelancers' and agencies' posts. | Mass connection requests, copy-paste DMs, tagging strangers, fake engagement | Profile visits, replies, audit runs from the link |
| **Reddit** | Join relevant subreddits (SEO, web design, freelance, small business, SaaS). Read the sidebar rules and recent posts. Answer questions with real help for 1 to 2 weeks first. Mention the tool only where the rules and context allow, and say you built it. | Dropping links, posting the same text in many subreddits, hiding that you are the founder, vote manipulation | Helpful-answer replies; any DMs that are asked for |
| **Facebook groups** | Join groups for freelancers, digital marketers, small business owners in India and abroad. Ask the admin before any promotion if the rules are unclear. | Posting promotion in groups that ban it | Questions you can answer; admin-approved posts |
| **Indie Hackers** | Build-in-public post: what you built, what you learned, honest numbers (only real ones). Ask for feedback on the product, not for sales. | Fake revenue or user numbers | Feedback quality; a few real signups |
| **Product Hunt** | Launch once, when the product is stable and live (see doc 04). Read their launch guide first. | Asking for upvotes in ways their rules forbid, launching before the app is live | Feedback; signups on launch day |
| **Direct outreach** | 5 to 10 personalised one-to-one messages a day, only to people you researched, only after you approve each message. Offer a free audit of *their* page. | Bulk email, scraped lists, automated sequences, follow-up pressure | Replies and booked 15-minute calls |

Check the anti-spam and privacy rules that apply to cold email in the countries you contact (they differ). If in doubt, prefer LinkedIn messages to people who publicly offer SEO or marketing services, and always include an easy way to say no.

## 3.2 The offer for first users

"I built a rule-based one-page SEO audit. Can I run it on one of your pages and send you the findings, free? I would like your honest opinion on whether the fix list is useful." You run the audit in the app (or they do) and share the result. This gives value first and produces product feedback. Do not promise outcomes such as rankings or traffic.

## 3.3 The first 30 potential customer profiles

These are **archetypes with a sourcing worksheet**, not named individuals. I did not look up or compile any real person's details. You find real people from public professional profiles and communities, write their name next to a slot, and keep only what you need (name, public profile link, why they fit). Delete the row when someone says no.

| # | Archetype | Where to find them (public) | Signal that they fit |
|---|---|---|---|
| 1-4 | Freelance SEO specialist (India) | LinkedIn search "SEO freelancer", Upwork/Fiverr public profiles, freelancer Facebook groups | Offers audits as a service |
| 5-8 | Freelance SEO specialist (international) | LinkedIn, SEO subreddits, Indie Hackers | Posts about client audits |
| 9-11 | Freelance web designer/developer selling websites | LinkedIn, design communities | Delivers sites but not SEO checks |
| 12-14 | Content writer / blogger with client sites | LinkedIn, writing communities | Publishes pages for clients |
| 15-17 | Small digital marketing agency founder (2 to 10 people), India | LinkedIn company pages, local agency directories | Sells "SEO packages" |
| 18-20 | Small agency founder, international | LinkedIn, agency communities | Pitches site improvements |
| 21-23 | Shopify or WooCommerce store owner who is hands-on | Store-owner groups, communities | Writes own product pages |
| 24-25 | WordPress site owner/blogger | WordPress communities | Edits own titles and metadata |
| 26-27 | Local business owner with a website | Local business groups | Has a site, no marketer |
| 28 | Content creator with a personal site | Creator communities | Wants better link previews and titles |
| 29 | Consultant (not SEO) who has a lead-gen site | LinkedIn | Depends on site enquiries |
| 30 | In-house marketer at a small company | LinkedIn | Owns the website with little budget |

Worksheet columns to keep in your own private sheet: `slot, name, public profile link, segment, why they fit (one sentence from something they publicly posted), status (not contacted / approved to send / sent / replied / call booked / no), date, notes`.

## 3.4 Personalised opening lines (templates)

Each one needs a real detail you found. Never send a template unedited. Send only what you have approved.

- Freelance SEO: "Hi [name], I read your post about [specific post topic]. I am building a small tool that audits one page against fixed rules and explains each fix. Could I run it on a page of yours and get your honest take?"
- Web designer: "Hi [name], I saw the [project] you shipped. I built a quick one-page technical SEO check. Would it be useful if I ran it on that page and sent you the findings, no strings?"
- Agency founder: "Hi [name], I noticed [agency] offers SEO for small businesses. I am looking for 5 agencies to try a one-page audit tool and tell me what is missing. Is that something you would give 15 minutes to?"
- Store owner: "Hi [name], I looked at [store page] and noticed [one specific, true observation after running the audit]. Happy to share the full list if useful."
- Community reply (not a DM): answer the person's actual question first; mention you built a free checker only if rules allow and it is relevant.

## 3.5 Customer interview questions (15 to 20 minutes, ask about the past, not hypotheticals)

1. What work do you do, and how many sites or pages do you look after?
2. Tell me about the last time you checked a page's SEO. What did you do, step by step?
3. Which tools did you use, if any? Do you pay for them? How much?
4. What was the most annoying part?
5. How do you explain SEO problems to clients or to yourself?
6. (Show the audit on one of their pages, silent for a minute.) What do you notice? What is unclear?
7. Which issue would you fix first? Which one do you disagree with?
8. What did you expect to see that is missing?
9. Would you use this again? When? What would make you use it weekly?
10. What would you need to see before paying for something like this?
11. What would be a fair price per month? (Do not anchor on ₹799 first.)
12. Who else should I talk to?

Rules: do not pitch, do not defend the product, write down exact words, and thank them. Record only with permission.

## 3.6 Feedback collection system (already built, privacy-friendly)

- **In-app form**: `#/feedback` (public; category, message, optional rating, optional email for replies). Stored in the `feedback` table.
- **Read it**: `cd server && npm run metrics -- --feedback` (set `DB_PATH` to the production DB). This prints feedback messages including any emails people typed, so keep it private.
- **Weekly ritual (30 minutes, Sundays)**: read all new feedback and interview notes, tag each with a theme, count themes, move the top 3 into the priority list below.
- **Cancellation reason**: the category "Why I am not upgrading, or am leaving" exists for this; ask directly when someone cancels.
- Email replies: there is no email provider configured in the app yet, so reply from your own mailbox, by hand.

## 3.7 Product improvement priority list (hypotheses, re-rank after interviews)

| Priority | Item | Why | Validate by asking |
|---|---|---|---|
| P0 | Get the app deployed and take real screenshots of a real audit for the landing page | Without a live app there is nothing to market; screenshots must be real | n/a |
| P0 | Payments: test mode end-to-end on the deployed app, then live only with your approval | No revenue without it | n/a |
| P1 | Email delivery (password reset, receipts) | Needed for real users; currently not possible | Do users ask? |
| P1 | Better explanation text in the fix list based on what confuses interviewees | Core value is "explainable" | Q6, Q7 |
| P2 | White-label/branded PDF export | Likely wanted by freelancers and agencies (hypothesis) | Q8, Q10 |
| P2 | Multi-page or site-wide audit | Likely the biggest gap vs what agencies need (hypothesis) | Q8 |
| P3 | Scheduled re-audits and alerts | Retention driver (hypothesis) | Q9 |
| P3 | Team seats | Agency need (hypothesis) | agency interviews |

Do not build P2/P3 until at least 5 people independently ask for the same thing.
