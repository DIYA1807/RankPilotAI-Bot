# 2. SEO and organic acquisition

## 2.1 Important technical fact

The app uses `#/hash` routes. Google's JavaScript SEO guidance says not to use URL fragments to load different page content and that Googlebot only follows `<a href>` links. So:

- Pages meant to rank must be **real URLs with real HTML**. `npm run build` now runs `scripts/generate-seo.mjs` (postbuild), which writes four static pages plus `robots.txt` and (when `SITE_URL` is set) `sitemap.xml` into `dist/`.
- The landing page at `/` is rendered by JavaScript. Google can render JavaScript, but pre-rendered pages are safer; that is why the content pages are static.
- Build with `SITE_URL=https://your-domain` so canonical links and the sitemap are written. Without it the script warns and skips them.

## 2.2 Keyword research plan (no invented numbers)

No search volumes or difficulty scores are included because none were measured. Do this, in order, all free:

1. **Seed list** (below). Type each into Google and note: autocomplete suggestions, "People also ask", and who ranks on page one (big tool vendors vs small blogs). Page one dominated by large vendors = too hard now; page one with forums or thin pages = realistic.
2. **Google Keyword Planner** (free with a Google Ads account; no spending needed) gives volume *ranges*. Record the range and date.
3. **Google Search Console** (after launch): the Performance report shows the real queries that show your pages. This replaces guessing within ~weeks of indexing.
4. Score each candidate: intent matches a page you can write truthfully (yes/no), page one weak (yes/no), you can add something original (yes/no). Build only the ones with three yeses.

### Seed keywords (candidates to test, not verified targets)

Long-tail, problem-led phrases are the realistic start for a new domain:

| Candidate phrase | Intent | Target page |
|---|---|---|
| seo audit for freelancers | commercial | `/seo-audit-for-freelancers/` (built) |
| check my website seo free | tool | landing page `/` |
| small business website seo check | commercial | `/seo-audit-for-small-business-website/` (built) |
| what does an on-page seo audit check | informational | `/what-an-on-page-seo-audit-checks/` (built) |
| one page seo audit vs site crawler | informational | `/page-audit-vs-full-site-crawler/` (built) |
| meta description missing fix | informational | blog (below) |
| title tag too long how long should it be | informational | blog |
| canonical tag explained | informational | blog |
| noindex tag checker | tool/info | blog |
| open graph tags not showing | informational | blog |
| add json-ld schema to a page | informational | blog |
| image alt text best practices | informational | blog |

## 2.3 Pages already built (static, real content only)

`seo-audit-for-freelancers`, `seo-audit-for-small-business-website`, `what-an-on-page-seo-audit-checks`, `page-audit-vs-full-site-crawler` (a neutral comparison of *categories*, naming no product). Each has a unique title, meta description, one H1, CTAs to the free audit and signup, the "what it does not measure" list, and (if `VITE_API_URL` is set) the same cookieless page-view ping as the app.

## 2.4 Blog strategy (one honest tutorial per check the product runs)

Each post: explain the check, show how to fix it in WordPress/Shopify/plain HTML, and end with "run the free audit to see if this applies to your page". Only claim what is documented by search engines (cite their docs). Order by effort/value:

1. How to write a meta description (length ranges are guidelines, not hard limits)
2. Title tag length and what Google may rewrite
3. What a canonical tag does and common mistakes
4. noindex vs nofollow vs robots.txt: what each does
5. Open Graph and Twitter cards: why your link preview looks wrong
6. JSON-LD structured data basics
7. Image alt text: what to write
8. H1 and heading structure
9. A pre-publish on-page SEO checklist (downloadable, links to the audit)
10. "How I audit a client page in 10 minutes" (workflow post for freelancers)

Cadence a solo founder can keep: **one post every 1 to 2 weeks**. Publishing needs your approval.

## 2.5 Use-case and comparison pages to add later (only when validated)

- Use cases: audit a Shopify product page, audit a WordPress blog post, audit a landing page before an ad campaign.
- Comparison pages: only the neutral "category" style already built. Never name a competitor's price or features unless you have a dated, cited source.

## 2.6 Indexing checklist (run after the site has a real domain)

- [ ] Real domain and HTTPS live; `https://domain/` returns 200.
- [ ] `https://domain/robots.txt` loads, contains `Allow: /` and the `Sitemap:` line (no accidental `Disallow: /`).
- [ ] `https://domain/sitemap.xml` loads and lists `/` plus the four pages.
- [ ] Each static page returns 200, has one canonical pointing at itself, and no `noindex`.
- [ ] Verify the site in Google Search Console (domain property); submit the sitemap; use URL Inspection on `/` and each page, then "Request indexing" (a manual click, no automation).
- [ ] Check Search Console "Pages" report for "Crawled/Discovered, not indexed" and fix thin or duplicate content.
- [ ] Add internal links: footer links to the SEO pages from the landing page (todo once pages are live).
- [ ] Optional: Bing Webmaster Tools (can import from Search Console).
- [ ] Re-run RankPilot on your own landing page and static pages and fix what it finds.
- [ ] Note that "robots.txt and sitemap.xml" are checks RankPilot itself does **not** perform; verify these by hand as above.

I did not fetch Google's sitemap documentation in this session beyond a search result; confirm sitemap requirements at Google Search Central ("Build and submit a sitemap") when you submit.
